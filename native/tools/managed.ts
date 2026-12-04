import {
  mkdir,
  readFile,
  writeFile,
  rename,
  copyFile,
  chmod,
  stat,
  open,
  unlink,
  rm,
  readdir,
} from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { agentBinary } from './archive.ts';
import { agentEnvironment } from './ngrok.ts';
export type InstallStatus = {
  upToDate?: boolean;
  state:
    | 'idle'
    | 'downloading'
    | 'installing'
    | 'updating'
    | 'ready'
    | 'error'
    | 'cancelled';
  received: number;
  total: number;
  version: string;
  error: string;
};
const active = (status: InstallStatus) =>
  ['downloading', 'installing', 'updating'].includes(status.state);
/** User-private ngrok install/config; no package-manager, PATH, service or global config changes. */
export class ManagedAgent {
  private status: InstallStatus = {
    state: 'idle',
    received: 0,
    total: 0,
    version: '',
    error: '',
  };
  private executable = '';
  private controller?: AbortController;
  private child?: ChildProcess;
  constructor(
    private directory: string,
    private fetcher: typeof fetch = fetch,
    private platform = process.platform,
    private arch = process.arch,
    private launch: typeof spawn = spawn,
  ) {}
  getStatus() {
    return { ...this.status };
  }
  get busy() {
    return active(this.status);
  }
  path() {
    return this.executable;
  }
  configPath() {
    return join(this.directory, 'ngrok.yml');
  }
  private async prepareConfig() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = join(this.directory, `${randomUUID()}.config`);
    await writeFile(
      temporary,
      'version: "2"\nupdate_check: false\nweb_addr: false\n',
      { mode: 0o600, flag: 'wx' },
    );
    await rename(temporary, this.configPath());
  }
  async load() {
    try {
      await this.prepareConfig();
    } catch {
      this.status = {
        ...this.status,
        state: 'error',
        error:
          'The private tools folder is not writable. Check application data permissions.',
      };
      return;
    }
    try {
      const p = JSON.parse(
        await readFile(join(this.directory, 'current.json'), 'utf8'),
      );
      if (
        !/^[a-f0-9-]{36}$/.test(p.id) ||
        !/^3\.\d+\.\d+/.test(p.version) ||
        !/^[a-f0-9]{64}$/.test(p.sha256)
      )
        throw new Error('Invalid agent metadata');
      const path = join(
        this.directory,
        p.id,
        this.platform === 'win32' ? 'ngrok.exe' : 'ngrok',
      );
      const info = await stat(path);
      if (!info.isFile() || info.size > 128 * 1024 * 1024)
        throw new Error('Invalid agent');
      const digest = createHash('sha256')
        .update(await readFile(path))
        .digest('hex');
      if (digest !== p.sha256)
        throw new Error('Private agent changed; reinstall it');
      this.executable = path;
      this.status = { ...this.status, state: 'ready', version: p.version };
    } catch {
      this.executable = '';
    }
  }
  cancel() {
    this.controller?.abort();
    this.child?.kill();
  }
  async install(
    update = false,
    importedExecutable?: string,
    preserveVersions = false,
  ) {
    if (this.busy) throw new Error('Agent setup already running');
    if (
      !['linux', 'win32'].includes(this.platform) ||
      !['x64', 'arm64'].includes(this.arch)
    )
      throw new Error('Managed ngrok supports Linux/Windows x64/arm64');
    this.controller = new AbortController();
    const previous = this.executable;
    this.status = {
      state: importedExecutable
        ? 'installing'
        : update
          ? 'updating'
          : 'downloading',
      received: 0,
      total: 0,
      version: this.status.version,
      upToDate: false,
      error: '',
    };
    const id = randomUUID(),
      stage = join(this.directory, id),
      windows = this.platform === 'win32',
      candidate = join(stage, windows ? 'ngrok.exe' : 'ngrok');
    const archive = join(stage, 'download.part');
    try {
      await this.prepareConfig();
      await mkdir(stage, { recursive: true, mode: 0o700 });
      if (importedExecutable) {
        const info = await stat(importedExecutable);
        if (!info.isFile() || info.size < 2 || info.size > 128 * 1024 * 1024)
          throw new Error('Invalid ngrok executable size');
        const handle = await open(importedExecutable, 'r');
        const magic = Buffer.alloc(4);
        try {
          await handle.read(magic, 0, 4, 0);
        } finally {
          await handle.close();
        }
        if (
          windows
            ? magic.toString('ascii', 0, 2) !== 'MZ'
            : magic.toString('hex') !== '7f454c46'
        )
          throw new Error(
            'Choose an ngrok executable for this operating system',
          );
        await copyFile(importedExecutable, candidate);
      } else if (update && this.executable) {
        await copyFile(this.executable, candidate);
        await this.run(
          candidate,
          ['update', '--channel=stable', '--config', this.configPath()],
          120000,
        );
      } else {
        const name = `ngrok-v3-stable-${windows ? 'windows' : 'linux'}-${this.arch === 'x64' ? 'amd64' : 'arm64'}.${windows ? 'zip' : 'tgz'}`;
        const url = `https://bin.ngrok.com/c/bNyj1mQVY4c/${name}`;
        const response = await this.fetcher(url, {
          signal: AbortSignal.any([
            this.controller.signal,
            AbortSignal.timeout(120000),
          ]),
          redirect: 'follow',
        });
        if (!response.ok || !response.body)
          throw new Error('Official ngrok download failed');
        if (response.url && new URL(response.url).protocol !== 'https:')
          throw new Error('Unsafe download redirect');
        const length = Number(response.headers.get('content-length') || 0);
        if (length > 64 * 1024 * 1024)
          throw new Error('Agent download exceeds its bound');
        this.status.total = length;
        const file = await open(archive, 'wx', 0o600);
        try {
          for await (const part of response.body) {
            this.status.received += part.length;
            if (this.status.received > 64 * 1024 * 1024)
              throw new Error('Agent download exceeds its bound');
            await file.writeFile(part);
          }
        } finally {
          await file.close();
        }
        this.status.state = 'installing';
        const binary = await agentBinary(await readFile(archive), windows);
        await writeFile(candidate, binary, { mode: 0o700, flag: 'wx' });
        await unlink(archive);
      }
      if (this.controller.signal.aborted) throw new Error('Setup cancelled');
      await chmod(candidate, 0o700);
      const version = (await this.run(candidate, ['version'], 10000)).match(
        /ngrok version (3\.\d+\.\d+(?:[-+][\w.-]+)?)/,
      )?.[1];
      if (!version)
        throw new Error('Downloaded agent did not report a valid version');
      const sha256 = createHash('sha256')
        .update(await readFile(candidate))
        .digest('hex');
      if (
        update &&
        previous &&
        sha256 ===
          createHash('sha256')
            .update(await readFile(previous))
            .digest('hex')
      ) {
        this.status = {
          ...this.status,
          state: 'ready',
          version,
          error: '',
          upToDate: true,
        };
        return this.getStatus();
      }
      const temp = join(this.directory, `${id}.json`);
      await writeFile(
        temp,
        JSON.stringify({
          id,
          version,
          sha256,
          installedAt: new Date().toISOString(),
          origin: importedExecutable
            ? 'user-selected ngrok executable copied into private storage'
            : 'official ngrok stable download; updates verified by ngrok agent',
        }),
        { flag: 'wx', mode: 0o600 },
      );
      await rename(temp, join(this.directory, 'current.json'));
      this.executable = candidate;
      for (const entry of await readdir(this.directory, {
        withFileTypes: true,
      })) {
        const directory = join(this.directory, entry.name);
        if (
          !preserveVersions &&
          entry.isDirectory() &&
          /^[a-f0-9-]{36}$/.test(entry.name) &&
          entry.name !== id &&
          directory !== dirname(previous)
        )
          await rm(directory, { recursive: true, force: true }).catch(() => {});
      }
      this.status = {
        ...this.status,
        state: 'ready',
        version,
        error: '',
        upToDate: update && !importedExecutable,
      };
      return this.getStatus();
    } catch (error) {
      this.status = {
        ...this.status,
        state: this.controller.signal.aborted ? 'cancelled' : 'error',
        error: this.controller.signal.aborted
          ? 'Setup cancelled'
          : error instanceof Error
            ? error.message
            : 'Agent setup failed',
      };
      throw new Error(this.status.error, { cause: error });
    } finally {
      this.controller = undefined;
      if (this.executable !== candidate)
        await rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }
  private run(executable: string, args: string[], timeout: number) {
    return new Promise<string>((resolve, reject) => {
      if (this.controller?.signal.aborted) {
        reject(new Error('Setup cancelled'));
        return;
      }
      const child = this.launch(executable, args, {
        shell: false,
        windowsHide: true,
        env: agentEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.child = child;
      let output = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('ngrok command timed out'));
      }, timeout);
      child.stdout.on('data', (chunk) => {
        output = (output + String(chunk)).slice(-4096);
      });
      child.stderr.on('data', () => {
        /* No provider logs or credentials are retained. */
      });
      child.once('error', () => {
        clearTimeout(timer);
        this.child = undefined;
        reject(new Error('Private ngrok could not run on this computer'));
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        this.child = undefined;
        if (code === 0 && !this.controller?.signal.aborted) resolve(output);
        else
          reject(
            new Error(
              'ngrok setup/update failed. Check your connection and try again.',
            ),
          );
      });
    });
  }
}
