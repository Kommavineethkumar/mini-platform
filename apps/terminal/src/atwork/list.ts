// Labs: Sessions by what they are doing, where only the host's list is there: Mini's launcher and the widget, which Terminal's worker
// answers with no view open. The names Terminal kept are used as long as no command has ended since. Pure.
import type { PtySession } from "@mini/sdk";
import { orderSessions, type SessionView } from "../sessions";
import { dress, readKept, workFromList, type Facts } from "./model";
import { projectOf, readRepo, type Repo } from "./place";

export const factsOf = (s: PtySession): Facts & { cwd: string; repo: Repo | null } => ({
  repo: readRepo(s.repo),
  command: s.command ?? null, commandRunning: s.commandRunning === true, commandsEnded: typeof s.commandsEnded === "number" ? s.commandsEnded : 0,
  lastExitCode: s.lastExitCode ?? null, lastOutputAt: s.lastOutputAt ?? null, shellIntegration: s.shellIntegration === true, cwd: String(s.cwd ?? ""),
});

export function workList(list: readonly PtySession[], keptRaw: unknown, opts: { agents?: boolean } = {}): SessionView[] {
  const kept = readKept(keptRaw), facts = new Map(list.map((s) => [String(s.id), factsOf(s)]));
  return dress(orderSessions([...list], opts), (v) => workFromList(v, facts.get(v.id) ?? {}, kept.sessions[v.id], projectOf(v.cwd, kept.roots, facts.get(v.id)?.repo)).work);
}
