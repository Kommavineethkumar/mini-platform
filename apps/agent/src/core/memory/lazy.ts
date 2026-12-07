import type { EngineDeps, MemoryEngine } from "./engine";
import { DEFAULT_MEMORY_CONFIG, type MemoryConfig } from "./config";

/** A memory engine whose code loads the first time it is used, so opening a chat does not fetch it. */
export type LazyMemoryEngine = MemoryEngine & {
  /** The engine itself, loading it if no call has yet. */
  ready(): Promise<MemoryEngine>;
};

/**
 * Every engine method is async, so until the engine has loaded a call waits for it and then runs. The two sync
 * getters answer from the settings: `cfg`, and `hasPerson` without the host probe the real engine makes on first use.
 */
export function lazyMemoryEngine(deps: EngineDeps): LazyMemoryEngine {
  let real: MemoryEngine | undefined;
  let loading: Promise<MemoryEngine> | undefined;
  const load = (): Promise<MemoryEngine> => {
    if (real) return Promise.resolve(real);
    loading ??= import("./engine-entry").then((m) => {
      real = new m.MemoryEngine(deps);
      return real;
    });
    return loading;
  };
  const cfg = (): MemoryConfig => {
    const c = deps.config ?? DEFAULT_MEMORY_CONFIG;
    return typeof c === "function" ? c() : c;
  };
  return new Proxy({} as LazyMemoryEngine, {
    get(_, key) {
      if (key === "ready") return load;
      if (real) {
        const v: unknown = Reflect.get(real, key, real);
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(real) : v;
      }
      if (key === "then" || typeof key === "symbol") return undefined;
      if (key === "cfg") return cfg();
      if (key === "hasPerson") return !!deps.person && cfg().personWide;
      return (...args: unknown[]) => load().then((e) => (Reflect.get(e, key, e) as (...a: unknown[]) => unknown).apply(e, args));
    },
  });
}
