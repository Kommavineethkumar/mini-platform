// Labs (Stain): the chat a run belongs to, as the host's own origin index is told it (`actions.invoke/stainChat`).
//
// The host keeps, per run, the values web pages showed it (crates/mini-host/src/stain_origins.rs). A follow-up run of the
// same chat has a new run id, so the host's index started empty for it, while the model can still copy a page's value from
// an earlier turn. At a run's start the Agent now names its chat; the host starts the run with what it kept for the
// chat's earlier runs (the same app and workspace only, which the host takes from the call itself). The chat named is the
// one Kin names (`chatKinOfRun`): a sub-agent's root chat, and none for a run walled in a Room, a private run or an
// Incognito one, so nothing crosses a wall. A run that touches a private tab or goes Incognito after it started leaves
// its chat at its end, so later runs take in nothing from it. Naming a chat only ever makes the host mark more.
import { chatKinOfRun, type KinRun } from "./kinFound";
import type { AgentPlatform } from "./types";

/** The chat the host is told a run belongs to, or undefined when it may name none (`runMayName`). Pure. */
export function stainChatOf(run: KinRun | undefined): string | undefined {
  return chatKinOfRun(run);
}

/**
 * At a run's start, with the Stain lab on: name the run's chat to the host. Returns the chat named (for the run's end), or
 * undefined when there is none or the host did not take it (an older host has no such op; nothing changes then).
 */
export async function nameStainChat(p: Pick<AgentPlatform, "stainChat">, runId: string, run: KinRun): Promise<string | undefined> {
  const chat = stainChatOf(run);
  if (!chat || !p.stainChat) return undefined;
  try {
    await p.stainChat(runId, chat);
    return chat;
  } catch {
    return undefined;
  }
}

/** At a run's end: a run that named its chat but may no longer (it touched a private tab or ran Incognito) leaves it. */
export async function leaveStainChatIfWalled(p: Pick<AgentPlatform, "stainChat">, runId: string, run: KinRun, named: string | undefined): Promise<void> {
  if (!named || stainChatOf(run) === named || !p.stainChat) return;
  try {
    await p.stainChat(runId, null);
  } catch {
    // older hosts: nothing was linked
  }
}
