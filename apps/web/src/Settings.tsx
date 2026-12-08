import {
  DEFAULT_GUEST_BACKUP_GB,
  validGuestBackupGB,
  guestBackupStorageStatus,
  refreshGuestBackupStorage,
} from '../../../packages/recording/src/backup-settings';
import {
  downloadPendingPackages,
  pendingPackageSummary,
} from '../../../packages/recording/src/upload';
import { useConfirmation } from './confirm';
import { defaultVideo } from '../../../packages/recording/src/quality';
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type ReactNode,
} from 'react';
import {
  SlidersHorizontal,
  Globe,
  HardDrive,
  Wrench,
  FolderOpen,
  X,
  RefreshCw,
  Sun,
  Moon,
  Monitor,
  AudioLines,
} from 'lucide-react';
import type { Preferences } from '../../../packages/platform/src/preferences';
import type {
  NativeRecovery,
  CompileStatus,
} from '../../../packages/platform/src/index';
import { IconButton } from './ui';
import { ManagedTools } from './ManagedTools';
import { VoicePanel } from './VoicePanel';
import type { VoiceStatus } from '../../../packages/audio/src/engine';
export function Settings({
  open,
  onClose,
  preferences,
  onChange,
  devices,
  destination,
  currentTakeDirectory,
  availableBytes,
  onChooseFolder,
  locked,
  rawAudio,
  processedAudio,
  voiceStatus,
  sessionActive,
  onDevice,
  sessionId,
  onCompile,
  compilation,
  onCancelCompile,
}: {
  open: boolean;
  onClose: () => void;
  preferences: Preferences;
  onChange: Dispatch<SetStateAction<Preferences>>;
  devices: MediaDeviceInfo[];
  destination: string;
  currentTakeDirectory?: string;
  availableBytes: number;
  onChooseFolder: () => void;
  locked: boolean;
  rawAudio?: MediaStream;
  processedAudio?: MediaStream;
  voiceStatus?: VoiceStatus;
  sessionActive: boolean;
  onDevice: (kind: 'audio' | 'video', id: string) => void;
  sessionId?: string;
  onCompile: (id: string) => void;
  compilation?: CompileStatus;
  onCancelCompile: () => void;
}) {
  const { ask, confirmation } = useConfirmation();
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState('devices');
  const [error, setError] = useState('');
  const [save, setSave] = useState('');
  const [backupStorage, setBackupStorage] = useState(guestBackupStorageStatus);
  const [recoveries, setRecoveries] = useState<NativeRecovery[]>([]);
  const desktop = window.studioDesktop;
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open) ref.current?.close();
  }, [open]);
  async function update(values: Partial<Preferences>) {
    if (
      locked &&
      (values.video || values.recordingAudio) &&
      !(await ask(
        'Change recording settings?',
        'Camera constraints can change now and may interrupt capture. Encoding bitrate and microphone source apply to the next take. Saved packages are kept.',
      ))
    )
      return;
    onChange((current) => ({ ...current, ...values }));
    setSave('');
  }
  async function finish() {
    try {
      if (desktop) {
        const result = await desktop.savePreferences(preferences);
        setSave(
          result.secretsSaved
            ? 'Saved'
            : 'Saved; secrets kept only for this run because the OS keyring is unavailable',
        );
      }
      onClose();
    } catch (e) {
      setError(String(e));
    }
  }
  useEffect(() => {
    if (!open || tab !== 'backups') return;
    let live = true;
    const refresh = async () => {
      const pending = await pendingPackageSummary();
      await refreshGuestBackupStorage(pending.bytes, true);
      if (live) setBackupStorage(guestBackupStorageStatus());
    };
    void refresh().catch(() => {});
    const timer = setInterval(() => void refresh().catch(() => {}), 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [open, tab, preferences.guestBackupGB]);
  const nav: [string, string, ReactNode][] = [
    ['devices', 'Devices', <SlidersHorizontal size={17} />],
    ['voice', 'Voice & sound', <AudioLines size={17} />],
    ['backups', 'Guest backups', <HardDrive size={17} />],
    ...(desktop
      ? ([
          ['connection', 'Connection', <Globe size={17} />],
          ['recording', 'Recording', <HardDrive size={17} />],
          ['tools', 'Integrations', <Wrench size={17} />],
          ['recovery', 'Recordings', <FolderOpen size={17} />],
        ] as [string, string, ReactNode][])
      : []),
  ];
  function changeIce(
    kind: 'stun' | 'turn' | 'username' | 'credential',
    value: string,
  ) {
    const servers = preferences.host.iceConfig.iceServers;
    const stun = servers
      .filter((s) => !String(s.urls).startsWith('turn'))
      .map((s) => String(s.urls))
      .join(',');
    const turn = servers.find((s) => String(s.urls).startsWith('turn'));
    const url = kind === 'turn' ? value : String(turn?.urls || '');
    update({
      host: {
        ...preferences.host,
        iceConfig: {
          ...preferences.host.iceConfig,
          iceServers: [
            ...(kind === 'stun' ? value : stun)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .map((urls) => ({ urls })),
            ...(url
              ? [
                  {
                    urls: url,
                    username:
                      kind === 'username' ? value : turn?.username || '',
                    credential:
                      kind === 'credential' ? value : turn?.credential || '',
                  },
                ]
              : []),
          ],
        },
      },
    });
  }
  return (
    <dialog
      ref={ref}
      className="settings-dialog"
      onCancel={onClose}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-labelledby="settings-title"
    >
      {confirmation}
      <div className="dialog-head">
        <div>
          <h2 id="settings-title">Settings</h2>
        </div>
        <IconButton label="Close settings" onClick={onClose}>
          <X size={20} />
        </IconButton>
      </div>
      <div className="settings-body">
        <nav aria-label="Settings sections">
          {nav.map(([id, label, icon]) => (
            <button
              key={id}
              className={tab === id ? 'selected' : ''}
              onClick={() => {
                setTab(id);
                setError('');
              }}
            >
              {icon}
              {label}
            </button>
          ))}
        </nav>
        <section className="settings-panel">
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {tab === 'devices' && (
            <>
              <h3>Devices</h3>
              <p className="muted">
                {desktop
                  ? 'Your preferred devices are remembered on this computer.'
                  : 'Choose devices for this visit.'}
              </p>
              {(['audio', 'video', 'speaker'] as const).map((kind) => (
                <label key={kind}>
                  {kind === 'audio'
                    ? 'Microphone'
                    : kind === 'video'
                      ? 'Camera'
                      : 'Speaker'}
                  <select
                    aria-label={
                      kind === 'audio'
                        ? 'Microphone'
                        : kind === 'video'
                          ? 'Camera'
                          : 'Speaker'
                    }
                    disabled={
                      kind === 'speaker' &&
                      !('setSinkId' in HTMLMediaElement.prototype)
                    }
                    value={
                      kind === 'audio'
                        ? preferences.microphoneId
                        : kind === 'video'
                          ? preferences.cameraId
                          : preferences.speakerId
                    }
                    onChange={(e) => {
                      const id = e.target.value;
                      if (kind === 'speaker') void update({ speakerId: id });
                      else onDevice(kind, id);
                    }}
                  >
                    <option value="">System default</option>
                    {devices
                      .filter(
                        (d) =>
                          d.kind ===
                          (kind === 'audio'
                            ? 'audioinput'
                            : kind === 'video'
                              ? 'videoinput'
                              : 'audiooutput'),
                      )
                      .map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || 'Device'}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
              <h3>Video capture</h3>
              <label>
                Video resolution
                <select
                  value={(preferences.video || defaultVideo).height}
                  onChange={(e) =>
                    update({
                      video: {
                        ...(preferences.video || defaultVideo),
                        height: Number(e.target.value) as
                          360 | 480 | 720 | 1080,
                      },
                    })
                  }
                >
                  <option value="360">360p · balanced</option>
                  <option value="480">480p</option>
                  <option value="720">720p HD</option>
                  <option value="1080">1080p Full HD</option>
                </select>
              </label>
              <label>
                Video frame rate
                <select
                  value={(preferences.video || defaultVideo).fps}
                  onChange={(e) =>
                    update({
                      video: {
                        ...(preferences.video || defaultVideo),
                        fps: Number(e.target.value) as 15 | 24 | 30 | 60,
                      },
                    })
                  }
                >
                  {[15, 24, 30, 60].map((fps) => (
                    <option key={fps} value={fps}>
                      {fps} FPS
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Video bitrate (Mbps)
                <input
                  type="number"
                  min="0.5"
                  max="20"
                  step="0.5"
                  value={(preferences.video || defaultVideo).bitrateMbps}
                  onChange={(e) => {
                    const bitrateMbps = Number(e.target.value);
                    if (bitrateMbps >= 0.5 && bitrateMbps <= 20)
                      update({
                        video: {
                          ...(preferences.video || defaultVideo),
                          bitrateMbps,
                        },
                      });
                  }}
                />
              </label>
              <small>
                Capture targets depend on your camera and CPU. Lower
                resolution/FPS leaves more headroom for uninterrupted recording.
              </small>
              {processedAudio?.getVideoTracks()[0] && (
                <small>
                  Camera:{' '}
                  {processedAudio.getVideoTracks()[0].getSettings().width} ×{' '}
                  {processedAudio.getVideoTracks()[0].getSettings().height} ·{' '}
                  {Math.round(
                    processedAudio.getVideoTracks()[0].getSettings()
                      .frameRate || 0,
                  )}{' '}
                  FPS
                </small>
              )}
              <h3>Studio controls</h3>
              <label className="switch-row">
                Push to talk (hold Space)
                <input
                  type="checkbox"
                  checked={!!preferences.pushToTalk}
                  onChange={(e) => update({ pushToTalk: e.target.checked })}
                />
              </label>
              <label>
                Notification volume
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={preferences.notificationVolume ?? 0.35}
                  onChange={(e) =>
                    update({ notificationVolume: Number(e.target.value) })
                  }
                />
              </label>
              <small>
                Alt+Shift+M: microphone · Alt+Shift+D: deafen. Shortcuts are
                disabled while typing or in a dialog.
              </small>
              <h3>Appearance</h3>
              <div className="segmented">
                {(
                  [
                    ['dark', <Moon size={16} />],
                    ['light', <Sun size={16} />],
                    ['system', <Monitor size={16} />],
                  ] as const
                ).map(([theme, icon]) => (
                  <button
                    key={theme}
                    className={preferences.theme === theme ? 'selected' : ''}
                    onClick={() => update({ theme })}
                  >
                    {icon}
                    {theme}
                  </button>
                ))}
              </div>
            </>
          )}
          {tab === 'voice' && open && (
            <VoicePanel
              preferences={preferences}
              onChange={(next) => {
                void (async () => {
                  if (
                    locked &&
                    preferences.recordingAudio === 'processed' &&
                    !(await ask(
                      'Change recorded voice effects?',
                      'These effects also change the processed microphone track being recorded now. Already saved packages remain unchanged.',
                    ))
                  )
                    return;
                  onChange(next);
                })();
              }}
              locked={false}
              raw={rawAudio}
              processed={processedAudio}
              status={voiceStatus}
            />
          )}
          {tab === 'connection' && (
            <>
              <h3>Connection</h3>
              {sessionActive && (
                <p className="hint">
                  Connection and storage-budget edits are saved for the next
                  studio. The current connection stays active.
                </p>
              )}
              <label className="switch-row">
                Use free public STUN for direct calls
                <input
                  type="checkbox"
                  checked={preferences.host.publicStun !== false}
                  onChange={(e) =>
                    void update({
                      host: {
                        ...preferences.host,
                        publicStun: e.target.checked,
                      },
                    })
                  }
                />
              </label>
              <p className="hint">
                Uses Cloudflare’s public STUN server to discover a direct route.
                It sees your network address; it does not receive recording
                files. TURN may still be needed for some networks.
              </p>
              <label>
                Connection method
                <select
                  value={preferences.host.connectionMode || 'local'}
                  onChange={(e) =>
                    update({
                      host: {
                        ...preferences.host,
                        connectionMode: e.target.value as
                          'local' | 'external' | 'ngrok',
                      },
                    })
                  }
                >
                  <option value="local">Local computer only</option>
                  <option value="ngrok">Automatic ngrok tunnel</option>
                  <option value="external">
                    My HTTPS tunnel / reverse proxy
                  </option>
                </select>
              </label>
              {preferences.host.connectionMode === 'ngrok' && (
                <p className="hint">
                  ngrok runs in the background when you create a studio and
                  stops when you leave. A free local port and the app’s private
                  agent are used.
                </p>
              )}
              {preferences.host.connectionMode === 'external' && (
                <label>
                  Public HTTPS endpoint
                  <input
                    type="url"
                    placeholder="https://studio.example.com"
                    value={preferences.host.publicUrl}
                    onChange={(e) =>
                      update({
                        host: {
                          ...preferences.host,
                          publicUrl: e.target.value,
                        },
                      })
                    }
                  />
                </label>
              )}
              <div className="field-grid">
                <label>
                  Studio listening port
                  <input
                    type="number"
                    min="0"
                    max="65535"
                    value={preferences.host.port}
                    onChange={(e) =>
                      update({
                        host: {
                          ...preferences.host,
                          port: Number(e.target.value),
                        },
                      })
                    }
                  />
                </label>
                <label>
                  Listening address
                  <select
                    value={preferences.host.listenHost}
                    onChange={(e) =>
                      update({
                        host: {
                          ...preferences.host,
                          listenHost: e.target.value as
                            '127.0.0.1' | '0.0.0.0' | '::',
                        },
                      })
                    }
                  >
                    <option value="127.0.0.1">Loopback</option>
                    <option value="0.0.0.0">IPv4 network</option>
                    <option value="::">IPv6 network</option>
                  </select>
                </label>
              </div>
              <details>
                <summary>Advanced ICE configuration</summary>
                <p className="hint">
                  Calls and recording packages use WebRTC directly or your TURN
                  server. Ngrok carries invite pages and room coordination only.
                  Configure TURN if a network blocks direct connections. Changes
                  apply to the next studio.
                </p>
                <label>
                  STUN URLs (comma separated)
                  <input
                    defaultValue={preferences.host.iceConfig.iceServers
                      .filter((s) => !String(s.urls).startsWith('turn'))
                      .map((s) => String(s.urls))
                      .join(',')}
                    onBlur={(e) => {
                      if (e.target.value !== e.target.defaultValue)
                        changeIce('stun', e.target.value);
                    }}
                  />
                </label>
                <label>
                  TURN URL
                  <input
                    defaultValue={String(
                      preferences.host.iceConfig.iceServers.find((s) =>
                        String(s.urls).startsWith('turn'),
                      )?.urls || '',
                    )}
                    onBlur={(e) => {
                      if (e.target.value !== e.target.defaultValue)
                        changeIce('turn', e.target.value);
                    }}
                  />
                </label>
                <label>
                  TURN username
                  <input
                    defaultValue={
                      preferences.host.iceConfig.iceServers.find((s) =>
                        String(s.urls).startsWith('turn'),
                      )?.username || ''
                    }
                    onBlur={(e) => {
                      if (e.target.value !== e.target.defaultValue)
                        changeIce('username', e.target.value);
                    }}
                  />
                </label>
                <label>
                  TURN temporary credential
                  <input
                    type="password"
                    defaultValue={
                      preferences.host.iceConfig.iceServers.find((s) =>
                        String(s.urls).startsWith('turn'),
                      )?.credential || ''
                    }
                    onBlur={(e) => {
                      if (e.target.value !== e.target.defaultValue)
                        changeIce('credential', e.target.value);
                    }}
                  />
                </label>
                <label className="switch-row">
                  Relay-only
                  <input
                    type="checkbox"
                    checked={
                      preferences.host.iceConfig.iceTransportPolicy === 'relay'
                    }
                    onChange={(e) =>
                      update({
                        host: {
                          ...preferences.host,
                          iceConfig: {
                            ...preferences.host.iceConfig,
                            iceTransportPolicy: e.target.checked
                              ? 'relay'
                              : 'all',
                          },
                        },
                      })
                    }
                  />
                </label>
                <p className="muted">
                  A tunnel makes the room reachable, but restrictive networks
                  may still need TURN. Hosts provide relay credentials and cover
                  any relay costs.
                </p>
              </details>
            </>
          )}
          {tab === 'backups' && (
            <>
              <h3>Guest recording backups</h3>
              <label>
                Guest backup allowance (GB)
                <input
                  type="number"
                  min="0.01"
                  step="0.1"
                  defaultValue={
                    preferences.guestBackupGB ?? DEFAULT_GUEST_BACKUP_GB
                  }
                  onBlur={(event) => {
                    const value = Number(event.target.value);
                    if (validGuestBackupGB(value))
                      void update({ guestBackupGB: value });
                    else setError('Enter an allowance of at least 0.01 GB');
                  }}
                />
              </label>
              <p className="hint">
                Usable backup limit:{' '}
                {(backupStorage.limitBytes / 1e9).toFixed(2)} GB. We reduce your
                requested allowance to leave room for a ZIP copy and at least
                256 MiB of reserve within the browser’s storage estimate. If no
                estimate is available, we use a conservative 128 MiB cap.
                Browsers do not reliably report device-wide free space. Existing
                backups are never deleted to make room; capture stops safely if
                another package cannot be saved.
              </p>
              <p className="hint">
                After a recording or connection failure, the app attempts a ZIP
                download. If your browser blocks it, download manually here.
                Send the original ZIP to the host; it includes recovery
                instructions. Exporting keeps the browser backup.
              </p>
              <p className="hint">
                On phones, keep the studio in the foreground while recording or
                preparing a ZIP. After export, use Share exported ZIP where
                supported, or share it from Files/Downloads. Uploads keep
                running while the call is healthy and back off when call quality
                deteriorates.
              </p>
              <button
                onClick={() =>
                  void downloadPendingPackages()
                    .then((found) => {
                      if (!found) setSave('No pending packages');
                    })
                    .catch((error) => setError(String(error)))
                }
              >
                Download backup ZIP
              </button>
            </>
          )}
          {tab === 'recording' && (
            <>
              <h3>Recording</h3>
              {locked && (
                <p className="hint">
                  You can choose a new folder now. The active take remains in
                  its original folder; subsequent takes use the new destination.
                </p>
              )}
              {currentTakeDirectory && (
                <p className="hint">Current take: {currentTakeDirectory}</p>
              )}
              <label>
                Recording destination
                <button className="folder-picker" onClick={onChooseFolder}>
                  <FolderOpen size={18} />
                  <span>{destination || 'Choose recording folder'}</span>
                </button>
              </label>
              <p className="muted">
                {(availableBytes / 1024 ** 3).toFixed(1)} GiB available · 256
                MiB disk reserve
              </p>
              <label className="switch-row">
                Unlimited recording storage
                <input
                  type="checkbox"
                  checked={preferences.host.quotaGiB === 0}
                  onChange={(event) =>
                    void update({
                      host: {
                        ...preferences.host,
                        quotaGiB: event.target.checked ? 0 : 50,
                      },
                    })
                  }
                />
              </label>
              {preferences.host.quotaGiB !== 0 && (
                <label>
                  Session storage budget (GiB)
                  <input
                    type="number"
                    min="0.01"
                    max="10000"
                    step="0.01"
                    value={preferences.host.quotaGiB}
                    onChange={(event) =>
                      void update({
                        host: {
                          ...preferences.host,
                          quotaGiB: Number(event.target.value),
                        },
                      })
                    }
                  />
                </label>
              )}
              <p className="hint">
                {preferences.host.quotaGiB === 0
                  ? 'No session or participant size limit. The 256 MiB disk reserve still applies.'
                  : 'Each participant can use up to half the session budget. Changes apply to the next studio.'}
              </p>
              <label>
                Video export format
                <select
                  value={preferences.videoExport || 'webm'}
                  onChange={(e) =>
                    update({ videoExport: e.target.value as 'webm' | 'mp4' })
                  }
                >
                  <option value="webm">WebM · original VP8, fast export</option>
                  <option value="mp4">MP4 · H.264, compatible playback</option>
                </select>
              </label>
              <label>
                Recording microphone source
                <select
                  value={preferences.recordingAudio || 'original'}
                  onChange={(e) =>
                    update({
                      recordingAudio: e.target.value as
                        'original' | 'processed',
                    })
                  }
                >
                  <option value="original">
                    Original microphone (recommended)
                  </option>
                  <option value="processed">Processed call audio</option>
                </select>
                <small>
                  Original bypasses voice effects for the saved track. Call
                  audio still uses your selected effects.
                </small>
              </label>
              <label>
                Auto compile recording
                <select
                  value={preferences.autoCompile}
                  onChange={(e) =>
                    update({
                      autoCompile: e.target.value as Preferences['autoCompile'],
                    })
                  }
                >
                  <option value="ongoing">On the go</option>
                  <option value="end">At the end</option>
                  <option value="never">Never</option>
                </select>
                <small>
                  {preferences.autoCompile === 'ongoing'
                    ? 'Creates live track exports while recording, then finalizes aligned tracks at the end. Uses extra CPU and disk space.'
                    : preferences.autoCompile === 'end'
                      ? 'Compiles automatically after all available packages are saved.'
                      : 'Keep packages and compile manually when ready.'}
                </small>
              </label>
              <p className="hint">
                Audio and video are saved as small recoverable packages. FFmpeg
                compiles them into individual WAV and WebM tracks. Original
                packages are kept. Local source capture is compressed Opus/VP8.
              </p>
            </>
          )}
          {tab === 'tools' && open && desktop && (
            <ManagedTools
              desktop={desktop}
              blocked={sessionActive}
              onConnected={() =>
                onChange((current) => ({
                  ...current,
                  host: { ...current.host, connectionMode: 'ngrok' },
                }))
              }
            />
          )}
          {tab === 'recovery' && (
            <>
              <div className="panel-title">
                <h3>Recordings</h3>
                <IconButton
                  label="Refresh recordings"
                  onClick={() =>
                    void desktop!
                      .recover()
                      .then(setRecoveries)
                      .catch((e) => setError(String(e)))
                  }
                >
                  <RefreshCw size={18} />
                </IconButton>
              </div>
              {preferences.autoCompile === 'never' && sessionId && (
                <button
                  className="primary"
                  disabled={compilation?.state === 'running'}
                  onClick={() => onCompile(sessionId)}
                >
                  Compile latest take
                </button>
              )}
              {compilation && compilation.state !== 'idle' && (
                <div className="hint" role="status">
                  {compilation.message}
                  <p>
                    {compilation.completed}/{compilation.total} tracks
                  </p>
                  {compilation.state === 'running' && (
                    <button onClick={onCancelCompile}>
                      Cancel compilation
                    </button>
                  )}
                </div>
              )}
              {recoveries.length === 0 && (
                <p className="muted">
                  Refresh to verify recordings in your selected folder.
                </p>
              )}
              {recoveries.map((r) => (
                <article className="recovery-row" key={r.id}>
                  <strong>{r.title}</strong>
                  <span>
                    {r.state} · {r.validSegments}/{r.segments} packages verified
                  </span>
                  {r.problems.length > 0 ? (
                    <p className="error">{r.problems.join('; ')}</p>
                  ) : preferences.autoCompile === 'never' ? (
                    <button
                      disabled={
                        !r.validSegments || compilation?.state === 'running'
                      }
                      onClick={() => onCompile(r.id)}
                    >
                      Compile tracks
                    </button>
                  ) : null}
                </article>
              ))}
              <button onClick={() => void desktop!.openFolder()}>
                <FolderOpen size={16} /> Open recording folder
              </button>
            </>
          )}
        </section>
      </div>
      <footer className="dialog-footer">
        <span className="muted" role="status">
          {save ||
            (desktop
              ? 'Host preferences save automatically.'
              : 'Applies to this visit.')}
        </span>
        <button className="primary" onClick={() => void finish()}>
          Done
        </button>
      </footer>
    </dialog>
  );
}
