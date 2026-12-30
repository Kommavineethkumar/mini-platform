// The last things written down in the Dashboard's box today, so a person sees where a line went and can open it. Pure. Kept in this
// workspace's storage on this device, three at most, and only for the day; never an ask, which the Agent shows itself, nor an event,
// which is only made once the person saves it in Schedule.
import { cut } from "./cut";
import { BOARD_APP, NOTES_APP } from "./pins";
import { titled, type Dest } from "@mini/sdk/write-down";
import type { OpenTarget } from "./types";

export const CAPTURED_KEY = "dashboard.captured.v1";
export const CAPTURED_MAX = 3;
export interface Captured { to: "note" | "task"; title: string; app: string; /** The thing's own id in that app; absent when the app did not say. */ id?: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const idOf = (v: unknown): string | undefined => (typeof v === "string" && v !== "" && v.length <= 200 ? v : undefined);
export const dayKey = (now: number): string => { const d = new Date(now); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

/** What was just sent, from the answer: which app took it and, for Notes and Board, the id of what it made. */
export function capturedFrom(to: Dest, text: string, r: { handler?: string | null; output?: unknown }): Captured | null {
  const app = r.handler?.split("/")[0], out = isObj(r.output) ? r.output : {};
  if ((to !== "note" && to !== "task") || !app) return null;
  const id = to === "note" && app === NOTES_APP ? idOf(out.id) : to === "task" && app === BOARD_APP && isObj(out.task) ? idOf(out.task.id) : undefined;
  return { to, title: cut(titled(text).title.replace(/^#{1,6}\s+/, ""), 120), app, ...(id ? { id } : {}) };
}
/** Where it opens: the thing itself when its id is known, else its app. */
export const captureOpens = (c: Captured): OpenTarget => ({ app: c.app, view: "main", ...(c.id ? { params: c.to === "note" ? { noteId: c.id } : { task: c.id } } : {}) });

/** What is kept, read again from scratch; nothing from another day. */
export function readCaptured(v: unknown, now: number): Captured[] {
  if (!isObj(v) || v.day !== dayKey(now) || !Array.isArray(v.items)) return [];
  return v.items.flatMap((x): Captured[] => {
    if (!isObj(x) || (x.to !== "note" && x.to !== "task") || typeof x.title !== "string" || typeof x.app !== "string" || !/^[A-Za-z0-9][\w.-]{0,199}$/.test(x.app)) return [];
    const id = idOf(x.id);
    return [{ to: x.to, title: cut(x.title, 120), app: x.app, ...(id ? { id } : {}) }];
  }).slice(0, CAPTURED_MAX);
}
