// Labs, Ask from where it asked: where each site's sign-in dialog asked from (core/askAuth.ts has the rules and the words;
// ui/Prompts.tsx AuthDialog shows the lines).
//
// When a sign-in is queued with the switch on, the site that asks is set beside the page's at once, and the page is then asked what
// was just pressed (askEarly.ts `identifyEarly`: the engine's page layer first, the page-script guess after, never drawing, at most
// AUTH_LOOK_MS, presses up to AUTH_PRESS_MS back). On a tab the agent drives, the agent's own step (askDialog.ts) names the control
// instead. Kept in this view's memory while the dialog waits, so a sign-in the agent hands over later still says it; never for a
// private tab or a proxy; never stored or sent. Round seventy-six: when the site that asks is not the page's own, the page script is
// then asked whether a link or form just used leads there, or one embedded frame from it is on the page (lookVia), so the site line
// can say which. A sign-in that leaves the queue takes its lines, and the switch going off forgets
// all of them. It decides and answers nothing.
import { effect, signal, untracked } from "@preact/signals";
import { agentStepOf } from "./askDialog";
import { type EarlyHow, identifyEarly, pageOriginOf } from "./askEarly";
import { askWhereOn } from "./askWhere";
import type { AskAnchor } from "./core/askAnchor";
import { AUTH_LOOK_MS, type AuthFrom, authFromLines, authFromOf, authLookFrom, authSiteDiffers, authViaOf, authViaScript, readAuthVia } from "./core/askAuth";
import type { AuthPrompt, Prompt } from "./core/prompts";
import { onPromptQueued, prompts } from "./live";

/** How the Browser reaches a tab: its page (as for askEarly) and the tab's own facts. */
export interface AuthHow extends EarlyHow {
  tabOf(tabId: string): { url: string; private?: boolean } | undefined;
}

/** Where each waiting sign-in asked from, by request id. */
export const authFroms = signal<ReadonlyMap<string, AuthFrom>>(new Map());

const waiting = (requestId: string) => prompts.peek().some((p) => p.requestId === requestId);

function keep(requestId: string, from: AuthFrom | null): void {
  const shows = !!from && authFromLines(from).length > 0;
  if (!shows && !authFroms.peek().has(requestId)) return;
  const next = new Map(authFroms.peek());
  if (from && shows) next.set(requestId, from);
  else next.delete(requestId);
  authFroms.value = next;
}

/** Wait for the look at most `ms`; null when it takes longer or fails. */
const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(null); });
  });

/** A prompt was queued: a site's sign-in gets its lines. Exported for tests; startAskAuth wires it. Never throws. */
export async function noteAuthQueued(p: Prompt, how: AuthHow, lookMs = AUTH_LOOK_MS): Promise<void> {
  if (p.kind !== "auth" || p.isProxy || !askWhereOn.peek()) return;
  const tab = how.tabOf(p.tabId);
  if (!tab || tab.private) return;
  const step = p.agent ? agentStepOf(p.tabId) : undefined;
  const first = authFromOf(p, tab.url, step, null);
  keep(p.requestId, first);
  // The agent's own step already names the control; otherwise look at the page, when there is a web page to look at.
  const origin = pageOriginOf(tab.url);
  if (!first || !origin) return;
  let found = first;
  if (!first.control) {
    const anchor: AskAnchor | null = await within(identifyEarly({ requestId: `auth:${p.requestId}`, tabId: p.tabId, at: authLookFrom(p.at), origin }, how), lookMs);
    if (!askWhereOn.peek() || !waiting(p.requestId)) return;
    if (anchor) {
      found = authFromOf(p, tab.url, undefined, anchor) ?? first;
      keep(p.requestId, found);
    }
    // Round seventy-six: another site asks, so ask the page whether a link or form led there or a frame from it is on the page.
    if (authSiteDiffers(found)) await lookVia(p, how, found, anchor, lookMs);
    return;
  }
  if (authSiteDiffers(found)) await lookVia(p, how, found, null, lookMs);
}

/**
 * Round seventy-six: for a sign-in from another site, the page script says whether the control just used leads there (a link or a
 * form) or one embedded frame from it is on the page (core/askAuth.ts `authViaScript`), so the site line can say which. Looks only;
 * anything odd or late keeps the hedge.
 */
async function lookVia(p: AuthPrompt, how: AuthHow, found: AuthFrom, anchor: AskAnchor | null, lookMs: number): Promise<void> {
  const at = anchor?.kind === "element" ? anchor.box : undefined;
  let raw: unknown = null;
  try { raw = await within(Promise.resolve(how.run(p.tabId, authViaScript(p.host, at))), lookMs); } catch { raw = null; }
  if (!askWhereOn.peek() || !waiting(p.requestId)) return;
  const via = authViaOf(readAuthVia(raw), p.agent === true);
  if (via) keep(p.requestId, { ...found, via });
}

/** What a waiting sign-in's lines are, while the switch is on. */
export function authFromFor(requestId: string): AuthFrom | undefined {
  if (!askWhereOn.value) return undefined;
  return authFroms.value.get(requestId);
}

function sweep(): void {
  const cur = authFroms.peek();
  if (!cur.size) return;
  if (!askWhereOn.peek()) { authFroms.value = new Map(); return; }
  const ids = new Set(prompts.peek().map((p) => p.requestId));
  if ([...cur.keys()].every((id) => ids.has(id))) return;
  authFroms.value = new Map([...cur].filter(([id]) => ids.has(id)));
}

let stop: (() => void) | null = null;

/** Watch for sign-ins, and forget their lines as they leave the queue or the switch goes off. */
export function startAskAuth(how: AuthHow): void {
  if (stop) return;
  const offQueued = onPromptQueued((p) => { void noteAuthQueued(p, how); });
  const offSweep = effect(() => {
    void askWhereOn.value;
    void prompts.value;
    untracked(sweep);
  });
  stop = () => { offQueued(); offSweep(); };
}

/** Tests: start over. */
export function resetAskAuthForTests(): void { stop?.(); stop = null; authFroms.value = new Map(); }
