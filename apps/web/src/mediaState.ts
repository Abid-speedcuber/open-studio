import { useEffect, useState } from 'react';
export function mediaState(stream?: MediaStream) {
  const available = (kind: 'audio' | 'video') =>
    stream
      ?.getTracks()
      .some((track) => track.kind === kind && track.readyState === 'live') ??
    false;
  const active = (kind: 'audio' | 'video') =>
    stream
      ?.getTracks()
      .some(
        (track) =>
          track.kind === kind &&
          track.readyState === 'live' &&
          track.enabled &&
          !track.muted,
      ) ?? false;
  return {
    audio: active('audio'),
    video: active('video'),
    hasAudio: available('audio'),
    hasVideo: available('video'),
  };
}
/** Track enabled has no event; polling also catches programmatic changes and stopped tracks. */
export function useMediaState(stream?: MediaStream) {
  const [state, setState] = useState(() => mediaState(stream));
  useEffect(() => {
    const update = () => {
      const next = mediaState(stream);
      setState((current) =>
        Object.keys(next).every(
          (key) =>
            current[key as keyof typeof next] ===
            next[key as keyof typeof next],
        )
          ? current
          : next,
      );
    };
    const tracks = stream?.getTracks() || [];
    const events = ['ended', 'mute', 'unmute'];
    tracks.forEach((track) =>
      events.forEach((event) => track.addEventListener(event, update)),
    );
    stream?.addEventListener('addtrack', update);
    stream?.addEventListener('removetrack', update);
    const timer = setInterval(update, 250);
    update();
    return () => {
      clearInterval(timer);
      tracks.forEach((track) =>
        events.forEach((event) => track.removeEventListener(event, update)),
      );
      stream?.removeEventListener('addtrack', update);
      stream?.removeEventListener('removetrack', update);
    };
  }, [stream]);
  // Avoid showing the previous stream's state during a device replacement.
  return { ...state, ...mediaState(stream) };
}
