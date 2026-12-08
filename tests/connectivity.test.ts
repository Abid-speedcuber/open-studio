import { it, expect } from 'vitest';
import {
  validateEndpoint,
  recordingQuotaBytes,
  validateSettings,
} from '../native/server/connectivity';
import { validIceConfig } from '../packages/protocol/src/index';
it('accepts trusted HTTPS origins and loopback HTTP only', () => {
  expect(validateEndpoint('https://studio.example').origin).toBe(
    'https://studio.example',
  );
  expect(validateEndpoint('http://127.0.0.1:8787').port).toBe('8787');
  for (const url of [
    'http://192.168.1.2',
    'file:///etc/passwd',
    'https://user:secret@example.com',
    'https://example.com/path',
    'https://example.com?token=secret',
  ])
    expect(() => validateEndpoint(url)).toThrow();
});
it('requires explicit trusted endpoint for network listeners and TURN for relay-only', () => {
  const settings = {
    publicUrl: '',
    listenHost: '127.0.0.1',
    port: 0,
    quotaGiB: 50,
    iceConfig: { iceServers: [], iceTransportPolicy: 'all' },
  };
  expect(validateSettings(settings).listenHost).toBe('127.0.0.1');
  expect(() =>
    validateSettings({ ...settings, listenHost: '0.0.0.0' }),
  ).toThrow('HTTPS');
  expect(() =>
    validateSettings({
      ...settings,
      iceConfig: { iceServers: [], iceTransportPolicy: 'relay' },
    }),
  ).toThrow('TURN');
});
it('validates ICE configuration without a mandatory provider', () => {
  expect(
    validIceConfig({
      iceServers: [
        {
          urls: 'turns:relay.example:5349',
          username: 'temporary',
          credential: 'secret',
        },
      ],
      iceTransportPolicy: 'relay',
    }),
  ).toBe(true);
  expect(
    validIceConfig({
      iceServers: [{ urls: 'https://arbitrary-service' }],
      iceTransportPolicy: 'all',
    }),
  ).toBe(false);
  expect(validIceConfig({ iceServers: [], iceTransportPolicy: 'all' })).toBe(
    true,
  );
});

it('adds public STUN only for remote studios unless opted out', async () => {
  const { effectiveIceServers } = await import('../native/server/connectivity');
  const { defaultPreferences } =
    await import('../packages/platform/src/preferences');
  const local = structuredClone(defaultPreferences.host);
  expect(effectiveIceServers(local)).toEqual([]);
  expect(
    effectiveIceServers({ ...local, connectionMode: 'ngrok' }),
  ).toContainEqual({ urls: 'stun:stun.cloudflare.com:3478' });
  expect(
    effectiveIceServers({
      ...local,
      connectionMode: 'ngrok',
      publicStun: false,
    }),
  ).toEqual([]);
  expect(effectiveIceServers({ ...local, connectionMode: undefined })).toEqual(
    [],
  );
});

it('accepts unlimited storage without losing optional finite budgets or validation', async () => {
  const { defaultPreferences } =
    await import('../packages/platform/src/preferences');
  const settings = structuredClone(defaultPreferences.host);
  expect(validateSettings(settings).quotaGiB).toBe(0);
  const unlimited = recordingQuotaBytes(settings.quotaGiB);
  expect(unlimited).toBe(Infinity);
  expect(unlimited / 2).toBe(Infinity);
  expect(recordingQuotaBytes(10)).toBe(10 * 1024 ** 3);
  for (const quotaGiB of [-1, 0.001, NaN, Infinity, 10001])
    expect(() => validateSettings({ ...settings, quotaGiB })).toThrow();
});
