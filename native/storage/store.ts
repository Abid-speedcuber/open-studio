import {
  open,
  mkdir,
  realpath,
  rename,
  statfs,
  opendir,
  lstat,
} from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
export const MAX_SEGMENT_BYTES = 8 * 1024 * 1024;
export const MAX_PENDING_BYTES = 32 * 1024 * 1024;
const RESERVE_BYTES = 256 * 1024 * 1024;
const id = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v);
const text = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;
export type CaptureParticipant = { id: string; name: string };
export type Segment = {
  sessionId: string;
  participantId: string;
  kind: 'audio' | 'video';
  sequence: number;
  container?: 'webm-stream';
  epoch?: string;
  startMs: number;
  endMs: number;
  mime: string;
  bytes: ArrayBuffer;
};
type Manifest = {
  version: 1;
  id: string;
  title: string;
  createdAt: string;
  state: 'recording' | 'saved' | 'error';
  bytes: number;
  segments: number;
  participants: CaptureParticipant[];
  error?: string;
  directorySync: boolean;
  stopReason?: string;
  trackIssues?: string[];
};
export type Recovery = {
  id: string;
  title: string;
  state: string;
  bytes: number;
  segments: number;
  validSegments: number;
  problems: string[];
};
async function syncDirectory(path: string) {
  let directory;
  try {
    directory = await open(path, 'r');
    await directory.sync();
    return true;
  } catch (e) {
    if (
      ['EPERM', 'EINVAL', 'ENOTSUP', 'EISDIR'].includes(
        (e as NodeJS.ErrnoException).code || '',
      )
    )
      return false;
    throw e;
  } finally {
    await directory?.close();
  }
}
async function atomicJson(directory: string, name: string, value: unknown) {
  const tmp = join(directory, `${randomUUID()}.tmp`);
  const file = await open(tmp, 'wx', 0o600);
  try {
    await file.writeFile(JSON.stringify(value, null, 2));
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(tmp, join(directory, name));
  return syncDirectory(directory);
}
async function readSmallJson(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if ((await file.stat()).size > 64 * 1024)
      throw new Error('Metadata too large');
    return JSON.parse(await file.readFile('utf8')) as unknown;
  } finally {
    await file.close();
  }
}
/** Native-only destination authorization. No filesystem paths are accepted by writeSegment. */
export class RecordingStore {
  readonly root: string;
  private current?: {
    manifest: Manifest;
    directory: string;
    sequences: Map<string, number>;
    participantBytes: Map<string, number>;
  };
  private pendingBytes = 0;
  private creating = false;
  private chain: Promise<unknown> = Promise.resolve();
  constructor(
    root: string,
    private quotaBytes = Infinity,
    private participantQuotaBytes = Infinity,
  ) {
    this.root = root;
  }
  get active() {
    return !!this.current;
  }
  get pending() {
    return this.pendingBytes;
  }
  async space() {
    const s = await statfs(this.root, { bigint: true });
    return {
      availableBytes: Number(s.bavail * s.bsize),
      reserveBytes: RESERVE_BYTES,
    };
  }
  async begin(title: string, participants: CaptureParticipant[]) {
    if (this.current || this.creating)
      throw new Error('Finish the previous take first');
    this.creating = true;
    try {
      if (
        !text(title, 120) ||
        !Array.isArray(participants) ||
        participants.length < 1 ||
        participants.length > 4 ||
        participants.some((p) => !id(p.id) || !text(p.name, 60)) ||
        new Set(participants.map((p) => p.id)).size !== participants.length
      )
        throw new Error('Invalid recording participants');
      const root = await realpath(this.root);
      if (
        (await this.space()).availableBytes <
        RESERVE_BYTES + MAX_SEGMENT_BYTES
      )
        throw new Error('Insufficient disk space');
      const sessionId = randomUUID(),
        directory = join(root, sessionId);
      await mkdir(directory, { mode: 0o700 });
      const manifest: Manifest = {
        version: 1,
        id: sessionId,
        title,
        createdAt: new Date().toISOString(),
        state: 'recording',
        bytes: 0,
        segments: 0,
        participants,
        directorySync: false,
      };
      manifest.directorySync = await atomicJson(
        directory,
        'session.json',
        manifest,
      );
      await syncDirectory(root);
      this.current = {
        manifest,
        directory,
        sequences: new Map(),
        participantBytes: new Map(),
      };
      return { id: sessionId, directory, space: await this.space() };
    } finally {
      this.creating = false;
    }
  }
  async addParticipant(participant: CaptureParticipant) {
    await this.chain;
    const current = this.current;
    if (
      !current ||
      current.manifest.state !== 'recording' ||
      !id(participant.id) ||
      !text(participant.name, 60)
    )
      throw new Error('No authorized active take');
    if (current.manifest.participants.some((p) => p.id === participant.id))
      return;
    if (current.manifest.participants.length >= 32)
      throw new Error('Take participant limit reached');
    current.manifest.participants.push(participant);
    await atomicJson(current.directory, 'session.json', current.manifest);
  }
  write(segment: Segment): Promise<{
    bytes: number;
    segments: number;
    sha256: string;
    file: string;
    directorySync: boolean;
  }> {
    if (
      !segment ||
      !(segment.bytes instanceof ArrayBuffer) ||
      segment.bytes.byteLength === 0 ||
      segment.bytes.byteLength > MAX_SEGMENT_BYTES
    )
      return Promise.reject(new Error('Segment exceeds recording byte limit'));
    const bytes = segment.bytes.byteLength;
    if (this.pendingBytes + bytes > MAX_PENDING_BYTES)
      return Promise.reject(
        new Error('Native recording queue full; capture must stop'),
      );
    this.pendingBytes += bytes;
    const task = this.chain.then(() => this.persist(segment));
    this.chain = task.catch(() => {});
    return task.finally(() => {
      this.pendingBytes -= bytes;
    });
  }
  private async persist(s: Segment) {
    const current = this.current;
    if (
      !current ||
      current.manifest.state !== 'recording' ||
      s.sessionId !== current.manifest.id ||
      !current.manifest.participants.some((p) => p.id === s.participantId)
    )
      throw new Error('Unauthorized recording session or participant');
    const key = `${s.participantId}_${s.kind}${s.epoch ? '_' + s.epoch : ''}`;
    if (
      (s.container !== undefined && s.container !== 'webm-stream') ||
      (s.epoch !== undefined && !id(s.epoch)) ||
      !['audio', 'video'].includes(s.kind) ||
      !Number.isSafeInteger(s.sequence) ||
      s.sequence !== (current.sequences.get(key) || 0) ||
      !Number.isFinite(s.startMs) ||
      !Number.isFinite(s.endMs) ||
      s.startMs < 0 ||
      s.endMs < s.startMs ||
      s.endMs - s.startMs > 60_000 ||
      ![
        'audio/webm;codecs=opus',
        'audio/webm',
        'video/webm;codecs=vp8',
        'video/webm;codecs=vp9',
        'video/webm',
      ].includes(s.mime) ||
      !s.mime.startsWith(s.kind + '/')
    )
      throw new Error('Invalid or duplicate recording segment');
    const { manifest, directory } = current;
    // A participant's budget is a track failure, not a failure of the host take.
    if (
      (current.participantBytes.get(s.participantId) || 0) +
        s.bytes.byteLength >
      this.participantQuotaBytes
    )
      throw new Error('Participant recording storage quota reached');
    try {
      if (manifest.bytes + s.bytes.byteLength > this.quotaBytes)
        throw new Error('Configured recording storage quota reached');
      if (
        (await this.space()).availableBytes <
        RESERVE_BYTES + s.bytes.byteLength
      )
        throw new Error('Recording disk reserve reached');
      const file = `${key}_${String(s.sequence).padStart(8, '0')}.webm`;
      const tmp = join(directory, `${file}.${randomUUID()}.part`);
      const out = await open(tmp, 'wx', 0o600);
      try {
        await out.writeFile(new Uint8Array(s.bytes));
        await out.sync();
      } finally {
        await out.close();
      }
      // Collision prevention: sequence maps and private session directories disallow replacement.
      try {
        await lstat(join(directory, file));
        throw new Error('Segment filename collision');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
      await rename(tmp, join(directory, file));
      const directorySync = await syncDirectory(directory);
      const sha256 = createHash('sha256')
        .update(new Uint8Array(s.bytes))
        .digest('hex');
      const entry = {
        version: 1,
        file,
        participantId: s.participantId,
        kind: s.kind,
        sequence: s.sequence,
        startMs: s.startMs,
        endMs: s.endMs,
        mime: s.mime,
        ...(s.container ? { container: s.container } : {}),
        ...(s.epoch ? { epoch: s.epoch } : {}),
        bytes: s.bytes.byteLength,
        sha256,
      };
      const journal = await open(
        join(directory, 'segments.jsonl'),
        constants.O_WRONLY |
          constants.O_APPEND |
          constants.O_CREAT |
          constants.O_NOFOLLOW,
        0o600,
      );
      try {
        await journal.writeFile(JSON.stringify(entry) + '\n');
        await journal.sync();
      } finally {
        await journal.close();
      }
      await syncDirectory(directory);
      manifest.bytes += s.bytes.byteLength;
      manifest.segments++;
      manifest.directorySync = directorySync;
      current.sequences.set(key, s.sequence + 1);
      current.participantBytes.set(
        s.participantId,
        (current.participantBytes.get(s.participantId) || 0) +
          s.bytes.byteLength,
      );
      return {
        bytes: manifest.bytes,
        segments: manifest.segments,
        sha256,
        file,
        directorySync,
      };
    } catch (e) {
      manifest.state = 'error';
      manifest.error = e instanceof Error ? e.message : 'Storage failure';
      await atomicJson(directory, 'session.json', manifest).catch(() => {});
      throw e;
    }
  }
  async event(event: {
    type: 'pause' | 'resume' | 'marker';
    timeMs: number;
    label?: string;
  }) {
    if (
      !this.current ||
      !['pause', 'resume', 'marker'].includes(event.type) ||
      !Number.isFinite(event.timeMs) ||
      event.timeMs < 0 ||
      (event.label !== undefined &&
        (typeof event.label !== 'string' || event.label.length > 120))
    )
      throw new Error('Invalid recording event');
    const file = await open(
      join(this.current.directory, 'events.jsonl'),
      constants.O_WRONLY |
        constants.O_APPEND |
        constants.O_CREAT |
        constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await file.writeFile(JSON.stringify(event) + '\n');
      await file.sync();
    } finally {
      await file.close();
    }
  }
  noteTrackIssue(participantId: string, message: string) {
    const task = this.chain.then(async () => {
      const current = this.current;
      if (!current) return;
      current.manifest.trackIssues ||= [];
      const note = `${participantId}: ${message.slice(0, 160)}`;
      if (
        current.manifest.trackIssues.length < 200 &&
        !current.manifest.trackIssues.includes(note)
      )
        current.manifest.trackIssues.push(note);
      await atomicJson(current.directory, 'session.json', current.manifest);
    });
    this.chain = task.catch(() => {});
    return task;
  }
  async fail(message: string) {
    await this.chain;
    if (!this.current) throw new Error('No recording');
    this.current.manifest.state = 'error';
    this.current.manifest.error = message.slice(0, 200);
    await atomicJson(
      this.current.directory,
      'session.json',
      this.current.manifest,
    );
  }
  async finish(outcome?: { stopReason?: string; interrupted?: boolean }) {
    await this.chain;
    const current = this.current;
    if (!current) throw new Error('No recording to finalize');
    if (outcome?.stopReason)
      current.manifest.stopReason = outcome.stopReason.slice(0, 200);
    if (outcome?.interrupted && current.manifest.state !== 'error') {
      current.manifest.state = 'error';
      current.manifest.error = outcome.stopReason || 'Recording interrupted';
    }
    if (current.manifest.state === 'recording')
      current.manifest.state = 'saved';
    await atomicJson(current.directory, 'session.json', current.manifest);
    this.current = undefined;
    return { ...current.manifest };
  }
  async recover(): Promise<Recovery[]> {
    const result: Recovery[] = [];
    const directories = await opendir(this.root);
    let checked = 0;
    for await (const directory of directories) {
      if (!directory.isDirectory() || !id(directory.name)) continue;
      if (++checked > 500) break;
      const path = join(this.root, directory.name);
      try {
        const meta = (await readSmallJson(
          join(path, 'session.json'),
        )) as Manifest;
        if (
          meta.version !== 1 ||
          meta.id !== directory.name ||
          !text(meta.title, 120)
        )
          throw new Error('Invalid session manifest');
        const recovery: Recovery = {
          id: meta.id,
          title: meta.title,
          state: meta.state === 'recording' ? 'interrupted' : meta.state,
          bytes: 0,
          segments: 0,
          validSegments: 0,
          problems: [],
        };
        const known = new Set<string>();
        let carry = '';
        const accept = async (line: string) => {
          if (!line) return;
          if (known.size >= 200000)
            throw new Error('Journal review limit reached');
          const e = JSON.parse(line) as {
            file: string;
            bytes: number;
            sha256: string;
          };
          if (
            !/^[a-f0-9-]{36}_(audio|video)_(?:[a-f0-9-]{36}_)?\d{8}\.webm$/.test(
              e.file,
            ) ||
            !Number.isSafeInteger(e.bytes) ||
            e.bytes < 1 ||
            e.bytes > MAX_SEGMENT_BYTES ||
            !/^[a-f0-9]{64}$/.test(e.sha256) ||
            known.has(e.file)
          )
            throw new Error('Invalid or duplicate journal entry');
          known.add(e.file);
          recovery.segments++;
          recovery.bytes += e.bytes;
          try {
            const info = await lstat(join(path, e.file));
            if (
              !info.isFile() ||
              info.isSymbolicLink() ||
              info.size !== e.bytes
            )
              throw new Error('File size or type mismatch');
            const digest = createHash('sha256');
            const file = await open(
              join(path, e.file),
              constants.O_RDONLY | constants.O_NOFOLLOW,
            );
            try {
              for await (const chunk of file.createReadStream({
                autoClose: false,
                highWaterMark: 64 * 1024,
              }))
                digest.update(chunk);
            } finally {
              await file.close();
            }
            if (digest.digest('hex') !== e.sha256)
              throw new Error('Integrity mismatch');
            recovery.validSegments++;
          } catch {
            if (recovery.problems.length < 100)
              recovery.problems.push(`Missing or corrupt segment: ${e.file}`);
          }
        };
        try {
          const journal = await open(
            join(path, 'segments.jsonl'),
            constants.O_RDONLY | constants.O_NOFOLLOW,
          );
          try {
            for await (const chunk of journal.createReadStream({
              encoding: 'utf8',
              highWaterMark: 4096,
              autoClose: false,
            })) {
              carry += String(chunk);
              let newline;
              while ((newline = carry.indexOf('\n')) >= 0) {
                if (newline > 4096) throw new Error('Journal line too large');
                await accept(carry.slice(0, newline));
                carry = carry.slice(newline + 1);
              }
              if (carry.length > 4096)
                throw new Error('Journal line too large');
            }
            if (carry)
              recovery.problems.push('Incomplete trailing journal entry');
          } finally {
            await journal.close();
          }
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
            recovery.problems.push('Journal could not be fully verified');
        }
        const files = await opendir(path);
        for await (const file of files)
          if (
            (file.name.endsWith('.webm') && !known.has(file.name)) ||
            file.name.endsWith('.part')
          ) {
            if (recovery.problems.length < 100)
              recovery.problems.push(
                `Uncommitted media preserved: ${file.name}`,
              );
          }
        if (recovery.problems.length && recovery.state === 'saved')
          recovery.state = 'needs review';
        result.push(recovery);
      } catch {
        result.push({
          id: directory.name,
          title: 'Unreadable session',
          state: 'needs review',
          bytes: 0,
          segments: 0,
          validSegments: 0,
          problems: ['Manifest unavailable or invalid; files preserved'],
        });
      }
    }
    return result;
  }
}
