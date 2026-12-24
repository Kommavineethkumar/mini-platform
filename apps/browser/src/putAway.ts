// What somebody has dealt with of the lines over a page: kept on their own computer and told to nobody.
import { signal } from "@preact/signals";
import { mini } from "./mini";

/** `stampOf` changes when the line does, so one that was changed since is new again. */
export function putAway<T>(key: string, max: number, stampOf: (x: T) => string) {
  /** Null until it was read, so no line stands for a moment and goes again. */
  const seen = signal<ReadonlySet<string> | null>(null);
  return {
    ready: (): boolean => seen.value !== null,
    /** Not dealt with yet. False until that is known. */
    isNew: (x: T): boolean => seen.value !== null && !seen.value.has(stampOf(x)),
    got(x: T): void {
      const next = [...new Set([...(seen.peek() ?? []), stampOf(x)])].slice(-max);
      seen.value = new Set(next);
      void mini.kv.set(key, next).catch(() => { /* it shows once more after a restart */ });
    },
    read(): void {
      void Promise.resolve(mini.kv.get<unknown>(key)).catch(() => undefined).then((v) => {
        seen.value = new Set([...(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []), ...(seen.peek() ?? [])]);
      });
    },
  };
}
