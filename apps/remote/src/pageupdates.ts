// "Page updates" on the paired phone (docs/design/page-updates-phone.md): what is new on the pages the person has Mini watch, a way to
// open one on the phone, and "seen", which is one for all of Mini. The pure part that the phone (ui/PageUpdates.tsx) and the computer's
// shell (ui/shell/src/state/phoneUpdates.ts) share.
//
// The computer publishes the list in its Remote state as one more status item (`UPDATES_STATUS`), so it reaches paired phones and
// nothing else. The phone sends back `focus_app {appId: "core", viewId: "pageupdates", openIfClosed: false, params}`: the host marks it as
// from a paired phone and refuses it from one that may only read. No new endpoint, capability or scope.
//
// "Seen" pressed while the computer is out of reach waits on this phone as a watch's id and a time, never a page's words.
import type { RemoteCommand } from "./protocol";
import { oneLine, webLink } from "./tophone";

export const UPDATES_STATUS = "core.pageupdates";
export const UPDATES_VIEW = "pageupdates";
export const UPDATES_MAX = 20;
/** Marks sent at once, and kept on a phone. */
export const MARKS_MAX = 100;
/** A mark the computer never took is let go of after this long. */
export const KEEP_MARKS_MS = 4 * 86_400_000;

export interface PhoneUpdate {
  /** The watch's id. It opens nothing anywhere but in this person's own Mini. */
  id: string;
  title: string;
  /** What is new, in one line. The page's own words stand in quotes. */
  what: string;
  site: string;
  at: number;
  /** The person marked this page "Tell me right away". */
  rightAway?: true;
  /** Left out where the address could let somebody in: that page opens on the computer. */
  link?: string;
}
export interface UpdatesLast { cmd: string; ok: boolean; say: string }
export interface UpdatesDigest {
  v: 1;
  /** Which workspace's pages these are, so a mark meant for one never counts in another. Not its name or id. */
  place: string;
  items: PhoneUpdate[];
  more: number;
  /** The person's quiet hours for page updates end then (unix ms). */
  quietUntil?: number;
  /** Mini is locked there: something is new, and nothing of it is given. */
  locked?: true;
  last: UpdatesLast | null;
}
export interface SeenMark { id: string; /** The newest news that was in front of the person. */ upTo: number }
export type UpdatesWire =
  | { updates: 1; kind: "look" }
  | { updates: 1; kind: "seen"; place: string; marks: SeenMark[] }
  | { updates: 1; kind: "open"; place: string; id: string; /** This press's own id, so a retried or doubled command acts once. */ cmd: string };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_.-]{1,100}$/;
const id = (v: unknown): v is string => typeof v === "string" && ID.test(v);
const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v > 0 ? Math.min(v, 999) : 0);

/** A short mark for a workspace: the same after a restart, and nothing to read in it. */
export function placeMark(workspace: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < workspace.length; i++) { const c = workspace.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return `p${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** The list, read back on the phone after it crossed the host and maybe a portal. Null when it is not one. */
export function parseUpdatesDigest(raw: unknown): UpdatesDigest | null {
  if (!isObj(raw) || raw.v !== 1 || !id(raw.place)) return null;
  const items: PhoneUpdate[] = [], locked = raw.locked === true;
  for (const r of !locked && Array.isArray(raw.items) ? raw.items.slice(0, UPDATES_MAX) : []) {
    if (!isObj(r) || !id(r.id) || !time(r.at) || items.some((x) => x.id === r.id)) continue;
    const title = oneLine(r.title, 80), site = oneLine(r.site, 80), link = webLink(r.link);
    if (!title && !site) continue;
    items.push({ id: r.id, title: title || site, what: oneLine(r.what, 140) || "Changed", site, at: r.at, ...(r.rightAway === true ? { rightAway: true as const } : {}), ...(link ? { link } : {}) });
  }
  const l = raw.last, last = isObj(l) && id(l.cmd) ? { cmd: l.cmd, ok: l.ok === true, say: oneLine(l.say, 240) } : null;
  return { v: 1, place: raw.place, items, more: locked ? 0 : count(raw.more), ...(time(raw.quietUntil) ? { quietUntil: raw.quietUntil } : {}), ...(locked ? { locked: true as const } : {}), last };
}

export const updatesItem = (d: UpdatesDigest) => ({ appId: UPDATES_STATUS, appName: "Page updates", icon: "eye", updates: d });

/** Split the shell's status items into the page updates and the items the top bar shows. */
export function takeUpdatesDigest<T>(items: readonly T[]): { digest: UpdatesDigest | null; rest: T[] } {
  let digest: UpdatesDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === UPDATES_STATUS) { digest ??= parseUpdatesDigest(it.updates); continue; }
    rest.push(it);
  }
  return { digest, rest };
}

const marksOf = (raw: unknown): SeenMark[] => (Array.isArray(raw) ? raw.slice(0, MARKS_MAX) : []).flatMap((m) => (isObj(m) && id(m.id) && time(m.upTo) ? [{ id: m.id, upTo: m.upTo }] : []));

/** One of the phone's three messages, or null. The caller has checked that a paired phone sent it. */
export function parseUpdatesWire(raw: unknown): UpdatesWire | null {
  if (!isObj(raw) || raw.updates !== 1) return null;
  if (raw.kind === "look") return { updates: 1, kind: "look" };
  if (!id(raw.place)) return null;
  if (raw.kind === "seen") { const marks = marksOf(raw.marks); return marks.length ? { updates: 1, kind: "seen", place: raw.place, marks } : null; }
  return raw.kind === "open" && id(raw.id) && id(raw.cmd) ? { updates: 1, kind: "open", place: raw.place, id: raw.id, cmd: raw.cmd } : null;
}
export const updatesCommand = (params: UpdatesWire): Extract<RemoteCommand, { op: "focus_app" }> => ({ op: "focus_app", appId: "core", viewId: UPDATES_VIEW, openIfClosed: false, target: "host", params });

// ---------------------------------------------------------------- what the phone keeps: "seen" on its way to the computer

/** `at`: when it was pressed. `hold`: it can still be undone until then, and is not sent before. */
export interface KeptMark extends SeenMark { place: string; at: number; hold?: number }

export function parseKept(raw: unknown, now: number): KeptMark[] {
  return (Array.isArray(raw) ? raw : []).slice(-MARKS_MAX).flatMap((m): KeptMark[] =>
    isObj(m) && id(m.id) && id(m.place) && time(m.upTo) && time(m.at) && Math.abs(now - m.at) < KEEP_MARKS_MS ? [{ id: m.id, place: m.place, upTo: m.upTo, at: m.at, ...(time(m.hold) ? { hold: m.hold } : {}) }] : []);
}
const covers = (m: KeptMark, d: UpdatesDigest, u: PhoneUpdate): boolean => m.place === d.place && m.id === u.id && m.upTo >= u.at;
/** What is still new to somebody who pressed `kept` on this phone. */
export const stillNew = (d: UpdatesDigest, kept: readonly KeptMark[]): PhoneUpdate[] => d.items.filter((u) => !kept.some((m) => covers(m, d, u)));
/** The marks the computer has yet to take: once its list is without the page, or has newer news of it, a mark is done. */
export function unsettled(d: UpdatesDigest, kept: readonly KeptMark[]): KeptMark[] {
  if (d.locked) return [...kept];
  // With more on the computer than the list holds, a page may only have moved out of it.
  const left = kept.filter((m) => m.place !== d.place || d.items.some((u) => covers(m, d, u)) || (d.more > 0 && !d.items.some((u) => u.id === m.id)));
  return left.length === kept.length ? (kept as KeptMark[]) : left;
}
