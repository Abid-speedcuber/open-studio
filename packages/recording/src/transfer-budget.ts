export type CallPressure = {
  connected: boolean;
  rttMs?: number;
  jitterMs?: number;
  lossFraction?: number;
  availableBitrate?: number;
  callBitrate?: number;
};
/** Application pacing, not an OS QoS guarantee. Durable staging never waits here. */
export class TransferBudget {
  private rate = 512 * 1024;
  private tokens = 16384;
  private at = Date.now();
  private healthy = 0;
  private baselineRtt = Infinity;
  private closed = false;
  private deadline = Infinity;
  private waiters = new Set<() => void>();
  get bytesPerSecond() {
    return this.rate;
  }
  update(value: CallPressure) {
    const rtt = value.rttMs || 0,
      jitter = value.jitterMs || 0,
      loss = value.lossFraction || 0;
    if (rtt > 0 && value.connected)
      this.baselineRtt = Math.min(this.baselineRtt, rtt);
    this.refill();
    const severe =
      !value.connected || rtt > 800 || jitter > 120 || loss >= 0.15;
    const strained =
      rtt > Math.max(400, this.baselineRtt * 1.8) ||
      jitter > 60 ||
      loss >= 0.05;
    if (severe) {
      this.rate = 0;
      this.healthy = 0;
    } else if (strained) {
      this.rate = Math.max(8192, (this.rate || 32768) / 2);
      this.healthy = 0;
    } else {
      this.healthy++;
      const capacity = value.availableBitrate;
      const spare =
        capacity === undefined
          ? undefined
          : Math.max(
              0,
              capacity -
                (value.callBitrate || 0) -
                Math.max(128000, capacity * 0.1),
            );
      const target =
        spare === undefined
          ? 1024 * 1024
          : Math.max(65536, Math.min(4 * 1024 * 1024, (spare * 0.9) / 8));
      // Healthy calls should normally upload faster than capture. Bandwidth
      // estimates are only a hint: don't strand a backlog behind a stale estimate.
      if (this.rate === 0 && this.healthy >= 2) this.rate = 128 * 1024;
      else if (this.rate > 0 && target > this.rate)
        this.rate = Math.min(target, this.rate * 1.5 + 32768);
      else if (this.rate > 0 && this.healthy >= 3)
        this.rate = Math.min(4 * 1024 * 1024, this.rate * 1.1 + 16384);
    }
    this.wake();
  }
  finishing() {
    this.deadline = Date.now() + 60000;
    this.wake();
  }
  private refill() {
    const now = Date.now();
    this.tokens = Math.min(
      16384,
      this.tokens + (Math.max(0, now - this.at) * this.rate) / 1000,
    );
    this.at = now;
  }
  private wake() {
    for (const waiter of this.waiters) waiter();
    this.waiters.clear();
  }
  close() {
    this.closed = true;
    this.wake();
  }
  async consume(bytes: number) {
    while (true) {
      if (this.closed)
        throw new Error('Recording transfer closed; browser backups retained');
      if (Date.now() >= this.deadline)
        throw new Error(
          'Call quality was prioritized; unsent recording packages remain in the browser backup',
        );
      this.refill();
      if (this.rate > 0 && this.tokens >= bytes) {
        this.tokens -= bytes;
        return;
      }
      const ms =
        this.rate > 0
          ? Math.max(
              1,
              Math.min(
                1000,
                Math.ceil(((bytes - this.tokens) * 1000) / this.rate),
              ),
            )
          : 1000;
      await new Promise<void>((resolve) => {
        const ready = () => {
          clearTimeout(timer);
          this.waiters.delete(ready);
          resolve();
        };
        const timer = setTimeout(ready, ms);
        this.waiters.add(ready);
      });
    }
  }
}
