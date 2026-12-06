import { createServer, type Server } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  LIVE_MAX_PACKET,
  validLivePacket,
} from '../../packages/protocol/src/live.ts';
import type { Segment } from '../storage/store.ts';
import {
  MAX_MESSAGE_BYTES,
  MAX_PARTICIPANTS,
  parseClient,
  rateAllowed,
  type Participant,
  type ServerMessage,
  type IceConfig,
} from '../../packages/protocol/src/index.ts';

export type RecordingState = {
  stopReason?: string;
  interrupted?: boolean;
  active: boolean;
  takeId: string;
  paused?: boolean;
  elapsedMs?: number;
};
export type HostRoom = {
  id: string;
  hostToken: string;
  guestToken: string;
  expiresAt: number;
};
type Client = {
  ws: WebSocket;
  peer: Participant;
  authenticated: boolean;
  mediaToken: string;
  resumeToken: string;
  lastPackageAt?: number;
  reminderAt: number;
  awaitingRecordingConsent?: boolean;
  lastPackages: Map<string, { digest: string; ack: string }>;
  window: number;
  count: number;
  timer: ReturnType<typeof setTimeout>;
};
const hash = (value: string) => createHash('sha256').update(value).digest();
const matches = (token: string, expected: Buffer) =>
  timingSafeEqual(hash(token), expected);
export interface EmbeddedOptions {
  assets: string;
  appOrigin: string;
  port?: number;
  listenHost?: '127.0.0.1' | '0.0.0.0' | '::';
  publicUrl?: string;
  inviteLifetimeMs?: number;
  iceServers?: IceConfig['iceServers'];
  relayOnly?: boolean;
  autoAdmit?: boolean;
  reconnectGraceMs?: number;
  onObsSources?: (sources: { id: string; name: string }[]) => void;
  writeSegment?: (segment: Segment) => Promise<unknown>;
  noteTrackIssue?: (id: string, message: string) => Promise<void>;
  addParticipant?: (participant: { id: string; name: string }) => Promise<void>;
}
/** Public surface: guest assets, runtime config and bounded signaling only. Administration is native-only. */
export class EmbeddedServer {
  private http?: Server;
  private wss?: WebSocketServer;
  private mediaWss?: WebSocketServer;
  private liveWss?: WebSocketServer;
  private liveSockets = new Set<WebSocket>();
  private liveOwners = new Map<Client, WebSocket>();
  private liveRoutes = new Set<string>();
  private mediaSockets = new Set<WebSocket>();
  private expectedUploads = new Set<string>();
  private finishedUploads = new Set<string>();
  private recordingStarted = 0;
  private recordingPausedAt = 0;
  private recordingPausedTotal = 0;
  private preparedTake = '';
  private stateRevision = 0;
  private admissionWork: Promise<void> = Promise.resolve();
  private closing = false;
  private clients = new Set<Client>();
  private upgradeRates = new Map<string, { window: number; count: number }>();
  private room?: HostRoom;
  private hostHash?: Buffer;
  private guestHash?: Buffer;
  private locked = false;
  private autoAdmit = false;
  private obsActive = false;
  private recording: RecordingState = { active: false, takeId: '' };
  private healthTimer?: ReturnType<typeof setInterval>;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private lastEmpty = Date.now();
  private localOrigin = '';
  private allowedOrigins = new Set<string>();
  constructor(private options: EmbeddedOptions) {
    this.autoAdmit = !!options.autoAdmit;
  }
  allowPublicOrigin(value: string) {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw new Error('Invalid public HTTPS origin');
    this.allowedOrigins.add(url.origin);
  }
  get origin() {
    return this.localOrigin;
  }
  get roomId() {
    return this.room?.id;
  }
  get active() {
    return !!this.http;
  }
  createRoom(): HostRoom {
    if (this.room) throw new Error('Close the existing studio first');
    this.room = {
      id: randomUUID(),
      hostToken: randomBytes(32).toString('hex'),
      guestToken: randomBytes(32).toString('hex'),
      expiresAt:
        Date.now() + (this.options.inviteLifetimeMs ?? 24 * 60 * 60 * 1000),
    };
    this.hostHash = hash(this.room.hostToken);
    this.guestHash = hash(this.room.guestToken);
    return { ...this.room };
  }
  setObsActive(enabled: boolean) {
    this.obsActive = enabled;
    for (const client of this.clients)
      client.peer.obsConsent = enabled && client.peer.role === 'host';
    this.broadcast();
  }
  private obsSources() {
    return this.obsActive
      ? this.peers()
          .filter((p) => p.admitted && p.obsConsent)
          .map(({ id, name }) => ({ id, name }))
      : [];
  }
  recordingParticipants() {
    return this.peers()
      .filter(
        (p) =>
          p.admitted &&
          p.connected !== false &&
          (p.role === 'host' ||
            (p.consent && !p.recordingExempt && !p.recordingIssue)),
      )
      .map((p) => ({ id: p.id, name: p.name }));
  }
  prepareRecording(takeId: string) {
    this.preparedTake = takeId;
  }
  async drainUploads() {
    await this.admissionWork;
    const deadline = Date.now() + 65_000;
    while (
      [...this.expectedUploads].some((id) => !this.finishedUploads.has(id))
    ) {
      if (Date.now() > deadline) {
        this.expectedUploads.clear();
        throw new Error(
          'Guest upload incomplete; persisted packages are preserved. Keep the guest page open until uploads finish.',
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  private recordingView() {
    return {
      ...this.recording,
      revision: this.stateRevision,
      elapsedMs: this.recordingStarted
        ? Math.max(
            0,
            (this.recordingPausedAt || Date.now()) -
              this.recordingStarted -
              this.recordingPausedTotal,
          )
        : 0,
    };
  }
  get recordingOutcome() {
    return {
      stopReason: this.recording.stopReason,
      interrupted: this.recording.interrupted,
    };
  }
  stopRecording(reason = 'Stopped by the host', interrupted = false) {
    if (!this.recording.active) return;
    if (!this.recordingPausedAt) this.recordingPausedAt = Date.now();
    this.recording = {
      ...this.recording,
      active: false,
      stopReason: reason,
      interrupted,
    };
    this.broadcast();
  }
  private peers() {
    return [...this.clients].filter((c) => c.authenticated).map((c) => c.peer);
  }
  private send(c: Client, message: ServerMessage) {
    if (c.ws.readyState === WebSocket.OPEN) {
      if (c.ws.bufferedAmount > 128 * 1024) {
        c.ws.close(1008, 'Slow signaling consumer');
        return;
      }
      c.ws.send(JSON.stringify(message));
    }
  }
  private broadcast() {
    this.stateRevision++;
    const peers = this.peers();
    this.options.onObsSources?.(this.obsSources());
    for (const c of this.clients)
      if (c.authenticated)
        this.send(c, {
          v: 1,
          type: 'roster',
          peers,
          locked: this.locked,
          autoAdmit: this.autoAdmit,
          obsActive: this.obsActive,
          recording: this.recordingView(),
        });
  }
  private checkRecordingHealth() {
    let changed = false;
    for (const client of this.clients) {
      const stalled = !!(
        this.recording.active &&
        !this.recording.paused &&
        this.expectedUploads.has(client.peer.id) &&
        !this.finishedUploads.has(client.peer.id) &&
        !client.peer.recordingExempt &&
        !client.peer.recordingIssue &&
        Date.now() - (client.lastPackageAt || this.recordingStarted) > 20000
      );
      if (!!client.peer.recordingStalled !== stalled) {
        client.peer.recordingStalled = stalled;
        changed = true;
      }
    }
    if (changed) this.broadcast();
  }
  async start() {
    if (this.http) throw new Error('Already started');
    const root = await realpath(this.options.assets);
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_MESSAGE_BYTES,
      perMessageDeflate: false,
    });
    this.mediaWss = new WebSocketServer({
      noServer: true,
      maxPayload: 8 * 1024 * 1024 + 4096,
      perMessageDeflate: false,
    });
    this.liveWss = new WebSocketServer({
      noServer: true,
      maxPayload: LIVE_MAX_PACKET,
      perMessageDeflate: false,
    });
    this.http = createServer(async (req, res) => {
      const host = req.headers.host;
      const allowedHosts = new Set(
        [...this.allowedOrigins]
          .filter((o) => o !== this.options.appOrigin)
          .map((o) => new URL(o).host),
      );
      // DNS-rebinding protection: neither arbitrary Host nor forwarded headers are trusted.
      if (!host || !allowedHosts.has(host)) {
        res.writeHead(403).end('Host not allowed');
        return;
      }
      const headers = {
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self' ws: wss:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
        'Permissions-Policy': 'camera=(self), microphone=(self)',
      };
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      try {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405).end('No public administrative or upload API');
          return;
        }
        const path = new URL(req.url || '/', this.localOrigin).pathname;
        if (path === '/health') {
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              protocol: 1,
              service: 'open-studio',
              room: this.room?.id,
            }),
          );
          return;
        }
        if (path === '/runtime-config.json') {
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              signaling: 'same-origin',
              hosting: 'desktop',
              iceServers: [],
              iceTransportPolicy: 'all',
            }),
          );
          return;
        }
        const decoded = decodeURIComponent(path);
        if (
          decoded !== '/' &&
          decoded !== '/index.html' &&
          !/^\/assets\/[a-zA-Z0-9_.-]+\.(js|css|wasm|txt)$/.test(decoded)
        ) {
          res.writeHead(404).end('Not found');
          return;
        }
        const file = await realpath(
          resolve(root, decoded === '/' ? 'index.html' : decoded.slice(1)),
        );
        if (!file.startsWith(root + sep)) {
          res.writeHead(403).end();
          return;
        }
        const data = await readFile(file);
        res.setHeader(
          'Content-Type',
          (
            {
              '.html': 'text/html; charset=utf-8',
              '.js': 'text/javascript; charset=utf-8',
              '.css': 'text/css; charset=utf-8',
              '.wasm': 'application/wasm',
              '.txt': 'text/plain; charset=utf-8',
            } as Record<string, string>
          )[extname(file)] || 'application/octet-stream',
        );
        res.end(req.method === 'HEAD' ? undefined : data);
      } catch {
        res.writeHead(404).end('Not found');
      }
    });
    this.http.maxConnections = 64;
    this.http.maxHeadersCount = 32;
    this.http.requestTimeout = 10_000;
    this.http.headersTimeout = 10_000;
    this.http.on('upgrade', (req, socket, head) => {
      const address = req.socket.remoteAddress || 'unknown';
      let rate = this.upgradeRates.get(address);
      if (!rate) {
        if (this.upgradeRates.size >= 32)
          this.upgradeRates.delete(this.upgradeRates.keys().next().value!);
        rate = { window: Date.now(), count: 0 };
        this.upgradeRates.set(address, rate);
      }
      if (!rateAllowed(rate, Date.now(), 120)) {
        socket.end(
          'HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n',
        );
        return;
      }
      const validPath =
        this.room &&
        (req.url === `/rooms/${this.room.id}/socket` ||
          req.url === `/rooms/${this.room.id}/media` ||
          req.url === `/rooms/${this.room.id}/live`);
      const origin = req.headers.origin;
      const validHost =
        req.headers.host &&
        [...this.allowedOrigins]
          .filter((o) => o !== this.options.appOrigin)
          .some((o) => new URL(o).host === req.headers.host);
      if (
        !validPath ||
        !origin ||
        !this.allowedOrigins.has(origin) ||
        !validHost ||
        this.clients.size >= 8 ||
        this.mediaSockets.size >= 8 ||
        this.liveSockets.size >= 8
      ) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      if (req.url?.endsWith('/live'))
        this.liveWss!.handleUpgrade(req, socket, head, (ws) =>
          this.acceptLive(ws),
        );
      else if (req.url?.endsWith('/media'))
        this.mediaWss!.handleUpgrade(req, socket, head, (ws) =>
          this.acceptMedia(ws),
        );
      else
        this.wss!.handleUpgrade(req, socket, head, (ws) =>
          this.accept(ws, origin),
        );
    });
    await new Promise<void>((ok, fail) => {
      this.http!.once('error', fail);
      this.http!.listen(
        this.options.port ?? 0,
        this.options.listenHost ?? '127.0.0.1',
        () => {
          this.http!.removeListener('error', fail);
          ok();
        },
      );
    });
    const address = this.http.address();
    if (!address || typeof address === 'string')
      throw new Error('No listening port');
    this.localOrigin = `http://127.0.0.1:${address.port}`;
    this.allowedOrigins = new Set([this.localOrigin, this.options.appOrigin]);
    if (this.options.publicUrl)
      this.allowedOrigins.add(new URL(this.options.publicUrl).origin);
    this.healthTimer = setInterval(() => this.checkRecordingHealth(), 2000);
    this.healthTimer.unref();
    this.idleTimer = setInterval(() => {
      if (!this.clients.size && Date.now() - this.lastEmpty > 60 * 60 * 1000)
        void this.close();
    }, 60_000);
    this.idleTimer.unref();
    return this.localOrigin;
  }
  private accept(ws: WebSocket, origin: string) {
    let c: Client = {
      ws,
      peer: {
        id: randomUUID(),
        name: '',
        role: 'guest',
        admitted: false,
        consent: false,
        connected: true,
      },
      authenticated: false,
      mediaToken: randomBytes(32).toString('hex'),
      resumeToken: randomBytes(32).toString('hex'),
      reminderAt: 0,
      lastPackages: new Map(),
      window: Date.now(),
      count: 0,
      timer: setTimeout(() => ws.close(1008, 'Authentication timeout'), 10_000),
    };
    this.clients.add(c);
    ws.on('message', async (raw, binary) => {
      try {
        if (c.ws !== ws) return;
        if (binary) throw new Error('No media uploads on signaling');
        if (!rateAllowed(c, Date.now())) throw new Error('Message rate limit');
        const m = parseClient(raw.toString());
        if (m.type === 'auth') {
          if (c.authenticated) throw new Error('Already authenticated');
          const host = this.hostHash && matches(m.token, this.hostHash);
          if (host && origin !== this.options.appOrigin)
            throw new Error('Host administration requires native application');
          const returning = m.resume
            ? [...this.clients].find(
                (peer) =>
                  peer.authenticated &&
                  matches(m.resume!, hash(peer.resumeToken)) &&
                  (peer.peer.role === 'host') === !!host,
              )
            : undefined;
          if (m.resume && !returning)
            throw new Error(
              'Reconnection expired; rejoin and review recording consent',
            );
          if (
            !host &&
            !returning &&
            (!this.guestHash ||
              !matches(m.token, this.guestHash) ||
              Date.now() >= this.room!.expiresAt ||
              this.locked)
          )
            throw new Error('Invitation invalid, expired or room locked');
          if (host && !returning)
            for (const other of this.clients)
              if (other.authenticated && other.peer.role === 'host') {
                other.authenticated = false;
                other.ws.close(4001, 'Host reconnected');
              }
          if (!returning && this.peers().length >= MAX_PARTICIPANTS)
            throw new Error('Room full');
          clearTimeout(c.timer);
          if (returning) {
            this.clients.delete(c);
            clearTimeout(returning.timer);
            const previous = returning.ws;
            c = returning;
            c.ws = ws;
            c.peer.connected = true;
            if (previous !== ws && previous.readyState === WebSocket.OPEN)
              previous.close(4001, 'Session resumed');
          }
          c.authenticated = true;
          c.peer = {
            ...c.peer,
            name: m.name,
            role: host ? 'host' : 'guest',
            admitted: returning
              ? c.peer.admitted
              : !!host || (this.autoAdmit && !this.recording.active),
            consent: returning ? c.peer.consent : !!host,
            obsConsent: returning
              ? c.peer.obsConsent
              : !!host && this.obsActive,
          };
          // A reconnect or new guest never inherits recording consent or recording.
          if (host && !returning)
            this.stopRecording('Host session was replaced', true);
          this.send(c, {
            v: 1,
            type: 'welcome',
            self: c.peer.id,
            mediaToken: c.mediaToken,
            liveRelay: true,
            resumeToken: c.resumeToken,
            peers: this.peers(),
            locked: this.locked,
            autoAdmit: this.autoAdmit,
            obsActive: this.obsActive,
            recording: this.recordingView(),
            iceConfig: {
              iceServers: this.options.iceServers || [],
              iceTransportPolicy: this.options.relayOnly ? 'relay' : 'all',
            },
          });
          this.broadcast();
          return;
        }
        if (!c.authenticated) throw new Error('Authenticate first');
        if (m.type === 'leave') {
          this.removeClient(c);
          ws.close(1000, 'Left studio');
          return;
        }
        if (m.type === 'rename') {
          c.peer.name = m.name;
          this.broadcast();
          return;
        }
        if (m.type === 'obs-consent') {
          c.peer.obsConsent = this.obsActive && m.allow;
          this.broadcast();
          return;
        }
        if (m.type === 'request-recording-exclusion') {
          if (c.peer.role !== 'guest')
            throw new Error('Guest permission required');
          c.peer.exclusionRequested = true;
          this.broadcast();
          return;
        }
        if (m.type === 'recording-source-ready') {
          if (c.peer.consent && !c.peer.recordingExempt && c.peer.admitted) {
            c.peer.recordingIssue = false;
            if (this.recording.active) {
              await this.options.addParticipant?.({
                id: c.peer.id,
                name: c.peer.name,
              });
              this.expectedUploads.add(c.peer.id);
              this.finishedUploads.delete(c.peer.id);
            }
          }
          this.broadcast();
          return;
        }
        if (m.type === 'consent') {
          if (!m.allow && m.cause === 'capture-error') {
            c.peer.recordingIssue = true;
            this.finishedUploads.add(c.peer.id);
            await this.options.noteTrackIssue?.(
              c.peer.id,
              'Local recording or upload failed; other tracks continued',
            );
          } else if (
            !m.allow &&
            this.recording.active &&
            c.peer.consent &&
            !c.peer.recordingExempt
          ) {
            // A legacy client withdrawing consent leaves, never stops the host.
            this.finishedUploads.add(c.peer.id);
            this.removeClient(c);
            ws.close(4003, 'Recording consent withdrawn; left studio');
            return;
          } else {
            c.peer.consent = m.allow;
            if (
              m.allow &&
              this.recording.active &&
              c.peer.admitted &&
              !c.peer.recordingExempt
            ) {
              await this.options.addParticipant?.({
                id: c.peer.id,
                name: c.peer.name,
              });
              this.expectedUploads.add(c.peer.id);
              this.finishedUploads.delete(c.peer.id);
            }
            if (
              m.allow &&
              !c.peer.admitted &&
              (c.awaitingRecordingConsent || (this.autoAdmit && !this.locked))
            ) {
              await this.admit(c);
              c.awaitingRecordingConsent = false;
            }
          }
          this.broadcast();
          return;
        }
        if (m.type === 'signal') {
          if (!c.peer.admitted) throw new Error('Awaiting admission');
          const target = [...this.clients].find(
            (p) => p.authenticated && p.peer.admitted && p.peer.id === m.to,
          );
          if (target && target !== c)
            this.send(target, {
              v: 1,
              type: 'signal',
              from: c.peer.id,
              signal: m.signal,
            });
          return;
        }
        if (c.peer.role !== 'host') throw new Error('Host permission required');
        if (m.type === 'recording-exclusion') {
          const target = [...this.clients].find(
            (p) =>
              p.peer.id === m.peer &&
              p.peer.role === 'guest' &&
              p.authenticated,
          );
          if (!target) throw new Error('Guest unavailable');
          const wasExempt = target.peer.recordingExempt;
          target.peer.exclusionRequested = false;
          target.peer.recordingExempt = m.allow;
          if (m.allow && !target.peer.admitted) {
            await this.admit(target);
          }
          if (!m.allow && wasExempt && this.recording.active) {
            target.peer.consent = false;
            target.peer.admitted = false;
            target.awaitingRecordingConsent = true;
          }
          this.broadcast();
          return;
        }
        if (m.type === 'auto-admit') {
          this.autoAdmit = m.enabled;
          if (m.enabled && !this.locked)
            for (const peer of this.clients)
              if (
                peer.authenticated &&
                !peer.peer.admitted &&
                (!this.recording.active ||
                  peer.peer.consent ||
                  peer.peer.recordingExempt)
              )
                await this.admit(peer);
          this.broadcast();
          return;
        }
        if (m.type === 'remind-consent') {
          const now = Date.now();
          for (const peer of this.clients)
            if (
              peer.authenticated &&
              peer.peer.role === 'guest' &&
              !peer.peer.consent &&
              (!m.peer || peer.peer.id === m.peer) &&
              now - peer.reminderAt >= 10_000
            ) {
              peer.reminderAt = now;
              this.send(peer, { v: 1, type: 'consent-reminder' });
            }
          return;
        }
        if (m.type === 'recording') {
          if (m.active && !this.recording.active) {
            if (
              this.expectedUploads.size &&
              [...this.expectedUploads].some(
                (id) => !this.finishedUploads.has(id),
              )
            )
              throw new Error('Previous guest uploads are still pending');
          }
          if (m.active && !this.recording.active) {
            this.recordingStarted = Date.now();
            this.recordingPausedAt = 0;
            this.recordingPausedTotal = 0;
            this.expectedUploads = new Set(
              this.peers()
                .filter(
                  (p) =>
                    p.admitted &&
                    p.role === 'guest' &&
                    p.consent &&
                    !p.recordingExempt &&
                    !p.recordingIssue,
                )
                .map((p) => p.id),
            );
            this.finishedUploads.clear();
            for (const peer of this.clients) {
              if (
                peer.peer.role === 'guest' &&
                peer.peer.admitted &&
                !peer.peer.consent &&
                !peer.peer.recordingExempt
              ) {
                peer.peer.admitted = false;
                peer.awaitingRecordingConsent = true;
              }
            }
          }
          if (m.active && m.paused && !this.recordingPausedAt)
            this.recordingPausedAt = Date.now();
          if (m.active && !m.paused && this.recordingPausedAt) {
            this.recordingPausedTotal += Date.now() - this.recordingPausedAt;
            this.recordingPausedAt = 0;
            for (const client of this.clients)
              client.lastPackageAt = Date.now();
          }
          if (!m.active && this.recording.active && !this.recordingPausedAt)
            this.recordingPausedAt = Date.now();
          this.recording = {
            active: m.active,
            takeId:
              m.active && !this.recording.active
                ? this.preparedTake || randomUUID()
                : this.recording.takeId,
            paused: m.active && !!m.paused,
            ...(!m.active
              ? {
                  stopReason:
                    m.cause === 'capture-error'
                      ? 'Host recording failed'
                      : m.cause === 'capture-change'
                        ? 'Host changed capture devices or screen sharing'
                        : 'Stopped by the host',
                  interrupted: m.cause === 'capture-error',
                }
              : {}),
          };
        } else if (m.type === 'lock') this.locked = m.locked;
        else {
          const target = [...this.clients].find(
            (p) => p.peer.id === m.peer && p !== c,
          );
          if (target) {
            if (m.type === 'admit') {
              if (
                this.recording.active &&
                !target.peer.consent &&
                !target.peer.recordingExempt
              ) {
                this.send(c, {
                  v: 1,
                  type: 'error',
                  message: 'Guest must accept recording before admission',
                });
                return;
              }
              await this.admit(target);
            } else {
              this.removeClient(target);
              target.ws.close(4003, 'Removed by host');
            }
          }
        }
        this.broadcast();
      } catch (e) {
        this.send(c, {
          v: 1,
          type: 'error',
          message: e instanceof Error ? e.message : 'Invalid message',
        });
        ws.close(1008, 'Policy violation');
      }
    });
    ws.on('close', (code) => {
      if (c.ws !== ws) return;
      if ([1008, 1009, 4001, 4003, 4004].includes(code)) {
        this.removeClient(c);
        return;
      }
      clearTimeout(c.timer);
      if (this.closing || !c.authenticated) {
        c.authenticated = false;
        this.clients.delete(c);
        return;
      }
      c.peer.connected = false;
      c.timer = setTimeout(
        () => this.removeClient(c),
        this.options.reconnectGraceMs ?? 60_000,
      );
      c.timer.unref();
      this.broadcast();
    });
    ws.on('error', () => ws.close(1011, 'Socket error'));
  }
  private removeClient(c: Client) {
    this.liveOwners.get(c)?.close(4003, 'Participant left');
    this.liveOwners.delete(c);
    for (const key of this.liveRoutes)
      if (key.split(':').includes(c.peer.id)) this.liveRoutes.delete(key);
    clearTimeout(c.timer);
    c.authenticated = false;
    if (c.peer.role === 'guest') {
      if (
        this.expectedUploads.has(c.peer.id) &&
        !this.finishedUploads.has(c.peer.id)
      )
        void this.options
          .noteTrackIssue?.(
            c.peer.id,
            'Participant left before completing all recording uploads',
          )
          .catch(() => {});
      this.finishedUploads.add(c.peer.id);
    }
    this.clients.delete(c);
    if (c.peer.role === 'host')
      this.stopRecording('Host disconnected or left the studio', true);
    if (!this.clients.size) this.lastEmpty = Date.now();
    this.broadcast();
  }
  private admit(c: Client) {
    const task = this.admissionWork.then(async () => {
      if (
        c.peer.admitted ||
        !c.authenticated ||
        (this.recording.active && !c.peer.consent && !c.peer.recordingExempt)
      )
        return;
      if (this.recording.active && c.peer.consent && !c.peer.recordingExempt) {
        const take = this.recording.takeId;
        await this.options.addParticipant?.({
          id: c.peer.id,
          name: c.peer.name,
        });
        if (this.recording.active && this.recording.takeId === take)
          this.expectedUploads.add(c.peer.id);
      }
      if (c.authenticated) c.peer.admitted = true;
    });
    this.admissionWork = task.catch(() => {});
    return task;
  }
  private acceptLive(ws: WebSocket) {
    this.liveSockets.add(ws);
    let owner: Client | undefined;
    let window = Date.now(),
      messages = 0,
      bytes = 0;
    const timer = setTimeout(
      () => ws.close(1008, 'Live authentication timeout'),
      10000,
    );
    const reply = (socket: WebSocket | undefined, value: unknown) => {
      if (socket?.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify(value));
    };
    const notifyRoutes = () => {
      if (!owner) return;
      for (const key of this.liveRoutes) {
        const ids = key.split(':');
        if (!ids.includes(owner.peer.id)) continue;
        const peer = [...this.clients].find(
          (c) => c.peer.id === ids.find((id) => id !== owner!.peer.id),
        );
        if (!peer?.authenticated || !peer.peer.admitted || !owner.peer.admitted)
          continue;
        reply(ws, { type: 'route', peer: peer.peer.id });
        reply(this.liveOwners.get(peer), {
          type: 'route',
          peer: owner.peer.id,
        });
      }
    };
    ws.on('message', (raw, binary) => {
      try {
        const packet = Buffer.concat(
          Array.isArray(raw) ? raw : [Buffer.from(raw as Buffer)],
        );
        if (Date.now() - window >= 1000) {
          window = Date.now();
          messages = bytes = 0;
        }
        if (++messages > 250 || (bytes += packet.length) > 600 * 1024)
          throw new Error('Live rate limit');
        if (!owner) {
          if (binary || packet.length > 256)
            throw new Error('Authenticate live first');
          const message = JSON.parse(packet.toString());
          owner = [...this.clients].find(
            (c) =>
              c.authenticated &&
              message.type === 'auth' &&
              typeof message.token === 'string' &&
              /^[a-f0-9]{64}$/.test(message.token) &&
              matches(message.token, hash(c.mediaToken)),
          );
          if (!owner) throw new Error('Invalid live capability');
          clearTimeout(timer);
          this.liveOwners.get(owner)?.close(4001, 'Live route replaced');
          this.liveOwners.set(owner, ws);
          reply(ws, { type: 'ready' });
          notifyRoutes();
          return;
        }
        if (
          !owner.authenticated ||
          !owner.peer.admitted ||
          this.liveOwners.get(owner) !== ws
        )
          throw new Error('Admission required');
        if (!binary) {
          if (packet.length > 256) throw new Error('Invalid live control');
          const message = JSON.parse(packet.toString());
          const peer = [...this.clients].find(
            (c) =>
              c !== owner &&
              c.authenticated &&
              c.peer.admitted &&
              c.peer.id === message.peer,
          );
          if (message.type !== 'relay' || !peer)
            throw new Error('Invalid live recipient');
          this.liveRoutes.add([owner.peer.id, peer.peer.id].sort().join(':'));
          notifyRoutes();
          return;
        }
        if (!validLivePacket(packet)) throw new Error('Invalid live packet');
        const routed = Buffer.concat([
          Buffer.from(owner.peer.id, 'ascii'),
          packet,
        ]);
        for (const [peer, socket] of this.liveOwners) {
          if (
            peer === owner ||
            !peer.authenticated ||
            !peer.peer.admitted ||
            !this.liveRoutes.has([owner.peer.id, peer.peer.id].sort().join(':'))
          )
            continue;
          if (socket.readyState !== WebSocket.OPEN) continue;
          // A congested TCP stream must reconnect instead of playing an ever-growing delay.
          if (socket.bufferedAmount > 128 * 1024) {
            socket.terminate();
            continue;
          }
          if (socket.bufferedAmount > (packet[0] === 2 ? 8192 : 64 * 1024))
            continue;
          socket.send(routed, { binary: true });
        }
      } catch {
        reply(ws, { type: 'error' });
        ws.close(1008, 'Live relay rejected');
      }
    });
    ws.on('close', () => {
      clearTimeout(timer);
      this.liveSockets.delete(ws);
      if (owner && this.liveOwners.get(owner) === ws)
        this.liveOwners.delete(owner);
    });
    ws.on('error', () => ws.close());
  }
  private acceptMedia(ws: WebSocket) {
    this.mediaSockets.add(ws);
    const mediaRate = { window: Date.now(), count: 0 };
    let owner: Client | undefined,
      busy = false;
    let assembly:
      | {
          parts: Buffer[];
          bytes: number;
          expected: number;
          timer: ReturnType<typeof setTimeout>;
        }
      | undefined;
    const timer = setTimeout(
      () => ws.close(1008, 'Media authentication timeout'),
      10_000,
    );
    const reply = (value: unknown) => {
      if (ws.bufferedAmount > 128 * 1024) {
        ws.close(1008, 'Slow media consumer');
        return;
      }
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value));
    };
    ws.on('message', async (raw, binary) => {
      try {
        if (!rateAllowed(mediaRate, Date.now(), 18000))
          throw new Error('Media message rate limit');
        if (busy) throw new Error('One media package may be in flight');
        busy = true;
        if (!owner) {
          if (
            binary ||
            (Array.isArray(raw)
              ? raw.reduce((sum, part) => sum + part.length, 0)
              : raw.byteLength) > 1024
          )
            throw new Error('Authenticate media first');
          const message = JSON.parse(raw.toString());
          owner = [...this.clients].find(
            (c) =>
              c.authenticated &&
              c.peer.role === 'guest' &&
              typeof message.token === 'string' &&
              /^[a-f0-9]{64}$/.test(message.token) &&
              matches(message.token, hash(c.mediaToken)),
          );
          if (!owner) throw new Error('Invalid media capability');
          clearTimeout(timer);
          if (
            this.recording.active &&
            owner.peer.consent &&
            !owner.peer.recordingExempt &&
            !owner.peer.recordingIssue
          )
            this.finishedUploads.delete(owner.peer.id);
          reply({ type: 'ready' });
          return;
        }
        if (
          !owner.authenticated ||
          (!owner.peer.admitted && !this.expectedUploads.has(owner.peer.id)) ||
          (!owner.peer.consent &&
            !owner.peer.recordingExempt &&
            this.recording.active &&
            !this.expectedUploads.has(owner.peer.id))
        )
          throw new Error('Recording consent and admission required');
        if (!binary) {
          if (
            (Array.isArray(raw)
              ? raw.reduce((sum, part) => sum + part.length, 0)
              : raw.byteLength) > 1024
          )
            throw new Error('Invalid completion message');
          const message = JSON.parse(raw.toString());
          if (message.type === 'package') {
            if (
              assembly ||
              !Number.isSafeInteger(message.bytes) ||
              message.bytes < 5 ||
              message.bytes > 8 * 1024 * 1024 + 4096
            )
              throw new Error('Invalid recording package preparation');
            assembly = {
              parts: [],
              bytes: 0,
              expected: message.bytes,
              timer: setTimeout(
                () => ws.close(1008, 'Package transfer timeout'),
                15000,
              ),
            };
            reply({ type: 'package-ready' });
            return;
          }
          if (assembly)
            throw new Error('Recording package transfer in progress');
          if (message.type === 'status') {
            reply({ type: 'status', recording: this.recordingView() });
            return;
          }
          if (
            message.type !== 'done' ||
            message.takeId !== this.recording.takeId ||
            !this.expectedUploads.has(owner.peer.id)
          )
            throw new Error('Invalid take completion');
          this.finishedUploads.add(owner.peer.id);
          reply({ type: 'done' });
          return;
        }
        let packet = Buffer.concat(
          Array.isArray(raw) ? raw : [Buffer.from(raw as Buffer)],
        );
        if (assembly) {
          if (
            !packet.length ||
            packet.length > 16384 ||
            assembly.bytes + packet.length > assembly.expected ||
            assembly.parts.length >= 1024
          )
            throw new Error('Invalid recording package fragment');
          assembly.parts.push(packet);
          assembly.bytes += packet.length;
          assembly.timer.refresh();
          if (assembly.bytes < assembly.expected) return;
          clearTimeout(assembly.timer);
          packet = Buffer.concat(assembly.parts, assembly.bytes);
          assembly = undefined;
        }
        if (packet.length < 5) throw new Error('Invalid media package');
        const headerSize = packet.readUInt32BE(0);
        if (headerSize > 4096 || headerSize + 4 >= packet.length)
          throw new Error('Invalid media header');
        const meta = JSON.parse(
          packet.subarray(4, headerSize + 4).toString('utf8'),
        );
        if (
          meta.sessionId !== this.recording.takeId ||
          meta.container !== 'webm-stream' ||
          !this.expectedUploads.has(owner.peer.id) ||
          this.finishedUploads.has(owner.peer.id)
        )
          throw new Error('Unauthorized recording take');
        const digest = createHash('sha256').update(packet).digest('hex');
        const previous = owner.lastPackages.get(meta.kind);
        if (previous?.digest === digest) {
          if (ws.readyState === WebSocket.OPEN) ws.send(previous.ack);
          return;
        }
        if (!this.options.writeSegment)
          throw new Error('Recording uploads unavailable');
        const result = await this.options
          .writeSegment({
            ...meta,
            participantId: owner.peer.id,
            bytes: Uint8Array.from(packet.subarray(headerSize + 4)).buffer,
          })
          .catch(() => {
            throw new Error(
              'Host could not persist this package. Check host storage and recording status.',
            );
          });
        owner.lastPackageAt = Date.now();
        if (owner.peer.recordingStalled) {
          owner.peer.recordingStalled = false;
          this.broadcast();
        }
        const ack = JSON.stringify({
          type: 'ack',
          kind: meta.kind,
          sequence: meta.sequence,
          ...(meta.epoch ? { epoch: meta.epoch } : {}),
          result,
          recording: this.recordingView(),
        });
        owner.lastPackages.set(meta.kind, { digest, ack });
        if (ws.readyState === WebSocket.OPEN) ws.send(ack);
      } catch (error) {
        reply({
          type: 'error',
          message:
            error instanceof Error ? error.message : 'Media upload failed',
        });
        ws.close(1008, 'Media upload rejected');
      } finally {
        busy = false;
      }
    });
    ws.on('close', () => {
      clearTimeout(timer);
      if (assembly) clearTimeout(assembly.timer);
      this.mediaSockets.delete(ws);
    });
    ws.on('error', () => ws.close());
  }
  async close() {
    this.closing = true;
    clearInterval(this.healthTimer);
    clearInterval(this.idleTimer);
    const clients = [...this.clients];
    await Promise.all(
      clients.map(
        (c) =>
          new Promise<void>((resolve) => {
            clearTimeout(c.timer);
            if (c.ws.readyState === WebSocket.CLOSED) {
              resolve();
              return;
            }
            const timer = setTimeout(() => {
              c.ws.terminate();
              resolve();
            }, 250);
            c.ws.once('close', () => {
              clearTimeout(timer);
              resolve();
            });
            c.ws.close(4004, 'Host closed the studio');
          }),
      ),
    );
    this.clients.clear();
    for (const ws of this.mediaSockets) ws.terminate();
    for (const ws of this.liveSockets) ws.terminate();
    this.liveOwners.clear();
    this.liveRoutes.clear();
    this.liveWss?.close();
    this.mediaWss?.close();
    this.wss?.close();
    const server = this.http;
    this.http = undefined;
    this.room = undefined;
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
}
