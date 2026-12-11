// Labs, Ask from where it asked, round thirty-four: where a request asked from is found when it arrives, not when its card is
// drawn. A control is named only within ASK_ANCHOR_FRESH_MS of the request (core/askAnchor.ts), and the card used to look only
// once it was drawn. So a card drawn later lost the control: a request on a tab an agent run drives, which is usually not in front
// when the run hands it over ("The agent answers or hands over the same prompt in its own tabs", browse.html#ask-where), or a
// second request waiting behind another on the same tab. Now, the moment a permission request is queued, the Browser asks what
// was just pressed, the same way the card does (the engine's page layer first, from trusted presses; the page-script guess where
// the engine has no answer), without drawing anything, and keeps the control's name and box here. A card drawn late finds that
// control again at that box, by its name (ui/Prompts.tsx, locateScript `at`), outlines it and points at it; when the page has
// changed so much that it can't, the card still says what was used.
//
// It only looks: nothing here answers, widens or keeps an answer. What it found is kept in this view's memory while the request
// waits, never stored, and goes when the request leaves the queue or the switch goes off. Embedded frames are not kept: the card
// finds the one frame from the asking origin at any time.
import { effect, untracked } from "@preact/signals";
import { askWhereOn } from "./askWhere";
import { ASK_ANCHOR_FRESH_MS, engineAnswered, locateScript, readAnchor, type AskAnchor } from "./core/askAnchor";
import type { Prompt } from "./core/prompts";
import { onPromptQueued, prompts } from "./live";
import type { AnchorArgs } from "./webview";

/** How the Browser reaches a tab's page: its page script (pages.ts `evalIn`) and the engine's page layer (pages.ts `anchorIn`). */
export interface EarlyHow {
  run(tabId: string, script: string): Promise<unknown>;
  engine?(tabId: string, a: AnchorArgs): Promise<unknown>;
  /** Round thirty-nine: the tab's address, so a file chooser (which names no origin) is looked for with the page's own. */
  urlOf?(tabId: string): string | undefined;
}

/** The page's own origin from a tab's address; "" for anything that is not a web page (nothing is looked for then). */
export const pageOriginOf = (url: string | undefined): string => {
  try { const u = new URL(url ?? ""); return u.protocol === "http:" || u.protocol === "https:" ? u.origin : ""; } catch { return ""; }
};

const early = new Map<string, Promise<AskAnchor | null>>();
let started = false;
let stopQueued: (() => void) | null = null;
let stopSweep: (() => void) | null = null;

const waiting = (requestId: string) => prompts.peek().some((p) => p.requestId === requestId);

/**
 * What the person (or the agent) pressed just as this request arrived: the control by its name and box, or null. Never draws and
 * never removes an outline (another request's may be up). Never throws.
 */
export async function identifyEarly(p: Pick<Prompt, "requestId" | "tabId" | "at"> & { origin: string }, how: EarlyHow, now = Date.now()): Promise<AskAnchor | null> {
  const pressedWithin = Math.max(0, now - p.at) + ASK_ANCHOR_FRESH_MS;
  if (how.engine) {
    try {
      const raw = await how.engine(p.tabId, { origin: p.origin, pressedWithin, draw: false });
      // The engine's own answer stands when it has one, as on the card: "nothing pressed" is not a reason to guess.
      if (engineAnswered(raw)) { const a = readAnchor(raw); return a?.kind === "element" ? a : null; }
    } catch { /* an engine without the op: the page-script guess below */ }
  }
  try {
    const a = readAnchor(await how.run(p.tabId, locateScript(p.origin, p.requestId, { gesture: true, draw: false })));
    return a?.kind === "element" ? a : null;
  } catch { return null; }
}

/** What was found when this request arrived, while it still waits and the switch is on; undefined when nothing was looked for. */
export function earlyAnchorOf(requestId: string): Promise<AskAnchor | null> | undefined {
  if (!askWhereOn.peek() || !waiting(requestId)) return undefined;
  return early.get(requestId);
}

/**
 * A permission request was queued: look at once, with the switch on. Exported for tests; startAskEarly wires it. Round thirty-nine:
 * a file chooser too, looked for with the page's own origin (it is always the page that asks for a file), so its card drawn later
 * (behind a permission card, or handed over by a run) still finds the control.
 */
export function noteQueued(p: Prompt, how: EarlyHow): void {
  if ((p.kind !== "permission" && p.kind !== "file") || !askWhereOn.peek() || early.has(p.requestId)) return;
  const origin = p.kind === "permission" ? p.origin : pageOriginOf(how.urlOf?.(p.tabId));
  if (!origin) return;
  const found = identifyEarly({ requestId: p.requestId, tabId: p.tabId, at: p.at, origin }, how).then((a) => (askWhereOn.peek() && waiting(p.requestId) ? a : null));
  early.set(p.requestId, found);
  // Whatever was found goes if the request left the queue or the switch went off while the page answered.
  void found.then(sweep);
}

function sweep() {
  if (!askWhereOn.peek()) { early.clear(); return; }
  for (const id of [...early.keys()]) if (!waiting(id)) early.delete(id);
}

/** Look as each permission request arrives, and forget what was found as requests leave the queue or the switch goes off. */
export function startAskEarly(how: EarlyHow): void {
  if (started) return;
  started = true;
  stopQueued = onPromptQueued((p) => noteQueued(p, how));
  stopSweep = effect(() => { void askWhereOn.value; void prompts.value; untracked(sweep); });
}

/** Tests: how many requests have something kept. */
export const earlyCount = () => early.size;
/** Tests: start over. */
export function resetAskEarlyForTests(): void { early.clear(); stopQueued?.(); stopSweep?.(); stopQueued = null; stopSweep = null; started = false; }
