import type { HostSettings } from '../../../packages/platform/src/index';
export const defaultHostSettings: HostSettings = {
  publicUrl: '',
  listenHost: '127.0.0.1',
  port: 8787,
  iceConfig: { iceServers: [], iceTransportPolicy: 'all' },
  quotaGiB: 50,
};
