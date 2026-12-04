/** Live compatibility packets: PCM16 mono 16 kHz / 20 ms, bounded baseline JPEG, or camera-off/heartbeat. */
export const LIVE_MAX_PACKET = 48 * 1024 + 1;
export function validLivePacket(packet: Uint8Array): boolean {
  if (packet[0] === 1) return packet.length === 641;
  if (packet[0] === 3 || packet[0] === 4) return packet.length === 1;
  if (
    packet[0] !== 2 ||
    packet.length > LIVE_MAX_PACKET ||
    packet.length < 12 ||
    packet[1] !== 0xff ||
    packet[2] !== 0xd8
  )
    return false;
  // Reject oversized images before any participant decodes them.
  let offset = 3;
  while (offset + 4 < packet.length) {
    if (packet[offset++] !== 0xff) return false;
    while (packet[offset] === 0xff) offset++;
    const marker = packet[offset++];
    if (marker === 0xda || marker === 0xd9) return false;
    const size = (packet[offset] << 8) | packet[offset + 1];
    if (size < 2 || offset + size > packet.length) return false;
    if (marker === 0xc0 || marker === 0xc2) {
      if (size < 8) return false;
      const height = (packet[offset + 3] << 8) | packet[offset + 4];
      const width = (packet[offset + 5] << 8) | packet[offset + 6];
      return width > 0 && width <= 320 && height > 0 && height <= 180;
    }
    offset += size;
  }
  return false;
}
