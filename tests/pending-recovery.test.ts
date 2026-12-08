import { it, expect } from 'vitest';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { RecordingStore } from '../native/storage/store';
import { writeZip } from '../packages/recording/src/zip';
import { encodePackage } from '../packages/recording/src/upload';
const exec = promisify(execFile);

// marjuk06 start
async function findPythonCommand(): Promise<string> {
  const candidates =
    process.platform === 'win32'
      ? ['python', 'py', 'python3']
      : ['python3', 'python'];

  for (const candidate of candidates) {
    try {
      await exec(candidate, ['--version']);
      return candidate;
    } catch {
      // Try the next Python executable on PATH.
    }
  }

  throw new Error('Python 3 executable not found on PATH');
}
// marjuk06end
it.each(['ospack', 'zip'])(
  'recovers pending %s fragments without replacing originals and refuses conflicting retries',
  async (format) => {
    const root = await mkdtemp(join(tmpdir(), 'studio-pending-'));
    try {
      const store = new RecordingStore(root),
        participantId = randomUUID();
      const take = await store.begin('Pending recovery', [
        { id: participantId, name: 'Guest' },
      ]);
      const initial = {
        sessionId: take.id,
        participantId,
        kind: 'audio' as const,
        sequence: 0,
        startMs: 0,
        endMs: 1000,
        container: 'webm-stream' as const,
        mime: 'audio/webm;codecs=opus',
        bytes: new Uint8Array([1, 2]).buffer,
      };
      const ack = await store.write(initial);
      await store.fail('Disconnected');
      await store.finish();
      const bundle = join(root, 'pending.' + format);
      const saveBundle = async (bytes: number[]) => {
        const packet = encodePackage({
          ...initial,
          sequence: 1,
          startMs: 1000,
          endMs: 2000,
          bytes: new Uint8Array(bytes).buffer,
        });
        if (format === 'zip') {
          const pieces: Uint8Array<ArrayBuffer>[] = [];
          await writeZip(
            (async function* () {
              yield { name: 'packages/000000000000.ospacket', bytes: packet };
            })(),
            (bytes) => {
              pieces.push(bytes);
            },
          );
          await writeFile(bundle, Buffer.concat(pieces));
          return;
        }
        const length = Buffer.alloc(4);
        length.writeUInt32BE(packet.byteLength);
        await writeFile(
          bundle,
          Buffer.concat([Buffer.from('OpenStudioPending1\n'), length, packet]),
        );
      };
      await saveBundle([3, 4]);
      const args = [
        resolve('scripts/recover-pending.py'),
        bundle,
        '--recordings',
        root,
      ];
      // marjuk06 start
      const python = await findPythonCommand();
      expect((await exec(python, args)).stdout).toContain(
        'Recovered 1 packages',
      );
      expect((await exec(python, args)).stdout).toContain(
        'Recovered 0 packages',
      );
      // marjuk06end
      expect(await readFile(join(take.directory, ack.file))).toEqual(
        Buffer.from([1, 2]),
      );
      expect((await store.recover())[0]).toMatchObject({
        segments: 2,
        validSegments: 2,
        state: 'error',
      });
      await saveBundle([9, 9]);
      // marjuk06 start
      await expect(exec(python, args)).rejects.toThrow('refusing replacement');
      // marjuk06end
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
