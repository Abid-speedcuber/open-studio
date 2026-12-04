import { spawn, type ChildProcess } from 'node:child_process';
export type TunnelStatus = {
  state: 'stopped' | 'starting' | 'ready' | 'error';
  url: string;
  error: string;
};
export function agentEnvironment(token?: string) {
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (key.toUpperCase().startsWith('NGROK_')) delete env[key];
  if (token) env.NGROK_AUTHTOKEN = token;
  return env;
}
// Only provider codes reach the UI; agent output may contain account credentials.
function tunnelFailure(code?: string) {
  const messages: Record<string, string> = {
    ERR_NGROK_105:
      'The ngrok authtoken is malformed. Copy your authtoken from the ngrok dashboard into Settings.',
    ERR_NGROK_106:
      'This ngrok authtoken is obsolete. Replace it with a current authtoken in Settings.',
    ERR_NGROK_107:
      'ngrok rejected the authtoken. Check or replace it in Settings.',
    ERR_NGROK_108:
      'Your ngrok account has reached its simultaneous agent session limit. Stop an unused ngrok agent, then retry.',
    ERR_NGROK_334:
      'Your ngrok endpoint is already online. Stop the tunnel using that endpoint, then retry.',
  };
  return code
    ? `${code}: ${messages[code] ?? 'ngrok could not connect. Check this error code in the ngrok documentation.'}`
    : 'ngrok exited before connecting. Check your account token, network and existing tunnels.';
}
/** Only the app-owned ngrok process is stopped. Never attaches to somebody else's terminal. */
export class NgrokTunnel {
  private child?: ChildProcess;
  private status: TunnelStatus = { state: 'stopped', url: '', error: '' };
  constructor(private launch: typeof spawn = spawn) {}
  getStatus() {
    return { ...this.status };
  }
  async start(
    executable: string,
    upstream: string,
    token: string | undefined,
    configPath: string,
  ): Promise<string> {
    if (this.child) throw new Error('A managed tunnel is already running');
    const u = new URL(upstream);
    if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port)
      throw new Error('Tunnel target must be the local studio');
    this.status = { state: 'starting', url: '', error: '' };
    return new Promise((resolve, reject) => {
      let pending = '',
        settled = false;
      let errorCode: string | undefined;
      const tails = { stdout: '', stderr: '' };
      const inspectCode = (stream: keyof typeof tails, chunk: unknown) => {
        const text = tails[stream] + String(chunk);
        errorCode ??= text.match(/\bERR_NGROK_\d{1,8}(?=\D)/)?.[0];
        tails[stream] = text.slice(-32);
      };
      const child = this.launch(
        executable,
        [
          'http',
          upstream,
          '--config',
          configPath,
          '--log=stdout',
          '--log-format=json',
          '--inspect=false',
        ],
        {
          windowsHide: true,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: agentEnvironment(token),
        },
      );
      this.child = child;
      const fail = (message: string) => {
        this.status = { state: 'error', url: '', error: message };
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(message));
        }
        child.kill();
      };
      const timeout = setTimeout(
        () =>
          fail(
            'ngrok did not provide an HTTPS endpoint. Check sign-in and your network.',
          ),
        30000,
      );
      child.on('error', () =>
        fail(
          'ngrok could not start. Set up or update the managed agent in Settings.',
        ),
      );
      // close follows drained stdout/stderr, so startup errors are available here.
      child.on('close', () => {
        inspectCode('stdout', '\n');
        inspectCode('stderr', '\n');
        if (this.child === child) this.child = undefined;
        if (!settled) fail(tunnelFailure(errorCode));
        else if (this.status.state === 'ready')
          this.status = {
            state: 'error',
            url: '',
            error:
              'The tunnel disconnected. Guests cannot reconnect until the studio is restarted.',
          };
      });
      child.stdout?.on('data', (chunk) => {
        inspectCode('stdout', chunk);
        if (settled || errorCode) return;
        pending += String(chunk);
        if (pending.length > 65536) {
          fail('ngrok returned an oversized response');
          return;
        }
        let index;
        while ((index = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, index);
          pending = pending.slice(index + 1);
          try {
            const log = JSON.parse(line);
            if (typeof log.url === 'string') {
              const endpoint = new URL(log.url);
              if (
                endpoint.protocol === 'https:' &&
                !endpoint.username &&
                !endpoint.password &&
                endpoint.pathname === '/'
              ) {
                this.status = {
                  state: 'ready',
                  url: endpoint.origin,
                  error: '',
                };
                if (!settled) {
                  settled = true;
                  clearTimeout(timeout);
                  resolve(endpoint.origin);
                }
              }
            }
          } catch {
            /* Process logs are never displayed or retained as credentials may appear there. */
          }
        }
      });
      child.stderr?.on('data', (chunk) => inspectCode('stderr', chunk));
    });
  }
  async stop() {
    const child = this.child;
    this.child = undefined;
    this.status = { state: 'stopped', url: '', error: '' };
    if (!child) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 2000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill();
    });
    this.status = { state: 'stopped', url: '', error: '' };
  }
}
