// Stain (Labs, off by default; round eighty-two, the copies on Mini's own card in the shell). The Agent's own request card
// lists where else the run put a marked value (apps/agent/src/core/stain-copies.ts, round thirty-eight). Mini's own card for
// the same send showed only the "Marked:" lines, so the person deciding there did not see that the address also sits in a
// note the run wrote, or in another send that waits. The run's steps are the Agent's, not the host's, so the shell asks the
// Agent, as the person, with its read-only `agent.stain.copies.v1 {run, request, value}` → `{line}`: one short line of app
// and step titles ("Also in this run: Notes (Create note), another send that waits (Send mail)."), only for a value the
// waiting step of that run marks. Words only: no Swap, no Show step, nothing asked, changed or sent.
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";

/** The Agent's read-only action that says where else a run put a value (only the person may call it). */
export const STAIN_COPIES_ACTION = "agent.stain.copies.v1";

/** Mini's own Agent: the one app whose runs the shell can ask about. */
const MINI_AGENT_APP = "dev.mini.agent";

/** The most values the card asks about: the "Marked:" lines it lists (trustModel `STAIN_LISTED_MAX`). */
export const COPIES_ASKED_MAX = 8;

/** The longest line the card shows; a longer answer is not shown. */
const LINE_MAX = 600;

/** The run and request to ask about, for a waiting send of one of Mini's own Agent's runs that the person decides; else undefined. */
export function copiesAskFor(r: Pick<ApprovalRequest, "id" | "actor" | "kind" | "status">): { run: string; request: string } | undefined {
  if (r.kind !== "action" || r.status !== "pending" || r.actor.kind !== "agent" || r.actor.appId !== MINI_AGENT_APP || !r.actor.runId) return undefined;
  return { run: r.actor.runId, request: r.id };
}

/** The Agent's line in an answer, or "" when there is none or it is not one plain line. */
export function copiesLineOf(output: unknown): string {
  const line = (output as { line?: unknown } | null)?.line;
  if (typeof line !== "string") return "";
  const t = line.trim();
  return t && t.length <= LINE_MAX && !/[\p{Cc}]/u.test(t) ? t : "";
}

/**
 * Ask the Agent, as the person, for each value (at most `COPIES_ASKED_MAX`, each once) where else the run of request `r` put
 * it. Answers value → line for those that have one; a refusal or a failure leaves that value out and says nothing.
 */
export async function readStainCopies(r: Pick<ApprovalRequest, "id" | "actor" | "kind" | "status">, values: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ask = copiesAskFor(r);
  if (!ask) return out;
  const wanted = [...new Set(values)].filter((v) => v.trim() && v.length <= 200).slice(0, COPIES_ASKED_MAX);
  const lines = await Promise.all(wanted.map(async (value) => {
    try {
      const res = await api.invoke({ action: STAIN_COPIES_ACTION, input: { ...ask, value } });
      return res.status === "ok" ? copiesLineOf(res.output) : "";
    } catch {
      return "";
    }
  }));
  wanted.forEach((v, i) => { const line = lines[i]; if (line) out.set(v, line); });
  return out;
}
