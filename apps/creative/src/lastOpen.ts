// The sessions this person had open last, by name, on this device: for the "Sessions" widget and the Dashboard's "Back to". Creative's own
// list lives with the team; this is only which ones were opened here and when, at most KEEP of them, and none of what is in them.
import { isKind, isTime, KIND_ICON, KIND_LABEL, LIMITS, SESSION_ID, type Kind, type Opening } from "./model";

export const LAST_KEY = "creative.lastopen.v1";
export const KEEP = 6;
export interface LastOpen { session: string; title: string; kind: Kind; at: number; starts?: number; ends?: number }

export function readLast(v: unknown): LastOpen[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x): LastOpen[] => {
    const o = (typeof x === "object" && x !== null ? x : {}) as Partial<LastOpen>;
    const title = typeof o.title === "string" ? o.title.replace(/\s+/g, " ").trim().slice(0, LIMITS.title) : "";
    if (typeof o.session !== "string" || !SESSION_ID.test(o.session) || !title || !isKind(o.kind) || !isTime(o.at)) return [];
    return [{ session: o.session, title, kind: o.kind, at: o.at, ...(isTime(o.starts) && isTime(o.ends) && o.ends > o.starts ? { starts: o.starts, ends: o.ends } : {}) }];
  }).sort((a, b) => b.at - a.at).slice(0, KEEP);
}
export const withLast = (v: unknown, o: Opening, now: number): LastOpen[] =>
  readLast([{ session: o.session, title: o.title, kind: o.kind, at: now, starts: o.starts, ends: o.ends }, ...readLast(v).filter((x) => x.session !== o.session)]);

const APP = "dev.mini.creative";
export function lastWidget(v: unknown, now = Date.now()) {
  const list = readLast(v), open = { app: APP, view: "main" }, title = "Sessions";
  if (!list.length) return { kind: "empty" as const, title, updatedAt: now, empty: { text: "No session opened here yet. Start one and it waits here for you." }, footer: { text: "Open Creative", open }, glance: { text: "No sessions", icon: "zap" } };
  return {
    kind: "list" as const, title, updatedAt: now, value: list.length, subtitle: list.length === 1 ? "session" : "sessions",
    items: list.map(({ at, ...s }) => ({ id: s.session, title: s.title, subtitle: KIND_LABEL[s.kind], icon: KIND_ICON[s.kind], time: at, private: true, open: { ...open, params: { ...s } } })),
    footer: { text: "Open Creative", open }, glance: { text: list.length === 1 ? "1 session" : `${list.length} sessions`, icon: "zap" },
  };
}
