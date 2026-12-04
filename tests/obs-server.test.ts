import { it, expect } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { ObsServer } from '../native/obs/server';
async function connect(endpoint: string, auth: unknown, native = false) {
  const socket = new WebSocket(
    endpoint.replace('http:', 'ws:') + '/obs/socket',
    { origin: native ? 'studio://app' : endpoint },
  );
  const messages: Record<string, unknown>[] = [];
  socket.on('message', (data) => messages.push(JSON.parse(String(data))));
  await once(socket, 'open');
  socket.send(JSON.stringify(auth));
  return { socket, messages };
}
async function until(condition: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('OBS condition not reached');
}
it('isolates read-only source capabilities, revokes feeds and rotates links without room participants', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-obs-'));
  await writeFile(join(root, 'index.html'), '<title>OBS output</title>');
  const server = new ObsServer(root, 'studio://app');
  try {
    const status = await server.start(),
      source = randomUUID(),
      other = randomUUID();
    server.setSources([
      { id: source, name: 'Host' },
      { id: other, name: 'Guest' },
    ]);
    const current = server.status(),
      url = new URL(current.sources[0].url),
      cap = new URLSearchParams(url.hash.slice(1)).get('obs');
    expect((await fetch(current.endpoint!)).status).toBe(200);
    for (const path of [
      '/native',
      '/rooms',
      '/session.json',
      '/assets/../session.json',
    ])
      expect((await fetch(current.endpoint + path)).status).toBe(404);
    const publisher = await connect(
      status.endpoint!,
      { type: 'auth', role: 'publisher', token: status.publisherToken },
      true,
    );
    await until(() => publisher.messages.some((m) => m.type === 'ready'));
    const viewer = await connect(status.endpoint!, {
      type: 'auth',
      role: 'viewer',
      token: cap,
      source,
    });
    await until(() => viewer.messages.some((m) => m.type === 'welcome'));
    const welcome = viewer.messages.find((m) => m.type === 'welcome')!;
    expect(welcome.sources).toEqual([{ id: source, name: 'Host' }]);
    const signal = {
      description: { type: 'offer', sdp: 'synthetic bounded offer' },
    };
    publisher.socket.send(
      JSON.stringify({
        type: 'signal',
        viewer: welcome.viewer,
        source,
        signal,
      }),
    );
    await until(() => viewer.messages.some((m) => m.type === 'signal'));
    publisher.socket.send(
      JSON.stringify({
        type: 'signal',
        viewer: welcome.viewer,
        source: other,
        signal,
      }),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(viewer.messages.filter((m) => m.type === 'signal')).toHaveLength(1);
    // Viewer cannot use a source capability as publisher authority or administer a studio.
    viewer.socket.send(JSON.stringify({ type: 'recording', active: true }));
    await once(viewer.socket, 'close');
    const rejected = await connect(status.endpoint!, {
      type: 'auth',
      role: 'publisher',
      token: status.publisherToken,
    });
    expect((await once(rejected.socket, 'close'))[0]).toBe(1008);
    const revoked = await connect(status.endpoint!, {
      type: 'auth',
      role: 'viewer',
      token: cap,
      source,
    });
    await until(() => revoked.messages.some((m) => m.type === 'welcome'));
    const closed = once(revoked.socket, 'close');
    server.setSources([{ id: other, name: 'Guest' }]);
    expect((await closed)[0]).toBe(4003);
    server.setSources([{ id: source, name: 'Host' }]);
    expect(server.status().sources[0].url).not.toBe(url.href);
    const group = new URL(server.status().groupUrl!),
      groupCap = new URLSearchParams(group.hash.slice(1)).get('obs');
    const groupViewer = await connect(status.endpoint!, {
      type: 'auth',
      role: 'viewer',
      token: groupCap,
      source: 'group',
    });
    await until(() => groupViewer.messages.some((m) => m.type === 'welcome'));
    const rotated = once(groupViewer.socket, 'close');
    server.rotate();
    expect((await rotated)[0]).toBe(4003);
    expect(server.status().groupUrl).not.toBe(group.href);
  } finally {
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});
