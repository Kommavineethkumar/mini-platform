// A short list of words kept on this computer: what somebody said "Not now" to, or was told once already. Storage can be closed or
// full, so whoever keeps one also holds it for as long as the window is open.

const ls = typeof localStorage === "undefined" ? undefined : localStorage;

/** The list as it is kept, or `held` when it cannot be read. */
export function listHere(key: string, held: string[] = []): string[] {
  try {
    const v: unknown = JSON.parse(ls?.getItem(key) ?? "[]");
    if (Array.isArray(v)) return v.filter((i): i is string => typeof i === "string");
  } catch { /* what this window holds */ }
  return held;
}
export function keepListHere(key: string, list: readonly string[]): void {
  try { ls?.setItem(key, JSON.stringify(list)); } catch { /* kept for this window */ }
}
