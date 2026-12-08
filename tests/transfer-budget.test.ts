import { it, expect, vi, afterEach } from 'vitest';
import { TransferBudget } from '../packages/recording/src/transfer-budget';
afterEach(() => vi.useRealTimers());
it('keeps a healthy default-quality recording caught up and does not strand uploads behind a stale estimate', () => {
  const budget = new TransferBudget();
  expect(budget.bytesPerSecond).toBeGreaterThan(2.256e6 / 8);
  const normal = {
    connected: true,
    rttMs: 50,
    availableBitrate: 1e6,
    callBitrate: 800000,
  };
  for (let i = 0; i < 5; i++) budget.update(normal);
  expect(budget.bytesPerSecond).toBeGreaterThan(512 * 1024);
  budget.close();
});
it('backs off on packet loss, pauses severe congestion, and resumes after two healthy checks', async () => {
  const budget = new TransferBudget();
  budget.update({ connected: true, rttMs: 30 });
  const healthy = budget.bytesPerSecond;
  budget.update({ connected: true, lossFraction: 0.08 });
  expect(budget.bytesPerSecond).toBeLessThan(healthy);
  budget.update({ connected: true, lossFraction: 0.2 });
  expect(budget.bytesPerSecond).toBe(0);
  let sent = false;
  const pending = budget.consume(16384).then(() => {
    sent = true;
  });
  await Promise.resolve();
  expect(sent).toBe(false);
  budget.update({ connected: true, rttMs: 30 });
  expect(budget.bytesPerSecond).toBe(0);
  budget.update({ connected: true, rttMs: 30 });
  await pending;
  expect(sent).toBe(true);
  budget.close();
});
it('paces chunks instead of filling a socket with the whole recording package', async () => {
  vi.useFakeTimers();
  const budget = new TransferBudget();
  await budget.consume(16384);
  let sent = false;
  const pending = budget.consume(16384).then(() => {
    sent = true;
  });
  await Promise.resolve();
  expect(sent).toBe(false);
  await vi.advanceTimersByTimeAsync(50);
  await pending;
  expect(sent).toBe(true);
  budget.close();
});
it('lets capture wait through congestion but bounds final draining so backups can be exported', async () => {
  vi.useFakeTimers();
  const budget = new TransferBudget();
  budget.update({ connected: false });
  const pending = budget.consume(1);
  const assertion = expect(pending).rejects.toThrow(
    'unsent recording packages',
  );
  budget.finishing();
  await vi.advanceTimersByTimeAsync(61000);
  await assertion;
  budget.close();
});
