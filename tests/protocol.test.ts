import { describe, it, expect } from 'vitest';
import {
  parseClient,
  parseServer,
  MAX_MESSAGE_BYTES,
  rateAllowed,
  randomToken,
  digest,
} from '../packages/protocol/src/index';
const encode = (v: unknown) => JSON.stringify(v);
describe('signaling trust boundary', () => {
  it('accepts bounded authenticated and negotiated messages', () => {
    expect(
      parseClient(
        encode({ v: 1, type: 'auth', token: 'a'.repeat(64), name: ' Guest ' }),
      ),
    ).toEqual({ v: 1, type: 'auth', token: 'a'.repeat(64), name: 'Guest' });
    expect(
      parseClient(
        encode({
          v: 1,
          type: 'signal',
          to: 'peer-1',
          signal: { description: { type: 'offer', sdp: 'v=0' } },
        }),
      ).type,
    ).toBe('signal');
  });
  it.each([
    { v: 2, type: 'lock', locked: true },
    { v: 1, type: 'auth', token: 'weak', name: 'x' },
    { v: 1, type: 'auth', token: 'a'.repeat(64), name: ' ' },
    {
      v: 1,
      type: 'signal',
      to: 'x',
      signal: { description: { type: 'rollback', sdp: 'x' } },
    },
    {
      v: 1,
      type: 'signal',
      to: 'x',
      signal: { candidate: { candidate: 'x', sdpMLineIndex: -1 } },
    },
    { v: 1, type: 'recording', data: 'media' },
    { v: 1, type: 'lock', locked: 'false' },
    null,
    [],
  ])('rejects invalid envelope %j', (m) => {
    expect(() => parseClient(encode(m))).toThrow();
  });
  it('rejects oversized UTF-8 payloads before JSON parsing', () =>
    expect(() => parseClient('é'.repeat(MAX_MESSAGE_BYTES))).toThrow(
      'too large',
    ));
  it('validates untrusted server rosters and signals', () => {
    expect(() =>
      parseServer(
        encode({
          v: 1,
          type: 'roster',
          locked: false,
          peers: [{ id: 'x', name: 'A', role: 'admin', admitted: true }],
        }),
      ),
    ).toThrow();
    expect(
      parseServer(
        encode({ v: 1, type: 'welcome', self: 'x', locked: false, peers: [] }),
      ).type,
    ).toBe('welcome');
  });
  it('limits and resets fixed windows', () => {
    const s = { window: 0, count: 0 };
    for (let i = 0; i < 3; i++) expect(rateAllowed(s, 1, 3)).toBe(true);
    expect(rateAllowed(s, 2, 3)).toBe(false);
    expect(rateAllowed(s, 60000, 3)).toBe(true);
  });
  it('creates distinct 256-bit tokens and deterministic hashes', async () => {
    const a = randomToken(),
      b = randomToken();
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(a).not.toBe(b);
    expect(await digest(a)).toBe(await digest(a));
    expect(await digest(a)).not.toBe(a);
  });
});

it('preserves bounded capture-stop causes and rejects arbitrary cause values', () => {
  expect(
    parseClient(
      JSON.stringify({
        v: 1,
        type: 'consent',
        allow: false,
        cause: 'capture-error',
      }),
    ),
  ).toMatchObject({ cause: 'capture-error' });
  expect(
    parseClient(
      JSON.stringify({
        v: 1,
        type: 'recording',
        active: false,
        cause: 'capture-change',
      }),
    ),
  ).toMatchObject({ cause: 'capture-change' });
  expect(() =>
    parseClient(
      JSON.stringify({
        v: 1,
        type: 'recording',
        active: false,
        cause: 'anything',
      }),
    ),
  ).toThrow();
});

it('accepts scoped recording negotiation but rejects recording payloads on signaling', () => {
  const message = {
    v: 1,
    type: 'recording-signal',
    to: 'host',
    signal: {
      connection: '12345678-1234-1234-1234-123456789abc',
      signal: { description: { type: 'offer', sdp: 'v=0' } },
    },
  };
  expect(parseClient(JSON.stringify(message))).toEqual(message);
  expect(() =>
    parseClient(
      JSON.stringify({
        ...message,
        signal: { type: 'package', bytes: [1, 2, 3] },
      }),
    ),
  ).toThrow();
});

it('requires the known join permission notice version when accepting recording/broadcast at entry', () => {
  const message = {
    v: 1,
    type: 'auth',
    token: 'a'.repeat(64),
    name: 'Guest',
    joinConsent: 'recording-and-broadcast-v1',
  };
  expect(parseClient(JSON.stringify(message))).toEqual(message);
  expect(() =>
    parseClient(JSON.stringify({ ...message, joinConsent: true })),
  ).toThrow();
});

it('recognizes a bounded terminal studio-ended message', () => {
  expect(
    parseServer(
      JSON.stringify({
        v: 1,
        type: 'studio-ended',
        reason: 'The host ended the studio.',
      }),
    ),
  ).toMatchObject({ type: 'studio-ended' });
  expect(() =>
    parseServer(
      JSON.stringify({ v: 1, type: 'studio-ended', reason: 'x'.repeat(201) }),
    ),
  ).toThrow();
});
