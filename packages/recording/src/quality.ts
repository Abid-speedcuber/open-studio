export type VideoQuality = {
  height: 360 | 480 | 720 | 1080;
  fps: 15 | 24 | 30 | 60;
  bitrateMbps: number;
};
// A modest default leaves CPU headroom for calling and recording together.
export const defaultVideo: VideoQuality = {
  height: 360,
  fps: 30,
  bitrateMbps: 2,
};
export function validVideo(value: unknown): value is VideoQuality {
  if (!value || typeof value !== 'object') return false;
  const video = value as Record<string, unknown>;
  return (
    [360, 480, 720, 1080].includes(video.height as number) &&
    [15, 24, 30, 60].includes(video.fps as number) &&
    typeof video.bitrateMbps === 'number' &&
    Number.isFinite(video.bitrateMbps) &&
    video.bitrateMbps >= 0.5 &&
    video.bitrateMbps <= 20
  );
}
export function videoConstraints(video: VideoQuality): MediaTrackConstraints {
  return {
    width: { ideal: video.height === 480 ? 854 : (video.height * 16) / 9 },
    height: { ideal: video.height },
    frameRate: { ideal: video.fps, max: video.fps },
  };
}
