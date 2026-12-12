// Showing one step of a run in the open chat, from elsewhere on the page (Stain, round seventy-two: a copy's row on the
// request card takes the person to the step that wrote or holds that copy). A step row carries its run and step
// (`data-step-run`, `data-step-id` on its button, parts.tsx `StepRow`); a jump scrolls it into view, moves the keyboard to
// it and lights it briefly with the thread's own flash (`ag-flash`, still under prefers-reduced-motion). A steps block
// folded away opens for it first (`REVEAL_STEP`). Nothing else changes: no card closes, nothing is stored or sent.
import { reducedMotion } from "@mini/kit";
import type { Conversation, Run } from "../core/types";
import { stepFamily } from "./run/model";

/** How many of a sub-agent's tool steps its card in the thread lists (parts.tsx `SubagentCard`). */
export const SUB_SHOWN = 3;

/** Asks the steps block that holds a step folded away to open (`detail` is `{ runId, stepId }`); it cancels the event. */
export const REVEAL_STEP = "ag:reveal-step";

export interface StepAt {
  runId: string;
  stepId: string;
}

const FLASH_MS = 1200;

/** The step's row in the page, when it is drawn. */
export function stepElement(at: StepAt): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-step-run="${CSS.escape(at.runId)}"][data-step-id="${CSS.escape(at.stepId)}"]`);
}

/**
 * Whether the open chat draws the step as a row of its own: a tool step of a run of this chat, or one of the last few tool
 * steps of a sub-agent that such a run started (listed on its card under the lead's step). Data only, so a button can be
 * left out where no row could be shown.
 */
export function stepDrawn(conv: Pick<Conversation, "items"> | undefined, runs: Readonly<Record<string, Run | undefined>>, at: StepAt): boolean {
  if (!conv) return false;
  const run = runs[at.runId];
  const step = run?.steps.find((s) => s.id === at.stepId);
  if (!run || !step || step.kind !== "tool" || stepFamily(step) === "escalate") return false;
  const inChat = (id: string) => !!runs[id] && conv.items.some((it) => it.kind === "run" && it.runId === id);
  if (inChat(run.id)) return true;
  const lead = run.parentRunId ? runs[run.parentRunId] : undefined;
  const card = lead?.steps.find((s) => s.subRunId === run.id);
  // A fan-out draws its pieces on another card, which lists no steps.
  if (!lead || !card || !inChat(lead.id) || card.virtualKind === "fanout" || card.children?.length) return false;
  return run.steps.filter((s) => s.kind === "tool").slice(-SUB_SHOWN).some((s) => s.id === step.id);
}

/**
 * Scroll the step's row into view, move the keyboard to it and light it briefly. When it is not drawn, a folded steps block
 * that holds it is asked to open and calls this again once it has; true when the row was shown or is being opened.
 */
export function showStep(at: StepAt): boolean {
  const el = stepElement(at);
  if (!el) {
    const ev = new CustomEvent<StepAt>(REVEAL_STEP, { detail: at, cancelable: true });
    return !document.dispatchEvent(ev);
  }
  el.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) el.tabIndex = -1;
  el.focus({ preventScroll: true });
  el.classList.remove("ag-flash");
  el.classList.add("ag-flash");
  setTimeout(() => el.classList.remove("ag-flash"), FLASH_MS);
  return true;
}
