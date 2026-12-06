import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { Mic, Square, Play, Trash2 } from 'lucide-react';
import type { Preferences } from '../../../packages/platform/src/preferences';
import {
  amplitudeDb,
  voicePresets,
  type VoiceSettings,
} from '../../../packages/audio/src/settings';
import type { VoiceStatus } from '../../../packages/audio/src/engine';
type Meter = { peak: number; rms: number; clipped: boolean };
const silence: Meter = { peak: -96, rms: -96, clipped: false };
function useAudioMeasurements(raw?: MediaStream, processed?: MediaStream) {
  const [levels, setLevels] = useState({ input: silence, output: silence });
  useEffect(() => {
    if (!raw || !processed) return;
    const context = new AudioContext();
    const sources = [raw, processed].map((stream) =>
      context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())),
    );
    const analysers = sources.map((source) => {
      const a = context.createAnalyser();
      a.fftSize = 2048;
      source.connect(a);
      return a;
    });
    const samples = new Float32Array(2048),
      clipping = [0, 0];
    void context.resume().catch(() => {});
    const timer = setInterval(() => {
      const meters = analysers.map((a, i) => {
        a.getFloatTimeDomainData(samples);
        let peak = 0,
          sum = 0;
        for (const x of samples) {
          peak = Math.max(peak, Math.abs(x));
          sum += x * x;
        }
        if (peak >= 0.999) clipping[i] = performance.now();
        return {
          peak: amplitudeDb(peak),
          rms: amplitudeDb(Math.sqrt(sum / samples.length)),
          clipped: clipping[i] > 0 && performance.now() - clipping[i] < 2000,
        };
      });
      setLevels({ input: meters[0], output: meters[1] });
    }, 100);
    return () => {
      clearInterval(timer);
      sources.forEach((s) => s.disconnect());
      void context.close();
    };
  }, [raw, processed]);
  return levels;
}
function AudioMeter({ name, value }: { name: string; value: Meter }) {
  return (
    <div className="voice-meter">
      <div>
        <strong>{name}</strong>
        <span className={value.clipped ? 'error' : 'muted'}>
          {value.clipped
            ? 'Clipping detected'
            : `Peak ${value.peak.toFixed(1)} dBFS`}
        </span>
      </div>
      <meter
        aria-label={`${name} RMS`}
        min={-96}
        max={0}
        low={-55}
        high={-9}
        optimum={-18}
        value={value.rms}
      />
      <small>RMS {value.rms.toFixed(1)} dBFS</small>
    </div>
  );
}
function MicrophoneTest({
  stream,
  disabled,
}: {
  stream?: MediaStream;
  disabled: boolean;
}) {
  const recorder = useRef<MediaRecorder | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const urlRef = useRef('');
  const [url, setUrl] = useState(''),
    [recording, setRecording] = useState(false),
    [error, setError] = useState('');
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (recorder.current?.state === 'recording') {
        recorder.current.onstop = null;
        recorder.current.ondataavailable = null;
        recorder.current.stop();
      }
      URL.revokeObjectURL(urlRef.current);
    },
    [],
  );
  function clear() {
    URL.revokeObjectURL(urlRef.current);
    urlRef.current = '';
    setUrl('');
  }
  function stop() {
    clearTimeout(timer.current);
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }
  function start() {
    if (!stream || disabled) return;
    clear();
    setError('');
    try {
      const chunks: Blob[] = [];
      let bytes = 0;
      const r = new MediaRecorder(new MediaStream(stream.getAudioTracks()));
      recorder.current = r;
      r.ondataavailable = (e) => {
        if (bytes + e.data.size > 2 * 1024 * 1024) {
          setError('Microphone test exceeded its 2 MiB limit.');
          stop();
          return;
        }
        bytes += e.data.size;
        chunks.push(e.data);
      };
      r.onstop = () => {
        setRecording(false);
        if (chunks.length) {
          urlRef.current = URL.createObjectURL(
            new Blob(chunks, { type: r.mimeType }),
          );
          setUrl(urlRef.current);
        }
      };
      r.onerror = () => {
        setError('Microphone test recording failed.');
        stop();
        setRecording(false);
      };
      r.start(250);
      setRecording(true);
      timer.current = setTimeout(stop, 5000);
    } catch {
      setError('Microphone test recording is unavailable in this browser.');
      setRecording(false);
    }
  }
  return (
    <div className="mic-test">
      <div className="button-row">
        <button
          className="secondary"
          disabled={!stream || disabled}
          onClick={recording ? stop : start}
        >
          {recording ? <Square size={15} /> : <Mic size={15} />}{' '}
          {recording ? 'Stop microphone test' : 'Test microphone · 5 seconds'}
        </button>
        {url && (
          <button
            className="icon-button"
            aria-label="Delete microphone test"
            onClick={clear}
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
      {recording && <p role="status">Recording your test…</p>}
      {url && (
        <>
          <p className="hint">
            <Play size={13} /> Listen with headphones. This temporary test stays
            on this device.
          </p>
          <audio aria-label="Microphone test playback" controls src={url} />
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
export function VoicePanel({
  preferences,
  onChange,
  locked,
  raw,
  processed,
  status,
}: {
  preferences: Preferences;
  onChange: Dispatch<SetStateAction<Preferences>>;
  locked: boolean;
  raw?: MediaStream;
  processed?: MediaStream;
  status?: VoiceStatus;
}) {
  const levels = useAudioMeasurements(raw, processed);
  const voice = preferences.voice;
  function change(values: Partial<VoiceSettings>) {
    onChange((current) => ({
      ...current,
      voice: { ...current.voice, ...values, preset: 'custom' },
    }));
  }
  const sliders: [
    keyof VoiceSettings,
    string,
    number,
    number,
    number,
    string,
  ][] = [
    ['highPassHz', 'Rumble filter', 20, 200, 5, 'Hz'],
    ['warmthDb', 'Warmth', -6, 6, 0.5, 'dB'],
    ['presenceDb', 'Presence', -6, 6, 0.5, 'dB'],
    ['gateDb', 'Expansion threshold', -70, -30, 1, 'dBFS'],
    ['thresholdDb', 'Compression threshold', -40, -6, 1, 'dBFS'],
    ['ratio', 'Compression ratio', 1, 6, 0.5, ':1'],
    ['gainDb', 'Output gain', -12, 12, 0.5, 'dB'],
  ];
  return (
    <>
      <h3>Audio processing</h3>
      <p className="muted">
        Processing applies live to call audio and OBS output. Saved source audio
        stays original unless processed recording is selected.
      </p>
      <label>
        Voice preset
        <select
          aria-label="Voice preset"
          disabled={locked}
          value={voice.preset}
          onChange={(e) => {
            const selected = voicePresets.find((p) => p.id === e.target.value);
            if (selected)
              onChange((current) => ({
                ...current,
                voice: structuredClone(selected.settings),
                noiseSuppression: selected.settings.denoise === 'browser',
                echoCancellation:
                  selected.id === 'music' ? false : current.echoCancellation,
                autoGainControl: false,
              }));
          }}
        >
          {voicePresets.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
          <option value="custom">Custom</option>
        </select>
      </label>
      <p className="hint">
        {voicePresets.find((p) => p.id === voice.preset)?.description ||
          'Your own processing settings.'}
      </p>
      <label className="switch-row">
        Voice enhancement
        <input
          type="checkbox"
          checked={voice.enabled}
          disabled={locked}
          onChange={(e) => change({ enabled: e.target.checked })}
        />
      </label>
      <label>
        Noise reduction
        <select
          aria-label="Noise reduction"
          disabled={locked}
          value={voice.denoise}
          onChange={(e) =>
            change({
              denoise: e.target.value as VoiceSettings['denoise'],
              enabled: e.target.value !== 'off' ? true : voice.enabled,
            })
          }
        >
          <option value="rnnoise">RNNoise · on-device AI</option>
          <option value="browser">Browser noise suppression</option>
          <option value="off">Off</option>
        </select>
      </label>
      <div className="toggle-list">
        {(
          [
            ['echoCancellation', 'Echo cancellation · speaker protection'],
            ['autoGainControl', 'Browser automatic gain'],
          ] as const
        ).map(([key, label]) => (
          <label className="switch-row" key={key}>
            {label}
            <input
              type="checkbox"
              checked={preferences[key]}
              disabled={locked}
              onChange={(e) => {
                const checked = e.target.checked;
                onChange((current) => ({ ...current, [key]: checked }));
              }}
            />
          </label>
        ))}
      </div>
      <p className="hint">
        Echo cancellation works independently of RNNoise and stays on with raw
        call audio. For isolated headphone recording, original sound also needs
        native echo cancellation and automatic gain off; device firmware may
        still process capture.
      </p>
      <details>
        <summary>Fine-tune your sound</summary>
        <fieldset disabled={locked} className="voice-controls">
          {sliders.map(([key, label, min, max, step, unit]) => (
            <label key={key}>
              {label}
              <span className="range-line">
                <input
                  type="range"
                  aria-label={label}
                  min={min}
                  max={max}
                  step={step}
                  value={Number(voice[key])}
                  onChange={(e) => change({ [key]: Number(e.target.value) })}
                />
                <output>
                  {String(voice[key])} {unit}
                </output>
              </span>
            </label>
          ))}
          {(
            [
              ['expander', 'Gentle noise expansion'],
              ['compressor', 'Speech compressor'],
              ['limiter', 'Safety limiter · −1 dBFS'],
            ] as const
          ).map(([key, label]) => (
            <label className="switch-row" key={key}>
              {label}
              <input
                type="checkbox"
                checked={voice[key]}
                onChange={(e) => change({ [key]: e.target.checked })}
              />
            </label>
          ))}
        </fieldset>
      </details>
      {locked && (
        <p className="hint">Stop the take before changing capture settings.</p>
      )}
      {status && (
        <p className="voice-status" role="status">
          {status.mode === 'loading'
            ? 'Preparing voice processing…'
            : `${status.mode === 'rnnoise' ? 'RNNoise' : status.mode === 'browser' ? 'Native suppression' : 'Noise reduction off'} · ${status.enhanced ? 'Enhancement on' : 'Enhancement bypassed'} · ${status.sampleRate.toLocaleString()} Hz graph · ${status.channels} capture channel${status.channels === 1 ? '' : 's'}`}
        </p>
      )}
      {status && (
        <p className="hint">
          {status.deviceLabel} ·{' '}
          {status.captureSampleRate
            ? `${status.captureSampleRate.toLocaleString()} Hz capture`
            : 'Capture rate unavailable'}
        </p>
      )}
      {status?.warning && (
        <p role="alert" className="error">
          {status.warning}
        </p>
      )}
      {processed ? (
        <div className="voice-meters">
          <AudioMeter name="Input" value={levels.input} />
          <AudioMeter name="Output" value={levels.output} />
        </div>
      ) : (
        <p className="hint">
          Enable devices to measure and test your microphone.
        </p>
      )}
      <MicrophoneTest stream={processed} disabled={locked} />
    </>
  );
}
