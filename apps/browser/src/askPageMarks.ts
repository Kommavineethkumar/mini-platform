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
//
// Round fifty: the person's own Don't allow leaves a mark too ("your answer is ... left behind as a small mark, on the button and in
// the address"). Every other answer did: a yes (round fourteen), a lasting answer (round thirty-one), the agent's no (round
// forty-three). After Don't allow the button kept nothing, so a page that does nothing more after a no (most do: "camera blocked")
// had no sign on the button of why. Now it keeps the same chip, grey with each glyph struck through. The page script draws it at the
// outlined control itself; where the engine drew the outline, the page script draws it at the box the engine named. It lasts while
// the answer it shows does: until the tab's page changes or closes, the person answers the same request again (the task's "Not this
// time" is replaced), the task ends, or the switch goes off; Always block keeps it, since the site is then blocked for good. Never on
// a private tab or for a frame. It only shows: the engine already got the no, and the page asks again next time.
import { effect, untracked } from "@preact/signals";
import { askWhereOn, taskAnswers } from "./askWhere";
import { ASK_RENEW_MS, clearMarkScript, clearScript, markClearKey, markKey, markPerms, markScript, permissionsOfKey, renewScript, type AskAnchor } from "./core/askAnchor";
import { beforeMarkId, beforeMarkScript } from "./core/askBeforeMark";
import { permissionSiteKey, prompts, sitePerms } from "./live";
import type { AnchorArgs } from "./webview";

type Run = (script: string) => Promise<unknown>;
type Engine = (a: AnchorArgs) => Promise<unknown>;
/**
 * What an answer leaves: `once` until the page navigates, `task` while the task's answer for (tab, origin, permission) lasts, and
 * (round fifty) `no`, the person's Don't allow, while that page stays and the task's "Not this time" (or a lasting block) holds.
 * `profile` is the tab's profile, where a lasting block is looked up.
 */
export interface PageYes { scope: "once" | "task" | "no"; tabId: string; url: string; origin: string; permission: string; private?: boolean; profile?: string }
/**
 * What the card found for a request and which path outlined it: `by` "engine" (the engine's page layer, `engine`) or "page" (the
 * tab's page script, `run`). `origin` is the asking origin, which the engine's renewal and mark calls carry.
 */
export interface KeptMark { anchor: AskAnchor | null; by?: "engine" | "page"; run?: Run; engine?: Engine; origin?: string; key?: string; yes?: PageYes }
/** `markId`: the page's id for a mark the page script drew at a box (round fifty), when it is not the request id. */
interface LastingMark { by: "engine" | "page"; run?: Run; engine?: Engine; key?: string; markId?: string; yes: PageYes }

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
  if (yes.scope === "no") { leaveNoMark(id, k, yes, perms, done); return; }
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

/**
 * Round fifty: Don't allow leaves the struck chip. The page script that drew the outline draws it on that same control and takes the
 * outline down; where the engine drew the outline, the engine takes it down and the page script draws the chip at the box the
 * engine named (no new engine op). With no page script there is no chip, only the mark in the address.
 */
function leaveNoMark(id: string, k: KeptMark, yes: PageYes, perms: string[], done: () => void) {
  if (!k.run || !k.anchor) { done(); return; }
  const run = k.run;
  if (k.by === "page") {
    lasting.set(id, { by: "page", run, yes });
    run(markScript(id, perms, { once: true, no: true })).catch(() => {}).finally(done);
    return;
  }
  done();
  const req = `no:${id}`;
  lasting.set(id, { by: "page", run, markId: beforeMarkId(req), yes });
  quiet(run(beforeMarkScript({ requestId: req, origin: yes.origin, perms, decision: "deny", at: k.anchor.box, name: k.anchor.name })));
}

function dropMark(id: string, m: LastingMark) {
  lasting.delete(id);
  if (m.by === "engine" && m.engine) quiet(m.engine({ clear: true, key: markClearKey(ringOf(id, m)) }));
  if (m.run) quiet(m.run(clearMarkScript(m.markId ?? id)));
}

/** Round fifty: a no's chip holds while the task's "Not this time" for it is there, or the site now blocks every permission it shows. */
const noHolds = (y: PageYes) =>
  taskAnswers.peek().some((x) => x.tabId === y.tabId && x.origin === y.origin && x.permission === y.permission && x.decision === "deny") ||
  (() => {
    const answers = sitePerms.peek()[permissionSiteKey(y.origin, y.profile)];
    const perms = permissionsOfKey(y.permission);
    return perms.length > 0 && perms.every((p) => answers?.[p] === "deny");
  })();

const holds = (m: LastingMark) =>
  m.yes.scope === "once" ||
  (m.yes.scope === "no" ? noHolds(m.yes) :
  taskAnswers.peek().some((x) => x.tabId === m.yes.tabId && x.origin === m.yes.origin && x.permission === m.yes.permission && x.decision === "allow"));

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
  effect(() => { void prompts.value; void askWhereOn.value; void taskAnswers.value; void sitePerms.value; untracked(sweep); });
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

/**
 * The person said Don't allow to this request (round fifty): its button keeps the struck chip while that no is the answer on this
 * page. Call it before the request leaves the queue. Nothing for a private tab, a request with nothing outlined, or the switch off.
 */
export function noteNo(requestId: string, no: Omit<PageYes, "scope">): void {
  noteYes(requestId, { ...no, scope: "no" });
}

/** The tabs changed (pages.ts): a mark left by Allow once or Don't allow goes when its tab navigates; any mark goes when its tab closes. */
export function endPageMarks(tabs: readonly { id: string; url: string }[]): void {
  if (lasting.size === 0) return;
  const byId = new Map(tabs.map((t) => [t.id, t.url]));
  for (const [id, m] of [...lasting]) {
    const url = byId.get(m.yes.tabId);
    if (url === undefined || (m.yes.scope !== "task" && url !== m.yes.url)) dropMark(id, m);
  }
}

/** What an earlier card found for this request, while the request still waits. */
export const keptPageMark = (requestId: string): KeptMark | undefined => (waiting(requestId) ? kept.get(requestId) : undefined);

/** How many outlines are kept (tests). */
export const keptPageMarks = () => kept.size;
/** The marks yeses left that are still on their pages (tests). */
export const pageYesMarks = () => [...lasting.entries()].filter(([, m]) => m.yes.scope !== "no").map(([id, m]) => ({ id, by: m.by, scope: m.yes.scope }));
/** The struck chips Don't allow left that are still on their pages (tests). */
export const pageNoMarks = () => [...lasting.entries()].filter(([, m]) => m.yes.scope === "no").map(([id, m]) => ({ id, ...(m.markId ? { markId: m.markId } : {}) }));
