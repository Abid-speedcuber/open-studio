import { useEffect, useRef, useState } from 'react';
import { ObsReceiver } from '../../../packages/rtc/src/obs';
import {
  obsId,
  obsToken,
  type ObsSource,
} from '../../../packages/protocol/src/obs';
import './obs.css';
function Feed({
  stream,
  name,
  label,
  muted,
}: {
  stream?: MediaStream;
  name: string;
  label: boolean;
  muted: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const element = video.current!;
    element.srcObject = stream || null;
    if (stream)
      void element
        .play()
        .then(() => setBlocked(false))
        .catch(() => setBlocked(true));
    return () => {
      element.srcObject = null;
    };
  }, [stream]);
  return (
    <div className="obs-feed">
      <video
        ref={video}
        autoPlay
        playsInline
        muted={muted}
        aria-label={`${name} OBS feed`}
      />
      {label && <span className="obs-name">{name}</span>}
      {blocked && (
        <button
          className="obs-enable-sound"
          onClick={() =>
            void video.current?.play().then(() => setBlocked(false))
          }
        >
          Enable playback
        </button>
      )}
    </div>
  );
}
export function ObsView() {
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('obs'),
    source = params.get('source');
  const valid = obsToken(token) && (source === 'group' || obsId(source));
  const [sources, setSources] = useState<ObsSource[]>([]);
  const [streams, setStreams] = useState<
    Record<string, MediaStream | undefined>
  >({});
  const [state, setState] = useState('Connecting to studio');
  useEffect(() => {
    if (!valid) return;
    const receiver = new ObsReceiver(
      token!,
      source!,
      setSources,
      (id, stream) => setStreams((current) => ({ ...current, [id]: stream })),
      setState,
    );
    return () => receiver.close();
  }, [valid, token, source]);
  return (
    <main
      className={`obs-output ${source === 'group' ? 'obs-group' : 'obs-solo'}`}
      data-count={sources.length}
    >
      {sources.map((participant) => (
        <Feed
          key={participant.id}
          stream={streams[participant.id]}
          name={participant.name}
          label={params.get('labels') === '1'}
          muted={params.get('mute') === '1'}
        />
      ))}
      {(!valid || state) && (
        <div className="obs-output-state" role="status">
          {valid ? state : 'Invalid OBS link'}
        </div>
      )}
    </main>
  );
}
