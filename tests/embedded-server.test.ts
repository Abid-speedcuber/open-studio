import { it, expect, afterEach, vi } from 'vitest';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { request } from 'node:http';
import { WebSocket } from 'ws';
import { encodePackage } from '../packages/recording/src/upload';
import { randomUUID } from 'node:crypto';
import {
  EmbeddedServer,
  type EmbeddedOptions,
} from '../native/server/embedded';
import {
  parseServer,
  type ServerMessage,
  type IceConfig,
} from '../packages/protocol/src/index';
const fixtures: { server: EmbeddedServer; root: string }[] = [];
afterEach(async () => {
  for (const { server, root } of fixtures.splice(0)) {
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});
async function fixture(
  lifetime = 60000,
  iceServers: IceConfig['iceServers'] = [],
  options: Partial<EmbeddedOptions> = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'studio-server-'));
  await writeFile(join(root, 'index.html'), '<title>Guest</title>');
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'assets', 'app.js'), 'console.log(1)');
  const server = new EmbeddedServer({
    ...options,
    assets: root,
    appOrigin: 'studio://app',
    inviteLifetimeMs: lifetime,
    iceServers,
  });
  fixtures.push({ server, root });
  const room = server.createRoom();
  const origin = await server.start();
  return { server, room, origin };
}
async function client(
  origin: string,
  room: string,
  token: string,
  name = 'Guest',
  native = false,
) {
  const ws = new WebSocket(
    `${origin.replace('http:', 'ws:')}/rooms/${room}/socket`,
    { origin: native ? 'studio://app' : origin },
  );
  const messages: ServerMessage[] = [];
  ws.on('message', (raw) => messages.push(parseServer(String(raw))));
  await once(ws, 'open');
  ws.send(JSON.stringify({ v: 1, type: 'auth', token, name }));
  await wait(() =>
    messages.some((m) => m.type === 'welcome' || m.type === 'error'),
  );
  return { ws, messages };
}
async function wait(predicate: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('Condition not reached');
}
it('serves only guest assets and has no public creation, upload or native IPC endpoint', async () => {
  const { origin } = await fixture();
  expect((await fetch(origin)).status).toBe(200);
  expect((await fetch(origin + '/assets/app.js')).status).toBe(200);
  for (const path of [
    '/rooms',
    '/native',
    '/recordings',
    '/.env',
    '/assets/../../package.json',
  ])
    expect((await fetch(origin + path, { method: 'POST' })).status).toBe(405);
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(
      origin + '/health',
      { headers: { Host: 'attacker.example' } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on('error', reject);
    req.end();
  });
  expect(status).toBe(403);
});
it('requires native origin for host capabilities and rejects invalid invites', async () => {
  const { room, origin } = await fixture();
  const a = await client(origin, room.id, room.hostToken);
  expect(
    a.messages.some((m) => m.type === 'error' && m.message.includes('native')),
  ).toBe(true);
  const b = await client(origin, room.id, '0'.repeat(64));
  expect(
    b.messages.some((m) => m.type === 'error' && m.message.includes('invalid')),
  ).toBe(true);
});
it('enforces admission, consent and host-only recording control', async () => {
  const { room, origin } = await fixture();
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken);
  const welcome = guest.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No guest');
  host.ws.send(JSON.stringify({ v: 1, type: 'admit', peer: welcome.self }));
  await wait(() =>
    guest.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.peers.find((p) => p.id === welcome.self)?.admitted,
    ),
  );
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() =>
    host.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.peers.find((p) => p.id === welcome.self)?.consent,
    ),
  );
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    guest.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: false }));
  await wait(() => {
    const last = host.messages.at(-1);
    return (
      last?.type === 'roster' &&
      !!last.recording?.active &&
      !last.peers.some((p) => p.id === welcome.self)
    );
  });
});

it('starts the host take while unconsenting guests wait rather than blocking it', async () => {
  const { room, origin } = await fixture();
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken);
  const welcome = guest.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No guest');
  host.ws.send(JSON.stringify({ v: 1, type: 'admit', peer: welcome.self }));
  await wait(() =>
    guest.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.peers.some((p) => p.id === welcome.self && p.admitted),
    ),
  );
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    host.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.recording?.active === true &&
        m.peers.some((p) => p.role === 'guest' && !p.admitted),
    ),
  );
});
it('expires invitation capabilities and closes every socket on shutdown', async () => {
  const { server, room, origin } = await fixture(1);
  await new Promise((r) => setTimeout(r, 10));
  const guest = await client(origin, room.id, room.guestToken);
  expect(
    guest.messages.some(
      (m) => m.type === 'error' && m.message.includes('expired'),
    ),
  ).toBe(true);
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const closed = once(host.ws, 'close');
  await server.close();
  await closed;
  expect(server.active).toBe(false);
  await expect(fetch(origin + '/health')).rejects.toThrow();
});
it('bounds oversized and binary recording payloads on public signaling', async () => {
  const { room, origin } = await fixture();
  const guest = await client(origin, room.id, room.guestToken);
  const closed = once(guest.ws, 'close');
  guest.ws.send(Buffer.from('recording file'));
  await closed;
  expect(
    guest.messages.some(
      (m) => m.type === 'error' && m.message.includes('No media'),
    ),
  ).toBe(true);
  const ws = new WebSocket(
    `${origin.replace('http:', 'ws:')}/rooms/${room.id}/socket`,
    { origin },
  );
  await once(ws, 'open');
  const oversizeClosed = once(ws, 'close');
  ws.send('a'.repeat(25000));
  await oversizeClosed;
});

it('does not disclose relay credentials through public runtime configuration', async () => {
  const { room, origin } = await fixture(60000, [
    {
      urls: 'turns:relay.example:5349',
      username: 'temporary',
      credential: 'private-relay-secret',
    },
  ]);
  expect(
    await (await fetch(origin + '/runtime-config.json')).text(),
  ).not.toContain('private-relay-secret');
  const guest = await client(origin, room.id, room.guestToken);
  const welcome = guest.messages.find((m) => m.type === 'welcome');
  expect(
    welcome?.type === 'welcome' && welcome.iceConfig?.iceServers[0].credential,
  ).toBe('private-relay-secret');
});
it('an unauthenticated network probe cannot stop an authorized take', async () => {
  const { room, origin } = await fixture();
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken);
  const welcome = guest.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No guest');
  host.ws.send(JSON.stringify({ v: 1, type: 'admit', peer: welcome.self }));
  await wait(() =>
    guest.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.peers.some((p) => p.id === welcome.self && p.admitted),
    ),
  );
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() =>
    host.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.peers.some((p) => p.id === welcome.self && p.consent),
    ),
  );
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    guest.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  const probe = new WebSocket(
    `${origin.replace('http:', 'ws:')}/rooms/${room.id}/socket`,
    { origin },
  );
  await once(probe, 'open');
  const closed = once(probe, 'close');
  probe.close();
  await closed;
  host.ws.send(JSON.stringify({ v: 1, type: 'lock', locked: true }));
  await wait(() => {
    const last = host.messages.at(-1);
    return last?.type === 'roster' && last.locked;
  });
  const last = host.messages.at(-1);
  expect(last?.type === 'roster' && last.recording?.active).toBe(true);
});

it('gates late admission on consent without interrupting the current take', async () => {
  const addParticipant = vi.fn(async () => {});
  const { server, room, origin } = await fixture(60000, [], { addParticipant });
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const first = await client(origin, room.id, room.guestToken, 'First');
  const welcome = first.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No guest');
  first.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  host.ws.send(JSON.stringify({ v: 1, type: 'admit', peer: welcome.self }));
  await wait(() => {
    const last = host.messages.at(-1);
    return (
      last?.type === 'roster' &&
      last.peers.some((p) => p.id === welcome.self && p.admitted && p.consent)
    );
  });
  const takeId = randomUUID();
  server.prepareRecording(takeId);
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    first.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  const late = await client(origin, room.id, room.guestToken, 'Late');
  const lateWelcome = late.messages.find((m) => m.type === 'welcome');
  if (lateWelcome?.type !== 'welcome') throw new Error('No newcomer');
  host.ws.send(JSON.stringify({ v: 1, type: 'admit', peer: lateWelcome.self }));
  await wait(() =>
    host.messages.some(
      (m) => m.type === 'error' && m.message.includes('accept recording'),
    ),
  );
  expect(addParticipant).not.toHaveBeenCalled();
  late.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() => {
    const last = host.messages.at(-1);
    return (
      last?.type === 'roster' &&
      last.peers.some((p) => p.id === lateWelcome.self && p.consent)
    );
  });
  host.ws.send(JSON.stringify({ v: 1, type: 'admit', peer: lateWelcome.self }));
  await wait(() => {
    const last = late.messages.at(-1);
    return (
      last?.type === 'roster' &&
      last.peers.some((p) => p.id === lateWelcome.self && p.admitted)
    );
  });
  const last = host.messages.at(-1);
  expect(last?.type === 'roster' && last.recording).toMatchObject({
    active: true,
    takeId,
  });
  expect(addParticipant).toHaveBeenCalledWith({
    id: lateWelcome.self,
    name: 'Late',
  });
});
it('binds media to consenting participants, acknowledges persistence and deduplicates lost ACK retries', async () => {
  let release!: () => void;
  const persisted = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writeSegment = vi.fn(async () => {
    await persisted;
    return { bytes: 3, segments: 1 };
  });
  const { server, room, origin } = await fixture(60000, [], { writeSegment });
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken);
  const welcome = guest.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No guest');
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  host.ws.send(JSON.stringify({ v: 1, type: 'admit', peer: welcome.self }));
  await wait(() => {
    const last = host.messages.at(-1);
    return (
      last?.type === 'roster' &&
      last.peers.some((p) => p.id === welcome.self && p.admitted && p.consent)
    );
  });
  const takeId = randomUUID();
  server.prepareRecording(takeId);
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    guest.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  const socket = new WebSocket(
    `${origin.replace('http:', 'ws:')}/rooms/${room.id}/media`,
    { origin },
  );
  const messages: { type: string }[] = [];
  socket.on('message', (data) => messages.push(JSON.parse(String(data))));
  await once(socket, 'open');
  socket.send(JSON.stringify({ token: welcome.mediaToken }));
  await wait(() => messages.some((m) => m.type === 'ready'));
  const packet = encodePackage({
    sessionId: takeId,
    participantId: randomUUID(),
    kind: 'audio',
    sequence: 0,
    startMs: 0,
    endMs: 1000,
    mime: 'audio/webm;codecs=opus',
    container: 'webm-stream',
    bytes: new Uint8Array([1, 2, 3]).buffer,
  });
  socket.send(JSON.stringify({ type: 'package', bytes: packet.length }));
  await wait(() => messages.some((m) => m.type === 'package-ready'));
  socket.send(packet.subarray(0, 100));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(writeSegment).not.toHaveBeenCalled();
  socket.send(packet.subarray(100));
  await wait(() => writeSegment.mock.calls.length === 1);
  expect(messages.some((m) => m.type === 'ack')).toBe(false);
  release();
  await wait(() => messages.some((m) => m.type === 'ack'));
  expect(
    (writeSegment.mock.calls as unknown as [{ participantId: string }][])[0][0]
      .participantId,
  ).toBe(welcome.self);
  socket.send(packet);
  await wait(() => messages.filter((m) => m.type === 'ack').length === 2);
  expect(writeSegment).toHaveBeenCalledOnce();
  server.stopRecording();
  socket.send(JSON.stringify({ type: 'done', takeId }));
  await wait(() => messages.some((m) => m.type === 'done'));
  await server.drainUploads();
  socket.close();
  const invalid = new WebSocket(
    `${origin.replace('http:', 'ws:')}/rooms/${room.id}/media`,
    { origin },
  );
  await once(invalid, 'open');
  const closed = once(invalid, 'close');
  invalid.send(JSON.stringify({ token: room.guestToken }));
  await closed;
});

it('resumes the same admitted identity and consent while locked, but rejects an expired resume capability', async () => {
  const { room, origin } = await fixture(60000, [], { reconnectGraceMs: 150 });
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken);
  const welcome = guest.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No welcome');
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  host.ws.send(JSON.stringify({ v: 1, type: 'admit', peer: welcome.self }));
  await wait(() => {
    const last = host.messages.at(-1);
    return (
      last?.type === 'roster' &&
      last.peers.some((p) => p.id === welcome.self && p.consent && p.admitted)
    );
  });
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    guest.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  host.ws.send(JSON.stringify({ v: 1, type: 'lock', locked: true }));
  guest.ws.terminate();
  await wait(() => {
    const last = host.messages.at(-1);
    return (
      last?.type === 'roster' &&
      last.peers.some((p) => p.id === welcome.self && p.connected === false)
    );
  });
  const resumed = new WebSocket(
    `${origin.replace('http:', 'ws:')}/rooms/${room.id}/socket`,
    { origin },
  );
  await once(resumed, 'open');
  const response = once(resumed, 'message');
  resumed.send(
    JSON.stringify({
      v: 1,
      type: 'auth',
      token: room.guestToken,
      name: 'Guest',
      resume: welcome.resumeToken,
    }),
  );
  const message = parseServer(String((await response)[0]));
  expect(message.type).toBe('welcome');
  if (message.type !== 'welcome') throw new Error('No resume welcome');
  expect(message.self).toBe(welcome.self);
  expect(message.mediaToken).toBe(welcome.mediaToken);
  expect(message.peers.find((p) => p.id === message.self)).toMatchObject({
    admitted: true,
    consent: true,
    connected: true,
  });
  expect(message.recording?.active).toBe(true);
  resumed.terminate();
  await new Promise((resolve) => setTimeout(resolve, 220));
  const expired = new WebSocket(
    `${origin.replace('http:', 'ws:')}/rooms/${room.id}/socket`,
    { origin },
  );
  await once(expired, 'open');
  const rejection = once(expired, 'message');
  expired.send(
    JSON.stringify({
      v: 1,
      type: 'auth',
      token: room.guestToken,
      name: 'Guest',
      resume: welcome.resumeToken,
    }),
  );
  expect(parseServer(String((await rejection)[0]))).toMatchObject({
    type: 'error',
    message: expect.stringContaining('expired'),
  });
});
it('auto-admits ordinary guests, gates active-take arrivals and rate-limits targeted consent reminders', async () => {
  const { room, origin } = await fixture(60000, [], { autoAdmit: true });
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const first = await client(origin, room.id, room.guestToken);
  const welcome = first.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No guest');
  expect(welcome.peers.find((p) => p.id === welcome.self)?.admitted).toBe(true);
  host.ws.send(
    JSON.stringify({ v: 1, type: 'remind-consent', peer: welcome.self }),
  );
  await wait(() => first.messages.some((m) => m.type === 'consent-reminder'));
  host.ws.send(
    JSON.stringify({ v: 1, type: 'remind-consent', peer: welcome.self }),
  );
  first.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() => {
    const last = host.messages.at(-1);
    return (
      last?.type === 'roster' &&
      last.peers.some((p) => p.id === welcome.self && p.consent)
    );
  });
  expect(
    first.messages.filter((m) => m.type === 'consent-reminder'),
  ).toHaveLength(1);
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    first.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  const late = await client(origin, room.id, room.guestToken, 'Late');
  const lateWelcome = late.messages.find((m) => m.type === 'welcome');
  if (lateWelcome?.type !== 'welcome') throw new Error('No late welcome');
  expect(
    lateWelcome.peers.find((p) => p.id === lateWelcome.self)?.admitted,
  ).toBe(false);
  late.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() => {
    const last = late.messages.at(-1);
    return (
      last?.type === 'roster' &&
      last.peers.some(
        (p) => p.id === lateWelcome.self && p.admitted && p.consent,
      ) &&
      !!last.recording?.active
    );
  });
});

it('routes bounded live media only between admitted authenticated participants and revokes access on removal', async () => {
  const { room, origin } = await fixture(60000, [], { autoAdmit: true });
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken);
  const third = await client(origin, room.id, room.guestToken, 'Third');
  function welcome(c: typeof host) {
    const message = c.messages.find((m) => m.type === 'welcome');
    if (message?.type !== 'welcome' || !message.mediaToken)
      throw new Error('No welcome');
    return message;
  }
  async function live(c: typeof host, native = false) {
    const ws = new WebSocket(
      `${origin.replace('http:', 'ws:')}/rooms/${room.id}/live`,
      { origin: native ? 'studio://app' : origin },
    );
    const controls: { type: string; peer?: string }[] = [],
      packets: Buffer[] = [];
    ws.on('message', (raw, binary) =>
      binary
        ? packets.push(Buffer.from(raw as Buffer))
        : controls.push(JSON.parse(raw.toString())),
    );
    await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'auth', token: welcome(c).mediaToken }));
    await wait(() => controls.some((m) => m.type === 'ready'));
    return { ws, controls, packets };
  }
  const a = await live(host, true),
    b = await live(guest),
    c = await live(third);
  b.ws.send(JSON.stringify({ type: 'relay', peer: welcome(host).self }));
  await wait(() => a.controls.some((m) => m.type === 'route'));
  const pcm = Buffer.alloc(641);
  pcm[0] = 1;
  pcm.writeInt16LE(12345, 1);
  b.ws.send(pcm);
  await wait(() => a.packets.length === 1);
  expect(a.packets[0].subarray(0, 36).toString()).toBe(welcome(guest).self);
  expect(a.packets[0].subarray(36)).toEqual(pcm);
  expect(c.packets).toHaveLength(0);
  // Live routes survive a brief signaling interruption without creating another identity.
  guest.ws.close(4000, 'Synthetic reconnect');
  b.ws.send(Buffer.from([4]));
  await wait(() => a.packets.length === 2);
  const removed = once(b.ws, 'close');
  host.ws.send(
    JSON.stringify({ v: 1, type: 'remove', peer: welcome(guest).self }),
  );
  await removed;
  expect(b.ws.readyState).toBe(WebSocket.CLOSED);
  a.ws.close();
  c.ws.close();
});

it('rejects invitation tokens on the live relay and denies unadmitted publishers', async () => {
  const { room, origin } = await fixture();
  const guest = await client(origin, room.id, room.guestToken);
  const welcome = guest.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No guest');
  for (const token of [room.guestToken, welcome.mediaToken]) {
    const ws = new WebSocket(
      `${origin.replace('http:', 'ws:')}/rooms/${room.id}/live`,
      { origin },
    );
    await once(ws, 'open');
    const closed = once(ws, 'close');
    ws.send(JSON.stringify({ type: 'auth', token }));
    if (token === welcome.mediaToken) ws.send(Buffer.from([4]));
    const [code] = await closed;
    expect(code).toBe(1008);
  }
});

it('requires separate OBS permission and keeps source recording active when OBS permission changes', async () => {
  const onObsSources = vi.fn();
  const { server, room, origin } = await fixture(60000, [], {
    autoAdmit: true,
    onObsSources,
  });
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken, 'Guest');
  const welcome = guest.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No guest');
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() => {
    const last = guest.messages.at(-1);
    return (
      last?.type === 'roster' &&
      !!last.peers.find((p) => p.id === welcome.self)?.consent
    );
  });
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    guest.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  server.setObsActive(true);
  expect(onObsSources.mock.lastCall?.[0]).toHaveLength(1);
  guest.ws.send(JSON.stringify({ v: 1, type: 'obs-consent', allow: true }));
  await wait(() => onObsSources.mock.lastCall?.[0].length === 2);
  guest.ws.send(JSON.stringify({ v: 1, type: 'obs-consent', allow: false }));
  await wait(() => onObsSources.mock.lastCall?.[0].length === 1);
  const last = guest.messages.at(-1);
  expect(last?.type === 'roster' && last.recording?.active).toBe(true);
  server.setObsActive(false);
  expect(onObsSources.mock.lastCall?.[0]).toEqual([]);
});

it('distinguishes a lost host from an intentional recording stop after reconnect grace expires', async () => {
  const { room, origin, server } = await fixture(60000, [], {
    autoAdmit: true,
    reconnectGraceMs: 40,
  });
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken);
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() =>
    host.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.peers.some((p) => p.role === 'guest' && p.consent),
    ),
  );
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    guest.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  host.ws.terminate();
  await wait(() => server.recordingOutcome.interrupted === true);
  expect(server.recordingOutcome.stopReason).toContain('Host disconnected');
});

it('only lets the host approve recording exclusion and keeps the take running through approval and re-entry', async () => {
  const { room, origin, server } = await fixture(60000, [], {
    autoAdmit: true,
  });
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken);
  const welcome = guest.messages.find((m) => m.type === 'welcome');
  if (welcome?.type !== 'welcome') throw new Error('No guest');
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() =>
    host.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.peers.some((p) => p.id === welcome.self && p.consent),
    ),
  );
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    guest.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  guest.ws.send(JSON.stringify({ v: 1, type: 'request-recording-exclusion' }));
  await wait(() =>
    host.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.peers.some(
          (p) =>
            p.id === welcome.self &&
            p.exclusionRequested &&
            !p.recordingExempt &&
            p.consent,
        ),
    ),
  );
  host.ws.send(
    JSON.stringify({
      v: 1,
      type: 'recording-exclusion',
      peer: welcome.self,
      allow: true,
    }),
  );
  await wait(() =>
    guest.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.recording?.active &&
        m.peers.some((p) => p.id === welcome.self && p.recordingExempt),
    ),
  );
  host.ws.send(
    JSON.stringify({
      v: 1,
      type: 'recording-exclusion',
      peer: welcome.self,
      allow: false,
    }),
  );
  await wait(() =>
    guest.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.recording?.active &&
        m.peers.some(
          (p) => p.id === welcome.self && !p.recordingExempt && !p.admitted,
        ),
    ),
  );
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() => {
    const last = guest.messages.at(-1);
    return (
      last?.type === 'roster' &&
      !!last.recording?.active &&
      last.peers.some((p) => p.id === welcome.self && p.admitted && p.consent)
    );
  });
  expect(server.recordingOutcome.stopReason).toBeUndefined();
});

it('isolates a guest capture failure instead of ending the host take', async () => {
  const issues = vi.fn(async () => {});
  const { room, origin } = await fixture(60000, [], {
    autoAdmit: true,
    noteTrackIssue: issues,
  });
  const host = await client(origin, room.id, room.hostToken, 'Host', true);
  const guest = await client(origin, room.id, room.guestToken);
  guest.ws.send(JSON.stringify({ v: 1, type: 'consent', allow: true }));
  await wait(() =>
    host.messages.some(
      (m) =>
        m.type === 'roster' &&
        m.peers.some((p) => p.role === 'guest' && p.consent),
    ),
  );
  host.ws.send(JSON.stringify({ v: 1, type: 'recording', active: true }));
  await wait(() =>
    guest.messages.some((m) => m.type === 'roster' && m.recording?.active),
  );
  guest.ws.send(
    JSON.stringify({
      v: 1,
      type: 'consent',
      allow: false,
      cause: 'capture-error',
    }),
  );
  await wait(() => {
    const last = host.messages.at(-1);
    return (
      last?.type === 'roster' &&
      !!last.recording?.active &&
      last.peers.some(
        (p) => p.role === 'guest' && p.consent && p.recordingIssue,
      )
    );
  });
  expect(issues).toHaveBeenCalledOnce();
});
