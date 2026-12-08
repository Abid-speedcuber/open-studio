import { useMediaState } from './mediaState';
import { listeningContext, setListeningSink } from './listening';
import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { Mic, MicOff, Volume2, VolumeX, MoreHorizontal } from 'lucide-react';
export function IconButton({
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      {...props}
      className={`icon-button ${props.className || ''}`}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}
export function useMeter(stream?: MediaStream) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!stream?.getAudioTracks().length) return;
    const context = listeningContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const samples = new Float32Array(256);
    void context.resume().catch(() => {});
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(
        samples.reduce((sum, v) => sum + v * v, 0) / samples.length,
      );
      setLevel(
        Math.max(
          0,
          Math.min(
            100,
            ((20 * Math.log10(Math.max(rms, 0.000001)) + 60) / 60) * 100,
          ),
        ),
      );
    }, 100);
    return () => {
      clearInterval(timer);
      source.disconnect();
      analyser.disconnect();
    };
  }, [stream]);
  return level;
}
export function Tile({
  stream,
  name,
  local = false,
  status,
  stats,
  volume = 1,
  onVolume,
  speakerId,
}: {
  stream?: MediaStream;
  name: string;
  local?: boolean;
  status: string;
  stats?: {
    rttMs?: number;
    route?: string;
    packetsReceived?: number;
    packetsLost?: number;
  };
  volume?: number;
  onVolume?: (value: number) => void;
  speakerId?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const level = useMeter(stream);
  const media = useMediaState(stream);
  const playbackGain = useRef<GainNode | undefined>(undefined);
  const speaker = useRef<HTMLAudioElement>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const boosted = volume > 1;
  const [speakerError, setSpeakerError] = useState('');
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (menu.current?.open && !menu.current.contains(event.target as Node))
        menu.current.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && menu.current?.open) {
        event.preventDefault();
        menu.current.open = false;
        menu.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, []);

  useEffect(() => {
    const video = ref.current;
    if (video) {
      video.srcObject = stream || null;
      void video.play().catch(() => {});
    }
    return () => {
      if (video) video.srcObject = null;
    };
  }, [stream]);
  useEffect(() => {
    if (playbackGain.current)
      playbackGain.current.gain.setTargetAtTime(
        volume,
        listeningContext().currentTime,
        0.02,
      );
    else if (speaker.current) speaker.current.volume = Math.min(1, volume);
  }, [volume]);
  useEffect(() => {
    const audio = speaker.current;
    if (local || !stream || !media.hasAudio || !audio) return;
    let source: MediaStreamAudioSourceNode | undefined;
    let gain: GainNode | undefined;
    let limiter: DynamicsCompressorNode | undefined;
    let destination: MediaStreamAudioDestinationNode | undefined;
    if (boosted) {
      const ctx = listeningContext();
      source = ctx.createMediaStreamSource(stream);
      gain = ctx.createGain();
      limiter = ctx.createDynamicsCompressor();
      destination = ctx.createMediaStreamDestination();
      gain.gain.value = volume;
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.1;
      source.connect(gain).connect(limiter).connect(destination);
      playbackGain.current = gain;
      audio.srcObject = destination.stream;
      audio.volume = 1;
      void ctx.resume().catch(() => {});
    } else {
      // Keep ordinary remote playback on the media-element path used by browser AEC.
      // The visual video stays muted, so each participant has one audible output.
      audio.srcObject = new MediaStream(
        stream.getAudioTracks().filter((track) => track.readyState === 'live'),
      );
      audio.volume = Math.min(1, volume);
    }
    void audio
      .play()
      .then(() => setAudioBlocked(false))
      .catch(() => setAudioBlocked(true));
    return () => {
      audio.pause();
      audio.srcObject = null;
      source?.disconnect();
      gain?.disconnect();
      limiter?.disconnect();
      destination?.stream.getTracks().forEach((track) => track.stop());
      playbackGain.current = undefined;
    };
    // Volume changes within a mode update the existing gain/element above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local, stream, media.hasAudio, boosted]);
  useEffect(() => {
    const video = speaker.current as HTMLAudioElement & {
      setSinkId?: (id: string) => Promise<void>;
    };
    if (!local)
      void setListeningSink(speakerId || '').catch(() =>
        setSpeakerError(
          'Speaker unavailable. Choose another output in Settings.',
        ),
      );
    if (video?.setSinkId)
      void video
        .setSinkId(speakerId || '')
        .then(() => setSpeakerError(''))
        .catch(() =>
          setSpeakerError(
            'Speaker unavailable. Choose another output in Settings.',
          ),
        );
  }, [speakerId, local]);
  return (
    <article className={`tile ${level > 35 ? 'speaking' : ''}`}>
      {speakerError && !local && (
        <p role="alert" className="error">
          {speakerError}
        </p>
      )}
      {!local && (
        <audio ref={speaker} autoPlay aria-label={`${name} call audio`} />
      )}
      {audioBlocked && !local && (
        <button
          onClick={() => {
            void listeningContext().resume();
            void speaker.current
              ?.play()
              .then(() => setAudioBlocked(false))
              .catch(() => {});
          }}
        >
          Enable call audio
        </button>
      )}
      <div className={`picture ${media.video ? 'has-video' : 'camera-off'}`}>
        <video
          ref={ref}
          autoPlay
          playsInline
          muted
          aria-label={`${name} video`}
        />
        <span className="initial">{name.slice(0, 1).toUpperCase()}</span>
        <span className="tile-name">
          {name}
          {local ? ' · You' : ''}
        </span>
        <div
          className="audio-meter"
          role="meter"
          aria-label={`${name} audio level`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(level)}
        >
          <i style={{ height: level + '%' }} />
        </div>
      </div>
      <div className="tile-label">
        <span>
          {media.audio ? (
            <Mic size={13} />
          ) : (
            <MicOff size={13} className="media-off" />
          )}
          {local ? 'Your microphone' : name}
        </span>
        <span className="connection">{status}</span>
        {!local && (
          <details className="tile-menu" ref={menu}>
            <summary aria-label={`${name} options`}>
              <MoreHorizontal size={17} />
            </summary>
            <div role="group" aria-label={`${name} audio options`}>
              <button onClick={() => onVolume?.(volume ? 0 : 1)}>
                {volume ? <VolumeX size={14} /> : <Volume2 size={14} />}{' '}
                {volume ? 'Mute locally' : 'Unmute locally'}
              </button>
              <label>
                <Volume2 size={14} /> Playback volume ·{' '}
                {Math.round(volume * 100)}%
                <input
                  type="range"
                  aria-label={`${name} volume`}
                  min="0"
                  max="2"
                  step="0.05"
                  value={volume}
                  onChange={(e) => onVolume?.(Number(e.target.value))}
                />
              </label>
              <small>
                {stats?.rttMs !== undefined
                  ? `${stats.rttMs.toFixed(0)} ms RTT`
                  : 'RTT unavailable'}{' '}
                · {stats?.route || 'Route unavailable'}
                {stats?.packetsReceived !== undefined
                  ? ` · ${stats.packetsReceived} audio packets received`
                  : ''}
                {stats?.packetsLost !== undefined
                  ? ` · ${stats.packetsLost} audio packets lost`
                  : ''}
              </small>
            </div>
          </details>
        )}
      </div>
    </article>
  );
}

export function RecordingConsent({
  onAccept,
  onLeave,
  recording = true,
  onRequestExclusion,
  exclusionPending,
}: {
  onAccept: () => void;
  onLeave: () => void;
  recording?: boolean;
  onRequestExclusion?: () => void;
  exclusionPending?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="settings-dialog consent-dialog"
      aria-labelledby="recording-consent-title"
      onCancel={(event) => event.preventDefault()}
    >
      <h2 id="recording-consent-title">Recording consent</h2>
      <p>
        {recording
          ? 'This studio is recording. After admission, your audio and video will be recorded on this device and saved on the host’s computer.'
          : 'The host requests permission to record your audio and video. Recording is saved on the host’s computer. During a take, request exclusion from the host or leave to stop your capture.'}
      </p>
      <div className="consent-actions">
        <button onClick={onLeave}>Leave studio</button>
        {onRequestExclusion && (
          <button disabled={exclusionPending} onClick={onRequestExclusion}>
            {exclusionPending
              ? 'Exclusion requested'
              : 'Request recording exclusion'}
          </button>
        )}
        <button className="primary" onClick={onAccept}>
          Accept recording & continue
        </button>
      </div>
    </dialog>
  );
}

export function ConfirmLeave({
  host,
  recording,
  pending,
  offline = false,
  busy,
  error,
  onCancel,
  onConfirm,
  onBackupLeave,
}: {
  host: boolean;
  recording: boolean;
  pending: number;
  offline?: boolean;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
  onBackupLeave?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="settings-dialog consent-dialog"
      aria-labelledby="leave-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <h2 id="leave-title">
        {host ? 'End studio for everyone?' : 'Leave studio?'}
      </h2>
      <p>
        {!host && offline
          ? 'The host cannot receive uploads right now. Final packages will be saved on this device. You can download the backup ZIP after leaving.'
          : recording || pending
            ? 'Final recording packages will be saved before leaving. Keep this window open while uploads finish.'
            : host
              ? 'Everyone will be disconnected. Saved recordings remain on this computer.'
              : 'You can rejoin using your invitation link.'}
      </p>
      {error && <p role="alert">{error}</p>}
      {error && onBackupLeave && (
        <button disabled={busy} onClick={onBackupLeave}>
          Download backup and leave
        </button>
      )}
      <div className="consent-actions">
        <button disabled={busy} autoFocus onClick={onCancel}>
          Stay in studio
        </button>
        <button disabled={busy} className="primary" onClick={onConfirm}>
          {busy
            ? offline
              ? 'Saving local packages…'
              : 'Finishing uploads…'
            : host
              ? 'End studio'
              : 'Leave now'}
        </button>
      </div>
    </dialog>
  );
}
