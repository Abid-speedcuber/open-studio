import type { RecordingSignal } from './recording.ts';
/** Provider-independent signaling. Recording data is never a valid message. */
export const VERSION = 1;
export const JOIN_CONSENT = 'recording-and-broadcast-v1' as const;
export const MAX_MESSAGE_BYTES = 24 * 1024;
export const MAX_PARTICIPANTS = 4;
export type Description = { type: 'offer' | 'answer'; sdp: string };
export type Candidate = {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
};
export type Signal = { description: Description } | { candidate: Candidate };
export type IceConfig = {
  iceServers: {
    urls: string | string[];
    username?: string;
    credential?: string;
  }[];
  iceTransportPolicy: 'all' | 'relay';
};
export type RecordingState = {
  stopReason?: string;
  interrupted?: boolean;
  active: boolean;
  takeId: string;
  paused?: boolean;
  elapsedMs?: number;
  revision?: number;
};
export type Participant = {
  id: string;
  name: string;
  role: 'host' | 'guest';
  admitted: boolean;
  consent?: boolean;
  obsConsent?: boolean;
  connected?: boolean;
  recordingExempt?: boolean;
  exclusionRequested?: boolean;
  recordingIssue?: boolean;
  recordingStalled?: boolean;
  recordingLease?: boolean;
};
export type ClientMessage =
  | {
      v: 1;
      type: 'auth';
      token: string;
      name: string;
      resume?: string;
      joinConsent?: typeof JOIN_CONSENT;
    }
  | { v: 1; type: 'rename'; name: string }
  | { v: 1; type: 'obs-consent'; allow: boolean }
  | { v: 1; type: 'leave' }
  | { v: 1; type: 'request-recording-exclusion' }
  | { v: 1; type: 'recording-exclusion'; peer: string; allow: boolean }
  | { v: 1; type: 'recording-source-ready' }
  | { v: 1; type: 'auto-admit'; enabled: boolean }
  | { v: 1; type: 'remind-consent'; peer?: string }
  | { v: 1; type: 'signal'; to: string; signal: Signal }
  | { v: 1; type: 'recording-signal'; to: string; signal: RecordingSignal }
  | { v: 1; type: 'admit' | 'remove'; peer: string }
  | { v: 1; type: 'lock'; locked: boolean }
  | {
      v: 1;
      type: 'consent';
      allow: boolean;
      cause?: 'capture-change' | 'capture-error';
    }
  | {
      v: 1;
      type: 'recording';
      active: boolean;
      paused?: boolean;
      cause?: 'capture-change' | 'capture-error';
    };
export type ServerMessage =
  | {
      v: 1;
      type: 'welcome';
      self: string;
      mediaToken?: string;
      liveRelay?: boolean;
      recordingTransport?: 'webrtc';
      resumeToken?: string;
      autoAdmit?: boolean;
      obsActive?: boolean;
      peers: Participant[];
      locked: boolean;
      recording?: RecordingState;
      iceConfig?: IceConfig;
    }
  | {
      v: 1;
      type: 'roster';
      autoAdmit?: boolean;
      obsActive?: boolean;
      peers: Participant[];
      locked: boolean;
      recording?: RecordingState;
    }
  | { v: 1; type: 'signal'; from: string; signal: Signal }
  | { v: 1; type: 'recording-signal'; from: string; signal: RecordingSignal }
  | { v: 1; type: 'studio-ended'; reason: string }
  | { v: 1; type: 'consent-reminder' }
  | { v: 1; type: 'error'; message: string };
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const identifier = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v);
export function validSignal(v: unknown): v is Signal {
  if (!isRecord(v)) return false;
  if (isRecord(v.description))
    return (
      ['offer', 'answer'].includes(String(v.description.type)) &&
      typeof v.description.sdp === 'string' &&
      v.description.sdp.length <= 20000
    );
  if (isRecord(v.candidate)) {
    const c = v.candidate;
    return (
      typeof c.candidate === 'string' &&
      c.candidate.length <= 2048 &&
      (c.sdpMid == null ||
        (typeof c.sdpMid === 'string' && c.sdpMid.length < 64)) &&
      (c.sdpMLineIndex == null ||
        (Number.isInteger(c.sdpMLineIndex) &&
          Number(c.sdpMLineIndex) >= 0 &&
          Number(c.sdpMLineIndex) < 64)) &&
      (c.usernameFragment == null ||
        (typeof c.usernameFragment === 'string' &&
          c.usernameFragment.length < 256))
    );
  }
  return false;
}
export function validRecordingSignal(value: unknown): value is RecordingSignal {
  if (!isRecord(value)) return false;
  if (value.restart === true) return Object.keys(value).length === 1;
  if (
    Object.keys(value).length !== 2 ||
    typeof value.connection !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
      value.connection,
    ) ||
    !validSignal(value.signal)
  )
    return false;
  const signal = value.signal;
  if (Object.keys(signal).length !== 1) return false;
  return 'description' in signal
    ? Object.keys(signal.description).every((key) =>
        ['type', 'sdp'].includes(key),
      )
    : Object.keys(signal.candidate).every((key) =>
        ['candidate', 'sdpMid', 'sdpMLineIndex', 'usernameFragment'].includes(
          key,
        ),
      );
}
export function parseClient(raw: string): ClientMessage {
  if (raw.length > MAX_MESSAGE_BYTES) throw new Error('Message too large');
  if (new TextEncoder().encode(raw).byteLength > MAX_MESSAGE_BYTES)
    throw new Error('Message too large');
  const m: unknown = JSON.parse(raw);
  if (!isRecord(m) || m.v !== VERSION) throw new Error('Unsupported protocol');
  if (
    m.type === 'auth' &&
    (m.joinConsent === undefined || m.joinConsent === JOIN_CONSENT) &&
    (m.resume === undefined ||
      (typeof m.resume === 'string' && /^[a-f0-9]{64}$/.test(m.resume))) &&
    typeof m.token === 'string' &&
    /^[a-f0-9]{64}$/.test(m.token) &&
    typeof m.name === 'string' &&
    m.name.trim().length > 0 &&
    m.name.length <= 60
  )
    return {
      v: 1,
      type: 'auth',
      token: m.token,
      name: m.name.trim(),
      ...(m.joinConsent === JOIN_CONSENT ? { joinConsent: JOIN_CONSENT } : {}),
      ...(m.resume ? { resume: m.resume as string } : {}),
    };
  if (
    m.type === 'rename' &&
    typeof m.name === 'string' &&
    m.name.trim().length > 0 &&
    m.name.length <= 60
  )
    return { v: 1, type: 'rename', name: m.name.trim() };
  if (m.type === 'leave') return { v: 1, type: 'leave' };
  if (m.type === 'auto-admit' && typeof m.enabled === 'boolean')
    return { v: 1, type: 'auto-admit', enabled: m.enabled };
  if (
    m.type === 'remind-consent' &&
    (m.peer === undefined || identifier(m.peer))
  )
    return {
      v: 1,
      type: 'remind-consent',
      ...(m.peer ? { peer: m.peer as string } : {}),
    };
  if (m.type === 'signal' && identifier(m.to) && validSignal(m.signal))
    return { v: 1, type: 'signal', to: m.to, signal: m.signal };
  if (
    m.type === 'recording-signal' &&
    identifier(m.to) &&
    validRecordingSignal(m.signal)
  )
    return { v: 1, type: 'recording-signal', to: m.to, signal: m.signal };
  if ((m.type === 'admit' || m.type === 'remove') && identifier(m.peer))
    return { v: 1, type: m.type, peer: m.peer };
  if (
    m.type === 'request-recording-exclusion' ||
    m.type === 'recording-source-ready'
  )
    return { v: 1, type: m.type };
  if (
    m.type === 'recording-exclusion' &&
    identifier(m.peer) &&
    typeof m.allow === 'boolean'
  )
    return { v: 1, type: 'recording-exclusion', peer: m.peer, allow: m.allow };
  if (m.type === 'lock' && typeof m.locked === 'boolean')
    return { v: 1, type: 'lock', locked: m.locked };
  if (m.type === 'obs-consent' && typeof m.allow === 'boolean')
    return { v: 1, type: 'obs-consent', allow: m.allow };
  if (
    m.type === 'consent' &&
    typeof m.allow === 'boolean' &&
    (m.cause === undefined ||
      m.cause === 'capture-change' ||
      m.cause === 'capture-error')
  )
    return {
      v: 1,
      type: 'consent',
      allow: m.allow,
      ...(m.cause ? { cause: m.cause } : {}),
    };
  if (
    m.type === 'recording' &&
    typeof m.active === 'boolean' &&
    (m.cause === undefined ||
      m.cause === 'capture-change' ||
      m.cause === 'capture-error') &&
    (m.paused === undefined || typeof m.paused === 'boolean')
  )
    return {
      v: 1,
      type: 'recording',
      active: m.active,
      ...(m.cause ? { cause: m.cause } : {}),
      paused: m.paused as boolean | undefined,
    };
  throw new Error('Invalid signaling message');
}
export function parseServer(raw: string): ServerMessage {
  if (new TextEncoder().encode(raw).byteLength > MAX_MESSAGE_BYTES)
    throw new Error('Message too large');
  const m: unknown = JSON.parse(raw);
  if (!isRecord(m) || m.v !== 1) throw new Error('Invalid server message');
  if (
    m.type === 'studio-ended' &&
    typeof m.reason === 'string' &&
    m.reason.length <= 200
  )
    return { v: 1, type: 'studio-ended', reason: m.reason };
  if (m.type === 'consent-reminder') return { v: 1, type: 'consent-reminder' };
  if (m.type === 'signal' && identifier(m.from) && validSignal(m.signal))
    return { v: 1, type: 'signal', from: m.from, signal: m.signal };
  if (
    m.type === 'recording-signal' &&
    identifier(m.from) &&
    validRecordingSignal(m.signal)
  )
    return { v: 1, type: 'recording-signal', from: m.from, signal: m.signal };
  if (
    m.type === 'error' &&
    typeof m.message === 'string' &&
    m.message.length <= 200
  )
    return { v: 1, type: 'error', message: m.message };
  if (
    (m.type === 'welcome' || m.type === 'roster') &&
    (m.obsActive === undefined || typeof m.obsActive === 'boolean') &&
    (m.liveRelay === undefined || typeof m.liveRelay === 'boolean') &&
    (m.recordingTransport === undefined || m.recordingTransport === 'webrtc') &&
    (m.mediaToken === undefined ||
      (typeof m.mediaToken === 'string' &&
        /^[a-f0-9]{64}$/.test(m.mediaToken))) &&
    (m.autoAdmit === undefined || typeof m.autoAdmit === 'boolean') &&
    (m.resumeToken === undefined ||
      (typeof m.resumeToken === 'string' &&
        /^[a-f0-9]{64}$/.test(m.resumeToken))) &&
    typeof m.locked === 'boolean' &&
    (m.recording === undefined ||
      (isRecord(m.recording) &&
        typeof m.recording.active === 'boolean' &&
        (m.recording.stopReason === undefined ||
          (typeof m.recording.stopReason === 'string' &&
            m.recording.stopReason.length <= 200)) &&
        (m.recording.interrupted === undefined ||
          typeof m.recording.interrupted === 'boolean') &&
        (m.recording.revision === undefined ||
          (Number.isSafeInteger(m.recording.revision) &&
            Number(m.recording.revision) >= 0)) &&
        (m.recording.elapsedMs === undefined ||
          (typeof m.recording.elapsedMs === 'number' &&
            Number.isFinite(m.recording.elapsedMs) &&
            m.recording.elapsedMs >= 0)) &&
        (m.recording.paused === undefined ||
          typeof m.recording.paused === 'boolean') &&
        typeof m.recording.takeId === 'string' &&
        m.recording.takeId.length <= 64)) &&
    (m.iceConfig === undefined || validIceConfig(m.iceConfig)) &&
    Array.isArray(m.peers) &&
    m.peers.length <= MAX_PARTICIPANTS &&
    m.peers.every(
      (p) =>
        isRecord(p) &&
        identifier(p.id) &&
        typeof p.name === 'string' &&
        p.name.length <= 60 &&
        (p.role === 'host' || p.role === 'guest') &&
        typeof p.admitted === 'boolean' &&
        [
          'consent',
          'connected',
          'obsConsent',
          'recordingExempt',
          'exclusionRequested',
          'recordingIssue',
          'recordingStalled',
          'recordingLease',
        ].every((key) => p[key] === undefined || typeof p[key] === 'boolean'),
    ) &&
    (m.type === 'roster' || identifier(m.self))
  )
    return m as ServerMessage;
  throw new Error('Invalid server message');
}
export function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
}
export async function digest(token: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(bytes), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
}
/** Fixed window limiter; callers persist state in a hibernation attachment. */
export function rateAllowed(
  state: { window: number; count: number },
  now: number,
  limit = 120,
): boolean {
  if (now - state.window >= 60_000) {
    state.window = now;
    state.count = 0;
  }
  state.count++;
  return state.count <= limit;
}

export function validIceConfig(v: unknown): v is IceConfig {
  if (
    !isRecord(v) ||
    !['all', 'relay'].includes(String(v.iceTransportPolicy)) ||
    !Array.isArray(v.iceServers) ||
    v.iceServers.length > 8
  )
    return false;
  return v.iceServers.every(
    (s) =>
      isRecord(s) &&
      (s.username === undefined ||
        (typeof s.username === 'string' && s.username.length <= 256)) &&
      (s.credential === undefined ||
        (typeof s.credential === 'string' && s.credential.length <= 1024)) &&
      (Array.isArray(s.urls)
        ? s.urls.length > 0 && s.urls.length <= 4 && s.urls.every(validIceUrl)
        : validIceUrl(s.urls)),
  );
}
function validIceUrl(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length <= 512 &&
    /^(stun|stuns|turn|turns):[^\s@/#]+(?:(?:\?transport=)(udp|tcp))?$/.test(v)
  );
}
