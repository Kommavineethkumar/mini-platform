// Labs, Ask from where it asked, round thirteen: the mark on the page's own button lasts as long as the request does, not as long
// as the card is drawn. The card (ui/Prompts.tsx) keeps what it found here; the outline is cleared when the request leaves the
// queue (answered, given up by the engine, the tab closed or navigated) or the switch goes off, even if the tab is in the background
// and its card was never drawn again. When the card comes back it measures the kept outline instead of looking again, since the
// gesture that named the button is long past. Nothing here answers a request.
//
// Round fourteen:
//   - A request held past 65 s keeps its outline. Both outlines (the page script's and the engine's) remove themselves after
//     ASK_RING_TTL_MS as a backstop for a Browser that went away; while the request still waits they are renewed every
//     ASK_RENEW_MS, through the path that drew them.
//   - After a yes (Allow once, Allow for this task) the button that asked keeps a small, quiet mark saying what it was allowed,
//     drawn by the path that drew the outline. Allow once: until the page navigates. For this task: while the task's answer lasts
//     (site information's Stop, the tab leaving the site, the run letting go). Never on a private tab; never for a frame. The mark
//     only shows; it answers nothing and changes no grant.
import { effect, untracked } from "@preact/signals";
import { askWhereOn, taskAnswers } from "./askWhere";
import { ASK_RENEW_MS, clearMarkScript, clearScript, markClearKey, markKey, markPerms, markScript, renewScript, type AskAnchor } from "./core/askAnchor";
import { prompts } from "./live";
import type { AnchorArgs } from "./webview";

type Run = (script: string) => Promise<unknown>;
type Engine = (a: AnchorArgs) => Promise<unknown>;
/** What a yes leaves: `once` until the page navigates, `task` while the task's answer for (tab, origin, permission) lasts. */
export interface PageYes { scope: "once" | "task"; tabId: string; url: string; origin: string; permission: string; private?: boolean }
/**
 * What the card found for a request and which path outlined it: `by` "engine" (the engine's page layer, `engine`) or "page" (the
 * tab's page script, `run`). `origin` is the asking origin, which the engine's renewal and mark calls carry.
 */
export interface KeptMark { anchor: AskAnchor | null; by?: "engine" | "page"; run?: Run; engine?: Engine; origin?: string; key?: string; yes?: PageYes }
interface LastingMark { by: "engine" | "page"; run?: Run; engine?: Engine; key?: string; yes: PageYes }

/**
 * The engine's key for a request's outline: the request id, or (round twenty-nine) `hold:` and the id when the outline also holds
 * the page's pointer input (core/askAnchor.ts `ringKeyOf`). The page script's outline is always found by the request id.
 */
const ringOf = (id: string, k: { key?: string }) => k.key ?? id;

const kept = new Map<string, KeptMark>();
const lasting = new Map<string, LastingMark>();
let watching = false;
let renewer: ReturnType<typeof setInterval> | null = null;

const waiting = (requestId: string) => askWhereOn.peek() && prompts.peek().some((p) => p.requestId === requestId);
const quiet = (p: Promise<unknown> | undefined) => { void p?.catch(() => {}); };

function clearOutline(id: string, k: KeptMark) {
  if (k.engine) quiet(k.engine({ clear: true, key: ringOf(id, k) }));
  if (k.run) quiet(k.run(clearScript(id)));
}

/** Turns the outline of an answered request into the mark, through the path that drew it, then takes the outline down. */
function leaveMark(id: string, k: KeptMark, yes: PageYes) {
  const perms = markPerms(yes.permission);
  const done = () => clearOutline(id, k);
  if (k.by === "engine" && k.engine && k.origin) {
    const ring = ringOf(id, k);
    const key = markKey(ring, perms);
    if (!key) { done(); return; }
    lasting.set(id, { by: "engine", engine: k.engine, ...(k.run ? { run: k.run } : {}), ...(ring !== id ? { key: ring } : {}), yes });
    k.engine({ origin: k.origin, pressedWithin: 0, draw: true, key }).catch(() => {}).finally(done);
  } else if (k.by === "page" && k.run) {
    lasting.set(id, { by: "page", run: k.run, yes });
    k.run(markScript(id, perms, { once: yes.scope === "once" })).catch(() => {}).finally(done);
  } else done();
}

function dropMark(id: string, m: LastingMark) {
  lasting.delete(id);
  if (m.by === "engine" && m.engine) quiet(m.engine({ clear: true, key: markClearKey(ringOf(id, m)) }));
  if (m.run) quiet(m.run(clearMarkScript(id)));
}

const holds = (m: LastingMark) =>
  m.yes.scope === "once" ||
  taskAnswers.peek().some((x) => x.tabId === m.yes.tabId && x.origin === m.yes.origin && x.permission === m.yes.permission && x.decision === "allow");

function sweep() {
  for (const [id, k] of [...kept]) {
    if (waiting(id)) continue;
    kept.delete(id);
    if (k.yes && k.anchor?.kind === "element" && !k.yes.private && askWhereOn.peek()) leaveMark(id, k, k.yes);
    else clearOutline(id, k);
  }
  for (const [id, m] of [...lasting]) if (!askWhereOn.peek() || !holds(m)) dropMark(id, m);
  syncRenewer();
}

/** Renews every outline whose request still waits, through the path that drew it. */
export function renewPageMarks(): void {
  for (const [id, k] of kept) {
    if (!k.anchor || !waiting(id)) continue;
    if (k.by === "engine" && k.engine && k.origin) quiet(k.engine({ origin: k.origin, pressedWithin: 0, draw: true, key: ringOf(id, k) }));
    else if (k.run) quiet(k.run(renewScript(id)));
  }
}

function syncRenewer() {
  const any = [...kept.values()].some((k) => !!k.anchor);
  if (any && !renewer) renewer = setInterval(renewPageMarks, ASK_RENEW_MS);
  else if (!any && renewer) { clearInterval(renewer); renewer = null; }
}

function watch() {
  if (watching) return;
  watching = true;
  effect(() => { void prompts.value; void askWhereOn.value; void taskAnswers.value; untracked(sweep); });
}

/**
 * The card found `anchor` (or nothing) for this request and outlined it through the path `how.by` names: the tab's page script
 * (`run`) or the engine's page layer (`engine`, which also takes that outline down).
 */
export function keepPageMark(requestId: string, anchor: AskAnchor | null, how: { by?: "engine" | "page"; run?: Run; engine?: Engine; origin?: string; key?: string } = {}): void {
  const prior = kept.get(requestId);
  kept.set(requestId, { anchor, ...how, ...(prior?.yes ? { yes: prior.yes } : {}) });
  if (!watching) watch();
  else sweep();
}

/**
 * The person said yes to this request: its button keeps a mark for as long as that yes lasts. Call it before the request leaves
 * the queue. Nothing for a private tab, a request with nothing outlined, or with the switch off.
 */
export function noteYes(requestId: string, yes: PageYes): void {
  const k = kept.get(requestId);
  if (!k || yes.private || !askWhereOn.peek()) return;
  k.yes = yes;
}

/** The tabs changed (pages.ts): a mark left by Allow once goes when its tab navigates; any mark goes when its tab closes. */
export function endPageMarks(tabs: readonly { id: string; url: string }[]): void {
  if (lasting.size === 0) return;
  const byId = new Map(tabs.map((t) => [t.id, t.url]));
  for (const [id, m] of [...lasting]) {
    const url = byId.get(m.yes.tabId);
    if (url === undefined || (m.yes.scope === "once" && url !== m.yes.url)) dropMark(id, m);
  }
}

/** What an earlier card found for this request, while the request still waits. */
export const keptPageMark = (requestId: string): KeptMark | undefined => (waiting(requestId) ? kept.get(requestId) : undefined);

/** How many outlines are kept (tests). */
export const keptPageMarks = () => kept.size;
/** The marks yeses left that are still on their pages (tests). */
export const pageYesMarks = () => [...lasting.entries()].map(([id, m]) => ({ id, by: m.by, scope: m.yes.scope }));
