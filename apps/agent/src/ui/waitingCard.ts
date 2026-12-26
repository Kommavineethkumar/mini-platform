// The way from the announcement to the card: a run that waits on the person is said (`RunAnnouncer`), and one key goes to the
// card it speaks of. Only that key moves focus, never a request coming in. It lands on the card itself, which is no button:
// Enter or Space pressed there decides nothing, and the card's own controls are the next Tab stops.
import { isApplePlatform } from "@mini/kit";
import type { Run, Step } from "../core/types";
import { childRequest, shownRunStatus } from "./childRequests";
import type { FamilyView } from "./agents/family";

/** Free of the system's, the shell's, the apps' and the Agent's other keys on every platform (test/waiting-card.ui.test.tsx), and the same key on every keyboard layout. */
export const WAITING_KEYS = "mod+shift+f8";

/** The key as a screen reader should say it (the glyphs ⌘⇧ are not read by all of them). */
export const waitingKeysSaid = (): string => `${isApplePlatform() ? "Command" : "Control"} Shift F8`;

export const isWaitingKey = (e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing">): boolean =>
  !e.isComposing && (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key === "F8";

/** The step the run is held on, the run's own first, else the first of its sub-agents', and who asks. */
export function askedOf(view: FamilyView, run: Run, name: string, now = Date.now()): { name: string; step: Step } | undefined {
  if (shownRunStatus(view, run, now) !== "waiting") return undefined;
  const own = run.steps.find((x) => x.kind === "tool" && x.status === "waiting");
  return own ? { name, step: own } : childRequest(view, run, now);
}

/** The card on screen for that step (`data-waits`, on the request card and the question card alike). */
export const waitingCard = (stepId: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>("[data-waits]")].find((el) => el.dataset.waits === stepId);

/** Go to it. False, and nothing moves, when it is not on screen or a dialog in front of it holds the keyboard. */
export function goToWaitingCard(stepId: string): boolean {
  const card = waitingCard(stepId);
  const front = document.activeElement?.closest('[aria-modal="true"]');
  if (!card || (front && !front.contains(card))) return false;
  card.focus();
  return true;
}
