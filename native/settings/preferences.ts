import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultVoice } from '../../packages/audio/src/settings.ts';
import { randomUUID } from 'node:crypto';
import {
  defaultPreferences,
  validatePreferences,
} from '../../packages/platform/src/preferences.ts';
export type Tool = 'ngrok' | 'ffmpeg';
export interface SecretCodec {
  available(): Promise<boolean>;
  seal(text: string): Promise<Buffer>;
  open(bytes: Buffer): Promise<string>;
}
/** Persistent choices never include room capabilities or recording consent. */
export class PreferencesStore {
  private preferences = structuredClone(defaultPreferences);
  private tools: Partial<Record<Tool, string>> = {};
  private secrets: { ngrokToken?: string; turn?: Record<string, string> } = {};
  private secretWritten = false;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private directory: string,
    private codec: SecretCodec,
  ) {}
  async load() {
    try {
      const data = await readFile(
        join(this.directory, 'preferences.json'),
        'utf8',
      );
      if (data.length > 65536) throw new Error('Preferences too large');
      const parsed = JSON.parse(data);
      this.preferences = validatePreferences({
        ...defaultPreferences,
        ...parsed.preferences,
        // 0.8 raw defaults disabled acoustic echo protection for speaker calls.
        // Migrate once; subsequent explicit headphone/raw choices are preserved.
        ...(parsed.preferences?.callAudioDefaults === undefined &&
        parsed.preferences?.voice?.preset === 'raw'
          ? { echoCancellation: true }
          : {}),
        callAudioDefaults: 1,
        recordingStorageDefaults: 1,
        voice: parsed.preferences?.voice || {
          ...defaultVoice,
          denoise:
            parsed.preferences?.noiseSuppression === false ? 'off' : 'browser',
        },
        host: {
          ...defaultPreferences.host,
          ...parsed.preferences?.host,
          // Replace the former 50 GiB default once. Other saved budgets remain.
          ...(parsed.preferences?.recordingStorageDefaults === undefined &&
          parsed.preferences?.host?.quotaGiB === 50
            ? { quotaGiB: 0 }
            : {}),
        },
      });
      for (const tool of ['ngrok', 'ffmpeg'] as const)
        if (
          typeof parsed.tools?.[tool] === 'string' &&
          parsed.tools[tool].length < 4096
        )
          this.tools[tool] = parsed.tools[tool];
    } catch {
      /* Defaults remain available when preferences are absent or invalid. */
    }
    try {
      const bytes = await readFile(join(this.directory, 'secrets.bin'));
      this.secretWritten = true;
      if (await this.codec.available())
        this.secrets = JSON.parse(await this.codec.open(bytes));
    } catch {
      /* A missing OS keyring/rotated key never prevents startup. */
    }
    this.preferences.host.iceConfig.iceServers.forEach((s, i) => {
      if (this.secrets.turn?.[String(i)])
        s.credential = this.secrets.turn[String(i)];
    });
    return this.get();
  }
  get() {
    return structuredClone(this.preferences);
  }
  tool(tool: Tool) {
    return (
      this.tools[tool] || tool + (process.platform === 'win32' ? '.exe' : '')
    );
  }
  toolOverride(tool: Tool) {
    return this.tools[tool];
  }
  async clearTool(tool: Tool) {
    delete this.tools[tool];
    await this.persist();
  }
  token() {
    return this.secrets.ngrokToken;
  }
  private async persist() {
    await mkdir(this.directory, { recursive: true });
    const preferences = this.get();
    preferences.host.iceConfig.iceServers.forEach((s) => {
      delete s.credential;
    });
    const tmp = join(this.directory, randomUUID() + '.tmp');
    await writeFile(
      tmp,
      JSON.stringify({ version: 1, preferences, tools: this.tools }),
      { mode: 0o600 },
    );
    await rename(tmp, join(this.directory, 'preferences.json'));
  }
  private async persistSecrets() {
    if (
      !this.secretWritten &&
      !this.secrets.ngrokToken &&
      !Object.keys(this.secrets.turn || {}).length
    )
      return true;
    if (!(await this.codec.available())) return false;
    const bytes = await this.codec.seal(JSON.stringify(this.secrets));
    const tmp = join(this.directory, randomUUID() + '.secret.tmp');
    await writeFile(tmp, bytes, { mode: 0o600 });
    await rename(tmp, join(this.directory, 'secrets.bin'));
    this.secretWritten = true;
    return true;
  }
  save(value: unknown) {
    const preferences = validatePreferences(value);
    const task = this.queue.then(async () => {
      this.preferences = preferences;
      this.secrets.turn = {};
      preferences.host.iceConfig.iceServers.forEach((s, i) => {
        if (s.credential) this.secrets.turn![String(i)] = s.credential;
      });
      await this.persist();
      return { secretsSaved: await this.persistSecrets() };
    });
    this.queue = task.catch(() => {});
    return task;
  }
  async setTool(tool: Tool, path: string) {
    this.tools[tool] = path;
    await this.persist();
  }
  async setToken(token: string) {
    if (!/^[a-zA-Z0-9_-]{10,1024}$/.test(token))
      throw new Error('Invalid ngrok token');
    this.secrets.ngrokToken = token;
    await mkdir(this.directory, { recursive: true });
    return { persisted: await this.persistSecrets() };
  }
}
