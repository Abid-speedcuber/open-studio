import type { RecordingState, Signal } from './index.ts';

export const RECORDING_CHANNEL = 'open-studio.recording.v1';
export const RECORDING_PACKET_LIMIT = 8 * 1024 * 1024 + 4096;
export const RECORDING_CHUNK_SIZE = 16384;
export type RecordingSignal =
  { connection: string; signal: Signal } | { restart: true };
export type RecordingRequest =
  | { type: 'auth' | 'status' }
  | { type: 'done'; takeId: string }
  | { type: 'package'; bytes: ArrayBuffer };
export type RecordingReply = {
  type: 'ready' | 'status' | 'done' | 'ack';
  recording?: RecordingState;
  kind?: 'audio' | 'video';
  sequence?: number;
  epoch?: string;
  result?: unknown;
};
