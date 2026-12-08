import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { Copy, X, RefreshCw, MonitorPlay, UserPlus } from 'lucide-react';
import { ObsPublisher } from '../../../packages/rtc/src/obs';
import type { ObsStatus } from '../../../packages/protocol/src/obs';
import type { Preferences } from '../../../packages/platform/src/preferences';
import type { Session, View } from './session';
import { IconButton } from './ui';
import { useConfirmation } from './confirm';
function Preview({ stream, name }: { stream?: MediaStream; name: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = ref.current!;
    element.srcObject = stream || null;
    if (stream) void element.play().catch(() => {});
    return () => {
      element.srcObject = null;
    };
  }, [stream]);
  return (
    <video
      ref={ref}
      autoPlay
      muted
      playsInline
      aria-label={`${name} director preview`}
    />
  );
}
export function ObsMode({
  session,
  view,
  open,
  onClose,
  preferences,
  onChange,
  onInvite,
}: {
  session: Session;
  view: View;
  open: boolean;
  onClose: () => void;
  preferences: Preferences;
  onChange: Dispatch<SetStateAction<Preferences>>;
  onInvite: () => void;
}) {
  const desktop = window.studioDesktop!;
  const dialog = useRef<HTMLDialogElement>(null);
  const publisher = useRef<ObsPublisher | undefined>(undefined);
  const initialMode = useRef(!!preferences.obsEnabled);
  const [status, setStatus] = useState<ObsStatus>({
    enabled: false,
    sources: [],
    viewers: 0,
  });
  const [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(true);
  const [labels, setLabels] = useState(false),
    [videoOnly, setVideoOnly] = useState(false),
    [copied, setCopied] = useState('');
  const { ask, confirmation } = useConfirmation();
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  useEffect(() => {
    let live = true;
    const update = (next: ObsStatus) => {
      if (!live) return;
      setStatus(next);
      if (next.enabled && !publisher.current)
        publisher.current = new ObsPublisher(
          next,
          () => session.obsStreams(),
          setMessage,
        );
      else if (!next.enabled) {
        publisher.current?.close();
        publisher.current = undefined;
      }
    };
    void (async () => {
      try {
        let next = await desktop.obsStatus();
        if (!live) return;
        if (initialMode.current && !next.enabled)
          next = await desktop.setObsEnabled(true, session.access.id);
        update(next);
      } catch (error) {
        if (live) setError(String(error));
      } finally {
        if (live) setBusy(false);
      }
    })();
    const timer = setInterval(
      () =>
        void desktop
          .obsStatus()
          .then(update)
          .catch(() => {}),
      1000,
    );
    return () => {
      live = false;
      clearInterval(timer);
      publisher.current?.close();
      publisher.current = undefined;
      void desktop.setObsEnabled(false, session.access.id).catch(() => {});
    };
  }, [desktop, session]);
  async function mode(enabled: boolean) {
    if (
      !enabled &&
      !(await ask(
        'Disable OBS output?',
        'All OBS viewers will disconnect. The studio call and source recordings continue.',
        'Disable output',
      ))
    )
      return;
    setBusy(true);
    setError('');
    try {
      const next = await desktop.setObsEnabled(enabled, session.access.id);
      setStatus(next);
      onChange((current) => ({ ...current, obsEnabled: enabled }));
      if (!enabled) {
        publisher.current?.close();
        publisher.current = undefined;
      } else if (!publisher.current)
        publisher.current = new ObsPublisher(
          next,
          () => session.obsStreams(),
          setMessage,
        );
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }
  function url(base: string) {
    const value = new URL(base),
      params = new URLSearchParams(value.hash.slice(1));
    if (labels) params.set('labels', '1');
    if (videoOnly) params.set('mute', '1');
    value.hash = params.toString();
    return value.href;
  }
  async function copy(base: string, name: string) {
    try {
      await navigator.clipboard.writeText(url(base));
      setCopied(name);
    } catch {
      setError('Clipboard unavailable. Select and copy the source link below.');
    }
  }
  const participants = [
    { id: view.self, name: preferences.name || 'Host' },
    ...view.peers
      .filter((p) => p.participant.admitted)
      .map((p) => ({ id: p.participant.id, name: p.participant.name })),
  ];
  const streams = session.obsStreams(true);
  return (
    <dialog
      ref={dialog}
      className="settings-dialog obs-director"
      aria-labelledby="obs-title"
      onCancel={onClose}
    >
      {confirmation}
      <div className="dialog-head">
        <div>
          <h2 id="obs-title">OBS director</h2>
          <small>Solo views · Group scene</small>
        </div>
        <IconButton label="Close OBS director" onClick={onClose}>
          <X size={20} />
        </IconButton>
      </div>
      <div className="obs-director-body">
        <label className="switch-row">
          Enable OBS output
          <input
            type="checkbox"
            checked={status.enabled}
            disabled={busy}
            onChange={(e) => void mode(e.target.checked)}
          />
        </label>
        <p className="hint">
          Paste a view link into an OBS Browser Source on this computer. Guests
          must separately allow OBS output. OBS controls its own recording and
          streaming.
        </p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {status.enabled && (
          <>
            <div className="button-row">
              <button onClick={onInvite}>
                <UserPlus size={16} /> Copy guest invite
              </button>
              <span>
                {status.viewers} viewer{status.viewers === 1 ? '' : 's'} ·{' '}
                {message}
              </span>
            </div>
            <div className="button-row">
              <label>
                <input
                  type="checkbox"
                  checked={labels}
                  onChange={(e) => setLabels(e.target.checked)}
                />{' '}
                Show names
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={videoOnly}
                  onChange={(e) => setVideoOnly(e.target.checked)}
                />{' '}
                Video only
              </label>
            </div>
            {status.groupUrl && (
              <div className="obs-group-link">
                <h3>
                  <MonitorPlay size={18} /> Group scene
                </h3>
                <p className="hint">
                  All participants who allow OBS, arranged automatically.
                </p>
                <input
                  readOnly
                  aria-label="OBS group scene URL"
                  value={url(status.groupUrl)}
                />
                <button
                  className="primary"
                  onClick={() => void copy(status.groupUrl!, 'group')}
                >
                  <Copy size={15} />
                  {copied === 'group' ? 'Copied' : 'Copy group scene'}
                </button>
              </div>
            )}
            <div className="obs-director-cards">
              {participants.map((participant) => {
                const source = status.sources.find(
                  (source) => source.id === participant.id,
                );
                return (
                  <article key={participant.id} className="obs-source-card">
                    {open && (
                      <Preview
                        stream={
                          streams.find((source) => source.id === participant.id)
                            ?.stream
                        }
                        name={participant.name}
                      />
                    )}
                    <h3>{participant.name}</h3>
                    <span className="hint">
                      {participant.id === view.self
                        ? 'Your capture'
                        : 'Received live feed'}
                    </span>
                    {source ? (
                      <>
                        <input
                          readOnly
                          aria-label={`${source.name} solo view URL`}
                          value={url(source.url)}
                        />
                        <button
                          onClick={() => void copy(source.url, source.id)}
                        >
                          <Copy size={15} />
                          {copied === source.id ? 'Copied' : 'Copy solo view'}
                        </button>
                      </>
                    ) : (
                      <span className="hint">Awaiting OBS permission</span>
                    )}
                  </article>
                );
              })}
            </div>
            <details>
              <summary>OBS setup and output limits</summary>
              <ol>
                <li>
                  Add a Browser Source with Local file off; paste a solo or
                  group URL.
                </li>
                <li>
                  Use 1920×1080 for the scene canvas. Source detail depends on
                  capture and connection quality.
                </li>
                <li>
                  Enable Control audio via OBS and set Audio Monitoring to
                  Monitor Off in Advanced Audio Properties. Listen through Open
                  Studio to avoid hearing the call twice or your own delayed
                  microphone.
                </li>
                <li>
                  Capture each participant once: use the group scene or solo
                  audio sources. Avoid duplicate Desktop Audio and Mic/Aux
                  capture, and close any source links playing in another browser
                  tab. Use Video only links for additional visual layouts.
                </li>
                <li>
                  Leave Shutdown source when not visible and Refresh browser
                  when scene becomes active off for faster scene cuts.
                </li>
              </ol>
              <p className="hint">
                Links work only on this computer and expire when output is
                disabled, rotated or the studio closes. Up to 8 viewer pages.
                Each output costs host encoding resources. A consenting guest’s
                feed to the host may use up to 2.5 Mbps. Local deafen/volume
                affects your monitoring, not OBS.
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  void (async () => {
                    if (
                      !(await ask(
                        'Rotate OBS links?',
                        'Existing Browser Sources will disconnect. Paste the new links into OBS afterward.',
                        'Rotate links',
                      ))
                    )
                      return;
                    setBusy(true);
                    try {
                      setStatus(
                        await desktop.rotateObsLinks(session.access.id),
                      );
                      setCopied('');
                    } catch (error) {
                      setError(String(error));
                    } finally {
                      setBusy(false);
                    }
                  })()
                }
              >
                <RefreshCw size={14} /> Rotate OBS links
              </button>
            </details>
          </>
        )}
      </div>
    </dialog>
  );
}
