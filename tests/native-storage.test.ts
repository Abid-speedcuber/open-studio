import { describe, it, expect, afterEach } from 'vitest';
import {
  mkdtemp,
  readFile,
  writeFile,
  rm,
  symlink,
  rename,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  RecordingStore,
  MAX_SEGMENT_BYTES,
  MAX_PENDING_BYTES,
  type Segment,
} from '../native/storage/store';
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
async function fixture(quota = 1024 ** 3, participantQuota = quota) {
  const root = await mkdtemp(join(tmpdir(), 'studio-storage-'));
  roots.push(root);
  const store = new RecordingStore(root, quota, participantQuota),
    participantId = randomUUID();
  const session = await store.begin('Test take', [
    { id: participantId, name: '../Guest' },
  ]);
  const segment: Segment = {
    sessionId: session.id,
    participantId,
    kind: 'audio',
    sequence: 0,
    startMs: 0,
    endMs: 5000,
    mime: 'audio/webm;codecs=opus',
    bytes: new Uint8Array([1, 2, 3, 4]).buffer,
  };
  return { root, store, participantId, session, segment };
}
describe('native persistence boundary', () => {
  it('acknowledges only after file and integrity journal exist', async () => {
    const { root, store, session, segment } = await fixture();
    const ack = await store.write(segment);
    expect(await readFile(join(root, session.id, ack.file))).toEqual(
      Buffer.from([1, 2, 3, 4]),
    );
    const journal = JSON.parse(
      (await readFile(join(root, session.id, 'segments.jsonl'), 'utf8')).trim(),
    );
    expect(journal.sha256).toBe(ack.sha256);
    expect(journal.startMs).toBe(0);
    expect(ack.bytes).toBe(4);
    expect(store.pending).toBe(0);
    expect((await store.finish()).state).toBe('saved');
    expect((await store.recover())[0]).toMatchObject({
      validSegments: 1,
      bytes: 4,
      state: 'saved',
    });
  });
  it('retains interrupted session segments across a fresh store', async () => {
    const { root, store, segment } = await fixture();
    await store.write(segment);
    const recovered = await new RecordingStore(root).recover();
    expect(recovered[0]).toMatchObject({
      state: 'interrupted',
      segments: 1,
      validSegments: 1,
    });
  });
  it('rejects unknown participants, duplicate sequences and path traversal', async () => {
    const { store, segment } = await fixture();
    await expect(
      store.write({ ...segment, participantId: '../../outside' }),
    ).rejects.toThrow('Unauthorized');
    await store.write(segment);
    await expect(store.write(segment)).rejects.toThrow('duplicate');
    await expect(
      store.write({
        ...segment,
        kind: '../../outside' as 'audio',
        sequence: 1,
      }),
    ).rejects.toThrow();
  });
  it('enforces both single segment and pending byte limits', async () => {
    const { store, segment } = await fixture();
    await expect(
      store.write({
        ...segment,
        bytes: new ArrayBuffer(MAX_SEGMENT_BYTES + 1),
      }),
    ).rejects.toThrow('limit');
    const writes = [];
    for (let i = 0; i < MAX_PENDING_BYTES / MAX_SEGMENT_BYTES; i++)
      writes.push(
        store.write({
          ...segment,
          sequence: i,
          bytes: new ArrayBuffer(MAX_SEGMENT_BYTES),
        }),
      );
    await expect(store.write(segment)).rejects.toThrow('queue full');
    await Promise.all(writes);
    expect(store.pending).toBe(0);
  });
  it('does not acknowledge disk quota failure as saved', async () => {
    const { root, store, segment } = await fixture(3, 6);
    await expect(store.write(segment)).rejects.toThrow('quota');
    expect((await store.finish()).state).toBe('error');
    expect((await new RecordingStore(root).recover())[0].state).toBe('error');
  });
  it('reports write destination loss without silent success', async () => {
    const { root, store, session, segment } = await fixture();
    await rename(join(root, session.id), join(root, 'removed'));
    await expect(store.write(segment)).rejects.toThrow();
    expect(store.pending).toBe(0);
  });
  it('detects corrupted files and uncommitted leftovers', async () => {
    const { root, store, session, segment } = await fixture();
    const ack = await store.write(segment);
    await store.finish();
    await writeFile(
      join(root, session.id, ack.file),
      Buffer.from([9, 9, 9, 9]),
    );
    await writeFile(join(root, session.id, 'orphan.part'), 'partial');
    const recovery = (await new RecordingStore(root).recover())[0];
    expect(recovery.state).toBe('needs review');
    expect(recovery.validSegments).toBe(0);
    expect(recovery.problems.some((p) => p.includes('corrupt'))).toBe(true);
    expect(recovery.problems.some((p) => p.includes('Uncommitted'))).toBe(true);
  });
  it('refuses malicious journal paths and symlink segments', async () => {
    const { root, store, session, segment } = await fixture();
    const ack = await store.write(segment);
    await store.finish();
    await rm(join(root, session.id, ack.file));
    // marjuk06 start
    let symlinkCreated = false;
    try {
      const target = process.platform === 'win32' ? root : '/etc/passwd';
      const type = process.platform === 'win32' ? 'junction' : 'file';
      await symlink(target, join(root, session.id, ack.file), type);
      symlinkCreated = true;
    } catch (error) {
      if (
        process.platform !== 'win32' ||
        (error as NodeJS.ErrnoException).code !== 'EPERM'
      ) {
        throw error;
      }
    }
    if (symlinkCreated) {
      expect((await store.recover())[0].validSegments).toBe(0);
    }
    // marjuk06end
    await writeFile(
      join(root, session.id, 'segments.jsonl'),
      JSON.stringify({
        file: '../../outside',
        bytes: 4,
        sha256: 'a'.repeat(64),
      }) + '\n',
    );
    expect((await store.recover())[0].problems).toContain(
      'Journal could not be fully verified',
    );
  });
  it('keeps capture failures visible in recovered metadata', async () => {
    const { root, store, segment } = await fixture();
    await store.write(segment);
    await store.fail('Encoder interruption; current interval incomplete');
    expect((await store.finish()).state).toBe('error');
    expect((await new RecordingStore(root).recover())[0].validSegments).toBe(1);
  });
});

it('registers a late consenting source durably without replacing the current take', async () => {
  const { root, store, session, segment } = await fixture();
  await store.write(segment);
  const late = { id: randomUUID(), name: 'Late source' };
  await store.addParticipant(late);
  await store.write({
    ...segment,
    participantId: late.id,
    container: 'webm-stream',
  });
  const manifest = JSON.parse(
    await readFile(join(root, session.id, 'session.json'), 'utf8'),
  );
  expect(manifest.participants).toContainEqual(late);
  expect((await store.finish()).segments).toBe(2);
  expect((await store.recover())[0].validSegments).toBe(2);
});

it('records a stop cause and marks a disconnected take incomplete without deleting committed media', async () => {
  const { store, session, segment } = await fixture();
  const ack = await store.write(segment);
  const result = await store.finish({
    stopReason: 'Host disconnected',
    interrupted: true,
  });
  expect(result.state).toBe('error');
  expect(result.stopReason).toBe('Host disconnected');
  const manifest = JSON.parse(
    await readFile(join(session.directory, 'session.json'), 'utf8'),
  );
  expect(manifest.error).toBe('Host disconnected');
  expect(await readFile(join(session.directory, ack.file))).toEqual(
    Buffer.from([1, 2, 3, 4]),
  );
});

it('isolates an exhausted participant budget so other tracks keep saving in the same take', async () => {
  const { store, segment } = await fixture(100, 4);
  const hostId = randomUUID();
  await store.addParticipant({ id: hostId, name: 'Host' });
  await store.write(segment);
  await expect(store.write({ ...segment, sequence: 1 })).rejects.toThrow(
    'Participant recording storage quota',
  );
  await expect(
    store.write({ ...segment, participantId: hostId }),
  ).resolves.toMatchObject({ segments: 2 });
  expect(await store.finish()).toMatchObject({
    state: 'saved',
    bytes: 8,
    segments: 2,
  });
});
