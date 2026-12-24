// The "Team pages" widget: what this person is still to read of the pages their team collected, what is needed by a day first. Pure;
// the copy it is read from is ../teamCopy.ts, so it says how old that is. It never says who read what.
import type { CollabEntry } from "@mini/types";
import type { TeamCopy } from "./teamAnswer";
import { isNeeded, neededFirst, neededNow, neededWords } from "./teamNeeded";
import { isNew, teamPageName, teamRows, type TeamEntry, type TeamRow } from "./teamPages";

const LIMIT = 6;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** The team's side of Read later (viewHandoff.ts). */
const list = { app: "dev.mini.browser", view: "main", params: { team: "pages" } };
const seeAll = { text: "See all team pages", open: list };

export function teamWidget(copy: TeamCopy | "none" | null, now: number) {
  const empty = (text: string, glance: string, more: { updatedAt?: number; footer?: { text: string; open: { app: string; view: string; params?: Record<string, unknown> } } } = {}) =>
    ({ kind: "empty" as const, title: "Team pages", updatedAt: now, empty: { text }, glance: { text: glance, icon: "users" }, ...more });
  if (copy === "none") return empty("A personal workspace has no team. In a team’s workspace, the pages it shares show up here.", "No team");
  if (!copy) return empty("Open the Browser here once to see what the team shares.", "Not opened yet", { footer: { text: "Open the Browser", open: list } });
  const rows = teamRows(copy.entries as CollabEntry<TeamEntry>[], copy.me), unread = neededFirst(rows.filter(isNew), now);
  if (!unread.length) {
    return empty(rows.length ? "You have read every page the team shared." : `Nobody in ${copy.place} has shared a page yet.`, rows.length ? "All read" : "No pages", { updatedAt: copy.readAt, footer: seeAll });
  }
  const row = (r: TeamRow) => {
    const who = r.by.name || "A teammate", due = isNeeded(r, now);
    return {
      id: r.id.slice(0, 100), title: clip(teamPageName(r), 80), icon: due ? "cal" : "globe", private: true as const,
      subtitle: clip([due && neededWords(r.needed, now), who, r.why].filter(Boolean).join(" · "), 120),
      ...(due && neededNow(r.needed, now) ? { tint: "warn" as const } : {}),
      open: { app: "dev.mini.browser", view: "main", params: { url: r.url } },
    };
  };
  const n = unread.length;
  return {
    kind: "list" as const, title: "Team pages", updatedAt: copy.readAt, value: n, subtitle: n === 1 ? "page to read" : "pages to read",
    items: unread.slice(0, LIMIT).map(row), footer: seeAll, glance: { text: `${n} to read`, icon: "users" },
  };
}
