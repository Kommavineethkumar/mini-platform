// "What did you take from it?": a sentence or two on a page of the team reading list, for the teammates who have not read it. What is
// believed is in core/teamTakes.ts, the room in teamPages.ts, the dialog in ui/TeamTakeDialog.tsx.
import { effect } from "@preact/signals";
import { TEAM_TAKES_MAX, cleanTake, pageOfTake, spentTakes, takeEntryId, type TeamTake, type TeamTakeRow } from "./core/teamTakes";
import type { TeamRow } from "./core/teamPages";
import { mini } from "./mini";
import { uid } from "./state";
import { GONE, TEAM_CLOSED, askOfTeam, goneAt, said, teamHere, teamPages, teamPlace, teamPagesStatus, teamTakes, teamWhy } from "./teamPages";

/** The page the dialog asks about. */
export const teamTakeAsk = askOfTeam<{ page: TeamRow }>();
/** Asked for from a line that may have stood a while: the page may be gone since, and so may the workspace. */
export const askTake = (page: TeamRow): void => { if (!teamPlace.peek().readOnly && teamPages.peek().some((p) => p.id === page.id)) teamTakeAsk.value = { page }; else mini.ui.toast(GONE); };
/** The person's own on a page, when they wrote one. */
export const myTake = (page: string): TeamTakeRow | undefined => teamTakes.value[page]?.find((t) => t.mine);

/** Share a takeaway, or change the person's own. Answers why it did not happen, or null. */
export async function saveTake(page: TeamRow, words: string): Promise<string | null> {
  const at = teamHere(), take = cleanTake(words);
  if (!at?.self) return TEAM_CLOSED;
  if (!take) return "Write something first.";
  if (!teamPages.peek().some((p) => p.id === page.id)) return GONE;
  const old = teamTakes.peek()[page.id]?.find((t) => t.mine), full = `The team has ${TEAM_TAKES_MAX} takeaways already. Remove some, then share this one.`;
  if (!old && at.room.entries().filter((e) => pageOfTake(e.id)).length >= TEAM_TAKES_MAX) return full;
  const id = old?.id ?? takeEntryId(page.id, uid("h"));
  const value: TeamTake = { v: 1, take, at: Date.now(), by: { id: at.self.id, name: at.self.name } };
  try { await at.room.update(id, value); said(at.room, id, old ? "Saved." : "Shared with the team."); return null; } catch (e) { return teamWhy(e, "Your takeaway was not shared.", full); }
}

/** Take the person's own off a page, every one of theirs there: with only the newest gone, an older one would be back. */
export async function removeTake(page: TeamRow): Promise<string | null> {
  const at = teamHere(), mine = teamTakes.peek()[page.id]?.find((t) => t.mine);
  if (!at?.self) return TEAM_CLOSED;
  if (!mine) return null;
  const on = pageOfTake(mine.id), self = at.self.id;
  const all = at.room.entries().filter((e) => e.by === self && pageOfTake(e.id) === on).map((e) => e.id);
  try { await at.room.batch(all.map((id) => ({ op: "del", id }))); return null; } catch (e) { return teamWhy(e, "Your takeaway was not removed."); }
}

/** My takeaways from pages that are gone go too, when the list opens. */
export const startTeamTakes = (): (() => void) => effect(() => {
  if (teamPagesStatus.value !== "ready") return;
  const at = teamHere();
  if (at?.self && at.room.status === "live") for (const id of spentTakes(at.room.entries(), at.self.id, Date.now(), goneAt(at.room))) void at.room.remove(id).catch(() => { /* next time */ });
});
