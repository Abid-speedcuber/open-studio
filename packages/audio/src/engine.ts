import workletUrl from './voice.worklet.ts?worker&url';
import { defaultVoice, type VoiceSettings } from './settings';

export type VoiceStatus = {
  mode: 'loading' | 'rnnoise' | 'browser' | 'off';
  enhanced: boolean;
  sampleRate: number;
  channels: number;
  warning: string;
  deviceLabel: string;
  captureSampleRate?: number;
  suspended: boolean;
  inputEnded: boolean;
};
export type CaptureProcessing = {
  echoCancellation: boolean;
  autoGainControl: boolean;
};
/** Owns a microphone and one stable outgoing audio track. No local speaker connection. */
export class MicrophoneEngine {
  readonly stream: MediaStream;
  readonly context: AudioContext;
  private source: MediaStreamAudioSourceNode;
  private destination: MediaStreamAudioDestinationNode;
  private highPass: BiquadFilterNode;
  private warmth: BiquadFilterNode;
  private presence: BiquadFilterNode;
  private worklet?: AudioWorkletNode;
  private pending = new Map<
    number,
    {
      resolve: () => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private request = 0;
  private closed = false;
  private failed = false;
  private input: MediaStreamTrack;
  private lastCapture: CaptureProcessing = {
    echoCancellation: true,
    autoGainControl: false,
  };
  private queue: Promise<void> = Promise.resolve();
  private status: VoiceStatus;
  private enabled = true;
  private lastSettings = { ...defaultVoice };
  constructor(
    input: MediaStreamTrack,
    private onStatus: (s: VoiceStatus) => void,
    context?: AudioContext,
  ) {
    this.input = input;
    this.context =
      context ||
      new AudioContext({
        sampleRate: 48000,
        latencyHint: 'interactive',
      });
    this.source = this.context.createMediaStreamSource(
      new MediaStream([input]),
    );
    this.destination = this.context.createMediaStreamDestination();
    this.destination.channelCount = 1;
    this.destination.channelCountMode = 'explicit';
    this.stream = this.destination.stream;
    this.highPass = this.context.createBiquadFilter();
    this.highPass.type = 'highpass';
    this.highPass.Q.value = 0.707;
    this.warmth = this.context.createBiquadFilter();
    this.warmth.type = 'lowshelf';
    this.warmth.frequency.value = 180;
    this.presence = this.context.createBiquadFilter();
    this.presence.type = 'peaking';
    this.presence.frequency.value = 2800;
    this.presence.Q.value = 0.8;
    this.status = {
      mode: 'loading',
      enhanced: false,
      sampleRate: this.context.sampleRate,
      channels: input.getSettings().channelCount || 1,
      warning: '',
      deviceLabel: input.label,
      captureSampleRate: input.getSettings().sampleRate,
      suspended: this.context.state !== 'running',
      inputEnded: false,
    };
    this.source.connect(this.destination);
    this.context.onstatechange = () => {
      if (!this.closed)
        this.emit({ suspended: this.context.state !== 'running' });
    };
    this.watchInput();
  }
  private watchInput() {
    this.input.onended = () => {
      if (!this.closed) {
        this.setEnabled(false);
        this.emit({
          inputEnded: true,
          warning:
            'Microphone disconnected. Select a working microphone in Settings.',
        });
      }
    };
  }
  private emit(values: Partial<VoiceStatus>) {
    if (this.closed) return;
    this.status = { ...this.status, ...values };
    this.onStatus({ ...this.status });
  }
  async initialize(settings: VoiceSettings, capture: CaptureProcessing) {
    try {
      if (!this.context.audioWorklet)
        throw new Error('AudioWorklet unavailable');
      await this.context.audioWorklet.addModule(workletUrl);
      if (this.closed) return;
      const node = new AudioWorkletNode(this.context, 'studio-voice', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
      });
      this.worklet = node;
      node.onprocessorerror = () => {
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error('Voice processor failed'));
        }
        this.pending.clear();
        void this.fallback(
          'Voice processing stopped. Using browser noise suppression.',
        );
      };
      node.port.onmessage = (event: MessageEvent) => {
        if (event.data?.type === 'configured') {
          const p = this.pending.get(event.data.id);
          if (p) {
            clearTimeout(p.timer);
            this.pending.delete(event.data.id);
            p.resolve();
          }
        } else if (event.data?.type === 'failed') {
          for (const p of this.pending.values()) {
            clearTimeout(p.timer);
            p.reject(new Error('Voice processor failed'));
          }
          this.pending.clear();
          void this.fallback(
            'Voice processing unavailable. Using browser noise suppression.',
          );
        }
      };
    } catch {
      await this.fallback(
        'Voice processing unavailable. Using browser noise suppression.',
      );
    }
    await this.configure(settings, capture);
    await this.context.resume();
    this.emit({ suspended: this.context.state !== 'running' });
  }
  configure(settings: VoiceSettings, capture: CaptureProcessing) {
    this.lastCapture = capture;
    this.lastSettings = settings;
    const run = async () => {
      if (this.closed) return;
      const rnnoise = settings.enabled && settings.denoise === 'rnnoise';
      const suppression =
        settings.enabled &&
        (settings.denoise === 'browser' ||
          (this.failed && settings.denoise === 'rnnoise'));
      await this.input.applyConstraints({
        ...capture,
        noiseSuppression: suppression,
      });
      if (
        rnnoise &&
        !this.failed &&
        this.input.getSettings().noiseSuppression === true
      )
        throw new Error('Native suppression could not be disabled');
      if (this.closed) return;
      if (!this.worklet || this.failed) {
        this.emit({
          mode: this.input.getSettings().noiseSuppression ? 'browser' : 'off',
          enhanced: false,
          warning: settings.enabled
            ? 'Voice processing unavailable. Using native capture with your selected noise reduction setting.'
            : 'Voice processing unavailable. Original-sound bypass is active.',
        });
        return;
      }
      this.emit({ mode: 'loading', warning: '' });
      this.highPass.frequency.setTargetAtTime(
        settings.highPassHz,
        this.context.currentTime,
        0.02,
      );
      this.warmth.gain.setTargetAtTime(
        settings.warmthDb,
        this.context.currentTime,
        0.02,
      );
      this.presence.gain.setTargetAtTime(
        settings.presenceDb,
        this.context.currentTime,
        0.02,
      );
      await new Promise<void>((resolve, reject) => {
        const id = ++this.request;
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error('Voice processor initialization timed out'));
        }, 15000);
        this.pending.set(id, { resolve, reject, timer });
        this.worklet!.port.postMessage({ type: 'configure', id, settings });
      });
      if (this.closed || this.failed) return;
      this.source.disconnect();
      this.highPass.disconnect();
      this.warmth.disconnect();
      this.presence.disconnect();
      this.worklet.disconnect();
      if (settings.enabled)
        this.source
          .connect(this.highPass)
          .connect(this.warmth)
          .connect(this.presence)
          .connect(this.worklet);
      else this.source.connect(this.worklet);
      this.worklet.connect(this.destination);
      this.emit({
        mode: rnnoise ? 'rnnoise' : settings.enabled ? settings.denoise : 'off',
        enhanced: settings.enabled,
        warning: '',
      });
    };
    const task = this.queue.then(run).catch(async () => {
      if (!this.closed)
        await this.fallback(
          'Voice processing unavailable. Using browser noise suppression.',
        );
    });
    this.queue = task;
    return task;
  }
  private async fallback(warning: string) {
    if (this.closed) return;
    this.failed = true;
    this.source.disconnect();
    this.highPass.disconnect();
    this.warmth.disconnect();
    this.presence.disconnect();
    this.worklet?.disconnect();
    this.worklet?.port.postMessage({ type: 'destroy' });
    this.worklet?.port.close();
    this.worklet = undefined;
    this.source.connect(this.destination);
    try {
      await this.input.applyConstraints({
        ...this.lastCapture,
        noiseSuppression:
          this.lastSettings.enabled && this.lastSettings.denoise !== 'off',
      });
    } catch {
      warning =
        'Voice processing unavailable. Native suppression could not be enabled; microphone is bypassed.';
    }
    this.emit({
      mode: this.input.getSettings().noiseSuppression ? 'browser' : 'off',
      enhanced: false,
      warning,
    });
  }
  async replaceInput(track: MediaStreamTrack) {
    if (this.closed) throw new Error('Microphone closed');
    this.input.onended = null;
    const old = this.input;
    this.source.mediaStream.removeTrack(old);
    this.source.mediaStream.addTrack(track);
    // MediaStreamAudioSourceNode chooses a track at construction, so replace only that node.
    const connections = this.source;
    this.source = this.context.createMediaStreamSource(
      new MediaStream([track]),
    );
    connections.disconnect();
    this.source.connect(this.destination);
    this.input = track;
    this.watchInput();
    this.setEnabled(this.enabled);
    old.stop();
    this.emit({
      channels: track.getSettings().channelCount || 1,
      deviceLabel: track.label,
      captureSampleRate: track.getSettings().sampleRate,
      inputEnded: false,
    });
  }
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    this.input.enabled = enabled;
    this.stream.getAudioTracks().forEach((t) => {
      t.enabled = enabled;
    });
  }
  get inputTrack() {
    return this.input;
  }
  get running() {
    return this.context.state === 'running';
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.input.onended = null;
    this.input.stop();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('Microphone closed'));
    }
    this.pending.clear();
    this.worklet?.port.postMessage({ type: 'destroy' });
    this.worklet?.port.close();
    this.source.disconnect();
    this.worklet?.disconnect();
    this.highPass.disconnect();
    this.warmth.disconnect();
    this.presence.disconnect();
    this.stream.getTracks().forEach((t) => t.stop());
    if (this.context.state !== 'closed') await this.context.close();
  }
}
