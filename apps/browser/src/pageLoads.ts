// A navigation's completion cannot satisfy a waiter for a later navigation.
export class PageLoads {
  readonly loadVersion = new Map<string, number>();
  readonly pendingLoads = new Set<string>();
  private hostVersion = new Map<string, number>();
  private idleWaiters = new Map<string, Set<(ok: boolean) => void>>();
  private loadWaiters = new Map<string, Set<(ok: boolean) => void>>();

  begin(id: string) {
    const version = (this.loadVersion.get(id) ?? 0) + 1;
    this.loadVersion.set(id, version); this.pendingLoads.add(id);
    return version;
  }
  accepts(id: string, version?: number) {
    if (version === undefined) return true;
    if (version < (this.hostVersion.get(id) ?? -1)) return false;
    this.hostVersion.set(id, version);
    return true;
  }
  finish(id: string, loaded = true) {
    const pending = this.pendingLoads.delete(id);
    this.idleWaiters.get(id)?.forEach((f) => f(true));
    if (pending && loaded) this.loadWaiters.get(id)?.forEach((f) => f(true));
  }
  resetHost(id: string) { this.hostVersion.delete(id); }
  drop(id: string) {
    this.idleWaiters.get(id)?.forEach((f) => f(false));
    this.loadWaiters.get(id)?.forEach((f) => f(false));
    this.pendingLoads.delete(id); this.hostVersion.delete(id);
    this.loadVersion.delete(id);
  }
  wait(id: string, next: boolean, timeoutMs: number, abort: () => boolean = () => false) {
    const map = next ? this.loadWaiters : this.idleWaiters;
    return new Promise<boolean>((resolve) => {
      const set = map.get(id) ?? new Set<(ok: boolean) => void>();
      const finish = (ok: boolean) => {
        clearTimeout(timer); clearInterval(poll); set.delete(finish);
        if (!set.size) map.delete(id);
        resolve(ok && !abort());
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      const poll = setInterval(() => { if (abort()) finish(false); }, 100);
      set.add(finish); map.set(id, set);
    });
  }
}
