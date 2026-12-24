// Replay tour (flow ONB-15; card in frame/WelcomeTour.tsx). Settings › General › Welcome tour › "Replay tour", or the
// palette's "Replay tour", walks the same steps as a first run (the personal path of pages/onboarding/logic.ts: welcome,
// workspace, team, engine, apps, model), one card per step over the shell as it is now. Each card says what that step of
// first run set and where it lives now; it asks none of first run's questions and has nothing to fill in.
//
// Read-only by design: nothing here writes a setting, the first-run progress, the onboarded flag or the layout, and nothing
// is installed. The tour only lives in a signal of this window. Ending it (Done on the last card, Close or Escape on any)
// leaves the person where they were, and focus goes back to what had it before the tour began.
import { signal } from "@preact/signals";
import { formatShortcut } from "@mini/kit";
import { FLOWS, type Step } from "../pages/onboarding/logic";
import { sectionPath } from "../pages/settings/nav";

/** Where a setting lives, as the Settings page itself names it, so a card cannot send anyone to a name that has moved. */
const where = (section: string) => `Settings › ${sectionPath(section) ?? section}`.replaceAll(" ›", "\u00a0›"); // the › never starts a line

/** One card of the tour: a first-run step, said as what it set and where it lives now. */
export interface TourCard {
  title: string;
  line: string;
  /** Where on the shell the card points, first visible match wins; none or no match draws no ring. */
  anchors: readonly string[];
}
export interface TourStep extends TourCard { id: Step }

/** The cards for first run's steps. A step of the personal path with no card here fails a test (welcomeTour.test.ts). */
export const TOUR_CARDS: Partial<Record<Step, TourCard>> = {
  welcome: {
    title: "Welcome to Mini",
    line: `One window for your apps, the web and the agent. ${formatShortcut("Mod+K")} opens the command bar from anywhere, to find, open or ask.`,
    // A button, by how its name starts (its key is said after it): the command bar's own field has the same name.
    anchors: ['button[aria-label^="Search, open or ask"]'],
  },
  workspace: {
    title: "Your workspace",
    line: `Everything you open lives in a workspace. Its name sits at the top of the sidebar; ${where("workspaces")} renames it.`,
    anchors: [".ctx-btn", '[data-mini-region="shell.sidebar.header"]'],
  },
  team: {
    title: "Working with a team",
    line: "Mini works on its own. To join your organisation's portal later, use Settings › Accounts.",
    anchors: [],
  },
  engine: {
    title: "The browser engine",
    line: `Web pages open in the engine picked at first run. ${where("engine")} can change it.`,
    anchors: [],
  },
  apps: {
    title: "Your apps",
    line: "Apps live in the sidebar. The Library adds more.",
    anchors: ['[data-mini-region="shell.sidebar.apps"]', '[data-mini-region="shell.sidebar.pins"]', '[data-mini-region="shell.sidebar"]'],
  },
  model: {
    title: "The agent",
    line: `The agent's button opens it beside what you are doing. ${where("models")} shows the model it uses.`,
    anchors: ['[aria-label="Open agent panel"]', '[aria-label="Close agent panel"]', '.sidebar [aria-label="Agent"]'],
  },
};

/** The steps a first run walks on the personal path, in order, each with its card. */
export const TOUR_STEPS: readonly TourStep[] = FLOWS.me.flatMap((id) => {
  const card = TOUR_CARDS[id];
  return card ? [{ id, ...card }] : [];
});

/** "Tour · 2 of 6", the card's eyebrow. */
export const tourCount = (at: number, total = TOUR_STEPS.length) => `Tour · ${at + 1} of ${total}`;

// ---------------------------------------------------------------- the tour's one piece of state

export type TourMove = "next" | "back" | "close";
/** Where the tour is after a move: the next index, or null when it has ended. Pure. */
export function moveTour(at: number | null, move: TourMove, total = TOUR_STEPS.length): number | null {
  if (at === null || move === "close") return null;
  if (move === "back") return Math.max(0, at - 1);
  return at + 1 < total ? at + 1 : null;
}

/** The card on screen, by index into `TOUR_STEPS`; null while no tour runs. */
export const tourAt = signal<number | null>(null);

/** What had focus before the tour, to give it back when the tour ends. */
let returnTo: HTMLElement | null = null;

/** Start the tour from its first card. Changes nothing else. Starting while it runs goes back to the first card. */
export function startTour(): void {
  if (tourAt.peek() === null) {
    const el = typeof document === "undefined" ? null : document.activeElement;
    returnTo = el instanceof HTMLElement && el !== document.body ? el : null;
  }
  tourAt.value = 0;
}

/** Next, Back or Close. Ending the tour gives focus back to where it was, if that is still on screen. */
export function stepTour(move: TourMove): void {
  const next = moveTour(tourAt.peek(), move);
  tourAt.value = next;
  if (next !== null) return;
  const el = returnTo;
  returnTo = null;
  if (el?.isConnected) el.focus({ preventScroll: true });
}

/** Close the tour if it runs (Escape, or a test's clean-up). */
export const endTour = () => { if (tourAt.peek() !== null) stepTour("close"); };
