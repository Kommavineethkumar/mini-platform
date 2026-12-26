// "Reply": a word back on a passage a teammate pointed out, beside the words it is about. What is believed is in core/teamReplies.ts,
// the room in teamPages.ts, the dialog in ui/TeamReplyDialog.tsx. Which replies are new to a person is worked out in teamPassages.ts,
// and kept on their own computer.
import { effect } from "@preact/signals";
import { PASSAGE_REPLIES_MAX, TEAM_REPLIES_MAX, cleanReply, passageOfReply, replyEntryId, spentReplies, type TeamReply } from "./core/teamReplies";
import type { TeamPassageRow } from "./core/teamPassages";
import { mini } from "./mini";
import { uid } from "./state";
import { TEAM_CLOSED, askOfTeam, goneAt, said, teamHere, teamPagesStatus, teamPassages, teamPlace, teamReplies, teamWhy } from "./teamPages";

export const PASSAGE_GONE = "That passage is no longer on the team reading list.";
const isThere = (id: string) => Object.values(teamPassages.peek()).some((list) => list.some((p) => p.id === id));

/** The passage the dialog replies to. */
export const teamReplyAsk = askOfTeam<{ passage: TeamPassageRow }>();
/** Asked for from a line that may have stood a while: the passage may be gone since, and so may the workspace. */
export const askReply = (passage: TeamPassageRow): void => { if (!teamPlace.peek().readOnly && isThere(passage.id)) teamReplyAsk.value = { passage }; else mini.ui.toast(PASSAGE_GONE); };

/** Answers why it did not happen, or null. */
export async function sendReply(passage: TeamPassageRow, words: string): Promise<string | null> {
  const at = teamHere(), reply = cleanReply(words);
  if (!at?.self) return TEAM_CLOSED;
  if (!reply) return "Write something first.";
  if (!isThere(passage.id)) return PASSAGE_GONE;
  const held = () => teamReplies.peek()[passage.id] ?? [], many = `This passage has ${PASSAGE_REPLIES_MAX} replies already. Use Discuss to go on.`;
  if (held().length >= PASSAGE_REPLIES_MAX) return many;
  const full = `The team has ${TEAM_REPLIES_MAX} replies already. Remove some, then send this one.`;
  if (at.room.entries().filter((e) => passageOfReply(e.id)).length >= TEAM_REPLIES_MAX) return full;
  const id = replyEntryId(passage.id, uid("y")), value: TeamReply = { v: 1, reply, at: Date.now(), by: { id: at.self.id, name: at.self.name } };
  try {
    await at.room.update(id, value);
    // Teammates took the last places at the same moment: nobody would see this one.
    if (held().length >= PASSAGE_REPLIES_MAX && !held().some((r) => r.id === id)) { await at.room.remove(id); return many; }
    said(at.room, id, "Reply sent to the team.");
    return null;
  } catch (e) { return teamWhy(e, "Your reply was not sent.", full); }
}

export async function removeReply(id: string): Promise<string | null> {
  const at = teamHere();
  if (!at?.self) return TEAM_CLOSED;
  if (!at.room.get(id)) return null;
  try { await at.room.remove(id); return null; } catch (e) { return teamWhy(e, "Your reply was not removed."); }
}

/** My replies to passages that are gone go too, when the list opens. */
export const startTeamReplies = (): (() => void) => effect(() => {
  if (teamPagesStatus.value !== "ready") return;
  const at = teamHere();
  if (at?.self && at.room.status === "live") for (const id of spentReplies(at.room.entries(), at.self.id, Date.now(), goneAt(at.room))) void at.room.remove(id).catch(() => { /* next time */ });
});
