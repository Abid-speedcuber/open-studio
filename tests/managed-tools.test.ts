import { it, expect, vi, afterEach } from 'vitest';
import { gzipSync, crc32 } from 'node:zlib';
import { EventEmitter } from 'node:events';
import type { ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentBinary } from '../native/tools/archive';
import { ManagedAgent } from '../native/tools/managed';
import { agentEnvironment } from '../native/tools/ngrok';
const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
function tar(name = 'ngrok', type = 48) {
  const binary = Buffer.from([0x7f, 69, 76, 70, 1, 2, 3, 4]),
    header = Buffer.alloc(512);
  header.write(name);
  header.write('0000700\0', 100);
  header.write(binary.length.toString(8).padStart(11, '0') + '\0', 124);
  header.fill(32, 148, 156);
  header[156] = type;
  const sum = header.reduce((a, b) => a + b, 0);
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return gzipSync(
    Buffer.concat([
      header,
      binary,
      Buffer.alloc(512 - binary.length),
      Buffer.alloc(1024),
    ]),
  );
}
function zip(name = 'ngrok.exe') {
  const binary = Buffer.from('MZfake-agent'),
    local = Buffer.alloc(30),
    central = Buffer.alloc(46),
    end = Buffer.alloc(22),
    filename = Buffer.from(name);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt32LE(crc32(binary), 14);
  local.writeUInt32LE(binary.length, 18);
  local.writeUInt32LE(binary.length, 22);
  local.writeUInt16LE(filename.length, 26);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt32LE(crc32(binary), 16);
  central.writeUInt32LE(binary.length, 20);
  central.writeUInt32LE(binary.length, 24);
  central.writeUInt16LE(filename.length, 28);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + filename.length, 12);
  end.writeUInt32LE(local.length + filename.length + binary.length, 16);
  return Buffer.concat([local, filename, binary, central, filename, end]);
}
function launcher(failUpdate = false) {
  return vi.fn((_path: string, args: string[], options: unknown) => {
    void options;
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: () => boolean;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {
      queueMicrotask(() => child.emit('close', 1));
      return true;
    };
    queueMicrotask(() => {
      child.stdout.emit('data', 'ngrok version 3.39.13\n');
      child.emit('close', failUpdate && args[0] === 'update' ? 1 : 0);
    });
    return child as unknown as ChildProcess;
  });
}
it('extracts only the expected Linux/Windows executable, validates integrity and rejects links/traversal', async () => {
  expect((await agentBinary(tar(), false)).toString('hex', 0, 4)).toBe(
    '7f454c46',
  );
  expect((await agentBinary(zip(), true)).toString('ascii', 0, 2)).toBe('MZ');
  await expect(agentBinary(tar('../../ngrok'), false)).rejects.toThrow(
    'expected agent',
  );
  await expect(agentBinary(tar('ngrok', 50), false)).rejects.toThrow(
    'regular file',
  );
  await expect(agentBinary(zip('../ngrok.exe'), true)).rejects.toThrow(
    'expected agent',
  );
  const corrupt = zip();
  corrupt[30 + 'ngrok.exe'.length + 2] ^= 1;
  await expect(agentBinary(corrupt, true)).rejects.toThrow('integrity');
});
it('installs privately, preserves unrelated config, records digest and retains the previous working copy on update failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-managed-'));
  roots.push(root);
  const unrelated = join(root, 'system-ngrok.yml');
  await writeFile(unrelated, 'do not change');
  const fetcher = vi.fn(
    async () =>
      new Response(new Uint8Array(tar()), {
        headers: { 'content-length': String(tar().length) },
      }),
  );
  const launch = launcher(true);
  const manager = new ManagedAgent(
    join(root, 'owned'),
    fetcher as typeof fetch,
    'linux',
    'x64',
    launch as unknown as typeof spawn,
  );
  await manager.load();
  vi.stubEnv('NGROK_CONFIG', unrelated);
  vi.stubEnv('NGROK_AUTHTOKEN', 'unrelated-account');
  await manager.install();
  const previous = manager.path();
  expect(previous).toContain(join(root, 'owned'));
  expect(manager.getStatus().state).toBe('ready');
  expect(await readFile(manager.configPath(), 'utf8')).toContain(
    'web_addr: false',
  );
  expect(await readFile(unrelated, 'utf8')).toBe('do not change');
  expect(launch.mock.calls[0][2]).toMatchObject({
    env: expect.not.objectContaining({
      NGROK_CONFIG: unrelated,
      NGROK_AUTHTOKEN: 'unrelated-account',
    }),
  });
  await expect(manager.install(true)).rejects.toThrow('setup/update failed');
  expect(manager.path()).toBe(previous);
  const update = launch.mock.calls.find((c) => c[1][0] === 'update')!;
  expect(update[0]).not.toBe(previous);
  expect(update[1]).toContain(manager.configPath());
  const restored = new ManagedAgent(
    join(root, 'owned'),
    fetcher as typeof fetch,
    'linux',
    'x64',
    launch as unknown as typeof spawn,
  );
  await restored.load();
  expect(restored.path()).toBe(previous);
  expect(
    (await readdir(join(root, 'owned'))).filter((p) =>
      /^[a-f0-9-]{36}$/.test(p),
    ),
  ).toHaveLength(1);
});
it('never inherits unrelated ngrok credentials and permits an explicit in-app token only', () => {
  vi.stubEnv('NGROK_AUTHTOKEN', 'system-token');
  vi.stubEnv('NGROK_API_KEY', 'system-api-key');
  expect(agentEnvironment()).not.toHaveProperty('NGROK_AUTHTOKEN');
  expect(agentEnvironment('app-token').NGROK_AUTHTOKEN).toBe('app-token');
  expect(agentEnvironment()).not.toHaveProperty('NGROK_API_KEY');
});
it('cancels setup without publishing a half-installed executable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-cancel-tool-'));
  roots.push(root);
  const fetcher: typeof fetch = async (_url, init) =>
    new Promise((_resolve, reject) => {
      if (init?.signal?.aborted) {
        reject(new Error('cancelled'));
        return;
      }
      init!.signal!.addEventListener('abort', () =>
        reject(new Error('cancelled')),
      );
    });
  const manager = new ManagedAgent(root, fetcher);
  await manager.load();
  const installing = manager.install();
  await vi.waitFor(() => expect(manager.busy).toBe(true));
  manager.cancel();
  await expect(installing).rejects.toThrow('cancelled');
  expect(manager.path()).toBe('');
  expect(manager.getStatus().state).toBe('cancelled');
});

it('imports a selected executable into private storage without downloading or modifying its original', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-import-'));
  roots.push(root);
  const source = join(root, 'ngrok'),
    bytes = Buffer.from([0x7f, 69, 76, 70, 1, 2, 3, 4]);
  await writeFile(source, bytes);
  const fetcher = vi.fn(async () => {
    throw new Error('Import must not download');
  });
  const launch = launcher();
  const manager = new ManagedAgent(
    join(root, 'private'),
    fetcher as typeof fetch,
    'linux',
    'x64',
    launch as unknown as typeof spawn,
  );
  await manager.install(false, source);
  expect(manager.getStatus().state).toBe('ready');
  expect(manager.path()).not.toBe(source);
  expect(await readFile(manager.path())).toEqual(bytes);
  expect(await readFile(source)).toEqual(bytes);
  expect(fetcher).not.toHaveBeenCalled();
  const previous = manager.path(),
    wrong = join(root, 'windows.exe');
  await writeFile(wrong, 'MZwrong-platform');
  await expect(manager.install(false, wrong)).rejects.toThrow(
    'this operating system',
  );
  expect(manager.path()).toBe(previous);
});

it('rechecks an up-to-date agent without replacing its working executable or retaining staged copies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-ngrok-current-'));
  roots.push(root);
  const fetcher = vi.fn(async () => new Response(new Uint8Array(tar())));
  const launch = launcher();
  const manager = new ManagedAgent(
    root,
    fetcher as typeof fetch,
    'linux',
    'x64',
    launch as unknown as typeof spawn,
  );
  await manager.load();
  await manager.install();
  const original = manager.path();
  expect(manager.getStatus().upToDate).not.toBe(true);
  await manager.install(true);
  expect(manager.getStatus().upToDate).toBe(true);
  expect(manager.path()).toBe(original);
  await manager.install(true);
  expect(
    launch.mock.calls.filter((call) => call[1][0] === 'update'),
  ).toHaveLength(2);
  expect(
    (await readdir(root)).filter((name) => /^[a-f0-9-]{36}$/.test(name)),
  ).toHaveLength(1);
});
