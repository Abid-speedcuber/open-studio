import { DurableObject } from 'cloudflare:workers';
import {
  digest,
  MAX_PARTICIPANTS,
  parseClient,
  randomToken,
  rateAllowed,
  type Participant,
  type ServerMessage,
} from '../../../packages/protocol/src/index';
interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  ALLOWED_ORIGIN: string;
  CREATE_LIMITER: RateLimit;
}
type Attachment = {
  peer: Participant;
  authenticated: boolean;
  window: number;
  count: number;
  connectedAt: number;
};
type Config = { hostHash: string; guestHash: string; locked: boolean };
const IDLE_MS = 60 * 60 * 1000;
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (origin !== env.ALLOWED_ORIGIN)
      return new Response('Origin not allowed', { status: 403 });
    const headers = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (url.pathname === '/rooms' && request.method === 'POST') {
      const allowed = await env.CREATE_LIMITER.limit({
        key: request.headers.get('CF-Connecting-IP') || 'local',
      });
      if (!allowed.success)
        return new Response('Room creation rate limit reached', {
          status: 429,
          headers,
        });
      const id = crypto.randomUUID();
      const hostToken = randomToken(),
        guestToken = randomToken();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(id));
      await stub.initialize(await digest(hostToken), await digest(guestToken));
      return Response.json(
        { id, hostToken, guestToken },
        { status: 201, headers },
      );
    }
    const match = /^\/rooms\/([a-f0-9-]{36})\/socket$/.exec(url.pathname);
    if (
      match &&
      request.method === 'GET' &&
      request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
    )
      return env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request);
    return new Response('Not found', { status: 404, headers });
  },
};
export class Room extends DurableObject<Env> {
  async initialize(hostHash: string, guestHash: string) {
    await this.ctx.storage.put('config', {
      hostHash,
      guestHash,
      locked: false,
    } satisfies Config);
    await this.ctx.storage.put('expiresAt', Date.now() + IDLE_MS);
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }
  async fetch(): Promise<Response> {
    if (!(await this.ctx.storage.get('config')))
      return new Response('Room expired', { status: 410 });
    if (this.ctx.getWebSockets().length >= 8)
      return new Response('Room connection limit', { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      peer: {
        id: crypto.randomUUID(),
        name: '',
        role: 'guest',
        admitted: false,
      },
      authenticated: false,
      window: Date.now(),
      count: 0,
      connectedAt: Date.now(),
    } satisfies Attachment);
    // Bound unauthenticated socket lifetime without active timers (hibernation safe).
    const alarm = await this.ctx.storage.getAlarm();
    if (!alarm || alarm > Date.now() + 15_000)
      await this.ctx.storage.setAlarm(Date.now() + 15_000);
    return new Response(null, { status: 101, webSocket: client });
  }
  private roster(): Participant[] {
    return this.ctx
      .getWebSockets()
      .map((ws) => ws.deserializeAttachment() as Attachment)
      .filter((a) => a.authenticated)
      .map((a) => a.peer);
  }
  private send(ws: WebSocket, m: ServerMessage) {
    try {
      ws.send(JSON.stringify(m));
    } catch {
      ws.close(1011, 'Send failed');
    }
  }
  private async broadcast() {
    const config = await this.ctx.storage.get<Config>('config');
    for (const ws of this.ctx.getWebSockets())
      if ((ws.deserializeAttachment() as Attachment).authenticated)
        this.send(ws, {
          v: 1,
          type: 'roster',
          peers: this.roster(),
          locked: config?.locked ?? true,
        });
  }
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const a = ws.deserializeAttachment() as Attachment;
    try {
      if (!rateAllowed(a, Date.now())) {
        ws.close(1008, 'Rate limit');
        return;
      }
      ws.serializeAttachment(a);
      if (typeof raw !== 'string')
        throw new Error('Only signaling text is accepted');
      const m = parseClient(raw);
      const config = await this.ctx.storage.get<Config>('config');
      if (!config) {
        ws.close(1008, 'Room expired');
        return;
      }
      if (m.type === 'auth') {
        if (a.authenticated) throw new Error('Already authenticated');
        const hash = await digest(m.token);
        const role =
          hash === config.hostHash
            ? 'host'
            : hash === config.guestHash
              ? 'guest'
              : null;
        if (!role || (config.locked && role === 'guest')) {
          ws.close(1008, 'Invitation invalid or room locked');
          return;
        }
        if (role === 'host')
          for (const other of this.ctx.getWebSockets()) {
            const old = other.deserializeAttachment() as Attachment;
            if (old.authenticated && old.peer.role === 'host') {
              old.authenticated = false;
              other.serializeAttachment(old);
              other.close(4001, 'Host reconnected');
            }
          }
        if (this.roster().length >= MAX_PARTICIPANTS) {
          ws.close(1008, 'Room full');
          return;
        }
        a.authenticated = true;
        a.peer = { ...a.peer, name: m.name, role, admitted: role === 'host' };
        ws.serializeAttachment(a);
        this.send(ws, {
          v: 1,
          type: 'welcome',
          self: a.peer.id,
          peers: this.roster(),
          locked: config.locked,
        });
        await this.broadcast();
        return;
      }
      if (!a.authenticated) {
        ws.close(1008, 'Authenticate first');
        return;
      }
      if (m.type === 'leave') {
        ws.close(1000, 'Left studio');
        return;
      }
      if (
        m.type === 'auto-admit' ||
        m.type === 'remind-consent' ||
        m.type === 'obs-consent' ||
        m.type === 'request-recording-exclusion' ||
        m.type === 'recording-exclusion' ||
        m.type === 'recording-source-ready' ||
        m.type === 'recording-signal'
      )
        throw new Error('Requires the native host adapter');
      if (m.type === 'rename') {
        a.peer.name = m.name;
        ws.serializeAttachment(a);
        this.broadcast();
        return;
      }
      if (m.type === 'signal') {
        if (!a.peer.admitted) throw new Error('Awaiting admission');
        const target = this.ctx.getWebSockets().find((s) => {
          const b = s.deserializeAttachment() as Attachment;
          return b.authenticated && b.peer.admitted && b.peer.id === m.to;
        });
        if (target && target !== ws)
          this.send(target, {
            v: 1,
            type: 'signal',
            from: a.peer.id,
            signal: m.signal,
          });
        return;
      }
      if (m.type === 'consent' || m.type === 'recording')
        throw new Error(
          'Recording coordination requires the native host adapter',
        );
      if (a.peer.role !== 'host') throw new Error('Host permission required');
      if (m.type === 'lock')
        await this.ctx.storage.put('config', { ...config, locked: m.locked });
      else {
        const target = this.ctx
          .getWebSockets()
          .find(
            (s) => (s.deserializeAttachment() as Attachment).peer.id === m.peer,
          );
        if (target && target !== ws) {
          const b = target.deserializeAttachment() as Attachment;
          if (m.type === 'admit') {
            b.peer.admitted = true;
            target.serializeAttachment(b);
          } else {
            b.authenticated = false;
            target.serializeAttachment(b);
            target.close(4003, 'Removed by host');
          }
        }
      }
      await this.broadcast();
    } catch (error) {
      this.send(ws, {
        v: 1,
        type: 'error',
        message:
          error instanceof Error
            ? error.message.slice(0, 200)
            : 'Invalid message',
      });
      ws.close(1008, 'Protocol violation');
    }
  }
  async webSocketClose(ws: WebSocket) {
    const a = ws.deserializeAttachment() as Attachment;
    a.authenticated = false;
    ws.serializeAttachment(a);
    if (!this.roster().length) {
      await this.ctx.storage.put('expiresAt', Date.now() + IDLE_MS);
      await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
    }
    await this.broadcast();
  }
  async webSocketError(ws: WebSocket) {
    ws.close(1011, 'Socket error');
    await this.webSocketClose(ws);
  }
  async alarm() {
    let next = Date.now() + IDLE_MS;
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment;
      if (!a.authenticated) {
        const deadline = a.connectedAt + 15_000;
        if (deadline <= Date.now()) ws.close(1008, 'Authentication timeout');
        else next = Math.min(next, deadline);
      }
    }
    if (!this.roster().length) {
      const expires =
        (await this.ctx.storage.get<number>('expiresAt')) || Date.now();
      if (expires <= Date.now()) {
        for (const ws of this.ctx.getWebSockets())
          ws.close(1008, 'Room expired');
        await this.ctx.storage.deleteAll();
        return;
      }
      next = Math.min(next, expires);
    }
    await this.ctx.storage.setAlarm(next);
  }
}
