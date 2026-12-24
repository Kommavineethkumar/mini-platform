// Read aloud (Labs): the speed and the voice the person chose, kept on this device in the Reader's own storage. Nothing about
// what was read. Written only when they choose; storage that refuses or is slow leaves the plain speed and the best voice.
import { mini } from "@mini/sdk";
import { cleanRate } from "./speaker";

export interface AloudPrefs { rate: number;
  /** For a language ("en"), the `voiceURI` chosen for it. */
  voices: Record<string, string> }
export const PREFS_KEY = "mini.reader.aloud.v1";
const READ_MS = 500, MOST = 20;

interface Kv { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> }
const kv = (): Kv | null => { try { return (mini as { kv?: Kv }).kv ?? null; } catch { return null; } };

/** What was kept, with anything that is not a speed or a voice left out. */
export function cleanAloud(raw: unknown): AloudPrefs {
  const o = raw && typeof raw === "object" ? (raw as { rate?: unknown; voices?: unknown }) : {};
  const voices = o.voices && typeof o.voices === "object" ? Object.entries(o.voices).filter((e): e is [string, string] => /^[a-z]{2,3}$/.test(e[0]) && typeof e[1] === "string" && e[1].length > 0 && e[1].length <= 300) : [];
  return { rate: cleanRate(o.rate), voices: Object.fromEntries(voices.slice(-MOST)) };
}

export async function readPrefs(): Promise<AloudPrefs> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), READ_MS); });
  const read = (async () => kv()?.get(PREFS_KEY))().catch(() => undefined);
  try { return cleanAloud(await Promise.race([read, late])); } finally { clearTimeout(timer); }
}
export function keepPrefs(prefs: AloudPrefs): void {
  void (async () => kv()?.set(PREFS_KEY, cleanAloud(prefs)))().catch(() => { /* a convenience: it reads on */ });
}
