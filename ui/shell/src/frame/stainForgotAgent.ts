// Stain (Labs, off by default; round one hundred and ninety-four, round one hundred and ninety-one's gap "telling the Agent's own
// memory sheet at once"). A Forget, Forget all, Forget this value or an Undo of one in Mini's own What Stain kept (Settings ›
// Labs, over a stained card, or over a note's or file's mark) asks the Agent, as the person, to forget or bring back what it
// wrote into Mini, and Mini's window then tells its relays, the card, the island, Requests and the sheet (`stainForgot`,
// ../state/stainKeptAsk.ts). The Agent's own memory sheet ("Values from web pages the agent put into Mini") was not told, so with
// it open beside Settings a value forgotten there stayed listed, with its Opens and its Forget, until the Agent's view lost and
// got back the focus, and a value brought back by Undo showed only then.
//
// Now, with the Stain switch read again and on, Mini's window tells the Agent's ready frames in this window
// `command labs.stain.forgot {}`: a command that carries nothing (no value, site, note, path or count). Words that come together
// are gathered for FORGOT_HEARD_MS and tell once. The Agent's view only reads its own list again in its own workspace, as it
// does after a run's keep (apps/agent/src/ui/stainShellForgot.ts), so a command can only make it read. A Forget that the Agent's
// own memory sheet pressed (its frame's `stain.forgot`) is never told back to the Agent. With the switch off, or with no Agent
// frame ready, nothing is told. Nothing is stored, written, sent or asked of anyone else, and no other app is told.
import { AGENT_APP } from "../state/labs";
import { onStainForgot, stainLabOn, type StainForgotFrom } from "../state/stainKeptAsk";
import { framesOf, post, type FrameCtx } from "./bridge";
import { FORGOT_HEARD_MS } from "./stainNotes";

/** The command the Agent listens for (apps/agent/src/ui/stainShellForgot.ts `STAIN_SHELL_FORGOT_COMMAND`). */
export const STAIN_FORGOT_COMMAND = "labs.stain.forgot";

/** The command: its name and nothing else. Pure. */
export const stainForgotCommand = () => ({ type: "command", name: STAIN_FORGOT_COMMAND, args: {} });

export interface StainForgotAgentDeps {
  /** Whether the Stain switch is on now (read again on each tell). */
  readOn: () => Promise<boolean>;
  /** The Agent's frames that are ready in this window. */
  agents: () => readonly FrameCtx[];
  /** Post a message to a frame. */
  post: (ctx: FrameCtx, msg: { type: string; [k: string]: unknown }) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

/**
 * Tell the Agent's ready frames of a Forget or an Undo that went through in What Stain kept. `heard(from)` takes only the
 * sheet's ("sheet"), never the Agent's own word ("agent"), gathers a burst for FORGOT_HEARD_MS, then reads the switch again and,
 * with it on, posts the command once to each Agent frame ready then. Answers whether it was heard; `stop` drops a pending tell.
 */
export function createStainForgotAgent(deps: StainForgotAgentDeps) {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let timer: unknown;
  let live = true;
  const tell = async () => {
    if (!live || !deps.agents().length) return;
    let on = false;
    try { on = await deps.readOn(); } catch { on = false; }
    if (!on || !live) return;
    // Look again after the read: a frame may have gone or got ready meanwhile.
    for (const ctx of deps.agents()) { try { deps.post(ctx, stainForgotCommand()); } catch { /* frame gone */ } }
  };
  const heard = (from: StainForgotFrom): boolean => {
    if (from !== "sheet" || !live) return false;
    if (timer !== undefined) clearTimer(timer);
    timer = setTimer(() => { timer = undefined; void tell(); }, FORGOT_HEARD_MS);
    return true;
  };
  const stop = () => { live = false; if (timer !== undefined) clearTimer(timer); timer = undefined; };
  return { heard, stop };
}

/** The Agent's frames ready in this window. */
const readyAgents = (): FrameCtx[] => framesOf(AGENT_APP).filter((c) => c.ready);

let undo: (() => void) | null = null;

/** Tell the Agent's frames of each Forget or Undo in What Stain kept while the Stain switch is on. Idempotent. Main window only. */
export function wireStainForgotAgent(): void {
  if (undo) return;
  const agent = createStainForgotAgent({ readOn: stainLabOn, agents: readyAgents, post });
  const stopForgot = onStainForgot((from) => { agent.heard(from); });
  undo = () => { stopForgot(); agent.stop(); };
}

/** Test hook: stop telling. */
export function resetStainForgotAgentForTest(): void {
  undo?.();
  undo = null;
}
