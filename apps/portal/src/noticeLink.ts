// A message that an app sent for somebody ends in a line of its own with a link to what it is about: "@Ben Please look at a card" from
// Creative, a comment from Notes. In a list that link is a button with the app's name, not text.
import { ASKED_WORDS } from "@mini/briefs/handover";
import { isOwnNotice, isThanks, type OrgNotification } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { parseItemLink, type ItemLink } from "@mini/types/itemLink";

/** The words without the last line, and where that line leads; null for a message that does not end in a link alone. */
export function linkAtEnd(body: string): { text: string; link: ItemLink } | null {
  const lines = body.trimEnd().split("\n"), link = lines.length > 1 ? parseItemLink(lines.pop()?.trim() ?? "") : null, text = lines.join("\n").trimEnd();
  return link && text ? { text, link } : null;
}

/** Board's channel about one task, where it tells whoever asked for the task that it is finished (apps/teamboard/src/follows.ts `channelOf`). */
const ABOUT_TASK = /^the task “.*”$/su;
/** The task that `me` asked for with a request form, for a message in which Board says that it is finished and asks "Is this what you needed?"; else null. Mini's own inbox reads it the same way (`askedOf` in ui/shell/src/state/inboxAnswerLogic.ts). */
export function fitTask(n: OrgNotification, me: string): string | null {
  if (n.kind !== "message" || isOwnNotice(n) || isThanks(n) || !ABOUT_TASK.test(n.title ?? "")) return null;
  const at = linkAtEnd(n.body), id = at?.link.app === MINI.teamboard && at.link.key.startsWith("task:") ? at.link.key.slice(5) : "", said = at?.text ?? "";
  return /^[^\s:/]{1,200}$/.test(id) && [`@{user:${me}}:`, `@{${me}}:`].some((name) => said.startsWith(name)) && said.endsWith(` ${ASKED_WORDS}`) ? id : null;
}
