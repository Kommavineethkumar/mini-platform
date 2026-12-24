// The line between the floating launcher (`?palette=1`) and Mini's main window, on the browser's own channel for windows of one
// origin. The floating window asks what only the main one knows (what waits on the person, what can be taken back), and hears how a
// thing it handed over went. What crosses is what a row shows, with ids: never a note's text, a message or a picked copy. With no
// answer in time (Mini's window is not loaded, is locked, or belongs to another computer) everything goes the way it did before:
// the pick is handed over and Mini comes forward.
import { protection, showsLock } from "./lock";
import type { NeedsAsk } from "./needsYou";

const CHANNEL = "mini.launcher.link";
/** The main window answers from memory: longer than this and it is not there. */
export const ANSWER_MS = 700;
/** Something that was handed over may take its app a while. */
export const DONE_MS = 20_000;

/** One row as the main window shows it. `id`: what it is there; none for a line that only says something. */
export interface FarRow { id: string | null; title: string; sub?: string; icon?: string; appId?: string; verb?: string }
export interface FarNeeds { count: number; rows: FarRow[] }
export interface FarChange { id: string; line: string; at: number; appName?: string }
/** How something went, in the main window's own words. A button is pressed there, by the number it was given. */
export interface FarSaid { text: string; icon?: string; action?: string; undo?: boolean; second?: string; /** It needs the person in Mini. */ forward?: boolean }

export type Question = { ask: "there" } | { ask: "needs"; what: NeedsAsk } | { ask: "changes" };
const ASKS: readonly NeedsAsk[] = ["needs", "inbox", "asks", "mentions", "unread"];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v ? v.slice(0, max) : undefined);
export const nonceOf = (v: unknown): string | null => (typeof v === "string" && /^[a-z0-9-]{1,64}$/i.test(v) ? v : null);
let seq = 0;
export const newNonce = (): string => `l${Date.now().toString(36)}-${(++seq).toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function readQuestion(raw: unknown): (Question & { nonce: string }) | null {
  if (!isObj(raw)) return null;
  const nonce = nonceOf(raw.nonce);
  if (!nonce) return null;
  if (raw.ask === "there" || raw.ask === "changes") return { ask: raw.ask, nonce };
  const what = ASKS.find((a) => a === raw.what);
  return raw.ask === "needs" && what ? { ask: "needs", what, nonce } : null;
}

const some = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
export function readNeeds(raw: unknown): FarNeeds | null {
  if (!isObj(raw) || !Array.isArray(raw.rows) || typeof raw.count !== "number") return null;
  const rows = raw.rows.slice(0, 50).flatMap((r: unknown): FarRow[] => {
    const title = isObj(r) && str(r.title, 300);
    return title ? [some<FarRow>({ id: str(r.id, 300) ?? null, title, sub: str(r.sub, 300), icon: str(r.icon, 40), appId: str(r.appId, 200), verb: str(r.verb, 40) })] : [];
  });
  return { count: Math.max(0, Math.floor(raw.count)), rows };
}
export function readChanges(raw: unknown): FarChange[] | null {
  return Array.isArray(raw) ? raw.slice(0, 20).flatMap((c: unknown): FarChange[] => {
    const id = isObj(c) && str(c.id, 100), line = isObj(c) && str(c.line, 300);
    return id && line && isObj(c) && typeof c.at === "number" ? [some<FarChange>({ id, line, at: c.at, appName: str(c.appName, 100) })] : [];
  }) : null;
}
export function readSaid(raw: unknown): FarSaid | null {
  const text = isObj(raw) && str(raw.text, 500);
  return text && isObj(raw) ? some<FarSaid>({ text, icon: str(raw.icon, 40), action: str(raw.action, 60), second: str(raw.second, 60), ...(raw.undo === true ? { undo: true } : {}), ...(raw.forward === true ? { forward: true } : {}) }) : null;
}

// ---------------------------------------------------------------- the floating window's end

const waiting = new Map<string, (answer: unknown) => void>();
let line: BroadcastChannel | null = null;
function open(): BroadcastChannel | null {
  if (line || typeof BroadcastChannel === "undefined") return line;
  try {
    line = new BroadcastChannel(CHANNEL);
    (line as unknown as { unref?: () => void }).unref?.();
    line.onmessage = (e: MessageEvent) => {
      const m: unknown = e.data, to = isObj(m) ? nonceOf(m.to) : null;
      if (to && isObj(m)) waiting.get(to)?.(m.answer);
    };
  } catch { line = null; }
  return line;
}
/** The answer that will come for `nonce`, or null when there is none within `ms`. */
export function answerTo(nonce: string, ms: number): Promise<unknown> {
  if (!open()) return Promise.resolve(null);
  return new Promise((done) => {
    const end = (v: unknown) => { clearTimeout(t); waiting.delete(nonce); done(v ?? null); };
    const t = setTimeout(() => end(null), ms);
    waiting.set(nonce, end);
  });
}
export function askMain(q: Question): Promise<unknown> {
  const nonce = newNonce(), got = answerTo(nonce, ANSWER_MS);
  try { line?.postMessage({ ...q, nonce }); } catch { /* the window is closing */ }
  return got;
}

// ---------------------------------------------------------------- the main window's end

/** Say how it went. Never throws. */
export function tellLauncher(nonce: string, answer: unknown): void {
  try { answering?.postMessage({ to: nonce, answer }); } catch { /* the window is closing */ }
}
let answering: BroadcastChannel | null = null;
/** Answer the floating launcher for the life of this window; `load` brings what knows the answers, on the first question. While Mini is locked nothing is answered. */
export function startLauncherLink(load: () => Promise<{ answerLauncher: (q: Question) => unknown }>): () => void {
  if (answering || typeof BroadcastChannel === "undefined") return () => {};
  const ch = new BroadcastChannel(CHANNEL);
  (ch as unknown as { unref?: () => void }).unref?.();
  ch.onmessage = (e: MessageEvent) => {
    const q = readQuestion(e.data);
    if (!q || showsLock(protection.peek())) return;
    if (q.ask === "there") { tellLauncher(q.nonce, true); return; }
    void load().then((m) => { if (!showsLock(protection.peek())) tellLauncher(q.nonce, m.answerLauncher(q)); }, () => {});
  };
  answering = ch;
  return () => { ch.close(); if (answering === ch) answering = null; };
}
