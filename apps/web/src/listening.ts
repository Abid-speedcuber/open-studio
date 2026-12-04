let context: AudioContext | undefined;
export function listeningContext() {
  return (context ||= new AudioContext({ latencyHint: 'interactive' }));
}
export function resumeListening() {
  void listeningContext()
    .resume()
    .catch(() => {});
}
export function notifyTone(volume: number) {
  if (volume <= 0) return;
  const ctx = listeningContext();
  void ctx.resume().catch(() => {});
  const oscillator = ctx.createOscillator(),
    gain = ctx.createGain();
  oscillator.frequency.setValueAtTime(660, ctx.currentTime);
  oscillator.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
  gain.gain.setValueAtTime(Math.min(1, volume) * 0.12, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start();
  oscillator.stop(ctx.currentTime + 0.31);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
}

let sink = '',
  sinkWork: Promise<void> = Promise.resolve();
export function setListeningSink(id: string) {
  const ctx = listeningContext() as AudioContext & {
    setSinkId?: (id: string) => Promise<void>;
  };
  if (!ctx.setSinkId || sink === id) return sinkWork;
  sink = id;
  sinkWork = sinkWork
    .catch(() => {})
    .then(() => ctx.setSinkId!(id))
    .catch((error) => {
      sink = '';
      throw error;
    });
  return sinkWork;
}
