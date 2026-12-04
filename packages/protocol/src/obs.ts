import { isRecord, validSignal, type Signal } from './index.ts';
export type ObsSource = { id: string; name: string };
export type ObsStatus = {
  enabled: boolean;
  endpoint?: string;
  publisherToken?: string;
  groupUrl?: string;
  sources: (ObsSource & { url: string })[];
  viewers: number;
};
export const obsId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
export const obsToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function obsSignal(
  value: unknown,
): value is { type: 'signal'; viewer: string; source: string; signal: Signal } {
  return (
    isRecord(value) &&
    value.type === 'signal' &&
    obsId(value.viewer) &&
    obsId(value.source) &&
    validSignal(value.signal)
  );
}
