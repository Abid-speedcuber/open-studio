import { WebSocket } from 'ws';
import { isRecord, validIceConfig } from '../../packages/protocol/src/index.ts';
import type { HostSettings } from '../../packages/platform/src/index.ts';
export function validateEndpoint(value: unknown): URL {
  if (typeof value !== 'string' || value.length > 2048)
    throw new Error('Enter a valid HTTPS endpoint');
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      ))
  )
    throw new Error(
      'Use a trusted HTTPS origin, or HTTP on localhost only. Paths, credentials and queries are not allowed.',
    );
  return url;
}
export function validateSettings(value: unknown): HostSettings {
  if (
    !isRecord(value) ||
    typeof value.publicUrl !== 'string' ||
    !['127.0.0.1', '0.0.0.0', '::'].includes(String(value.listenHost)) ||
    !Number.isInteger(value.port) ||
    Number(value.port) < 0 ||
    Number(value.port) > 65535 ||
    (value.publicStun !== undefined && typeof value.publicStun !== 'boolean') ||
    !validIceConfig(value.iceConfig) ||
    typeof value.quotaGiB !== 'number' ||
    !Number.isFinite(value.quotaGiB) ||
    value.quotaGiB < 0 ||
    (value.quotaGiB > 0 && value.quotaGiB < 0.01) ||
    value.quotaGiB > 10000
  )
    throw new Error('Invalid studio network or storage configuration');
  if (value.publicUrl) validateEndpoint(value.publicUrl);
  if (
    value.listenHost !== '127.0.0.1' &&
    (!value.publicUrl || new URL(value.publicUrl).protocol !== 'https:')
  )
    throw new Error(
      'A trusted HTTPS endpoint is required before enabling a non-loopback listener',
    );
  if (
    value.iceConfig.iceTransportPolicy === 'relay' &&
    !value.iceConfig.iceServers.some((s) =>
      (Array.isArray(s.urls) ? s.urls : [s.urls]).some((url) =>
        /^turns?:/.test(url),
      ),
    )
  )
    throw new Error('Relay-only mode requires a TURN server');
  return value as unknown as HostSettings;
}
/** Zero is the persisted, JSON-safe representation of unlimited storage. */
export function recordingQuotaBytes(quotaGiB: number) {
  return quotaGiB === 0 ? Infinity : quotaGiB * 1024 ** 3;
}
export function effectiveIceServers(settings: HostSettings) {
  const servers = [...settings.iceConfig.iceServers];
  const remote =
    settings.connectionMode === 'ngrok' ||
    (settings.connectionMode !== 'local' && !!settings.publicUrl);
  if (
    remote &&
    settings.publicStun !== false &&
    !servers.some((server) =>
      String(server.urls).includes('stun.cloudflare.com'),
    )
  )
    servers.push({ urls: 'stun:stun.cloudflare.com:3478' });
  return servers;
}
export async function probeEndpoint(value: string, roomId: string) {
  const url = validateEndpoint(value);
  if (!/^[a-f0-9-]{36}$/.test(roomId)) throw new Error('Invalid room');
  let httpReachable = false,
    webSocketReachable = false;
  try {
    const response = await fetch(new URL('/health', url), {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    const contentType = response.headers.get('content-type') || '';
    if (response.ok && contentType.includes('application/json')) {
      const reader = response.body?.getReader();
      let text = '';
      if (reader)
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            text += new TextDecoder().decode(value);
            if (text.length > 4096)
              throw new Error('Health response too large');
          }
        } finally {
          await reader.cancel();
        }
      const data: unknown = JSON.parse(text);
      httpReachable =
        isRecord(data) &&
        data.protocol === 1 &&
        data.service === 'open-studio' &&
        data.room === roomId;
    }
  } catch {
    /* Network errors are reported as unverified readiness, not success. */
  }
  if (httpReachable) {
    const wsUrl = new URL(`/rooms/${roomId}/socket`, url);
    wsUrl.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    webSocketReachable = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(wsUrl, {
        origin: url.origin,
        handshakeTimeout: 5000,
        maxPayload: 24 * 1024,
      });
      let finished = false;
      const complete = (ok: boolean) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        ws.on('error', () => {});
        ws.terminate();
        resolve(ok);
      };
      const timer = setTimeout(() => complete(false), 6000);
      ws.once('open', () => complete(true));
      ws.once('error', () => complete(false));
      ws.once('close', () => complete(false));
    });
  }
  return {
    https: url.protocol === 'https:',
    httpReachable,
    webSocketReachable,
    externalReachability: 'unverified' as const,
    message:
      httpReachable && webSocketReachable
        ? 'HTTP and WebSocket checks succeeded from this computer. Public reachability remains unverified until a remote guest connects. Media connectivity is tested separately.'
        : 'The configured endpoint did not pass both HTTP and WebSocket checks. Verify the tunnel or reverse proxy, TLS certificate and studio port. Public reachability is unverified.',
  };
}
