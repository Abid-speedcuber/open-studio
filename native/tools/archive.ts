import { gunzip, inflateRaw, crc32 } from 'node:zlib';
import { promisify } from 'node:util';
const MAX_BINARY = 128 * 1024 * 1024;
/** Extracts a single known executable into memory. Archive paths are never used for writes. */
export async function agentBinary(
  archive: Buffer,
  windows: boolean,
): Promise<Buffer> {
  if (windows) {
    let end = -1;
    for (
      let i = archive.length - 22;
      i >= Math.max(0, archive.length - 65557);
      i--
    )
      if (archive.readUInt32LE(i) === 0x06054b50) {
        end = i;
        break;
      }
    if (
      end < 0 ||
      archive.readUInt16LE(end + 4) !== 0 ||
      archive.readUInt16LE(end + 6) !== 0
    )
      throw new Error('Invalid agent ZIP');
    let offset = archive.readUInt32LE(end + 16);
    const entries = archive.readUInt16LE(end + 10);
    if (entries > 128) throw new Error('Agent ZIP contains too many entries');
    for (let i = 0; i < entries; i++) {
      if (
        offset + 46 > archive.length ||
        archive.readUInt32LE(offset) !== 0x02014b50
      )
        throw new Error('Invalid agent ZIP directory');
      const flags = archive.readUInt16LE(offset + 8),
        method = archive.readUInt16LE(offset + 10),
        crc = archive.readUInt32LE(offset + 16),
        compressed = archive.readUInt32LE(offset + 20),
        size = archive.readUInt32LE(offset + 24),
        nameLength = archive.readUInt16LE(offset + 28),
        extra = archive.readUInt16LE(offset + 30),
        comment = archive.readUInt16LE(offset + 32),
        local = archive.readUInt32LE(offset + 42);
      const name = archive
        .subarray(offset + 46, offset + 46 + nameLength)
        .toString('utf8');
      if (name === 'ngrok.exe') {
        if (
          flags & 1 ||
          !size ||
          size > MAX_BINARY ||
          local + 30 > archive.length ||
          archive.readUInt32LE(local) !== 0x04034b50
        )
          throw new Error('Invalid agent executable');
        const start =
          local +
          30 +
          archive.readUInt16LE(local + 26) +
          archive.readUInt16LE(local + 28);
        if (start + compressed > archive.length)
          throw new Error('Truncated agent ZIP');
        const data = archive.subarray(start, start + compressed);
        const binary =
          method === 0
            ? Buffer.from(data)
            : method === 8
              ? await promisify(inflateRaw)(data, {
                  maxOutputLength: MAX_BINARY,
                })
              : undefined;
        if (
          !binary ||
          binary.length !== size ||
          crc32(binary) !== crc ||
          binary.toString('ascii', 0, 2) !== 'MZ'
        )
          throw new Error('Agent ZIP integrity check failed');
        return binary;
      }
      offset += 46 + nameLength + extra + comment;
    }
  } else {
    const tar = await promisify(gunzip)(archive, {
      maxOutputLength: MAX_BINARY + 1024 * 1024,
    });
    for (let offset = 0; offset + 512 <= tar.length;) {
      const header = tar.subarray(offset, offset + 512),
        name = header
          .subarray(0, 100)
          .toString('utf8')
          .split('\0')[0]
          .replace(/^\.\//, '');
      if (!name) break;
      const size = parseInt(
        header.subarray(124, 136).toString('ascii').replace(/\0/g, '').trim(),
        8,
      );
      if (
        !Number.isSafeInteger(size) ||
        size < 0 ||
        size > MAX_BINARY ||
        offset + 512 + size > tar.length
      )
        throw new Error('Invalid agent TAR entry');
      if (name === 'ngrok') {
        if (![0, 48].includes(header[156]))
          throw new Error('Agent executable is not a regular file');
        const checksum = parseInt(
          header.subarray(148, 156).toString('ascii').replace(/\0/g, '').trim(),
          8,
        );
        let sum = 0;
        for (let j = 0; j < 512; j++)
          sum += j >= 148 && j < 156 ? 32 : header[j];
        const binary = Buffer.from(
          tar.subarray(offset + 512, offset + 512 + size),
        );
        if (sum !== checksum || binary.toString('hex', 0, 4) !== '7f454c46')
          throw new Error('Agent TAR integrity check failed');
        return binary;
      }
      offset += 512 + Math.ceil(size / 512) * 512;
    }
  }
  throw new Error('Official archive did not contain the expected agent');
}
