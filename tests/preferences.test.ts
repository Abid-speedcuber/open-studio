import { it, expect, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  PreferencesStore,
  type SecretCodec,
} from '../native/settings/preferences';
import {
  defaultPreferences,
  validatePreferences,
} from '../packages/platform/src/preferences';
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
async function fixture(available = true) {
  const root = await mkdtemp(join(tmpdir(), 'studio-preferences-'));
  roots.push(root);
  const key = randomBytes(32);
  const codec: SecretCodec = {
    available: async () => available,
    seal: async (text) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const bytes = Buffer.concat([
        cipher.update(text, 'utf8'),
        cipher.final(),
      ]);
      return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
    },
    open: async (bytes) => {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        bytes.subarray(0, 12),
      );
      decipher.setAuthTag(bytes.subarray(12, 28));
      return (
        decipher.update(bytes.subarray(28)).toString() +
        decipher.final().toString()
      );
    },
  };
  return { root, codec };
}
it('remembers host and device choices across restarts without plaintext secrets', async () => {
  const { root, codec } = await fixture();
  const store = new PreferencesStore(root, codec);
  await store.load();
  const p = structuredClone(defaultPreferences);
  p.name = 'Host';
  p.microphoneId = 'microphone-123';
  p.host.connectionMode = 'ngrok';
  p.host.iceConfig.iceServers = [
    { urls: 'turns:relay.example:5349', credential: 'private-turn-credential' },
  ];
  await store.save(p);
  await store.setToken('private-ngrok-token');
  const json = await readFile(join(root, 'preferences.json'), 'utf8');
  expect(json).not.toContain('private-turn-credential');
  expect(json).not.toContain('private-ngrok-token');
  const fresh = new PreferencesStore(root, codec);
  expect(await fresh.load()).toMatchObject({
    name: 'Host',
    microphoneId: 'microphone-123',
    host: { connectionMode: 'ngrok' },
  });
  expect(fresh.get().host.iceConfig.iceServers[0].credential).toBe(
    'private-turn-credential',
  );
  expect(fresh.token()).toBe('private-ngrok-token');
});
it('keeps credentials in memory when an OS secret store is unavailable', async () => {
  const { root, codec } = await fixture(false);
  const store = new PreferencesStore(root, codec);
  await store.load();
  expect(await store.setToken('private-session-token')).toEqual({
    persisted: false,
  });
  expect(store.token()).toBe('private-session-token');
  await expect(readFile(join(root, 'secrets.bin'))).rejects.toThrow();
});
it('invalid preferences cannot overwrite a saved profile', async () => {
  const { root, codec } = await fixture();
  const store = new PreferencesStore(root, codec);
  await store.load();
  await store.save(defaultPreferences);
  expect(() =>
    store.save({
      ...defaultPreferences,
      host: { ...defaultPreferences.host, port: -1 },
    }),
  ).toThrow();
  expect((await new PreferencesStore(root, codec).load()).host.port).toBe(8787);
});

it('migrates old noise suppression choices and rejects malformed voice settings', async () => {
  const { root, codec } = await fixture();
  const legacy = structuredClone(defaultPreferences) as Partial<
    typeof defaultPreferences
  >;
  delete legacy.voice;
  legacy.noiseSuppression = false;
  await writeFile(
    join(root, 'preferences.json'),
    JSON.stringify({ preferences: legacy }),
  );
  const store = new PreferencesStore(root, codec);
  const migrated = await store.load();
  expect(migrated.voice.denoise).toBe('off');
  expect(migrated.autoGainControl).toBe(legacy.autoGainControl);
  expect(() =>
    store.save({ ...migrated, voice: { ...migrated.voice, gainDb: 100 } }),
  ).toThrow('Invalid voice settings');
});

it('migrates the old raw speaker-unsafe default once and then preserves an explicit echo-cancellation choice', async () => {
  const { root, codec } = await fixture();
  const old = structuredClone(defaultPreferences);
  delete old.callAudioDefaults;
  old.echoCancellation = false;
  old.voice.preset = 'raw';
  await writeFile(
    join(root, 'preferences.json'),
    JSON.stringify({ version: 1, preferences: old }),
  );
  const store = new PreferencesStore(root, codec);
  expect((await store.load()).echoCancellation).toBe(true);
  const chosen = store.get();
  chosen.echoCancellation = false;
  await store.save(chosen);
  expect(
    (await new PreferencesStore(root, codec).load()).echoCancellation,
  ).toBe(false);
});

it('defaults to unlimited recording storage and migrates the former default only once', async () => {
  const { root, codec } = await fixture();
  const old = structuredClone(defaultPreferences);
  delete old.recordingStorageDefaults;
  old.host.quotaGiB = 50;
  await writeFile(
    join(root, 'preferences.json'),
    JSON.stringify({ preferences: old }),
  );
  const store = new PreferencesStore(root, codec);
  expect((await store.load()).host.quotaGiB).toBe(0);
  const chosen = store.get();
  chosen.host.quotaGiB = 50;
  await store.save(chosen);
  expect((await new PreferencesStore(root, codec).load()).host.quotaGiB).toBe(
    50,
  );
  const unlimited = store.get();
  unlimited.host.quotaGiB = 0;
  await store.save(unlimited);
  expect((await new PreferencesStore(root, codec).load()).host.quotaGiB).toBe(
    0,
  );
});
it('preserves legacy custom recording budgets', async () => {
  const { root, codec } = await fixture();
  const old = structuredClone(defaultPreferences);
  delete old.recordingStorageDefaults;
  old.host.quotaGiB = 123;
  await writeFile(
    join(root, 'preferences.json'),
    JSON.stringify({ preferences: old }),
  );
  expect((await new PreferencesStore(root, codec).load()).host.quotaGiB).toBe(
    123,
  );
});

it('defaults automatic compilation to the end, migrates the old checkbox and remembers all modes', async () => {
  const { root, codec } = await fixture();
  const store = new PreferencesStore(root, codec);
  expect((await store.load()).autoCompile).toBe('end');
  expect(
    validatePreferences({ ...defaultPreferences, autoCompile: false })
      .autoCompile,
  ).toBe('end');
  for (const mode of ['ongoing', 'end', 'never'] as const) {
    await store.save({ ...store.get(), autoCompile: mode });
    expect((await new PreferencesStore(root, codec).load()).autoCompile).toBe(
      mode,
    );
  }
  expect(() =>
    validatePreferences({ ...defaultPreferences, autoCompile: 'sometimes' }),
  ).toThrow('compilation mode');
});
