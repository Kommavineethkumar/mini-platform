// "Also say it in #launch" on a check-in: the channels of the project it can be said in, and the one message that says it. Pure:
// sections/TellChannel.tsx reads, draws and sends, and sends nothing without the person's tick.
//
// Only people who can open the project can be in its channels, so whoever reads the message could read the check-in already.
import { conversationWords } from "@mini/types/itemDiscussion";
import { canWrite, outsideHosts } from "@mini/sdk/conversations";
import type { Address, Conversation } from "@mini/types";
import { noMarks } from "./checkinDraft";
import { HEALTH_LABEL, isHealth } from "./projects";
import { inSendTo, plain, type SendItem } from "./sendTo";
import { bare, plural } from "./util";

/** Lines under the first one, and characters of them, before the rest is left to the check-in itself. */
export const TELL_LINES = 4;
export const TELL_CHARS = 400;
const FIRST_MAX = 200;
const NAME_MAX = 60;

export interface TellChannel { id: string; /** "#launch" */ name: string; members: number }

const oneLine = (text: string) => noMarks(text).replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => { const all = Array.from(text); return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : text; };

/**
 * The channels people made for this project that the person may write in, the latest talk first. The channels Mini keeps for the
 * discussion of an item or a canvas are not among them, and neither is one that reaches another portal.
 */
export function channelsToTell(list: readonly Conversation[], org: string, projectId: string, me: Address): TellChannel[] {
  return list.filter((c) => c.kind === "channel" && c.scope.kind === "project" && bare(c.scope.id) === bare(projectId) && bare(c.org) === bare(org)
    && canWrite(c, me) && conversationWords(c.title) === null && !outsideHosts(c.members).length)
    .sort((a, b) => b.lastAt - a.lastAt)
    .flatMap((c) => { const title = cut(oneLine(c.title ?? "").replace(/^#\s*/, ""), NAME_MAX); return title ? [{ id: c.id, name: `#${title}`, members: c.members.length }] : []; });
}

/** Who sees it: Messages names a channel's readers by its members. */
export const whoSeesIt = (c: Pick<TellChannel, "members">): string =>
  c.members > 1 ? `Its ${plural(c.members, "member")} see it as a message from you.` : "You are its only member so far.";

const LIST = /^[-*•]\s/;
/** The check-in in a few lines, and where it is, written as "Send to a teammate" writes it, so that Messages draws the way in. */
export function tellBody(project: SendItem, said: { health: string; title: string; body: string }): string {
  const lines = said.body.split("\n").map((l) => oneLine(plain(l))).filter(Boolean), title = oneLine(plain(said.title));
  const health = isHealth(said.health) ? HEALTH_LABEL[said.health] : "Check-in";
  // A first line with a list under it is the list's heading, not what the check-in says.
  const first = title || (lines[1] && LIST.test(lines[1]) ? "" : lines.shift() ?? "");
  const shown = lines.slice(0, TELL_LINES).join("\n"), under = cut(shown, TELL_CHARS);
  return [
    [first ? `${health}: ${cut(first, FIRST_MAX)}` : health, under, under === shown && lines.length > TELL_LINES ? "…" : ""].filter(Boolean).join("\n"),
    inSendTo(project),
  ].join("\n\n");
}
