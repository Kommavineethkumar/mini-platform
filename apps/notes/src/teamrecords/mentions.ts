// Which records of the team's own apps the notes mention (docs/design/made-app-links.md), for the list Mini shows with a record. A note
// mentions one by a link to it (sdk/types/recordMentions.ts). Mini's window asks for all of them and compares on its side, so the app the
// record is in never hears of a note. The rules, without a view.
import { mineKey } from "@mini/types/linkedItem";
import { MENTION_LIMITS, mentionsIn, type NoteMention, type RecordMentions } from "@mini/types/recordMentions";
import { teamNote } from "../about/pageLinks";
import { isTrashed, titleOf, type Note } from "../core";

/** Gathers notes in any number of batches. One in Trash, or one that cannot be read, is passed over. */
export function noteMentions(): { mine(values: readonly unknown[]): void; /** Entries of the team's room, live or from the copy kept here. */ team(entries: readonly unknown[]): void; answer(): RecordMentions } {
  const found: NoteMention[] = [];
  const add = (n: Note | null | undefined, key: (id: string) => string, team: boolean) => {
    if (!n || typeof n !== "object" || typeof n.id !== "string" || typeof n.text !== "string" || isTrashed(n)) return;
    const records = mentionsIn(n.text);
    if (records.length) found.push({ key: key(n.id), title: titleOf(n.text), updatedAt: typeof n.updatedAt === "number" ? n.updatedAt : 0, ...(team ? { team: true as const } : {}), records });
  };
  return {
    mine(values) { for (const n of values as readonly (Note | null | undefined)[]) add(n, mineKey, false); },
    team(entries) { for (const e of entries) add(teamNote(e), (id) => id, true); },
    answer() {
      found.sort((a, b) => b.updatedAt - a.updatedAt);
      return { notes: found.slice(0, MENTION_LIMITS.notes), ...(found.length > MENTION_LIMITS.notes ? { more: true as const } : {}) };
    },
  };
}
