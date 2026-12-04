import type { IceConfig } from '../../../packages/protocol/src/index';
export { product } from '../../../packages/platform/src/product';
export const communityHosting = import.meta.env.VITE_ENABLE_WEB_HOST === 'true';
export let signalingUrl = import.meta.env.VITE_SIGNALING_URL || location.origin;
export let hostedGuest = false;
export const rtcConfig: IceConfig = {
  iceServers: [],
  iceTransportPolicy: 'all',
};
export async function loadRuntime() {
  if (window.studioDesktop || communityHosting) return;
  try {
    const response = await fetch('./runtime-config.json', {
      cache: 'no-store',
    });
    if (
      !response.ok ||
      !response.headers.get('content-type')?.includes('application/json')
    )
      return;
    const config = await response.json();
    if (config.hosting === 'desktop' && config.signaling === 'same-origin') {
      signalingUrl = location.origin;
      hostedGuest = true;
    }
  } catch {
    /* A static guest build can instead use an explicit signaling endpoint in its invitation. */
  }
}
