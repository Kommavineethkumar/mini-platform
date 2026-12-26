// What waits on the person, as rows of the launcher (state/needsYou.ts gathers it): what each says, where the group stands, and
// what can be done with one. Pure: useNeedsYou.ts reads the shell and does what is picked. Nothing here allows or refuses a request.
import { runEnding } from "../../state/agentAttentionLogic";
import { summaryShown } from "../../state/summaryShown";
import { listed } from "../../state/inboxMuteLogic";
import { whenText } from "../../state/inboxLogic";
import type { Need, NeedsAsk } from "../../state/needsYou";
import type { FarRow } from "../../state/launcherLink";
import type { PaletteItem } from "../../state/rank";
import { waitText } from "../../state/requestSnooze";
import type { PaletteGroup } from "./bar";
import { nextRow } from "./reminders";

export const NEEDS_GROUP_KEY = "launcher:needs";
const PREFIX = "need:";
/** Rows in sight before "Show N more", and the most after it. */
export const NEEDS_ROWS = 8, NEEDS_MOST = 40;

/** `line`: nothing waits, the inbox is being read, or the names stay hidden; Return opens the inbox. */
export type NeedRow = { need: Need; who: string } | { more: number } | { line: string } | FarNeed;
/** The same in the floating launcher: a row of the main window, by its id there. `far` null: a line, which opens the inbox. */
export interface FarNeed { far: string | null; verb: string; ask: NeedsAsk; appId?: string }
export const needRowOf = (it: PaletteItem | undefined): NeedRow | null => (it?.id.startsWith(PREFIX) ? (it.data as NeedRow) : null);
export const needOf = (it: PaletteItem | undefined): Need | null => { const r = needRowOf(it); return r && "need" in r ? r.need : null; };
/** Whose face the row has: a teammate's. */
export const needFace = (it: PaletteItem | undefined): string | null => { const n = needOf(it); return n?.kind === "note" ? n.view.who : null; };

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const line = (...parts: (string | false | undefined)[]): string => parts.filter(Boolean).join(" · ");
const ROW_STATE = { needs: "Waiting on you", stopped: "Stopped early", done: "Finished" } as const;

/** The second line starts with since when, which a narrow list still has room for. `who`: the app or whoever asks, by name (for a teammate's row, unused). */
export function needItem(n: Need, who: string, now: number): PaletteItem {
  const row = (title: string, sub: string, icon?: string, appId?: string): PaletteItem => ({ id: `${PREFIX}${n.id}`, kind: "view", title, sub, ...(icon ? { icon } : {}), data: { need: n, who, ...(appId ? { appId } : {}) } });
  switch (n.kind) {
    case "request": {
      const { actor } = n.request, appId = actor.kind === "agent" || actor.kind === "app" ? actor.appId : undefined;
      return row(summaryShown(n.request) || `${who} is asking you something`, line(capital(waitText(now - n.at)), who), appId ? undefined : "shield", appId);
    }
    case "agent": {
      const { name, how } = runEnding(n.row.text);
      if (n.row.group === "needs") return row(n.row.text || `${who} needs you`, line("Waiting on you", whenText(n.at, now), who), undefined, n.row.appId);
      return row(name || who, line(how === "done" ? "Finished" : how === "failed" ? "Could not finish" : "Stopped", whenText(n.at, now), who), undefined, n.row.appId);
    }
    case "row": return row(n.title, line(ROW_STATE[n.is], n.at > 0 && whenText(n.at, now), who), undefined, n.entry.appId);
    case "note": {
      const v = n.view;
      return row(`${v.who} ${v.what} ${v.title}`, line(v.due?.words, capital(v.when), v.where, v.count > 1 && `${v.count} updates`), "bell");
    }
    // The launcher's own row for it, with what reminders.ts can do.
    case "reminder": return nextRow({ is: "went", went: n.went }, now);
  }
}

const TITLE: Record<NeedsAsk, string> = { needs: "Needs you", inbox: "Needs you", asks: "Waiting for your answer", mentions: "Mentions", unread: "Unread" };
export const needsTitle = (ask: NeedsAsk, count: number): string => (count ? `${TITLE[ask]} · ${count}` : TITLE[ask]);
const NONE: Record<NeedsAsk, string> = { needs: "Nothing needs you right now", inbox: "Nothing needs you right now", asks: "Nothing waits for your answer", mentions: "No new mentions", unread: "Nothing unread" };

const said = (text: string, sub: string, icon: string): PaletteItem => ({ id: `${PREFIX}line`, kind: "view", title: text, ...(sub ? { sub } : {}), icon, data: { line: text } satisfies NeedRow });
export const moreRow = (more: number): PaletteItem => ({ id: `${PREFIX}more`, kind: "view", title: `Show ${more} more`, icon: "more", data: { more } satisfies NeedRow });
export interface NeedsShown {
  ask: NeedsAsk;
  needs: readonly Need[];
  nameOf: (n: Need) => string;
  /** Past the first ones too. */
  all: boolean;
  /** Somebody else may see the screen: how many, and no names or words. */
  hidden: boolean;
  /** The inbox has not been read yet, or could not be: nothing is said to be missing then. */
  inbox: "read" | "reading" | "failed";
  now: number;
}
export function needItems(s: NeedsShown): PaletteItem[] {
  const n = s.needs.length;
  if (s.hidden) return [said(n ? `${n} ${n === 1 ? "thing waits" : "things wait"} for you` : NONE[s.ask], n ? "Names stay hidden while you present or share your screen" : "", n ? "bell" : "check")];
  const failed = s.inbox === "failed" ? [said("Mini cannot read your team's inbox now", "Open the inbox to try again", "warn")] : [];
  if (!n) return s.inbox === "reading" ? [said("Looking…", "", "clock")] : failed.length ? failed : [said(NONE[s.ask], "", "check")];
  const shown = s.needs.slice(0, s.all ? NEEDS_MOST : NEEDS_ROWS), more = Math.min(n, NEEDS_MOST) - shown.length;
  return [...shown.map((x) => needItem(x, s.nameOf(x), s.now)), ...(more > 0 ? [moreRow(more)] : []), ...failed];
}

/** What the main window tells the floating launcher of its rows: what each says and does, and nothing of what it holds. `needs`: what the first rows are about; none when the names stay hidden. */
export const needsForFar = (items: readonly PaletteItem[], needs: readonly Need[]): FarRow[] => items.map((it, i) => {
  const appId = (it.data as { appId?: string } | undefined)?.appId, n = needs[i], verb = needVerb(it) ?? (n ? "open" : null);
  return { id: n?.id ?? null, title: it.title, ...(it.sub ? { sub: it.sub } : {}), ...(it.icon ? { icon: it.icon } : {}), ...(appId ? { appId } : {}), ...(verb ? { verb } : {}) };
});
/** Those rows, in the floating launcher. */
export const farNeedItems = (rows: readonly FarRow[], ask: NeedsAsk): PaletteItem[] => rows.map((r, i) => ({
  id: `${PREFIX}${r.id ?? `line${i}`}`, kind: "view", title: r.title, ...(r.sub ? { sub: r.sub } : {}), ...(r.icon ? { icon: r.icon } : {}),
  data: { far: r.id, verb: r.verb ?? "open", ask, ...(r.appId ? { appId: r.appId } : {}) } satisfies FarNeed,
}));

/** The place these words named before there was an answer: it keeps the first row, so Return does what it did. */
const PAGE: Partial<Record<NeedsAsk, string>> = { inbox: "command:openInbox", asks: "page:requests" };
/** The group leads, after an answer and the groups that stay in front (`keep`). What it lists is listed once. */
export function placeNeeds(groups: PaletteGroup[], ask: NeedsAsk | null, items: readonly PaletteItem[], count: number, keep = 0): PaletteGroup[] {
  if (!ask || !items.length) return groups;
  const page = groups.flatMap((g) => g.items).find((i) => i.id === PAGE[ask]), ids = new Set([...(page ? [page.id] : []), ...items.map((i) => i.id)]);
  const front = groups.slice(0, keep), rest = groups.slice(keep).map((g) => ({ ...g, items: g.items.filter((i) => !ids.has(i.id)) })).filter((g) => g.items.length);
  let at = 0;
  while (rest[at]?.kind === "calc" || rest[at]?.kind === "quicklink") at++;
  const own = page && !front.some((g) => g.items.includes(page)) ? [page] : [];
  return [...front, ...rest.slice(0, at), { kind: "view", key: NEEDS_GROUP_KEY, title: needsTitle(ask, count), items: [...own, ...items] }, ...rest.slice(at)];
}

/** What Return does, in small letters for the foot. */
export function needVerb(it: PaletteItem | undefined): string | null {
  const r = needRowOf(it);
  if (!r) return null;
  if ("far" in r) return r.verb;
  if ("more" in r) return "show them";
  if ("line" in r) return "open the inbox";
  return r.need.kind === "request" ? "review it" : "open";
}
/** One line beside the list: what Return does, said out. */
export function needSays(n: Need): string {
  switch (n.kind) {
    case "request": return "Opens the request. You allow or refuse it there, after you have read it.";
    case "note": { const place = /^Open (in .+)$/.exec(n.view.openLabel)?.[1]; return n.view.openLabel === "Answer" ? "Opens the question, for you to answer." : `Opens it${place ? ` ${place}` : ""} and marks it as read.`; }
    case "row": return "Opens it where it is.";
    default: return "Opens the app.";
  }
}
/** What a task made from it is called: what the teammate wrote, else what it is about. */
export const taskTitle = (n: Extract<Need, { kind: "note" }>): string => (n.view.said?.replace(/\s+/g, " ").trim() || `${listed(n.view.title)} (${n.view.who})`).slice(0, 200);
