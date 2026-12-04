import { it, expect, afterEach } from 'vitest';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  peImports,
  auditWindowsDependencies,
} from '../scripts/windows-dependencies';
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
function pe(module: string) {
  const data = Buffer.alloc(1024);
  data.write('MZ');
  data.writeUInt32LE(128, 60);
  data.write('PE\0\0', 128);
  data.writeUInt16LE(1, 134);
  data.writeUInt16LE(240, 148);
  const opt = 152;
  data.writeUInt16LE(0x20b, opt);
  data.writeBigUInt64LE(0x140000000n, opt + 24);
  data.writeUInt32LE(512, opt + 60);
  data.writeUInt32LE(0x1000, opt + 112 + 8);
  data.writeUInt32LE(40, opt + 112 + 12);
  const section = opt + 240;
  data.writeUInt32LE(512, section + 8);
  data.writeUInt32LE(0x1000, section + 12);
  data.writeUInt32LE(512, section + 16);
  data.writeUInt32LE(512, section + 20);
  data.writeUInt32LE(0x1040, 512 + 12);
  data.write(module + '\0', 576);
  return data;
}
it('fails Windows packaging when a compiler runtime is neither bundled nor part of the OS', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-dll-'));
  roots.push(root);
  await writeFile(join(root, 'app.exe'), pe('VCRUNTIME140.dll'));
  expect(peImports(pe('VCRUNTIME140.dll'))).toEqual(['vcruntime140.dll']);
  await expect(auditWindowsDependencies(root)).rejects.toThrow(
    'requires vcruntime140.dll',
  );
  await mkdir(join(root, 'unrelated'));
  await writeFile(
    join(root, 'unrelated', 'vcruntime140.dll'),
    pe('KERNEL32.dll'),
  );
  await expect(auditWindowsDependencies(root)).rejects.toThrow(
    'requires vcruntime140.dll',
  );
  await writeFile(join(root, 'vcruntime140.dll'), pe('KERNEL32.dll'));
  expect((await auditWindowsDependencies(root)).missing).toEqual([]);
});
it('rejects malformed binaries rather than silently treating them as dependency-free', () => {
  expect(() => peImports(Buffer.alloc(1024))).toThrow('PE executable');
});
