/** Runs one task per key at a time. Asking while one runs shares it; `fresh` (something just changed what the task reads) queues one more run that starts after now. */
export class Flights {
  private running = new Map<string, { again: boolean; done: Promise<void> }>();

  /** `stale` ends the queued runs once the work no longer matters (the workspace changed). */
  run(key: string, task: () => Promise<void>, { fresh = false, stale = (): boolean => false } = {}): Promise<void> {
    const running = this.running.get(key);
    if (running) { running.again ||= fresh; return running.done; }
    const entry = { again: false, done: Promise.resolve() };
    entry.done = (async () => {
      try { do { entry.again = false; await task(); } while (entry.again && !stale()); }
      finally { if (this.running.get(key) === entry) this.running.delete(key); }
    })();
    this.running.set(key, entry);
    return entry.done;
  }

  /** Forget everything running, so work started from now on never shares with it. */
  clear() { this.running.clear(); }
}
