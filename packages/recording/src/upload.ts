import type { RecordingState } from '../../protocol/src/index';
import type { NativeSegment } from '../../platform/src/index';
const LIMIT = 128 * 1024 * 1024;
type Pending = { id: string; size: number; segment: NativeSegment };
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('open-studio-pending-recordings', 2);
    request.onupgradeneeded = () => {
      const store = request.result.objectStoreNames.contains('packages')
        ? request.transaction!.objectStore('packages')
        : request.result.createObjectStore('packages', { keyPath: 'id' });
      if (!store.indexNames.contains('size')) store.createIndex('size', 'size');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error('Local recording backup storage is unavailable'));
  });
}
async function stage(segment: NativeSegment) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('packages', 'readwrite', {
          durability: 'strict',
        }),
        store = tx.objectStore('packages');
      let total = 0;
      const cursor = store.index('size').openKeyCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (row) {
          total += Number(row.key);
          row.continue();
        } else if (total + segment.bytes.byteLength > LIMIT) tx.abort();
        else
          store.put({
            id: packageId(segment),
            size: segment.bytes.byteLength,
            segment,
          } satisfies Pending);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () =>
        reject(
          new Error(
            'Local recording backup is full or unavailable. Pending packages are preserved.',
          ),
        );
    });
  } finally {
    db.close();
  }
}

async function loadPending(id: string): Promise<Pending> {
  const db = await database();
  try {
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
  } finally {
    db.close();
  }
}
export async function pendingPackageSummary(): Promise<{
  count: number;
  bytes: number;
}> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('packages', 'readonly');
      const cursor = tx.objectStore('packages').index('size').openKeyCursor();
      let count = 0,
        bytes = 0;
      cursor.onsuccess = () => {
        if (cursor.result) {
          count++;
          bytes += Number(cursor.result.key);
          cursor.result.continue();
        } else resolve({ count, bytes });
      };
      cursor.onerror = () => reject(cursor.error);
    });
  } finally {
    db.close();
  }
}

function packageId(s: NativeSegment) {
  return `${s.sessionId}:${s.participantId}:${s.kind}:${s.sequence}`;
}
async function remove(segment: NativeSegment) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('packages', 'readwrite');
      tx.objectStore('packages').delete(packageId(segment));
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () =>
        reject(new Error('Could not acknowledge local backup'));
    });
  } finally {
    db.close();
  }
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
  private socket?: WebSocket;
  private closed = false;
  private failure?: Error;
  private pending = 0;
  private busy = false;
  private courtesyDelay = 2;
  setCallPressure(rttMs: number) {
    this.courtesyDelay = rttMs > 500 ? 20 : rttMs > 250 ? 8 : 2;
  }
  private controlWork: Promise<void> = Promise.resolve();
  private transfers: Promise<void> = Promise.resolve();
  private controlTimer: ReturnType<typeof setInterval>;
  constructor(
    private origin: string,
    private roomId: string,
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
    if (this.socket?.readyState === WebSocket.OPEN) return this.socket;
    const endpoint = new URL(`/rooms/${this.roomId}/media`, this.origin);
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(endpoint);
    this.socket = socket;
    await this.exchange(
      socket,
      () => socket.send(JSON.stringify({ token: this.token })),
      'ready',
      true,
    );
    return socket;
  }
  private exchange(
    socket: WebSocket,
    send: () => void | Promise<void>,
    expected: string,
    opening = false,
    segment?: NativeSegment,
  ) {
    return new Promise<void>((resolve, reject) => {
      const clean = () => {
        clearTimeout(timer);
        socket.removeEventListener('message', message);
        socket.removeEventListener('close', failed);
        socket.removeEventListener('error', failed);
        socket.removeEventListener('open', dispatch);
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
                value.kind !== segment.kind))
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
      if (opening) socket.addEventListener('open', dispatch, { once: true });
      else dispatch();
    });
  }
  private async retry(action: (socket: WebSocket) => Promise<void>) {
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
  write(segment: NativeSegment) {
    this.report(++this.pending);
    const id = packageId(segment);
    const staged = stage(segment);
    const transfer = this.transfers.then(async () => {
      await staged;
      if (this.failure) throw this.failure;
      await this.controlWork;
      this.busy = true;
      try {
        const { segment: saved } = await loadPending(id);
        const packet = encodePackage(saved);
        await this.retry(async (socket) => {
          await this.exchange(
            socket,
            async () => {
              // WebSocket ordering guarantees preparation precedes its pieces;
              // do not add a separate network roundtrip before every package.
              socket.send(
                JSON.stringify({ type: 'package', bytes: packet.length }),
              );
              const deadline = Date.now() + 55_000;
              for (let offset = 0; offset < packet.length; offset += 16384) {
                while (socket.bufferedAmount > 16384) {
                  if (
                    this.closed ||
                    socket.readyState !== WebSocket.OPEN ||
                    Date.now() > deadline
                  )
                    throw new Error(
                      'Recording transfer interrupted; backup retained',
                    );
                  await new Promise((resolve) => setTimeout(resolve, 10));
                }
                if (this.closed || socket.readyState !== WebSocket.OPEN)
                  throw new Error('Recording transport disconnected');
                socket.send(packet.subarray(offset, offset + 16384));
                await new Promise((resolve) =>
                  setTimeout(resolve, this.courtesyDelay),
                );
              }
            },
            'ack',
            false,
            saved,
          );
        });
        await remove(saved);
        this.report(--this.pending);
      } finally {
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
    // retain keys only and read one payload from IndexedDB when ready to send.
    return staged;
  }
  async finish(takeId: string) {
    clearInterval(this.controlTimer);
    await this.transfers;
    await this.controlWork;
    if (this.failure) throw this.failure;
    if (this.pending)
      throw new Error('Recording packages are still pending; backups retained');
    this.busy = true;
    await this.retry((socket) =>
      this.exchange(
        socket,
        () => socket.send(JSON.stringify({ type: 'done', takeId })),
        'done',
      ),
    );
  }
  close() {
    clearInterval(this.controlTimer);
    this.closed = true;
    this.socket?.close();
  }
}
export async function downloadPendingPackages() {
  const db = await database();
  const rows = await new Promise<Pending[]>((resolve, reject) => {
    const tx = db.transaction('packages', 'readonly'),
      request = tx.objectStore('packages').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).finally(() => db.close());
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
