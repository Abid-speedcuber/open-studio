import { readFile, readdir } from 'node:fs/promises';
import { join, basename, relative, dirname } from 'node:path';
// Windows 10+ OS components/API sets only. Compiler redistributables are deliberately not allowed here.
const system = new Set(
  'advapi32 authz avrt bcrypt bcryptprimitives cabinet cfgmgr32 comctl32 comdlg32 combase credui crypt32 cryptbase cryptnet cryptsp d3d9 d3d11 d3d12 dbgcore dbghelp dcomp dhcpcsvc dhcpcsvc6 dinput8 dnsapi dsound dwmapi dwrite dxgi fwpuclnt gdi32 glu32 hid imagehlp imm32 iphlpapi kernel32 kernelbase mpr mscms msimg32 msvcrt ncrypt netapi32 normaliz nsi ntdll ole32 oleacc oleaut32 opengl32 powrprof profapi propsys psapi rasapi32 rpcrt4 secur32 setupapi shell32 shcore shlwapi sspicli twinapi.appcore urlmon user32 userenv usp10 uxtheme version wer windowscodecs winhttp wininet winmm winspool.drv wintrust winusb wkscli wldap32 ws2_32 wtsapi32 ucrtbase'
    .split(' ')
    .map((n) => (n.endsWith('.drv') ? n : n + '.dll')),
);
for (const name of [
  'bthprops.cpl',
  'uiautomationcore.dll',
  'cryptui.dll',
  'pdh.dll',
  'mmdevapi.dll',
  'mf.dll',
  'mfplat.dll',
  'mfreadwrite.dll',
  'wevtapi.dll',
  'tbs.dll',
  // marjuk06 start
  'd2d1.dll',
  'avicap32.dll',
  // marjuk06end
])
  system.add(name);
export function peImports(data: Buffer) {
  if (data.length < 64 || data.toString('ascii', 0, 2) !== 'MZ')
    throw new Error('Not a PE executable');
  const pe = data.readUInt32LE(60);
  if (pe + 24 > data.length || data.toString('hex', pe, pe + 4) !== '50450000')
    throw new Error('Invalid PE header');
  const optional = pe + 24,
    optionalSize = data.readUInt16LE(pe + 20),
    sectionCount = data.readUInt16LE(pe + 6),
    magic = data.readUInt16LE(optional);
  if (
    ![0x10b, 0x20b].includes(magic) ||
    optional + optionalSize + sectionCount * 40 > data.length
  )
    throw new Error('Invalid PE sections');
  const directories = optional + (magic === 0x20b ? 112 : 96),
    imageBase =
      magic === 0x20b
        ? Number(data.readBigUInt64LE(optional + 24))
        : data.readUInt32LE(optional + 28);
  function map(rva: number) {
    if (rva < data.readUInt32LE(optional + 60)) return rva;
    for (let i = 0; i < sectionCount; i++) {
      const s = optional + optionalSize + i * 40,
        va = data.readUInt32LE(s + 12),
        size = Math.max(data.readUInt32LE(s + 8), data.readUInt32LE(s + 16));
      if (rva >= va && rva < va + size) {
        const offset = data.readUInt32LE(s + 20) + rva - va;
        if (offset < data.length) return offset;
      }
    }
    throw new Error('Invalid PE address');
  }
  function name(rva: number) {
    const start = map(rva),
      end = data.indexOf(0, start);
    if (end < start || end - start > 260) throw new Error('Invalid DLL name');
    const text = data.toString('ascii', start, end).toLowerCase();
    if (!/^[a-z0-9_.-]+\.(dll|drv|cpl)$/.test(text))
      throw new Error('Invalid DLL import ' + JSON.stringify(text));
    return text;
  }
  const imports = new Set<string>();
  for (const [index, stride, nameOffset] of [
    [1, 20, 12],
    [13, 32, 4],
  ]) {
    if (directories + index * 8 + 8 > optional + optionalSize) continue;
    const rva = data.readUInt32LE(directories + index * 8);
    if (!rva) continue;
    let entry = map(rva);
    for (let i = 0; i < 4096; i++, entry += stride) {
      if (entry + stride > data.length)
        throw new Error('Truncated import table');
      if (data.subarray(entry, entry + stride).every((b) => b === 0)) break;
      let pointer = data.readUInt32LE(entry + nameOffset);
      if (index === 13 && !(data.readUInt32LE(entry) & 1)) pointer -= imageBase;
      imports.add(name(pointer));
      if (i === 4095) throw new Error('Unbounded import table');
    }
  }
  return [...imports];
}
export async function auditWindowsDependencies(root: string) {
  const binaries: string[] = [];
  async function walk(path: string) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (/\.(exe|dll)$/i.test(entry.name)) binaries.push(file);
    }
  }
  await walk(root);
  const supplied = new Map<string, Set<string>>();
  for (const file of binaries) {
    const directory = dirname(file);
    if (!supplied.has(directory)) supplied.set(directory, new Set());
    supplied.get(directory)!.add(basename(file).toLowerCase());
  }
  const files: { file: string; imports: string[] }[] = [],
    missing: string[] = [];
  for (const file of binaries) {
    const imports = peImports(await readFile(file));
    files.push({ file: relative(root, file), imports });
    for (const name of imports)
      if (
        !supplied.get(dirname(file))?.has(name) &&
        !system.has(name) &&
        !name.startsWith('api-ms-win-') &&
        !name.startsWith('ext-ms-win-')
      )
        missing.push(`${relative(root, file)} requires ${name}`);
  }
  if (missing.length)
    throw new Error('Unbundled Windows dependencies:\n' + missing.join('\n'));
  return { platform: 'Windows 10+', binaries: files.length, files, missing };
}
