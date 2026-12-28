// What the maker makes of the team's comments (docs/design/builder-team-apps.md): the ask that changes them, and which of them a new
// version answers. Both are a first word: the person reads the ask in the box, and ticks the comments, before anything is sent.
import { EACH_HEAD, ofLabel, onOneLine, pointedName, splitPointed } from "./point";
import type { TeamComment } from "./teamApps";
import type { AppDraft } from "./types";

const LEAD = "Change what the team asked for:";
const flat = (text: string): string => text.replace(/\s+/g, " ").trim();
const wish = (c: Pick<TeamComment, "text" | "part">): string => `${c.part ? `On “${c.part.label}”: ` : ""}${flat(c.text)}`;
/** The same from the list of parts by the chat box (core/point.ts), which calls the part as the app shows it. */
const listed = (c: Pick<TeamComment, "text" | "part">): string => `${c.part ? `On ${pointedName(ofLabel(c.part.label))}: ` : ""}${flat(c.text)}`;

/** What teammates said about the app that the maker has not dealt with, oldest first. Answers belong to the comment they stand under. */
export const openComments = (comments: readonly TeamComment[]): TeamComment[] => comments.filter((c) => !c.mine && !c.done && !c.to);

/** The words for the box: one comment as it was written, several as a list. */
export const changeAsk = (list: readonly Pick<TeamComment, "text" | "part">[]): string =>
  list.length === 1 ? `${list[0].part ? `On “${list[0].part.label}”: ` : ""}${list[0].text}` : [LEAD, ...list.map((c) => `- ${wish(c)}`)].join("\n");

/** An ask on one line, for a note on what is new: a list from the comments without its first line. */
export const askLineOf = (whole: string): string => lineOf(splitPointed(whole).said);
const lineOf = (ask: string): string => ask.startsWith(`${EACH_HEAD}\n`) ? onOneLine(ask).replace(/[.!]+(?=;|$)/g, "") :
  flat(ask.startsWith(`${LEAD}\n`) ? ask.slice(LEAD.length + 1).split("\n").map((l) => l.replace(/^- /, "").trim().replace(/[.!;]+$/, "")).filter(Boolean).join("; ") : ask).replace(/[.!]+$/, "");

/** Where what came after the version that the team has begins among the app's turns. Undo and a new ask give a number out again, so the
 *  page says which version it is; where that one is gone, it is the newest ask, or what stands in its place. */
export function turnsAfter(app: Pick<AppDraft, "turns" | "head"> | undefined, shown: { number: number; version: string }): number {
  if (!app) return 0;
  const at = app.turns.slice(0, app.head + 1).map((t) => t.sha).lastIndexOf(shown.version);
  if (at >= 0) return at + 1;
  // Undone, and still there to redo: nothing is new in an earlier version.
  if (app.turns.some((t) => t.sha === shown.version)) return app.head + 1;
  return Math.max(0, Math.min(shown.number - 1, app.head));
}

/** What the app's changes asked for, from turn `from` on: each ask whole, and each line of a list. */
const asksFrom = (app: Pick<AppDraft, "turns" | "head"> | undefined, from: number): string[] =>
  (app?.turns.slice(from, app.head + 1) ?? []).filter((t) => t.status === "done").flatMap((t) => [flat(t.ask), ...t.ask.split("\n").map((l) => flat(l.replace(/^- /, "")))]);
/** The app was changed with these very words. */
export const wasAsked = (app: Pick<AppDraft, "turns" | "head"> | undefined, text: string): boolean => asksFrom(app, 0).includes(flat(text));

/** Which comments were asked for since version `shown`, as far as the asks say so in the comments' own words. */
export function askedSince(app: AppDraft | undefined, shown: { number: number; version: string }, comments: readonly TeamComment[]): Set<string> {
  const asks = asksFrom(app, turnsAfter(app, shown));
  return new Set(comments.filter((c) => asks.includes(wish(c)) || asks.includes(listed(c)) || asks.includes(flat(c.text))).map((c) => c.id));
}
