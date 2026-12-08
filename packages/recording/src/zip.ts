/** Streaming, uncompressed ZIP. Media is already compressed; no whole-archive buffer. */
export function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ TABLE[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++)
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});
async function checksum(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (let start = 0; start < bytes.length; start += 1024 * 1024) {
    const end = Math.min(bytes.length, start + 1024 * 1024);
    for (let i = start; i < end; i++)
      crc = (crc >>> 8) ^ TABLE[(crc ^ bytes[i]) & 255];
    // Keep phone UI/signaling responsive while preparing large compressed media.
    if (end < bytes.length)
      await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function record(size: number, signature: number) {
  const bytes = new Uint8Array(size),
    view = new DataView(bytes.buffer);
  view.setUint32(0, signature, true);
  return { bytes, view };
}
export async function writeZip(
  entries: AsyncIterable<{ name: string; bytes: Uint8Array<ArrayBuffer> }>,
  write: (bytes: Uint8Array<ArrayBuffer>) => Promise<unknown> | unknown,
) {
  let offset = 0,
    count = 0;
  const directory: Uint8Array<ArrayBuffer>[] = [];
  const emit = async (bytes: Uint8Array<ArrayBuffer>) => {
    await write(bytes);
    offset += bytes.length;
  };
  for await (const entry of entries) {
    if (
      !/^[a-zA-Z0-9_./-]+$/.test(entry.name) ||
      entry.name.includes('..') ||
      entry.name.startsWith('/')
    )
      throw new Error('Invalid ZIP entry name');
    const name = new TextEncoder().encode(entry.name),
      size = entry.bytes.length,
      crc = await checksum(entry.bytes),
      start = offset;
    if (name.length > 65535 || size >= 0xffffffff)
      throw new Error('ZIP entry exceeds its size limit');
    const local = record(30, 0x04034b50);
    local.view.setUint16(4, 20, true);
    local.view.setUint16(6, 0x800, true); // UTF-8 names.
    local.view.setUint16(12, 0x21, true);
    local.view.setUint32(14, crc, true);
    local.view.setUint32(18, size, true);
    local.view.setUint32(22, size, true);
    local.view.setUint16(26, name.length, true);
    await emit(local.bytes);
    await emit(name);
    await emit(entry.bytes);
    const wide = start >= 0xffffffff;
    const central = record(46 + name.length + (wide ? 12 : 0), 0x02014b50);
    central.view.setUint16(4, 45, true);
    central.view.setUint16(6, wide ? 45 : 20, true);
    central.view.setUint16(8, 0x800, true);
    central.view.setUint16(14, 0x21, true);
    central.view.setUint32(16, crc, true);
    central.view.setUint32(20, size, true);
    central.view.setUint32(24, size, true);
    central.view.setUint16(28, name.length, true);
    central.view.setUint16(30, wide ? 12 : 0, true);
    central.view.setUint32(42, wide ? 0xffffffff : start, true);
    central.bytes.set(name, 46);
    if (wide) {
      central.view.setUint16(46 + name.length, 1, true);
      central.view.setUint16(48 + name.length, 8, true);
      central.view.setBigUint64(50 + name.length, BigInt(start), true);
    }
    directory.push(central.bytes);
    count++;
  }
  const start = offset;
  for (const entry of directory) await emit(entry);
  const size = offset - start;
  if (count >= 65535 || start >= 0xffffffff || size >= 0xffffffff) {
    const wideOffset = offset,
      end = record(56, 0x06064b50);
    end.view.setBigUint64(4, 44n, true);
    end.view.setUint16(12, 45, true);
    end.view.setUint16(14, 45, true);
    end.view.setBigUint64(24, BigInt(count), true);
    end.view.setBigUint64(32, BigInt(count), true);
    end.view.setBigUint64(40, BigInt(size), true);
    end.view.setBigUint64(48, BigInt(start), true);
    await emit(end.bytes);
    const locator = record(20, 0x07064b50);
    locator.view.setBigUint64(8, BigInt(wideOffset), true);
    locator.view.setUint32(16, 1, true);
    await emit(locator.bytes);
  }
  const end = record(22, 0x06054b50);
  end.view.setUint16(8, Math.min(count, 65535), true);
  end.view.setUint16(10, Math.min(count, 65535), true);
  end.view.setUint32(12, Math.min(size, 0xffffffff), true);
  end.view.setUint32(16, Math.min(start, 0xffffffff), true);
  await emit(end.bytes);
}
