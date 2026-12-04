import { useEffect, useState } from 'react';
import { Download, RefreshCw, ExternalLink, Check, Square } from 'lucide-react';
import type { DesktopBridge } from '../../../packages/platform/src/index';
export function ManagedTools({
  desktop,
  blocked,
  onConnected,
}: {
  desktop: DesktopBridge;
  blocked: boolean;
  onConnected: () => void;
}) {
  const [status, setStatus] =
    useState<Awaited<ReturnType<DesktopBridge['toolStatus']>>>();
  const [token, setToken] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [pending, setPending] = useState(false);
  useEffect(() => {
    let stopped = false;
    const refresh = () =>
      void desktop
        .toolStatus()
        .then((s) => {
          if (!stopped) setStatus(s);
        })
        .catch((e) => {
          if (!stopped) setError(String(e));
        });
    refresh();
    const timer = setInterval(refresh, 500);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [desktop]);
  async function action(run: () => Promise<unknown>) {
    setError('');
    setPending(true);
    try {
      await run();
      setStatus(await desktop.toolStatus());
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  function openPage(page: Parameters<DesktopBridge['openToolPage']>[0]) {
    setError('');
    void desktop.openToolPage(page).catch((error) => setError(String(error)));
  }
  const setup = status?.managedAgent,
    busy =
      !!setup &&
      ['downloading', 'installing', 'updating'].includes(setup.state),
    waiting = pending || busy;
  return (
    <>
      <h3>Integrations</h3>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="muted" role="status">
          {notice}
        </p>
      )}
      <div className="integration">
        <h4>ngrok</h4>
        <p role="status">
          {status?.ngrok ? `ngrok ${setup?.version} · Ready` : 'Not installed'}
        </p>
        {busy && (
          <div role="status">
            <p>
              {setup?.state === 'updating'
                ? 'Checking ngrok updates…'
                : setup?.state === 'installing'
                  ? 'Preparing ngrok…'
                  : 'Downloading ngrok…'}
              {setup?.total
                ? ` ${Math.round((100 * setup.received) / setup.total)}%`
                : ''}
            </p>
            <progress
              {...(setup?.total
                ? { value: setup.received, max: setup.total }
                : {})}
            />
            <button
              className="secondary"
              onClick={() => void action(() => desktop.cancelToolSetup())}
            >
              <Square size={14} /> Cancel setup
            </button>
          </div>
        )}
        {setup?.error && (
          <p className="error" role="alert">
            {setup.error}
          </p>
        )}
        <div className="button-row">
          <button
            className={status?.ngrok ? 'secondary' : 'primary'}
            disabled={waiting}
            title={
              blocked && status?.ngrok
                ? 'The updated agent will be used for the next studio'
                : undefined
            }
            onClick={() =>
              void action(() => desktop.setupNgrok(!!status?.ngrok))
            }
          >
            {status?.ngrok ? <RefreshCw size={16} /> : <Download size={16} />}{' '}
            {status?.ngrok
              ? setup?.upToDate
                ? 'ngrok is up to date'
                : 'Check for ngrok updates'
              : 'Set up ngrok'}
          </button>
          <button
            className="link-button"
            onClick={() => openPage('ngrok-login')}
          >
            <ExternalLink size={14} /> Get your account token
          </button>
        </div>
        {blocked && !!status?.ngrok && !waiting && (
          <p role="status" className="muted">
            Agent and account-token changes apply to the next studio. The
            running tunnel is kept unchanged.
          </p>
        )}
        {pending && !busy && <p role="status">Waiting for setup…</p>}
        <details>
          <summary>Install from a downloaded executable</summary>
          <p className="muted">
            Download ngrok from its official site, extract the ZIP, then import
            ngrok.exe. The app keeps its own copy and controls it in Automatic
            mode.
          </p>
          <div className="button-row">
            <button
              className="secondary"
              onClick={() => openPage('ngrok-download')}
            >
              Official ngrok download
            </button>
            <button
              className="secondary"
              disabled={waiting}
              onClick={() => void action(() => desktop.importNgrok())}
            >
              Import ngrok executable
            </button>
          </div>
        </details>
        <label>
          ngrok account token
          <input
            aria-label="ngrok account token"
            type="password"
            autoComplete="off"
            disabled={waiting}
            placeholder={
              status?.ngrokTokenConfigured
                ? 'Your token is saved'
                : 'Paste your authtoken from the ngrok dashboard'
            }
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        <button
          className="primary"
          disabled={waiting || !token.trim()}
          onClick={() =>
            void action(async () => {
              const result = await desktop.setNgrokToken(token.trim());
              setToken('');
              onConnected();
              setNotice(
                result.persisted
                  ? blocked
                    ? 'Account token saved for the next studio. End this studio and create a new one to start its tunnel.'
                    : 'Account token saved with OS protection.'
                  : 'Account token kept for this run because the OS keyring is unavailable.',
              );
              if (!status?.ngrok) await desktop.setupNgrok();
            })
          }
        >
          <Check size={16} />{' '}
          {status?.ngrokTokenConfigured
            ? 'Update account token'
            : 'Connect ngrok account'}
        </button>
        <details>
          <summary>Connection details</summary>
          <p className="muted">
            Connecting selects automatic ngrok for the next studio. The account
            token is checked when that studio starts. The private agent uses
            separate configuration and leaves system installations unchanged.
          </p>
          <button
            className="link-button"
            onClick={() => openPage('ngrok-terms')}
          >
            ngrok terms
          </button>
        </details>
      </div>
      <div className="integration">
        <h4>FFmpeg</h4>
        <p role="status">
          {status?.ffmpegBundled
            ? 'Included with Open Studio · Ready'
            : status?.ffmpeg
              ? 'Using your custom FFmpeg'
              : 'Export engine missing from this build'}
        </p>
        <p className="muted">
          Compiles your saved packages into separate tracks. Nothing to install
          in packaged builds.
        </p>
        <details>
          <summary>Advanced tool settings</summary>
          <p className="hint">{status?.ffmpeg || 'No FFmpeg found'}</p>
          <button
            className="secondary"
            disabled={waiting}
            onClick={() => void action(() => desktop.chooseTool('ffmpeg'))}
          >
            Use custom FFmpeg
          </button>
          <button
            className="secondary"
            disabled={waiting}
            onClick={() => void action(() => desktop.useBundledFfmpeg())}
          >
            Use bundled FFmpeg
          </button>
        </details>
      </div>
    </>
  );
}
