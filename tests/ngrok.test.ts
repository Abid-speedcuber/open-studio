import { it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { ChildProcess, spawn } from 'node:child_process';
import { NgrokTunnel } from '../native/tools/ngrok';
it('runs only a fixed loopback target, discovers HTTPS and stops its own process', async () => {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    kill: ReturnType<typeof vi.fn>;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn(() => {
    queueMicrotask(() => {
      child.emit('exit', 0);
      child.emit('close', 0);
    });
    return true;
  });
  const launch = vi.fn(() => {
    queueMicrotask(() =>
      child.stdout.emit(
        'data',
        JSON.stringify({
          msg: 'started tunnel',
          url: 'https://test.ngrok.example',
        }) + '\n',
      ),
    );
    return child as unknown as ChildProcess;
  });
  const tunnel = new NgrokTunnel(launch as unknown as typeof spawn);
  expect(
    await tunnel.start(
      'ngrok',
      'http://127.0.0.1:8787',
      'private-token',
      '/private/ngrok.yml',
    ),
  ).toBe('https://test.ngrok.example');
  expect(launch.mock.calls[0]).toBeDefined();
  const call = launch.mock.calls[0] as unknown as [
    string,
    string[],
    { env: Record<string, string>; windowsHide: boolean; shell: boolean },
  ];
  expect(call[1].join(' ')).not.toContain('private-token');
  expect(call[1]).toContain('/private/ngrok.yml');
  expect(call[2]).toMatchObject({ windowsHide: true, shell: false });
  expect(call[2].env.NGROK_AUTHTOKEN).toBe('private-token');
  await tunnel.stop();
  expect(child.kill).toHaveBeenCalled();
  expect(tunnel.getStatus().state).toBe('stopped');
});
it('refuses arbitrary network or filesystem tunnel targets', async () => {
  const tunnel = new NgrokTunnel();
  await expect(
    tunnel.start(
      'ngrok',
      'http://192.168.1.1:80',
      undefined,
      '/private/ngrok.yml',
    ),
  ).rejects.toThrow('local studio');
  await expect(
    tunnel.start(
      'ngrok',
      'file:///etc/passwd',
      undefined,
      '/private/ngrok.yml',
    ),
  ).rejects.toThrow();
});

it.each([
  ['stderr', '108', 'simultaneous agent session limit'],
  ['stdout', '334', 'already online'],
  ['stderr', '105', 'malformed'],
  ['stderr', '106', 'obsolete'],
  ['stderr', '107', 'rejected'],
  ['stderr', '999999', 'ngrok documentation'],
])(
  'reports safe %s error %s after output drains',
  async (stream, code, explanation) => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: ReturnType<typeof vi.fn>;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = vi.fn(() => true);
    const launch = vi.fn(() => {
      queueMicrotask(() => {
        // Exit can precede final output. The code may split within its digits.
        child.emit('exit', 1);
        const output = stream === 'stdout' ? child.stdout : child.stderr;
        output.emit(
          'data',
          'private-token: secret account ERR_NGROK_' + code.slice(0, 1),
        );
        output.emit('data', code.slice(1));
        child.emit('close', 1);
      });
      return child as unknown as ChildProcess;
    });
    const tunnel = new NgrokTunnel(launch as unknown as typeof spawn);
    await expect(
      tunnel.start(
        'ngrok',
        'http://127.0.0.1:8787',
        'private-token',
        '/private/ngrok.yml',
      ),
    ).rejects.toThrow(`ERR_NGROK_${code}`);
    expect(tunnel.getStatus().error).toContain(explanation);
    expect(tunnel.getStatus().error).not.toMatch(
      /private-token|secret account/,
    );
  },
);
