import {
  DEFAULT_GUEST_BACKUP_GB,
  validGuestBackupGB,
} from '../../recording/src/backup-settings.ts';
import {
  validVideo,
  defaultVideo,
  type VideoQuality,
} from '../../recording/src/quality.ts';
import type { HostSettings } from './index.ts';
import { isRecord, validIceConfig } from '../../protocol/src/index.ts';
import {
  defaultVoice,
  rawVoice,
  validVoiceSettings,
  type VoiceSettings,
} from '../../audio/src/settings.ts';
export type Preferences = {
  guestBackupGB?: number;
  name: string;
  title: string;
  audioOnly: boolean;
  theme: 'dark' | 'light' | 'system';
  microphoneId: string;
  cameraId: string;
  speakerId: string;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  callAudioDefaults?: 1;
  recordingStorageDefaults?: 1;
  autoGainControl: boolean;
  autoCompile: 'ongoing' | 'end' | 'never';
  recordingAudio?: 'original' | 'processed';
  video?: VideoQuality;
  videoExport?: 'webm' | 'mp4';
  autoAdmit?: boolean;
  obsEnabled?: boolean;
  notificationVolume?: number;
  pushToTalk?: boolean;
  voice: VoiceSettings;
  host: HostSettings;
};
export const defaultPreferences: Preferences = {
  guestBackupGB: DEFAULT_GUEST_BACKUP_GB,
  name: '',
  title: 'Untitled session',
  audioOnly: false,
  theme: 'dark',
  microphoneId: '',
  cameraId: '',
  speakerId: '',
  noiseSuppression: false,
  echoCancellation: true,
  callAudioDefaults: 1,
  recordingStorageDefaults: 1,
  autoGainControl: false,
  autoCompile: 'end',
  recordingAudio: 'original',
  video: { ...defaultVideo },
  videoExport: 'webm',
  autoAdmit: false,
  obsEnabled: false,
  notificationVolume: 0.35,
  pushToTalk: false,
  voice: { ...rawVoice },
  host: {
    publicUrl: '',
    listenHost: '127.0.0.1',
    port: 8787,
    quotaGiB: 0,
    connectionMode: 'local',
    iceConfig: { iceServers: [], iceTransportPolicy: 'all' },
  },
};
export function validatePreferences(v: unknown): Preferences {
  if (!isRecord(v) || !isRecord(v.host)) throw new Error('Invalid preferences');
  if (v.callAudioDefaults !== undefined && v.callAudioDefaults !== 1)
    throw new Error('Invalid audio defaults version');
  if (
    v.recordingStorageDefaults !== undefined &&
    v.recordingStorageDefaults !== 1
  )
    throw new Error('Invalid storage defaults version');
  if (v.guestBackupGB !== undefined && !validGuestBackupGB(v.guestBackupGB))
    throw new Error('Invalid guest backup storage allowance');
  if (v.voice === undefined)
    v = {
      ...v,
      voice: {
        ...defaultVoice,
        denoise: v.noiseSuppression ? 'browser' : 'off',
      },
    };
  if (!isRecord(v) || !isRecord(v.host) || !validVoiceSettings(v.voice))
    throw new Error('Invalid voice settings');
  if (
    (v.obsEnabled !== undefined && typeof v.obsEnabled !== 'boolean') ||
    (v.autoAdmit !== undefined && typeof v.autoAdmit !== 'boolean') ||
    (v.pushToTalk !== undefined && typeof v.pushToTalk !== 'boolean') ||
    (v.notificationVolume !== undefined &&
      (typeof v.notificationVolume !== 'number' ||
        !Number.isFinite(v.notificationVolume) ||
        v.notificationVolume < 0 ||
        v.notificationVolume > 1))
  )
    throw new Error('Invalid studio preferences');
  if (v.video !== undefined && !validVideo(v.video))
    throw new Error('Invalid video quality');
  if (
    v.videoExport !== undefined &&
    !['webm', 'mp4'].includes(String(v.videoExport))
  )
    throw new Error('Invalid video export format');
  if (
    v.recordingAudio !== undefined &&
    !['original', 'processed'].includes(String(v.recordingAudio))
  )
    throw new Error('Invalid recording audio source');
  for (const key of [
    'name',
    'title',
    'microphoneId',
    'cameraId',
    'speakerId',
  ] as const)
    if (
      typeof v[key] !== 'string' ||
      v[key].length > (key === 'name' ? 60 : key === 'title' ? 120 : 512)
    )
      throw new Error('Invalid preference ' + key);
  for (const key of [
    'audioOnly',
    'noiseSuppression',
    'echoCancellation',
    'autoGainControl',
  ] as const)
    if (typeof v[key] !== 'boolean')
      throw new Error('Invalid preference ' + key);
  // Earlier versions only had an off-by-default checkbox.
  if (typeof v.autoCompile === 'boolean' || v.autoCompile === undefined)
    v.autoCompile = 'end';
  if (!['ongoing', 'end', 'never'].includes(String(v.autoCompile)))
    throw new Error('Invalid automatic compilation mode');
  const h = v.host;
  if (
    !['dark', 'light', 'system'].includes(String(v.theme)) ||
    !['127.0.0.1', '0.0.0.0', '::'].includes(String(h.listenHost)) ||
    typeof h.publicUrl !== 'string' ||
    h.publicUrl.length > 2048 ||
    !Number.isInteger(h.port) ||
    Number(h.port) < 0 ||
    Number(h.port) > 65535 ||
    typeof h.quotaGiB !== 'number' ||
    !Number.isFinite(h.quotaGiB) ||
    h.quotaGiB < 0 ||
    (h.quotaGiB > 0 && h.quotaGiB < 0.01) ||
    h.quotaGiB > 10000 ||
    (h.publicStun !== undefined && typeof h.publicStun !== 'boolean') ||
    !validIceConfig(h.iceConfig) ||
    !['local', 'external', 'ngrok'].includes(
      String(h.connectionMode || 'local'),
    )
  )
    throw new Error('Invalid studio preferences');
  return structuredClone(v) as Preferences;
}
