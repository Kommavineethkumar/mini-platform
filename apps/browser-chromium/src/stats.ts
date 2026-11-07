// Frame rate, input-to-frame latency and engine CPU from successive samples. Pure (unit tested).

export class FrameMeter {
  private frames: number[] = [];
  private pendingInput: number | null = null;
  private latencies: number[] = [];
  total = 0;
  bytes = 0;

  constructor(private windowMs = 1000, private keep = 50) {}

  /** A frame arrived at `now` (ms) carrying `size` bytes of image data. */
  frame(now: number, size = 0): void {
    this.total++;
    this.bytes += size;
    this.frames.push(now);
    while (this.frames.length && this.frames[0] < now - this.windowMs) this.frames.shift();
    if (this.pendingInput !== null) {
      this.latencies.push(now - this.pendingInput);
      if (this.latencies.length > this.keep) this.latencies.shift();
      this.pendingInput = null;
    }
  }

  /** The person did something at `now`; the next frame closes the measurement. */
  input(now: number): void {
    if (this.pendingInput === null) this.pendingInput = now;
  }

  fps(now: number): number {
    const recent = this.frames.filter((t) => t >= now - this.windowMs);
    return Math.round((recent.length * 1000) / this.windowMs);
  }

  /** Median and 95th percentile of input → next frame, ms (null before any sample). */
  latency(): { p50: number; p95: number; n: number } | null {
    if (!this.latencies.length) return null;
    const s = [...this.latencies].sort((a, b) => a - b);
    const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))];
    return { p50: Math.round(at(0.5)), p95: Math.round(at(0.95)), n: s.length };
  }
}

/** CPU percent of one core between two `{cpuMs}` samples taken `wallMs` apart. */
export function cpuPercent(prevCpuMs: number, nextCpuMs: number, wallMs: number): number {
  if (wallMs <= 0) return 0;
  return Math.max(0, Math.round(((nextCpuMs - prevCpuMs) / wallMs) * 1000) / 10);
}

export function formatBytes(n: number | null | undefined): string {
  if (n == null) return "–";
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) return `${Math.round(n / (1024 * 1024))} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
