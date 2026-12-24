// What the maker makes of the team's comments (docs/design/builder-team-apps.md): the ask that changes them, and which of them a new
// version answers. Both are a first word: the person reads the ask in the box, and ticks the comments, before anything is sent.
import type { TeamComment } from "./teamApps";
import type { AppDraft } from "./types";

const LEAD = "Change what the team asked for:";
const flat = (text: string): string => text.replace(/\s+/g, " ").trim();
const wish = (c: Pick<TeamComment, "text" | "part">): string => `${c.part ? `On “${c.part.label}”: ` : ""}${flat(c.text)}`;

/** What teammates said about the app that the maker has not dealt with, oldest first. Answers belong to the comment they stand under. */
export const openComments = (comments: readonly TeamComment[]): TeamComment[] => comments.filter((c) => !c.mine && !c.done && !c.to);

/** The words for the box: one comment as it was written, several as a list. */
export const changeAsk = (list: readonly Pick<TeamComment, "text" | "part">[]): string =>
  list.length === 1 ? `${list[0].part ? `On “${list[0].part.label}”: ` : ""}${list[0].text}` : [LEAD, ...list.map((c) => `- ${wish(c)}`)].join("\n");

/** An ask on one line, for a note on what is new: a list from the comments without its first line. */
export const askLineOf = (ask: string): string =>
  flat(ask.startsWith(`${LEAD}\n`) ? ask.slice(LEAD.length + 1).split("\n").map((l) => l.replace(/^- /, "").trim().replace(/[.!;]+$/, "")).filter(Boolean).join("; ") : ask).replace(/[.!]+$/, "");

/** Which comments were asked for since version `shown`, as far as the asks say so in the comments' own words. */
export function askedSince(app: AppDraft | undefined, shown: number, comments: readonly TeamComment[]): Set<string> {
  const asks = (app?.turns.slice(shown, app.head + 1) ?? []).filter((t) => t.status === "done").flatMap((t) => [flat(t.ask), ...t.ask.split("\n").map((l) => flat(l.replace(/^- /, "")))]);
  return new Set(comments.filter((c) => asks.includes(wish(c)) || asks.includes(flat(c.text))).map((c) => c.id));
}
