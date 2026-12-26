// "Your sessions" (docs/CONTRACT.md § 3.7): the session that is on now, then the ones this person had open last, each with
// what it came to, and a box that puts an idea on their last brainstorm. Pure: worker.ts reads the rooms and passes the clock in. Titles are
// private rows, a card's words are never here, and while a writing round has cards face down it only says that one is on.
import type { WidgetData } from "@mini/types";
import { listSessions, type Entry, type Item, KIND_ICON, KIND_LABEL, type Listed, type SessionInfo } from "./model";
import { count as counted, resultOf } from "./result";
import { roundOf, roundOn } from "./round";

export const APP_ID = "dev.mini.creative";
export const ROWS = 5;
const HOUR_MS = 3_600_000;

export interface Row { listed: Listed; when: "now" | "soon" | "last"; /** When it was last open here, or made. */ at: number }

/** The sessions a glance is worth: on now, starting within the day, then the last ones. `looked`: when each was last open here. */
export function rowsOf(entries: Iterable<Entry<SessionInfo>>, looked: ReadonlyMap<string, number>, now: number): { rows: Row[]; count: number } {
  const list = listSessions(entries, now), at = (l: Listed) => Math.max(l.at, looked.get(l.session) ?? 0);
  const row = (when: Row["when"]) => (listed: Listed): Row => ({ listed, when, at: at(listed) });
  const last = list.earlier.map(row("last")).sort((a, b) => b.at - a.at);
  const soon = list.next.filter((l) => (l.starts ?? 0) - now < 24 * HOUR_MS).map(row("soon"));
  return { rows: [...list.now.map(row("now")), ...soon, ...last].slice(0, ROWS), count: list.now.length + list.next.length + list.earlier.length };
}

/** The brainstorm an idea goes to: the one open last, unless it is still to come. */
export const ideaGoesTo = (entries: Iterable<Entry<SessionInfo>>, looked: ReadonlyMap<string, number>, now: number): Listed | null => {
  const { now: on, earlier } = listSessions(entries, now), at = (l: Listed) => Math.max(l.at, looked.get(l.session) ?? 0);
  return [...on, ...earlier].filter((l) => l.kind === "brainstorm").sort((a, b) => at(b) - at(a))[0] ?? null;
};

const clock = (at: number): string => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const until = (ms: number): string => { const min = Math.max(1, Math.round(ms / 60_000)); return min < 60 ? `in ${min} min` : `in ${Math.round(min / 60)} h`; };

/** What a session came to: "3 decided, 5 actions", "12 cards". Undefined entries were not read, or not all of them. */
function cameTo({ listed }: Row, entries: readonly Entry<Item>[] | undefined, now: number): string {
  if (!entries) return "";
  return roundOn(roundOf(entries), now) ? "A writing round is on" : resultOf(entries, listed.kind, "") ?? "No cards yet";
}

export interface Shown {
  rows: readonly Row[]; count: number; cards: ReadonlyMap<string, readonly Entry<Item>[]>;
  /** Everything stays on this device, so an idea can be put down here. A shared session's cards go through the portal, in the view. */
  own: boolean;
  idea: Listed | null; now: number;
}

export function sessionsWidget({ rows, count, cards, own, idea, now }: Shown): WidgetData {
  const open = { app: APP_ID, view: "main" };
  const add: WidgetData["add"] = {
    id: "creative.idea.add.v1", label: "Add an idea", field: "text",
    ...(idea ? { input: { session: idea.session } } : {}), done: idea ? "Added to your last brainstorm" : "Started a brainstorm with it",
  };
  const base = { title: "Your sessions", updatedAt: now, private: true, ...(own ? { add } : {}) } satisfies Partial<WidgetData>;
  if (!rows.length) return { ...base, kind: "empty", empty: { text: own ? "No sessions yet. Write an idea to start a brainstorm." : "No sessions yet. Open Creative to start one." }, ...(own ? {} : { footer: { text: "Open Creative", open } }) };
  const items = rows.map((r) => {
    const { listed: l, when } = r;
    const time = when === "now" ? `On now, until ${clock(l.ends ?? now)}` : when === "soon" ? `Starts ${until((l.starts ?? now) - now)}` : "";
    return {
      id: l.session, title: l.title, subtitle: [time, cameTo(r, cards.get(l.session), now)].filter(Boolean).join(" · ") || KIND_LABEL[l.kind], icon: KIND_ICON[l.kind], private: true,
      ...(when === "now" ? { tint: "accent" as const } : {}), ...(when === "last" ? { time: r.at } : {}),
      // A shared session opens by its id alone, as an invite does: it is never listed again from here.
      open: { ...open, params: own ? { session: l.session, title: l.title, kind: l.kind, ...(l.starts !== undefined && l.ends !== undefined ? { starts: l.starts, ends: l.ends } : {}) } : { session: l.session } },
    };
  });
  const on = rows.filter((r) => r.when === "now").length;
  return {
    ...base, kind: "list", value: count, unit: count === 1 ? "session" : "sessions", items,
    glance: { text: on ? `${on} on now` : counted(count, "session", "sessions"), icon: "zap" },
  };
}
