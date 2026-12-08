import type { IceConfig } from '../../protocol/src/index.ts';
export type HostSettings = {
  connectionMode?: 'local' | 'external' | 'ngrok';
  publicStun?: boolean;
  publicUrl: string;
  listenHost: '127.0.0.1' | '0.0.0.0' | '::';
  port: number;
  iceConfig: IceConfig;
  /** Zero disables session and participant recording-size quotas. */
  quotaGiB: number;
};
export type HostAccess = {
  id: string;
  token: string;
  guestToken: string;
  role: 'host';
  endpoint: string;
  guestUrl: string;
  expiresAt: number;
};
export type RecordingParticipant = { id: string; name: string };
export type NativeSegment = {
  sessionId: string;
  participantId: string;
  kind: 'audio' | 'video';
  sequence: number;
  container?: 'webm-stream';
  epoch?: string;
  startMs: number;
  endMs: number;
  mime: string;
  bytes: ArrayBuffer;
};
export type NativeRecovery = {
  id: string;
  title: string;
  state: string;
  bytes: number;
  segments: number;
  validSegments: number;
  problems: string[];
};
export type CompileStatus = {
  /** Fraction of the current export, from zero through one. */
  progress?: number;
  state: 'idle' | 'running' | 'completed' | 'error' | 'cancelled';
  completed: number;
  total: number;
  message: string;
  directory?: string;
};
export interface DesktopBridge {
  receiveRecording(
    peer: string,
    token: string,
    request: import('../../protocol/src/recording.ts').RecordingRequest,
  ): Promise<import('../../protocol/src/recording.ts').RecordingReply>;
  obsStatus(): Promise<import('../../protocol/src/obs.ts').ObsStatus>;
  setObsEnabled(
    enabled: boolean,
    roomId: string,
  ): Promise<import('../../protocol/src/obs.ts').ObsStatus>;
  rotateObsLinks(
    roomId: string,
  ): Promise<import('../../protocol/src/obs.ts').ObsStatus>;
  onRequestLeave(callback: () => void): () => void;
  getPreferences(): Promise<import('./preferences.ts').Preferences>;
  savePreferences(
    value: import('./preferences.ts').Preferences,
  ): Promise<{ secretsSaved: boolean }>;
  toolStatus(): Promise<{
    ngrok: string;
    ffmpeg: string;
    ngrokTokenConfigured: boolean;
    managedAgent: {
      upToDate?: boolean;
      state: string;
      received: number;
      total: number;
      version: string;
      error: string;
    };
    ffmpegBundled: boolean;
    tunnel: { state: string; url: string; error: string };
    compilation: CompileStatus;
  }>;
  setupNgrok(update?: boolean): Promise<void>;
  importNgrok(): Promise<void>;
  cancelToolSetup(): Promise<void>;
  chooseTool(tool: 'ffmpeg'): Promise<string | null>;
  useBundledFfmpeg(): Promise<void>;
  openToolPage(
    page: 'ngrok-login' | 'ngrok-download' | 'ffmpeg-download' | 'ngrok-terms',
  ): Promise<void>;
  setNgrokToken(token: string): Promise<{ persisted: boolean }>;
  compile(sessionId: string): Promise<CompileStatus>;
  cancelCompile(): Promise<void>;
  recordEvent(event: {
    type: 'pause' | 'resume' | 'marker';
    timeMs: number;
    label?: string;
  }): Promise<void>;

  info(): Promise<{
    platform: string;
    version: string;
    rendererSandboxed: boolean;
    writeSamples: { bytes: number; roundTripMs: number }[];
    destination: string;
    availableBytes: number;
    serverRunning: boolean;
  }>;
  chooseDestination(): Promise<{
    destination: string;
    availableBytes: number;
  } | null>;
  startHost(settings: HostSettings): Promise<HostAccess>;
  stopHost(): Promise<void>;
  probeEndpoint(
    url: string,
    roomId: string,
  ): Promise<{
    https: boolean;
    httpReachable: boolean;
    webSocketReachable: boolean;
    externalReachability: 'unverified';
    message: string;
  }>;
  beginRecording(
    title: string,
    participants: RecordingParticipant[],
  ): Promise<{ id: string; directory: string }>;
  writeSegment(segment: NativeSegment): Promise<{
    bytes: number;
    segments: number;
    sha256: string;
    file: string;
    directorySync: boolean;
  }>;
  failRecording(message: string): Promise<void>;
  finishRecording(failure?: string): Promise<{
    trackIssues?: string[];
    state: string;
    error?: string;
    bytes: number;
    segments: number;
  }>;
  recover(): Promise<NativeRecovery[]>;
  openFolder(): Promise<void>;
}
declare global {
  interface Window {
    studioDesktop?: DesktopBridge;
  }
}
