// What a phrase about the team found, as the launcher's rows: one group whose heading says what was understood ("What Priya shared
// last week"), then the items as any team row is, so that Return, Discuss and Copy link work as they do there. Each says who did
// what, and when. Nothing found is one plain line that offers more. The phrase and what fits it: state/byTeam.ts.
import { ago } from "@mini/kit";
import { findByTeam, inWhatWasSaid, mayMiss, widerTeam, type ByTeam, type TeamWho } from "../../state/byTeam";
import { namesOf } from "../../state/homeTeam";
import type { PaletteItem } from "../../state/rank";
import { agoWords } from "../../state/teamActivityLogic";
import { TEAM_DECISION, TEAM_ROW, type TeamEvent, type TeamIndex, type TeamRowData } from "../../state/teamFind";
import { launchOf } from "../picker/rows";
import type { TypedData } from "../picker/typedRows";
import type { PaletteGroup } from "./bar";
import { atSaid } from "./byTime";

export const BYTEAM_GROUP_KEY = "launcher:byteam";
const PREFIX = "byteam:";
export const BYTEAM_ROWS = 8;
/** The most the group ever lists: past that, words narrow it better than scrolling. */
export const BYTEAM_MOST = 60;

/** A row of the group that is no item. `typed`: what Return puts in the field instead. */
export type ByTeamRow = { byTeam: "looking" } | { byTeam: "none"; typed: string | null } | { byTeam: "more" };
export const byTeamOf = (it: PaletteItem | undefined): ByTeamRow | null => (it?.kind === "view" && it.id.startsWith(PREFIX) ? (it.data as ByTeamRow) : null);
export const byTeamVerb = (d: ByTeamRow): string => (d.byTeam === "more" ? "show them" : d.byTeam === "none" && d.typed ? "show everything" : "do nothing");

const whoSaid = (w: TeamWho): string => (w.who === "people" ? namesOf(w.names.map((name) => ({ name }))) : w.who === "me" ? "you" : w.who === "all" ? "everyone" : "the team");
const DID: Record<Exclude<ByTeam["what"], "any">, string> = { shared: "shared", handed: "handed over", changed: "changed", said: "said", decided: "decided" };
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** " about “budget” in Canvas last week". */
const narrowed = (b: ByTeam, now: number): string => `${b.words ? ` about “${b.words}”` : ""}${b.app ? ` in ${b.app.name}` : ""}${b.span ? ` ${atSaid(b.span.said, now)}` : ""}`;

const WHO_DID: Record<ByTeam["what"], string> = { any: "worked on", shared: "shared", handed: "handed over", changed: "changed", said: "talked about", decided: "decided" };
/** " “budget” in Canvas last week", or " anything in Canvas". */
const itsName = (b: ByTeam, now: number): string => ` ${b.words ? `“${b.words}”` : "anything"}${narrowed({ ...b, words: "" }, now)}`;

/** What was understood, as the group's heading. */
export function byTeamTitle(b: ByTeam, now: number): string {
  if (b.each) return `Who ${WHO_DID[b.what]}${itsName(b, now)}`;
  const who = whoSaid(b.by), rest = narrowed(b, now);
  if (b.to) return `Handed to ${whoSaid(b.to)}${b.by.who === "others" || b.by.who === "all" ? "" : ` by ${who}`}${rest}`;
  if (b.what === "any") return `From ${who}${rest}`;
  return b.what === "decided" && b.by.who === "all" ? `Decided${rest}` : `What ${who} ${DID[b.what]}${rest}`;
}
/** "Nothing shared by Priya last week". */
function noneSaid(b: ByTeam, now: number): string {
  const who = whoSaid(b.by), by = b.by.who === "all" ? "" : ` by ${who}`, rest = narrowed(b, now);
  if (b.each) return `Nobody here ${WHO_DID[b.what]}${itsName(b, now)}`;
  if (b.what === "said") return `No discussion${b.by.who === "all" ? "" : ` last commented on by ${who}`}${rest}`;
  if (b.to) return `Nothing handed to ${whoSaid(b.to)}${b.by.who === "others" ? "" : by}${rest}`;
  return b.what === "any" ? `Nothing from ${who}${rest}` : `Nothing ${DID[b.what]}${by}${rest}`;
}

/** "Priya handed it to you 2 h ago". */
function didSaid(e: TeamEvent, me: string | undefined, now: number, dated = true): string {
  const name = (p: { id: string; name: string }, own: string): string => (p.id === me ? own : namesOf([p])), when = dated ? ` ${agoWords(ago(e.at, now))}` : "", who = name(e.by, "You");
  switch (e.did) {
    case "kept": return `${who} put it on the team shelf${when}`;
    case "handed": return `${who} ${e.to?.id === e.by.id ? "took it" : `handed it to ${e.to ? name(e.to, "you") : "someone"}`}${when}`;
    case "said": return `${who} wrote about it${when}`;
    case "decided": if (e.decision?.in) return `decided in ${e.item.title}, ${e.decision.in === "poll" ? "a poll of" : "written down by"} ${name(e.by, e.decision.in === "poll" ? "yours" : "you")}${when}`;
      return `decided in ${e.item.title}, marked by ${name(e.by, "you")}${when}`;
    case "changed": return `${who} ${e.words?.join(" and ") || "changed it"}${when}`;
  }
}
/** One person's part of an item: the person leads, since they are what was asked for. */
function personRow(e: TeamEvent, me: string | undefined, now: number): PaletteItem {
  const { item: i } = e;
  return {
    id: `${TEAM_ROW}${i.id} ${e.by.id}`, kind: "shared", title: e.did === "decided" ? `${e.by.id === me ? "You" : namesOf([e.by])} marked a decision` : didSaid(e, me, now, false), icon: "user",
    sub: [i.title, agoWords(ago(e.at, now)), i.blocked?.replace(/\.$/, "") ?? i.app].filter(Boolean).join(" · "),
    data: { appId: i.appId, ref: i.key, title: i.title, team: i, ...(e.decision?.in ? { decided: e.decision.id } : {}) } satisfies TeamRowData,
  };
}
function itemRow(e: TeamEvent, listed: boolean, me: string | undefined, now: number): PaletteItem {
  const { item: i } = e, d = listed ? e.decision : undefined, said = didSaid(e, me, now);
  // Who did what comes first: it is what was asked for, and the icon says the app where the line is cut.
  const sub = i.blocked ? `${capital(said)}. ${i.blocked.replace(/\.$/, "")}` : [capital(said), i.app].filter(Boolean).join(" · ");
  return {
    id: d ? `${TEAM_DECISION}${i.id}:${d.id}` : `${TEAM_ROW}${i.id}`, kind: "shared", title: d ? d.text : i.title, sub, ...(d ? { icon: "check" } : {}),
    data: { appId: i.appId, ref: i.key, title: i.title, team: i, ...(d ? { decision: true as const } : {}), ...(e.decision?.in ? { decided: e.decision.id } : {}) } satisfies TeamRowData,
  };
}

const row = (id: string, title: string, icon: string, data: ByTeamRow, sub?: string): PaletteItem => ({ id: `${PREFIX}${id}`, kind: "view", title, ...(sub ? { sub } : {}), icon, data });
/** The way on to the words inside the comments, which this window does not hold: the team's own search with the words filled in (picker/launch.ts). */
function saidRow(b: ByTeam, search: PaletteItem | undefined, me: string | undefined): PaletteItem[] {
  const words = inWhatWasSaid(b), l = launchOf(search);
  if (words === null || l?.from !== "app") return [];
  // One person or one app named: the search opens on them, and its own filter leads back to everything (apps/platform/src/teamScreen.ts).
  const who = b.by.who === "people" ? b.by.ids : b.by.who === "me" && me ? [me] : [];
  const one = who.length === 1 ? `by:${who[0]}` : b.app?.ids.length === 1 ? `app:${b.app.ids[0]}` : null;
  const launch = one ? { ...l, command: { ...l.command, input: { ...l.command.input, filter: one } } } : l;
  return [{ id: `${PREFIX}said`, kind: "typed", title: words ? `Look for “${words}” in all the team said` : "Look through all the team said", sub: "Searches the words of comments and decisions on your team’s Portal", icon: "search", data: { text: words, launch } satisfies TypedData }];
}
/** The row of the command that searches what the team said, while its app is on. */
export const teamSearchRow = (rows: readonly PaletteItem[]): PaletteItem | undefined => rows.find((r) => { const l = launchOf(r); return l?.from === "app" && l.command.action === TEAM_SEARCH; });
const TEAM_SEARCH = "platform.team.screen.v1";

export type TeamRead = "looking" | "ready" | "failed";
/** The rows for `b`. `read`: whether what the team did is here yet. `all`: past the first ones too. `search`: see `teamSearchRow`. */
export function byTeamItems(b: ByTeam, index: TeamIndex, read: TeamRead, me: string | undefined, now: number, all: boolean, search?: PaletteItem): PaletteItem[] {
  const found = findByTeam(b, index, me), inWords = saidRow(b, search, me);
  if (!found.length) {
    if (b.quiet) return [];
    if (read === "looking") return [row("looking", "Looking…", "users", { byTeam: "looking" })];
    if (read === "failed") return [row("none", "Mini cannot reach your team right now", "warn", { byTeam: "none", typed: null }, "Try again when you are connected")];
    // The last comment of each discussion is all that is known here, so nothing among those is no answer yet.
    if (b.what === "said" && inWords.length) return inWords;
    const wide = widerTeam(b), sub = [wide && `Show ${wide.says}`, mayMiss(b, index) && "Mini keeps the newest changes, so older ones may be gone"].filter(Boolean).join(". ");
    return [row("none", noneSaid(b, now), wide ? "search" : "users", { byTeam: "none", typed: wide?.typed ?? null }, sub), ...inWords];
  }
  const shown = found.slice(0, all ? BYTEAM_MOST : BYTEAM_ROWS), left = Math.min(found.length, BYTEAM_MOST) - shown.length;
  const rows = shown.map((e) => (b.each ? personRow(e, me, now) : itemRow(e, b.what === "decided", me, now)));
  return [...rows, ...(left > 0 ? [row("more", `Show ${left} more`, "more", { byTeam: "more" })] : []), ...inWords];
}

const LAST: ReadonlySet<string> = new Set(["agent", "web"]);
/** The group leads, after an answer and an alias (`keep` groups); words that may be a title come after what they name. What it lists is listed once. */
export function placeByTeam(groups: PaletteGroup[], b: ByTeam | null, items: readonly PaletteItem[], now: number, keep = 0): PaletteGroup[] {
  if (!b || !items.length) return groups;
  const ids = new Set(items.map((i) => i.id));
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => !ids.has(i.id)) })).filter((g) => g.items.length);
  let at = Math.min(keep, rest.length);
  while (rest[at] && (rest[at]?.kind === "calc" || rest[at]?.kind === "quicklink")) at++;
  if (b.quiet) { const i = rest.findIndex((g, n) => n >= at && LAST.has(g.kind)); at = i < 0 ? rest.length : i; }
  return [...rest.slice(0, at), { kind: "shared", key: BYTEAM_GROUP_KEY, title: byTeamTitle(b, now), items: [...items] }, ...rest.slice(at)];
}
