// The actions of core/types.ts as typed calls, and the few things the view asks of the shell. Everything else in the view goes through here.
import { isMiniError, mini } from "@mini/sdk";
import { KEYS, type Actions } from "./core/types";

export function call<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  return mini.call<Actions[K]["output"]>(action, input);
}

/** A picture kept with a saved page. The worker stores it (articles.saved.picture.v1); the view reads the same storage. */
export async function keptPicture(pageId: string, n: number): Promise<string | null> {
  try {
    const kept = await mini.kv.get<unknown>(KEYS.savedPic(pageId, n));
    const src = kept && typeof kept === "object" ? (kept as { src?: unknown }).src : kept;
    return typeof src === "string" && src.startsWith("data:image/") ? src : null;
  } catch { return null; }
}

const TEXT_SIZE = "view:textsize";
export async function readTextSize(): Promise<number> {
  try { const n = await mini.kv.get<unknown>(TEXT_SIZE); return typeof n === "number" && Number.isFinite(n) ? n : 0; } catch { return 0; }
}
export function keepTextSize(step: number): void {
  void Promise.resolve().then(() => mini.kv.set(TEXT_SIZE, step)).catch(() => { /* it holds for this visit */ });
}

const SPEED = "view:speed";
/** How fast articles are read aloud on this device. */
export async function readSpeed(): Promise<number> {
  try { const n = await mini.kv.get<unknown>(SPEED); return typeof n === "number" && n >= 0.5 && n <= 3 ? n : 1; } catch { return 1; }
}
export function keepSpeed(n: number): void {
  void Promise.resolve().then(() => mini.kv.set(SPEED, n)).catch(() => { /* it holds for this visit */ });
}

/** An address from a site, only when it is a web address: nothing else is ever opened or put in an href. */
export function webAddress(url: string | undefined): string | null {
  if (!url) return null;
  try { const u = new URL(url); return u.protocol === "https:" || u.protocol === "http:" ? u.href : null; } catch { return null; }
}

/** Opens an address in the Browser, or whichever app the person picked for links. */
export async function openAddress(url: string): Promise<void> {
  const to = webAddress(url);
  if (!to) return;
  const r = await mini.intents.send({ intent: "open.url", data: { url: to } });
  if (!r.ok && r.error) throw new Error(r.error.message);
}

/** The words of a failure, as the host wrote them for a person. */
export const explain = (e: unknown): string => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");

/** The call never got an answer because there is no connection. */
export const noConnection = (e?: unknown): boolean =>
  (typeof navigator !== "undefined" && navigator.onLine === false) || (isMiniError(e) && e.code === "network_error");
