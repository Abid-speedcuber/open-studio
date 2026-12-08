import { it, expect } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { crc32, writeZip } from '../packages/recording/src/zip';
const exec = promisify(execFile);
it('produces standard CRC-checked ZIP64 archives when the entry count exceeds ZIP32', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-zip-'));
  try {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    await writeZip(
      (async function* () {
        for (let i = 0; i < 65536; i++)
          yield {
            name: `packages/${String(i).padStart(12, '0')}.ospacket`,
            bytes: new Uint8Array([i % 256]),
          };
      })(),
      (part) => {
        parts.push(part);
      },
    );
    const path = join(root, 'backup.zip');
    await writeFile(path, Buffer.concat(parts));
    const { stdout } = await exec(
      process.platform === 'win32' ? 'python' : 'python3',
      [
        '-c',
        'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert len(z.infolist())==65536; assert z.testzip() is None; print("valid")',
        path,
      ],
    );
    expect(stdout.trim()).toBe('valid');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
