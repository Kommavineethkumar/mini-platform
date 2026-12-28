// What people of a team ask of an app that a teammate made with the Builder (docs/design/builder-team-apps.md, "Asking for a fix or a
// change"): something in it is wrong, or it should do something else. The Builder keeps this in its team room, beside the apps that are
// asked for (apps/builder/src/core/teamAsks.ts), and Mini's window writes and reads the same entries from inside the app.
//
// `ask~<id>~<user>` says it, `want~<ask>~<user>` that one more person wants it, `make~<ask>~<user>` what whoever keeps the app says to
// it: they are working on it, it is in the app, or not now. Every id ends with who wrote it, and one that the Portal says someone else
// wrote is left out. All of it is a teammate's word: it is checked here, and what they say of their own name is only for whoever has left.
import { ID } from "./discussionIndex";
import { oneLine } from "./oneLine";
import { cleanLines } from "./teamStatus";

/** The Builder's room for what a team shows and asks. */
export const APP_ASKS_ROOM = "team-apps";
/** The most that an ask may say, in characters, and the most that a "not now" may. */
export const MAX_ASK = 400, MAX_WHY = 200;
/** How many asks about one app are read. */
export const ASKS_MAX = 100;

/** An app as people have it in Mini: its id there, and its name. */
export interface AboutApp { app: string; name: string }
export type AskKind = "problem" | "change";
export interface AskValue { v: 1; text: string; by: string; about?: AboutApp; /** Something is wrong. Without it: a change. */ kind?: "problem"; /** The version the person had. */ version?: string }
export interface WantValue { v: 1; ask: string; by: string }
/** `as` is the key that the app has, or will have, among the apps shown. With an ask about an app: `done` when it is in it, `no` when it will not be for now, neither while it is worked on. */
export interface MakeValue { v: 1; ask: string; by: string; as: string; done?: true; no?: string; /** The version it is in. */ version?: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const ASK_ID = /^ask~[a-z0-9]{1,40}~[^~]{1,80}$/;
const APP = /^[a-z0-9][a-z0-9.-]{2,99}$/, VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
/** The key an app has in the room, for one person. */
export const appKey = (slug: string, user: string): string => `app~${slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}~${user}`;
const APP_KEY = /^app~[a-z0-9-]{1,60}~[^~]{1,80}$/i;
/** Whose entry an id says it is. */
export const writerOf = (id: string): string => id.slice(id.lastIndexOf("~") + 1);

export function readAbout(raw: unknown): AboutApp | undefined {
  const name = isObj(raw) ? oneLine(raw.name, 60) : "";
  return isObj(raw) && typeof raw.app === "string" && APP.test(raw.app) && name ? { app: raw.app, name } : undefined;
}
const readVersion = (raw: Record<string, unknown>): { version?: string } => (typeof raw.version === "string" && VERSION.test(raw.version) ? { version: raw.version } : {});
export function readAsk(raw: unknown): AskValue | undefined {
  const text = isObj(raw) && raw.v === 1 ? cleanLines(raw.text, MAX_ASK) : "";
  if (!isObj(raw) || !text) return undefined;
  const about = readAbout(raw.about);
  return { v: 1, text, by: oneLine(raw.by, 60), ...(about ? { about, ...(raw.kind === "problem" ? { kind: "problem" as const } : {}), ...readVersion(raw) } : {}) };
}
export const readWant = (raw: unknown): WantValue | undefined =>
  isObj(raw) && raw.v === 1 && typeof raw.ask === "string" && ASK_ID.test(raw.ask) ? { v: 1, ask: raw.ask, by: oneLine(raw.by, 60) } : undefined;
export function readMake(raw: unknown): MakeValue | undefined {
  const want = readWant(raw);
  if (!want || !isObj(raw) || typeof raw.as !== "string" || !APP_KEY.test(raw.as)) return undefined;
  const no = raw.done === true ? "" : oneLine(raw.no, MAX_WHY);
  return { ...want, as: raw.as, ...(raw.done === true ? { done: true as const } : no ? { no } : {}), ...readVersion(raw) };
}

/** An entry of the room, wherever it is read. `pending`: written here, and not on the Portal yet, so its `seq` says nothing. */
export interface AskEntry { id: string; value: unknown; by: string; at: number; seq: number; pending?: boolean }
export type AnswerIs = "doing" | "in" | "no";
export interface AskAnswer { is: AnswerIs; by: string; name: string; at: number; why?: string; version?: string }
/** Later than another entry. */
const after = (a: AskEntry, b: AskEntry): boolean => (a.pending || b.pending ? (a.pending && b.pending ? a.at >= b.at : !!a.pending) : a.seq > b.seq);

/**
 * What whoever keeps the app says to an ask about it: the newest of what they said. Somebody who asks once more, because it still
 * happens, writes their ask again, and what was said before that no longer counts.
 */
export function answerTo(ask: AskEntry, entries: Iterable<AskEntry>): (AskAnswer & { e: AskEntry }) | undefined {
  let last: { e: AskEntry; v: MakeValue } | undefined;
  for (const e of entries) {
    if (e.id !== `make~${ask.id}~${e.by}` || !after(e, ask) || (last && !after(e, last.e))) continue;
    const v = readMake(e.value);
    if (v?.ask === ask.id && writerOf(v.as) === e.by) last = { e, v };
  }
  return last && { e: last.e, is: last.v.done ? "in" : last.v.no ? "no" : "doing", by: last.e.by, name: last.v.by, at: last.e.at, ...(last.v.no ? { why: last.v.no } : {}), ...(last.v.version ? { version: last.v.version } : {}) };
}

export interface AppAsk {
  id: string;
  about: AboutApp;
  kind: AskKind;
  text: string;
  by: string;
  /** What they call themselves. */
  name: string;
  at: number;
  seq: number;
  version?: string;
  /** Who else wants it, the first one first. */
  wants: { by: string; name: string }[];
  answer?: AskAnswer;
}
/** Nobody has said that it is in the app, or that it will not be. */
export const isOpen = (a: Pick<AppAsk, "answer">): boolean => !a.answer || a.answer.is === "doing";

/** What a room holds of one app, or of every app: what waits first, there what most people want, then what was answered, the newest first. */
export function appAsksOf(all: Iterable<AskEntry>, app?: string): AppAsk[] {
  const entries = [...all], out: AppAsk[] = [];
  for (const e of entries) {
    const v = ASK_ID.test(e.id) && writerOf(e.id) === e.by && ID.test(e.by) ? readAsk(e.value) : undefined;
    if (!v?.about || (app && v.about.app !== app)) continue;
    const wants = entries.filter((w) => w.id === `want~${e.id}~${w.by}` && w.by !== e.by).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).flatMap((w) => { const r = readWant(w.value); return r?.ask === e.id ? [{ by: w.by, name: r.by }] : []; });
    const said = answerTo(e, entries);
    let answer: AskAnswer | undefined;
    if (said) { const { e: _, ...rest } = said; answer = rest; }
    out.push({ id: e.id, about: v.about, kind: v.kind ?? "change", text: v.text, by: e.by, name: v.by, at: e.at, seq: e.seq, ...(v.version ? { version: v.version } : {}), wants, ...(answer ? { answer } : {}) });
  }
  return out.sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || (isOpen(a) ? b.wants.length - a.wants.length || b.at - a.at : (b.answer?.at ?? 0) - (a.answer?.at ?? 0)) || a.id.localeCompare(b.id)).slice(0, ASKS_MAX);
}
