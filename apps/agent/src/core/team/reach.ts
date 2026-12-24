// How far into a person's own chat their team can read. It goes by this device's own note of which messages went and which were left
// out, so it is there before any room answers. docs/design/agent-shared-chats.md
import type { ConvItem } from "../types";
import type { Mine } from "./device";

export interface Reach { share: string; /** The last message that was there when it was shared. */ after: string; /** Messages up to it that went. */ went: number; /** And those that were left out. */ without: number }

/** One for each time the chat is shared. None where nothing came after, or where the shared messages are not in this version of the chat. */
export function reachesOf(items: readonly ConvItem[], shares: Readonly<Record<string, Mine>>): Reach[] {
  return Object.entries(shares).flatMap(([share, mine]) => {
    const sent = new Set(mine.sent), kept = new Set(mine.kept);
    const last = items.reduce((at, it, i) => sent.has(it.id) || kept.has(it.id) ? i : at, -1);
    // A chat's own lines ("Earlier messages were summarized") are nobody's message.
    const end = items[last];
    if (!end || !items.slice(last + 1).some((it) => it.kind !== "note") || !items.some((it) => sent.has(it.id))) return [];
    const upTo = items.slice(0, last + 1);
    return [{ share, after: end.id, went: upTo.filter((it) => sent.has(it.id)).length, without: upTo.filter((it) => kept.has(it.id)).length }];
  });
}
