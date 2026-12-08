import { RECORDING_CHUNK_SIZE } from '../../protocol/src/recording';
import type { RecordingState } from '../../protocol/src/index';
import type { NativeSegment } from '../../platform/src/index';
const LIMIT = 128 * 1024 * 1024;
type Pending = { id: string; size: number; segment: NativeSegment };
let sharedDatabase: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  if (sharedDatabase) return sharedDatabase;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('open-studio-pending-recordings', 3);
    request.onupgradeneeded = () => {
      const store = request.result.objectStoreNames.contains('packages')
        ? request.transaction!.objectStore('packages')
        : request.result.createObjectStore('packages', { keyPath: 'id' });
      if (!store.indexNames.contains('size')) store.createIndex('size', 'size');
      if (!request.result.objectStoreNames.contains('metadata')) {
        const metadata = request.result.createObjectStore('metadata');
        // One migration scan preserves existing backups. Recording-time writes
        // update this counter in the same transaction as their package.
        let bytes = 0;
        const cursor = store.index('size').openKeyCursor();
        cursor.onsuccess = () => {
          if (cursor.result) {
            bytes += Number(cursor.result.key);
            cursor.result.continue();
          } else metadata.put(bytes, 'bytes');
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const reset = () => {
        if (sharedDatabase === opening) sharedDatabase = undefined;
      };
      db.onversionchange = () => {
        db.close();
        reset();
      };
      db.onclose = reset;
      resolve(db);
    };
    request.onerror = () => {
      if (sharedDatabase === opening) sharedDatabase = undefined;
      reject(new Error('Local recording backup storage is unavailable'));
    };
  });
  sharedDatabase = opening;
  return opening;
}
type Staging = {
  segment: NativeSegment;
  resolve: () => void;
  reject: (error: unknown) => void;
};
let staging: Staging[] = [];
let stagingTimer: ReturnType<typeof setTimeout> | undefined;
function stage(segment: NativeSegment) {
  return new Promise<void>((resolve, reject) => {
    staging.push({ segment, resolve, reject });
    if (!stagingTimer)
      stagingTimer = setTimeout(() => {
        stagingTimer = undefined;
        const batch = staging;
        staging = [];
        void stageBatch(batch.map((row) => row.segment)).then(
          () => batch.forEach((row) => row.resolve()),
          (error) => batch.forEach((row) => row.reject(error)),
        );
      }, 80);
  });
}
type Removal = {
  id: string;
  size: number;
  resolve: () => void;
  reject: (error: unknown) => void;
};
let removals: Removal[] = [];
let removalTimer: ReturnType<typeof setTimeout> | undefined;
function takeRemovals() {
  if (removalTimer) clearTimeout(removalTimer);
  removalTimer = undefined;
  const batch = removals;
  removals = [];
  return batch;
}
async function stageBatch(segments: NativeSegment[]) {
  const acknowledged = takeRemovals();
  try {
    await commitBackups(segments, acknowledged);
    acknowledged.forEach((row) => row.resolve());
  } catch (error) {
    acknowledged.forEach((row) => row.reject(error));
    throw error;
  }
}
async function commitBackups(
  segments: NativeSegment[],
  acknowledged: Removal[],
) {
  if (!segments.length && !acknowledged.length) return;
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['packages', 'metadata'], 'readwrite', {
      durability: segments.length ? 'strict' : 'relaxed',
    });
    const store = tx.objectStore('packages'),
      metadata = tx.objectStore('metadata');
    const usage = metadata.get('bytes');
    const added = segments.reduce(
      (sum, segment) => sum + segment.bytes.byteLength,
      0,
    );
    const removed = acknowledged.reduce((sum, row) => sum + row.size, 0);
    usage.onsuccess = () => {
      const total = usage.result;
      if (
        !Number.isSafeInteger(total) ||
        total < removed ||
        total + added - removed > LIMIT
      ) {
        tx.abort();
        return;
      }
      for (const row of acknowledged) store.delete(row.id);
      for (const segment of segments)
        store.add({
          id: packageId(segment),
          size: segment.bytes.byteLength,
          segment,
        } satisfies Pending);
      metadata.put(total + added - removed, 'bytes');
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () =>
      reject(
        new Error(
          'Local recording backup is full or unavailable. Pending packages are preserved.',
        ),
      );
  });
}

async function loadPending(id: string): Promise<Pending> {
  const db = await database();
  return await new Promise<Pending>((resolve, reject) => {
    const request = db
      .transaction('packages', 'readonly')
      .objectStore('packages')
      .get(id);
    request.onsuccess = () =>
      request.result
        ? resolve(request.result)
        : reject(new Error('Pending recording package is missing'));
    request.onerror = () => reject(request.error);
  });
}
export async function pendingPackageSummary(): Promise<{
  count: number;
  bytes: number;
}> {
  const db = await database();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(['packages', 'metadata'], 'readonly');
    const count = tx.objectStore('packages').count();
    const bytes = tx.objectStore('metadata').get('bytes');
    tx.oncomplete = () =>
      resolve({ count: count.result, bytes: bytes.result || 0 });
    tx.onabort = tx.onerror = () =>
      reject(new Error('Could not read recording backup usage'));
  });
}

function packageId(s: NativeSegment) {
  return `${s.sessionId}:${s.participantId}:${s.kind}:${s.epoch || 'legacy'}:${s.sequence}`;
}
function remove(segment: NativeSegment) {
  return new Promise<void>((resolve, reject) => {
    // Each transfer queues this once, after its durable host ACK. The next
    // staging transaction can delete these backups without another disk commit.
    removals.push({
      id: packageId(segment),
      size: segment.bytes.byteLength,
      resolve,
      reject,
    });
    if (!removalTimer)
      removalTimer = setTimeout(() => {
        const batch = takeRemovals();
        void commitBackups([], batch).then(
          () => batch.forEach((row) => row.resolve()),
          (error) => batch.forEach((row) => row.reject(error)),
        );
      }, 1000);
  });
}
export function encodePackage(segment: NativeSegment) {
  const { bytes, ...metadata } = segment;
  const header = new TextEncoder().encode(JSON.stringify(metadata));
  const packet = new Uint8Array(4 + header.length + bytes.byteLength);
  new DataView(packet.buffer).setUint32(0, header.length);
  packet.set(header, 4);
  packet.set(new Uint8Array(bytes), 4 + header.length);
  return packet;
}
/** Stop-and-wait, durable host ACKs and bounded persistent guest backlog. */
export class GuestUpload {
  private socket?: RTCDataChannel;
  private closed = false;
  private failure?: Error;
  private pending = 0;
  private hotPackages = new Map<string, NativeSegment>();
  private hotBytes = 0;
  private busy = false;
  private courtesyDelay = 2;
  setCallPressure(rttMs: number) {
    this.courtesyDelay = rttMs > 500 ? 20 : rttMs > 250 ? 8 : 2;
  }
  private controlWork: Promise<void> = Promise.resolve();
  private transfers: Promise<void> = Promise.resolve();
  private cleanupWork: Promise<void> = Promise.resolve();
  private controlTimer: ReturnType<typeof setInterval>;
  constructor(
    private connection: { open(): Promise<RTCDataChannel> },
    private token: string,
    private report: (pending: number) => void = () => {},
    private recordingUpdate: (state: RecordingState) => void = () => {},
    private onFailure: (error: Error) => void = () => {},
  ) {
    this.controlTimer = setInterval(() => {
      if (this.closed || this.busy || this.pending > 0) return;
      this.busy = true;
      this.controlWork = this.retry((socket) =>
        this.exchange(
          socket,
          () => socket.send(JSON.stringify({ type: 'status' })),
          'status',
        ),
      )
        .catch(() => {
          this.socket?.close();
          this.socket = undefined;
        })
        .finally(() => {
          this.busy = false;
        });
    }, 1000);
  }
  private async connect() {
    if (this.closed) throw new Error('Recording upload closed');
    if (this.socket?.readyState === 'open') return this.socket;
    const socket = await this.connection.open();
    if (this.closed) throw new Error('Recording upload closed');
    this.socket = socket;
    await this.exchange(
      socket,
      () => socket.send(JSON.stringify({ type: 'auth', token: this.token })),
      'ready',
    );
    return socket;
  }
  private exchange(
    socket: RTCDataChannel,
    send: () => void | Promise<void>,
    expected: string,
    segment?: NativeSegment,
  ) {
    return new Promise<void>((resolve, reject) => {
      const clean = () => {
        clearTimeout(timer);
        socket.removeEventListener('message', message);
        socket.removeEventListener('close', failed);
        socket.removeEventListener('error', failed);
      };
      const failed = () => {
        clean();
        socket.close();
        reject(new Error('Recording transport disconnected'));
      };
      const timer = setTimeout(failed, segment ? 60_000 : 10_000);
      const message = (event: MessageEvent) => {
        try {
          const value = JSON.parse(String(event.data));
          if (
            value.recording &&
            typeof value.recording.active === 'boolean' &&
            typeof value.recording.takeId === 'string'
          )
            this.recordingUpdate(value.recording);
          if (expected === 'ack' && value.type === 'package-ready') return;
          if (value.type === 'error') {
            clean();
            reject(new Error(`Upload rejected: ${value.message}`));
            return;
          }
          if (
            value.type !== expected ||
            (segment &&
              (value.sequence !== segment.sequence ||
                value.kind !== segment.kind ||
                value.epoch !== segment.epoch))
          )
            throw new Error('Invalid recording acknowledgment');
          clean();
          resolve();
        } catch (error) {
          clean();
          socket.close();
          reject(error);
        }
      };
      socket.addEventListener('message', message);
      socket.addEventListener('close', failed);
      socket.addEventListener('error', failed);
      const dispatch = () => {
        try {
          void Promise.resolve(send()).catch(failed);
        } catch {
          failed();
        }
      };
      dispatch();
    });
  }
  private async retry(action: (socket: RTCDataChannel) => Promise<void>) {
    const deadline = Date.now() + 55_000;
    while (!this.closed) {
      try {
        await action(await this.connect());
        return;
      } catch (error) {
        this.socket?.close();
        this.socket = undefined;
        if (
          Date.now() >= deadline ||
          String(error).includes('Upload rejected:')
        )
          throw error;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    throw new Error('Recording upload closed; pending packages are preserved');
  }
  private capacity(socket: RTCDataChannel) {
    return new Promise<void>((resolve, reject) => {
      const clean = () => {
        clearTimeout(timer);
        socket.removeEventListener('bufferedamountlow', ready);
        socket.removeEventListener('close', failed);
        socket.removeEventListener('error', failed);
      };
      const ready = () => {
        clean();
        resolve();
      };
      const failed = () => {
        clean();
        reject(new Error('Recording connection interrupted; backups retained'));
      };
      const timer = setTimeout(failed, 10000);
      socket.bufferedAmountLowThreshold = 64 * 1024;
      socket.addEventListener('bufferedamountlow', ready, { once: true });
      socket.addEventListener('close', failed, { once: true });
      socket.addEventListener('error', failed, { once: true });
      if (socket.readyState !== 'open') failed();
      else if (socket.bufferedAmount <= socket.bufferedAmountLowThreshold)
        ready();
    });
  }
  write(segment: NativeSegment) {
    this.report(++this.pending);
    const id = packageId(segment);
    this.hotPackages.set(id, segment);
    this.hotBytes += segment.bytes.byteLength;
    while (this.hotBytes > 4 * 1024 * 1024 && this.hotPackages.size) {
      const first = this.hotPackages.entries().next().value!;
      this.hotPackages.delete(first[0]);
      this.hotBytes -= first[1].bytes.byteLength;
    }
    const staged = stage(segment);
    const transfer = this.transfers.then(async () => {
      await staged;
      if (this.failure) throw this.failure;
      await this.controlWork;
      this.busy = true;
      try {
        const saved =
          this.hotPackages.get(id) || (await loadPending(id)).segment;
        const packet = encodePackage(saved);
        await this.retry(async (socket) => {
          await this.exchange(
            socket,
            async () => {
              // Reliable ordered DataChannel delivery guarantees preparation precedes its pieces;
              // do not add a separate network roundtrip before every package.
              socket.send(
                JSON.stringify({ type: 'package', bytes: packet.length }),
              );
              const deadline = Date.now() + 55_000;
              for (
                let offset = 0;
                offset < packet.length;
                offset += RECORDING_CHUNK_SIZE
              ) {
                if (socket.bufferedAmount > 256 * 1024) {
                  if (
                    this.closed ||
                    socket.readyState !== 'open' ||
                    Date.now() > deadline
                  )
                    throw new Error(
                      'Recording transfer interrupted; backup retained',
                    );
                  await this.capacity(socket);
                }
                if (this.closed || socket.readyState !== 'open')
                  throw new Error('Recording transport disconnected');
                socket.send(
                  packet.subarray(offset, offset + RECORDING_CHUNK_SIZE),
                );
                if (
                  this.courtesyDelay > 2 &&
                  document.visibilityState !== 'hidden'
                )
                  await new Promise((resolve) =>
                    setTimeout(resolve, this.courtesyDelay),
                  );
              }
            },
            'ack',
            saved,
          );
        });
        // Host ACK is already durable. Cleanup may run behind the next upload;
        // a crash here merely retains an extra local backup, never loses data.
        this.cleanupWork = Promise.all([this.cleanupWork, remove(saved)])
          .then(() => {})
          .catch((error) => {
            if (this.failure) return;
            this.failure =
              error instanceof Error
                ? error
                : new Error('Could not clean acknowledged backups');
            this.onFailure(this.failure);
          });
        this.report(--this.pending);
      } finally {
        const hot = this.hotPackages.get(id);
        if (hot) {
          this.hotPackages.delete(id);
          this.hotBytes -= hot.bytes.byteLength;
        }
        this.busy = false;
      }
    });
    this.transfers = transfer.catch((error) => {
      if (this.failure) return;
      this.failure =
        error instanceof Error ? error : new Error('Recording upload failed');
      this.onFailure(this.failure);
    });
    // Capture waits for durable staging, not network delivery. Queued transfers
    // keep a bounded 4 MiB hot cache, falling back to IndexedDB for older payloads.
    return staged;
  }
  async flush() {
    await this.transfers;
    await this.cleanupWork;
    await this.controlWork;
    if (this.failure) throw this.failure;
    if (this.pending)
      throw new Error('Recording packages are still pending; backups retained');
  }
  async finish(takeId: string) {
    clearInterval(this.controlTimer);
    await this.flush();
    this.busy = true;
    try {
      await this.retry((socket) =>
        this.exchange(
          socket,
          () => socket.send(JSON.stringify({ type: 'done', takeId })),
          'done',
        ),
      );
    } finally {
      this.busy = false;
    }
  }

  close() {
    clearInterval(this.controlTimer);
    this.closed = true;
    this.hotPackages.clear();
    this.hotBytes = 0;
    if (this.busy || this.pending) this.socket?.close();
    this.socket = undefined;
  }
}
export async function downloadPendingPackages() {
  const db = await database();
  const rows = await new Promise<Pending[]>((resolve, reject) => {
    const tx = db.transaction('packages', 'readonly'),
      request = tx.objectStore('packages').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (!rows.length) return false;
  const parts: BlobPart[] = [new TextEncoder().encode('OpenStudioPending1\n')];
  for (const row of rows) {
    const packet = encodePackage(row.segment),
      length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, packet.length);
    parts.push(length, packet);
  }
  const url = URL.createObjectURL(
    new Blob(parts, { type: 'application/octet-stream' }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'open-studio-pending.ospack';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
