// The main window's side of the floating launcher (state/launcherLink.ts): what waits on the person and what can be taken back, as
// rows; and doing what was picked there with nothing brought forward, then saying how it went. Everything is looked up again here:
// the floating window sends an id, and what it says about a thing is never taken as true.
import { api, explain } from "../../api/client";
import { presenting, shieldFromGlance } from "../../state/audience";
import { screenShared } from "../../state/glanceSafeStore";
import { nonceOf, tellLauncher, type FarChange, type FarNeeds, type FarSaid, type Question } from "../../state/launcherLink";
import { changesIn, launcherChanges, type LauncherChange } from "../../state/launcherUndo";
import { protection, showsLock } from "../../state/lock";
import type { NeedsAsk } from "../../state/needsYou";
import { activeWorkspaceId, appById, dismissToast, toast, toasts, type ToastItem } from "../../state/store";
import { runAction, undoFromToast } from "../paneRun";
import { isRisky } from "./barRows";
import { undoAction } from "./barUndo";
import { NEEDS_MOST } from "./needsYou";
import { readQuickMade } from "./quickAddMade";
import { needRowsNow, openNeedById } from "./useNeedsYou";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const installed = (id: string): boolean => appById.peek().get(id)?.enabled === true;
const hidden = (): boolean => presenting.peek() || shieldFromGlance.peek() || screenShared.peek();

const changes = (): LauncherChange[] => changesIn(launcherChanges.peek(), activeWorkspaceId.peek(), installed);
export function answerLauncher(q: Question): FarNeeds | FarChange[] | true {
  if (q.ask === "needs") return needRowsNow(q.what, NEEDS_MOST);
  if (q.ask === "changes") return hidden() ? [] : changes().map((c) => ({ id: c.id, line: c.line, at: c.at, ...(c.undo?.appName ? { appName: c.undo.appName } : {}) }));
  return true;
}

/** The buttons of what was said last, by the number the floating launcher has for them: pressed there, run here. */
interface Buttons { action?: (() => unknown) | undefined; second?: (() => unknown) | undefined; /** Its Undo is this change of the command bar's. */ change?: string | undefined }
const buttons = new Map<string, Buttons>();
const KEPT = 6;
function keep(nonce: string, b: Buttons): void {
  buttons.set(nonce, b);
  for (const old of [...buttons.keys()].slice(0, -KEPT)) buttons.delete(old);
}

/** Take one back. One that deletes or sends asks first, in the launcher of this window: with a `nonce` that waits for the floating one to bring it forward. */
async function takeBack(id: unknown, nonce?: string): Promise<FarSaid | null> {
  const c = changes().find((x) => x.id === id), undo = c?.undo;
  if (!c) { toast("That can no longer be undone from here.", { icon: "warn" }); return null; }
  if (!undo) { await c.back?.(); return null; }
  const a = nonce ? undoAction(undo, await api.actions(), c.workspace, undo.at) : null;
  if (nonce && a && isRisky(a)) { keep(nonce, { action: () => undoFromToast(undo) }); return { text: "It asks you first.", forward: true }; }
  await undoFromToast(undo);
  return null;
}

async function pressed(p: Record<string, unknown>, nonce?: string): Promise<FarSaid | null> {
  const of = nonceOf(p.of), b = of ? buttons.get(of) : undefined, go = p.press === "second" ? b?.second : b?.action;
  if (!of || !go) { toast("That can no longer be done from here.", { icon: "info" }); return null; }
  buttons.delete(of);
  if (b?.change && go === b.action) return takeBack(b.change, nonce);
  await go();
  return null;
}

async function act(p: Record<string, unknown>, nonce: string): Promise<FarSaid | null> {
  switch (p.kind) {
    case "action": {
      const a = (await api.actions()).find((x) => x.id === p.actionId), asked = p.asked === true, made = readQuickMade(p.quick);
      if (!a) { toast("No app provides that action.", { icon: "warn" }); return null; }
      // The floating launcher asked before it sent it; without that press it is not run.
      if (isRisky(a) && !asked) { toast("That needs your yes first. Open Mini to do it.", { icon: "warn" }); return null; }
      await runAction(a, isObj(p.input) ? p.input : {}, { asked, viaBar: true, ...(made ? { made } : {}), ...(typeof p.what === "string" ? { what: p.what.slice(0, 300) } : {}) });
      return null;
    }
    case "hit": await (await import("./hitRun")).runHitPayload(p); return null;
    case "hits": await (await import("./groupRun")).runGroupPayload(p); return null;
    case "reminder": {
      const job = (await import("./reminders")).readReminderJob(p.job);
      if (job) await (await import("./reminderRun")).runReminder(job);
      return null;
    }
    case "change": return takeBack(p.id, nonce);
    case "notice": return pressed(p, nonce);
    default: return null;
  }
}

/** The words of this window's notice, for the floating one to say. The notice itself goes: it is said once. */
function handOn(nonce: string, t: ToastItem, change: LauncherChange | undefined): FarSaid {
  // Something waits for the person's answer: that is given in this window, after it was read.
  const forward = t.icon === "shield" && t.action === "Review";
  keep(nonce, { action: t.onAction, second: t.second?.run, change: t.undo ? change?.id : undefined });
  dismissToast(t.id);
  const text = t.private && hidden() ? "Done." : t.text;
  return { text, ...(t.icon ? { icon: t.icon } : {}), ...(t.action ? { action: t.action } : {}), ...(t.undo ? { undo: true } : {}), ...(t.second ? { second: t.second.label } : {}), ...(forward ? { forward } : {}) };
}

/** A notice's button answers nothing itself: what it did is said a moment later. */
const LATE_MS = 6000;
function newNotice(before: ReadonlySet<number>, ms: number): Promise<ToastItem | null> {
  const find = () => toasts.peek().filter((x) => !before.has(x.id)).at(-1) ?? null;
  if (find() || !ms) return Promise.resolve(find());
  return new Promise((done) => {
    const end = () => { clearTimeout(t); off(); done(find()); };
    const t = setTimeout(end, ms), off = toasts.subscribe(() => { if (find()) queueMicrotask(end); });
  });
}

/** One at a time, so each has its own notice. */
let queue: Promise<unknown> = Promise.resolve();
async function quietly(p: Record<string, unknown>, nonce: string): Promise<void> {
  if (showsLock(protection.peek())) { tellLauncher(nonce, { text: "Mini is locked.", icon: "lock" } satisfies FarSaid); return; }
  const before = new Set(toasts.peek().map((t) => t.id)), had = new Set(launcherChanges.peek().map((c) => c.id));
  let said: FarSaid | null = null;
  try { said = await act(p, nonce); } catch (e) { toast(explain(e), { icon: "warn" }); }
  const t = said ? null : await newNotice(before, p.kind === "notice" ? LATE_MS : 0);
  const change = launcherChanges.peek().find((c) => !had.has(c.id));
  // Something may keep notices back for a while (a quiet hour): what was changed is known all the same.
  tellLauncher(nonce, said ?? (t ? handOn(nonce, t, change) : change ? { text: hidden() ? "Done." : `${change.line}.`, icon: "check" } : { text: "Mini did not say how that went.", icon: "info" }));
}

/** A pick of the floating launcher that names something of this window. `quiet`: nothing is brought forward, and it hears how it went. */
export async function runFromLauncher(p: Record<string, unknown>): Promise<void> {
  const nonce = nonceOf(p.nonce);
  if (p.quiet === true && nonce) { queue = queue.then(() => quietly(p, nonce)); await queue; return; }
  if (showsLock(protection.peek())) return;
  if (p.kind === "need") openNeedById(p.id, p.ask as NeedsAsk);
  else if (p.kind === "change") await takeBack(p.id);
  else if (p.kind === "notice") await pressed(p);
}
