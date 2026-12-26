// Read aloud (aloud/): the speed and the voices the person chose, kept in Notes' own storage. Nothing about what was read.
import { mini } from "@mini/sdk";

export const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const cleanRate = (n: unknown): number => RATES.find((r) => r === n) ?? 1;
export interface Prefs { rate: number; /** For a language ("en"), the voice chosen for it, by its `voiceURI`. */ voices: Record<string, string> }
export const PREFS_KEY = "aloud/prefs";
const WAIT_MS = 500;

/** What storage holds, with anything that is no speed or voice left out. */
export function prefsOf(raw: unknown): Prefs {
  const o = (raw && typeof raw === "object" ? raw : {}) as { rate?: unknown; voices?: unknown };
  const voices = o.voices && typeof o.voices === "object" ? Object.entries(o.voices).filter((e): e is [string, string] => /^[a-z]{2,3}$/.test(e[0]) && typeof e[1] === "string" && e[1].length > 0 && e[1].length <= 300) : [];
  return { rate: cleanRate(o.rate), voices: Object.fromEntries(voices.slice(-30)) };
}
/** Once they were read, they are here at once the next time. */
let known: Prefs | null = null;
export async function readPrefs(): Promise<Prefs> {
  if (known) return known;
  let timer = 0;
  const late = new Promise<undefined>((r) => { timer = window.setTimeout(() => r(undefined), WAIT_MS); });
  const read = Promise.resolve().then(() => mini.kv?.get(PREFS_KEY)).catch(() => undefined);
  const now = prefsOf(await Promise.race([read, late]));
  window.clearTimeout(timer);
  return now;
}
export function keepPrefs(p: Prefs): void { known = p; void Promise.resolve().then(() => mini.kv?.set(PREFS_KEY, p)).catch(() => { /* kept until Notes closes */ }); }
/** For tests. */
export const forgetPrefs = (): void => { known = null; };
