import { createServer, type Server } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import {
  randomBytes,
  randomUUID,
  timingSafeEqual,
  createHash,
} from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  isRecord,
  rateAllowed,
  MAX_MESSAGE_BYTES,
} from '../../packages/protocol/src/index.ts';
import {
  obsId,
  obsToken,
  obsSignal,
  type ObsSource,
  type ObsStatus,
} from '../../packages/protocol/src/obs.ts';
const token = () => randomBytes(32).toString('hex');
const equal = (a: string, b: string) =>
  timingSafeEqual(
    createHash('sha256').update(a).digest(),
    createHash('sha256').update(b).digest(),
  );
type Viewer = { id: string; socket: WebSocket; source: string };
/** OBS has a separate loopback listener. The public tunnel never forwards it. */
export class ObsServer {
  private http?: Server;
  private wss?: WebSocketServer;
  private publisher?: WebSocket;
  private sockets = new Set<WebSocket>();
  private viewers = new Map<string, Viewer>();
  private sources = new Map<string, ObsSource & { token: string }>();
  private publisherToken = token();
  private groupToken = token();
  private origin = '';
  private closing = false;
  constructor(
    private assets: string,
    private appOrigin: string,
  ) {}
  status(): ObsStatus {
    return {
      enabled: !!this.http,
      endpoint: this.origin,
      publisherToken: this.publisherToken,
      groupUrl: this.url('group', this.groupToken),
      sources: [...this.sources.values()].map(({ id, name, token }) => ({
        id,
        name,
        url: this.url(id, token),
      })),
      viewers: this.viewers.size,
    };
  }
  private url(source: string, token: string) {
    return `${this.origin}/#obs=${token}&source=${source}`;
  }
  setSources(sources: ObsSource[]) {
    const allowed = new Map(
      sources
        .filter((s) => obsId(s.id) && s.name.length <= 60)
        .slice(0, 4)
        .map((s) => [s.id, s]),
    );
    const before = JSON.stringify(
      [...this.sources.values()].map(({ id, name }) => ({ id, name })),
    );
    for (const id of this.sources.keys())
      if (!allowed.has(id)) this.sources.delete(id);
    for (const [id, source] of allowed)
      this.sources.set(id, {
        ...source,
        token: this.sources.get(id)?.token || token(),
      });
    if (
      before ===
      JSON.stringify(
        [...this.sources.values()].map(({ id, name }) => ({ id, name })),
      )
    )
      return;
    for (const viewer of this.viewers.values()) {
      if (viewer.source !== 'group' && !this.sources.has(viewer.source)) {
        this.send(this.publisher, { type: 'viewer-left', viewer: viewer.id });
        viewer.socket.close(4003, 'Source permission withdrawn');
        continue;
      }
      this.send(viewer.socket, {
        type: 'sources',
        sources: this.targets(viewer),
      });
      this.send(this.publisher, {
        type: 'viewer',
        viewer: viewer.id,
        sources: this.targets(viewer),
      });
    }
  }
  rotate() {
    this.groupToken = token();
    for (const source of this.sources.values()) source.token = token();
    for (const viewer of this.viewers.values()) {
      this.send(this.publisher, { type: 'viewer-left', viewer: viewer.id });
      viewer.socket.close(4003, 'OBS links rotated');
    }
  }
  private targets(viewer: Viewer): ObsSource[] {
    return [...this.sources.values()]
      .filter((s) => viewer.source === 'group' || viewer.source === s.id)
      .map(({ id, name }) => ({ id, name }));
  }
  private send(socket: WebSocket | undefined, message: unknown) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 128 * 1024) {
      socket.close(1008, 'Slow OBS signaling');
      return;
    }
    socket.send(JSON.stringify(message));
  }
  async start() {
    if (this.http) return this.status();
    const root = await realpath(this.assets);
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_MESSAGE_BYTES,
      perMessageDeflate: false,
    });
    this.http = createServer(async (req, res) => {
      if (req.headers.host !== new URL(this.origin).host) {
        res.writeHead(403).end();
        return;
      }
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self' ws:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      );
      res.setHeader(
        'Permissions-Policy',
        'camera=(), microphone=(), display-capture=()',
      );
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (!['GET', 'HEAD'].includes(req.method || '')) {
        res.writeHead(405).end();
        return;
      }
      try {
        const path = decodeURIComponent(
          new URL(req.url || '/', this.origin).pathname,
        );
        if (path !== '/' && !/^\/assets\/[a-zA-Z0-9_.-]+$/.test(path)) {
          res.writeHead(404).end();
          return;
        }
        const file = await realpath(
          resolve(root, path === '/' ? 'index.html' : path.slice(1)),
        );
        if (!file.startsWith(root + sep)) throw new Error('Invalid asset');
        const bytes = await readFile(file);
        res.setHeader(
          'Content-Type',
          (
            {
              '.html': 'text/html; charset=utf-8',
              '.js': 'text/javascript; charset=utf-8',
              '.css': 'text/css; charset=utf-8',
              '.wasm': 'application/wasm',
              '.txt': 'text/plain',
            } as Record<string, string>
          )[extname(file)] || 'application/octet-stream',
        );
        res.end(req.method === 'HEAD' ? undefined : bytes);
      } catch {
        res.writeHead(404).end();
      }
    });
    this.http.maxConnections = 24;
    this.http.headersTimeout = 10000;
    this.http.requestTimeout = 10000;
    this.http.on('upgrade', (req, socket, head) => {
      if (
        this.closing ||
        req.url !== '/obs/socket' ||
        req.headers.host !== new URL(this.origin).host ||
        ![this.origin, this.appOrigin].includes(req.headers.origin || '') ||
        this.sockets.size >= 12
      ) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      this.wss!.handleUpgrade(req, socket, head, (ws) =>
        this.accept(ws, req.headers.origin!),
      );
    });
    await new Promise<void>((ok, fail) => {
      this.http!.once('error', fail);
      this.http!.listen(0, '127.0.0.1', () => {
        this.http!.removeListener('error', fail);
        ok();
      });
    });
    const address = this.http.address();
    if (!address || typeof address === 'string') throw new Error('No OBS port');
    this.origin = `http://127.0.0.1:${address.port}`;
    return this.status();
  }
  private accept(socket: WebSocket, origin: string) {
    this.sockets.add(socket);
    let viewer: Viewer | undefined,
      publisher = false,
      authenticated = false;
    const rate = { window: Date.now(), count: 0 };
    const timer = setTimeout(
      () => socket.close(1008, 'OBS authentication timeout'),
      10000,
    );
    socket.on('message', (raw, binary) => {
      try {
        if (binary || !rateAllowed(rate, Date.now(), 1200))
          throw new Error('Invalid OBS signaling');
        const message: unknown = JSON.parse(raw.toString());
        if (!isRecord(message)) throw new Error('Invalid OBS message');
        if (!authenticated) {
          if (message.type !== 'auth' || !obsToken(message.token))
            throw new Error('Authenticate OBS first');
          publisher =
            message.role === 'publisher' &&
            origin === this.appOrigin &&
            equal(message.token, this.publisherToken);
          if (!publisher) {
            if (
              message.role !== 'viewer' ||
              (message.source !== 'group' && !obsId(message.source))
            )
              throw new Error('Invalid OBS role');
            const source = message.source as string;
            const expected =
              source === 'group'
                ? this.groupToken
                : this.sources.get(source)?.token;
            if (
              !expected ||
              !equal(message.token, expected) ||
              this.viewers.size >= 8 ||
              [...this.viewers.values()].filter((v) => v.source === source)
                .length >= 2
            )
              throw new Error('OBS access denied');
            viewer = { id: randomUUID(), socket, source };
            this.viewers.set(viewer.id, viewer);
            this.send(socket, {
              type: 'welcome',
              viewer: viewer.id,
              sources: this.targets(viewer),
              publisher: !!this.publisher,
            });
            this.send(this.publisher, {
              type: 'viewer',
              viewer: viewer.id,
              sources: this.targets(viewer),
            });
          } else {
            this.publisher?.close(4001, 'OBS publisher replaced');
            this.publisher = socket;
            this.send(socket, {
              type: 'ready',
              viewers: [...this.viewers.values()].map((v) => ({
                viewer: v.id,
                sources: this.targets(v),
              })),
            });
            for (const v of this.viewers.values())
              this.send(v.socket, {
                type: 'sources',
                sources: this.targets(v),
              });
          }
          authenticated = true;
          clearTimeout(timer);
          return;
        }
        if (!obsSignal(message)) throw new Error('OBS is read-only signaling');
        if (publisher) {
          if (this.publisher !== socket)
            throw new Error('OBS publisher revoked');
          const target = this.viewers.get(message.viewer);
          if (
            !target ||
            !this.targets(target).some((s) => s.id === message.source)
          )
            return;
          this.send(target.socket, message);
        } else {
          if (
            !viewer ||
            message.viewer !== viewer.id ||
            !this.targets(viewer).some((s) => s.id === message.source)
          )
            throw new Error('OBS source not allowed');
          this.send(this.publisher, message);
        }
      } catch {
        socket.close(1008, 'OBS access denied');
      }
    });
    socket.on('close', () => {
      clearTimeout(timer);
      this.sockets.delete(socket);
      if (viewer) {
        this.viewers.delete(viewer.id);
        this.send(this.publisher, { type: 'viewer-left', viewer: viewer.id });
      }
      if (this.publisher === socket) {
        this.publisher = undefined;
        for (const v of this.viewers.values())
          this.send(v.socket, { type: 'publisher', connected: false });
      }
    });
    socket.on('error', () => socket.close());
  }
  async close() {
    this.closing = true;
    await Promise.all(
      [...this.sockets].map(
        (socket) =>
          new Promise<void>((resolve) => {
            if (socket.readyState === WebSocket.CLOSED) {
              resolve();
              return;
            }
            const timer = setTimeout(() => {
              socket.terminate();
              resolve();
            }, 250);
            socket.once('close', () => {
              clearTimeout(timer);
              resolve();
            });
            socket.close(4003, 'OBS output disabled');
          }),
      ),
    );
    this.viewers.clear();
    this.publisher = undefined;
    this.wss?.close();
    const server = this.http;
    this.http = undefined;
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  }
}
