// What this person just did with the team, for Mini's "What changed": the act, never a word of what is in it.
import { mini } from "@mini/sdk";
import type { TeamPlace } from "../session/teamRoom";

type Did = "shared a handoff" | "answered a question" | "took a task" | "finished a task" | "put a task on the Board" | "put tasks on the Board" | "sent a message" | "answered a message";

/** After it was saved. Without a connection it only waits here, and may still be refused, so nothing is told then. */
export function tell(team: Pick<TeamPlace, "status">, did: Did, item: { key: string; /** Left out for a message, whose name is its first words: they would outlive it there. */ title?: string }): void {
  if (team.status() === "live") mini.shared?.did(did, { key: item.key, title: item.title ?? "A message to the team" });
}
/** The person took back a handoff or a message: Mini lets go of its name in what it keeps for the team. */
export const tookBack = (key: string): void => { mini.shared?.gone?.(key); };
