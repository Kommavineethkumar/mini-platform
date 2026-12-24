// Several cards made into tasks in one press (MakeTasks.tsx): one after another, each through the once-only `makeCardTask`, so two
// people who press at once never make two of one. One that fails does not stop the others. Pure: what makes a task is handed in.
import type { Outcome } from "./cardTasks";
import type { NextCard } from "./nextJobs";

/** Where one card is in it. `taken`: someone else was first. */
export type RowState = { is: "waiting" | "making" | "made" | "taken" } | { is: "refused"; why: string };
/** What came of it. `made` counts the `found` ones too, which were on the Board before without the card knowing. */
export interface RunEnd { made: number; found: number; taken: number; refused: { text: string; why: string }[] }

/** Null when the session was left meanwhile. `step` hears where each card is; null once a card is gone, which is nobody's failure. */
export async function runTasks(cards: readonly NextCard[], make: (card: string) => Promise<Outcome>, step: (card: string, state: RowState | null) => void, current: () => boolean): Promise<RunEnd | null> {
  const end: RunEnd = { made: 0, found: 0, taken: 0, refused: [] };
  for (const c of cards) {
    if (!current()) return null;
    step(c.id, { is: "making" });
    const out = await make(c.id).catch((e: unknown): Outcome => ({ is: "refused", why: `No task was made. ${e instanceof Error ? e.message : String(e)}` }));
    if (!current()) return null;
    if (out.is === "made") { end.made++; if (out.found) end.found++; }
    if (out.is === "taken") end.taken++;
    if (out.is === "refused") end.refused.push({ text: c.text, why: out.why });
    step(c.id, out.is === "gone" ? null : out.is === "refused" ? { is: "refused", why: out.why } : { is: out.is });
  }
  return end;
}

const tasks = (n: number): string => (n === 1 ? "1 task" : `${n} tasks`);
export const makeLabel = (n: number): string => (n === 0 ? "Make tasks" : `Make ${tasks(n)}`);

/** "Making 2 of 3 tasks…", from where the cards are. */
export function progressWords(rows: ReadonlyMap<string, RowState>): string {
  const past = [...rows.values()].filter((r) => r.is !== "waiting" && r.is !== "making").length;
  return rows.size < 2 ? "Making the task…" : `Making ${Math.min(past + 1, rows.size)} of ${rows.size} tasks…`;
}

/** "3 tasks added to the Board." and what is left. `why`: said where the cards and their reasons are not in sight. */
export function endWords({ made, found, taken, refused }: RunEnd, why = false): string {
  const [first] = refused, name = first && (first.text.length > 60 ? `${first.text.slice(0, 59).trimEnd()}…` : first.text);
  return [
    made > found ? `${tasks(made - found)} added to the Board.` : "",
    found > 0 ? `${tasks(found)} ${found === 1 ? "was" : "were"} already there.` : "",
    taken > 0 ? `Someone else was first with ${taken === 1 ? "1 card" : `${taken} cards`}.` : "",
    !first ? "" : refused.length > 1 ? `${refused.length} cards have no task yet.` : why ? `“${name}” has no task yet.` : "1 card has no task yet.",
    first && why ? (refused.every((r) => r.why === first.why) ? first.why : "Open Make tasks again to see why.") : "",
  ].filter(Boolean).join(" ");
}
