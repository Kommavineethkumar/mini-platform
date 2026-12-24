// "Your status" on the paired phone (docs/design/collaboration-framework.md, "Status"): what the person says to their team of how
// things are with them, said or cleared from the phone. The pure part that the phone (ui/MyStatus.tsx) and the computer's shell
// (ui/shell/src/state/phoneStatus.ts) share.
//
// The computer publishes it in its Remote state as one more status item (`MYSTATUS_STATUS`), so it reaches paired phones and nothing
// else. The phone sends back `focus_app {appId: "core", viewId: "mystatus", openIfClosed: false, params}`: the host marks it as from
// a paired phone and refuses it from one that may only read. The computer writes the status, with the person's own rights there.
import { plain } from "./runcard";

export const MYSTATUS_STATUS = "core.mystatus";
export const MYSTATUS_VIEW = "mystatus";
export const MYSTATUS_TEXT_MAX = 60;
const READY_MAX = 8;

/** How long the person's own words show. */
export type StatusUntil = "hour" | "tomorrow" | "clear";
export interface StatusLast { cmd: string; ok: boolean; say: string }
export interface StatusDigest {
  v: 1;
  /** Made up on the computer for the workspace in front, so a press meant for one workspace is never said in another. */
  place: string;
  /** "In a meeting, until 15:00", or null when they say nothing. */
  words: string | null;
  /** Ready ones, each with how long it shows. */
  ready: { text: string; ends: string }[];
  /** Who sees it, as a sentence. */
  who: string;
  last: StatusLast | null;
}
export type StatusPress = { press: "clear" } | { press: "ready"; text: string } | { press: "say"; text: string; until: StatusUntil };
export type StatusWire = { mystatus: 1; place: string; /** This press's own id, so a retried or doubled command acts once. */ cmd: string } & StatusPress;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const id = (v: unknown): v is string => typeof v === "string" && ID.test(v);
const UNTIL: readonly unknown[] = ["hour", "tomorrow", "clear"];

export const statusCommand = (params: StatusWire) => ({ op: "focus_app" as const, appId: "core", viewId: MYSTATUS_VIEW, openIfClosed: false, target: "host" as const, params });

/** A press read back on the computer. Only this shape; anything else is ignored. */
export function parseStatusWire(raw: unknown): StatusWire | null {
  if (!isObj(raw) || raw.mystatus !== 1 || !id(raw.place) || !id(raw.cmd)) return null;
  const base = { mystatus: 1 as const, place: raw.place, cmd: raw.cmd };
  if (raw.press === "clear") return { ...base, press: "clear" };
  const text = plain(raw.text, MYSTATUS_TEXT_MAX);
  if (!text) return null;
  if (raw.press === "ready") return { ...base, press: "ready", text };
  return raw.press === "say" && UNTIL.includes(raw.until) ? { ...base, press: "say", text, until: raw.until as StatusUntil } : null;
}

export const statusItem = (d: StatusDigest) => ({ appId: MYSTATUS_STATUS, appName: "Your status", icon: "user", mystatus: d });

/** Read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parseStatusDigest(raw: unknown): StatusDigest | null {
  if (!isObj(raw) || raw.v !== 1 || !id(raw.place)) return null;
  const ready = (Array.isArray(raw.ready) ? raw.ready : []).slice(0, READY_MAX).flatMap((r) => {
    const text = isObj(r) ? plain(r.text, MYSTATUS_TEXT_MAX) : "";
    return text && isObj(r) ? [{ text, ends: plain(r.ends, 40) }] : [];
  });
  const l = raw.last, last = isObj(l) && id(l.cmd) ? { cmd: l.cmd, ok: l.ok === true, say: plain(l.say, 200) } : null;
  return { v: 1, place: raw.place, words: plain(raw.words, 120) || null, ready, who: plain(raw.who, 300), last };
}

/** Split the computer's status items into this and the rest. */
export function takeStatusDigest<T>(items: readonly T[]): { digest: StatusDigest | null; rest: T[] } {
  let digest: StatusDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === MYSTATUS_STATUS) { digest ??= parseStatusDigest(it.mystatus); continue; }
    rest.push(it);
  }
  return { digest, rest };
}
