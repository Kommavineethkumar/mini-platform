// Quiet time (labs.quiet): the running hour and its account. The decisions and words are in quietHourModel.ts; this module
// wires them to Mini's one Do Not Disturb (state/proactive.ts, which the host enforces for app alerts), the toast store's gate
// (notices and the missed-notices line) and the pending requests (held ones stay pending, unanswered, and only leave the island
// and the toast stack until the hour ends). What was held is written down on this device while it runs and until the next one starts, so
// closing Mini loses nothing (`entryKept` says what is not written). The apps the person lets through are `dnd.through`, which the host obeys too.
import { effect, signal } from "@preact/signals";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { labQuiet } from "./labSignals";
import { islands, pendingRequests, setToastGate, tideActionLeft, type TideItem, type ToastGate, type ToastItem } from "./store";
import { applyProactiveSettings, dnd, dndEnds, dndThrough, setDnd, setDndUntil } from "./proactive";
import { PREVIEW } from "./packPreview";
import { overviewOf } from "./proactiveModel";
import { appName } from "./sidebar";
import { quietActive, quietHeldRequests } from "./quietSignals";
import { visibleInterval } from "./visibleInterval";
import {
  addEntry, dndCounts, dndDiff, dndForEarlyEnd, dndForStart, entryKept, keptFrom, noticeVerdict, QUIET_DEFAULT_MINUTES, requestApp, requestFrom, requestStateOf, requestVerdict,
  type DndBefore, type QuietAccount, type QuietEnd, type QuietEntry, type QuietRun, type RequestState,
} from "./quietHourModel";
import { summaryShown } from "./summaryShown";

export const quietRun = signal<QuietRun | null>(null);
/** What the running hour has taken in so far, oldest first. */
export const quietLog = signal<QuietEntry[]>([]);
/** The last hour's account, kept for this session so it can be opened again. */
export const quietAccount = signal<QuietAccount | null>(null);
export const quietAccountOpen = signal(false);
/** The clock the chip reads (minutes left); ticks while the window is visible. */
export const quietNow = signal(Date.now());

let dropped = 0;
let lastInputAt: number | null = null;
/** Request ids already sorted (or already waiting when the hour began). */
let seen = new Set<string>();
/** The host's Do Not Disturb counts when the hour began, or null when they could not be read. */
let dndAtStart: Record<string, { name: string; n: number }> | null = null;
let weSetDnd = false;
let endTimer: ReturnType<typeof setTimeout> | null = null;
/** A start is saving Do Not Disturb and has not begun its hour yet. */
let starting = false;

const KEPT_KEY = "mini.quiet.v1";
/** Nothing is written before what a closed Mini left was read (`takeUp`). */
let takenUp = false;
function writeDown(): void {
  if (PREVIEW || !takenUp || typeof localStorage === "undefined") return;
  const run = quietRun.peek(), a = quietAccount.peek();
  try {
    if (!run && !a) { localStorage.removeItem(KEPT_KEY); return; }
    localStorage.setItem(KEPT_KEY, JSON.stringify({
      ...(run ? { run, ours: weSetDnd, ...(dndAtStart ? { counts: dndAtStart } : {}), log: quietLog.peek().map(entryKept), dropped } : {}),
      ...(!run && a ? { account: { ...a, entries: a.entries.map(entryKept) } } : {}),
    }));
  } catch { /* private mode, or full: this window still has it */ }
}

/** Your own click or key press in the shell, so a notice that answers it can come through. */
export function noteInput(at = Date.now()): void { lastInputAt = at; }

function push(e: QuietEntry): void {
  const r = addEntry(quietLog.peek(), e, dropped);
  dropped = r.dropped;
  quietLog.value = r.list;
  writeDown();
}

const gate: ToastGate = {
  notice(item: ToastItem): boolean {
    if (!quietRun.peek()) return false;
    const now = Date.now();
    const app = item.source?.app, letIn = app && dndThrough.peek().has(app) ? item.from ?? appName(app) : undefined;
    const v = noticeVerdict(lastInputAt, now, letIn);
    const e: QuietEntry = { id: `n${item.id}`, kind: "notice", outcome: v.outcome, from: item.from ?? (app ? appName(app) : "Mini"), text: item.text, at: now };
    if (v.why) e.why = v.why;
    if (app) e.appId = app;
    if (item.icon) e.icon = item.icon;
    if (item.private || item.from || app) e.private = true;
    if (item.action) {
      e.action = item.action;
      if (item.onAction) e.onAction = item.onAction;
      // A held notice's action stays good for as long as it would have had on screen (or its longer `actionFor`), not longer.
      e.actionUntil = now + (item.actionFor ?? item.ttl ?? 7000);
    }
    push(e);
    return v.outcome === "held";
  },
  missed(item: TideItem): boolean {
    if (!quietRun.peek()) return false;
    // A notice that came through during the hour is already in the account; one raised before the hour began goes in now,
    // rather than raising the missed-notices line while you are quiet.
    if (!quietLog.peek().some((x) => x.id === `n${item.id}`)) {
      const e: QuietEntry = { id: `m${item.id}`, kind: "missed", outcome: "held", from: item.from ?? (item.source?.app ? appName(item.source.app) : "Mini"), ...(item.source?.app ? { appId: item.source.app } : {}), text: item.text, at: item.missedAt };
      if (item.from) e.private = true;
      if (item.icon) e.icon = item.icon;
      if (item.action) { e.action = item.action; if (item.onAction) e.onAction = item.onAction; if (item.onAction) { const left = tideActionLeft(item); if (left > 0) e.actionUntil = Date.now() + left; } }
      push(e);
    }
    return true;
  },
};

/** The apps that say they are working on something right now (their island line). */
function workingApps(): Set<string> {
  const out = new Set<string>();
  for (const [id, e] of Object.entries(islands.peek())) if (e.kind === "working") out.add(id);
  return out;
}

/** Sort requests that arrived since the last look: through (a running task waits on it) or held. Never answered. */
export function sortRequests(list: readonly ApprovalRequest[]): void {
  if (!quietRun.peek()) return;
  const working = workingApps();
  const held = new Set(quietHeldRequests.peek());
  let changed = false;
  for (const r of list) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    const v = requestVerdict(r, working, appName, dndThrough.peek());
    const e: QuietEntry = { id: `r${r.id}`, kind: "request", outcome: v.outcome, from: requestFrom(r, appName), text: summaryShown(r), at: Date.now(), requestId: r.id, private: true, icon: "agent", ...(requestApp(r) ? { appId: requestApp(r) as string } : {}) };
    if (v.why) e.why = v.why;
    push(e);
    if (v.outcome === "held") { held.add(r.id); changed = true; }
  }
  if (changed) quietHeldRequests.value = held;
}

function armEnd(endsAt: number): void {
  if (endTimer) clearTimeout(endTimer);
  endTimer = setTimeout(() => { void endQuiet("time"); }, Math.max(0, endsAt - Date.now()));
}

/** Start quiet time of `minutes`. Turns Do Not Disturb on for the same time unless it is already on for at least as long.
 *  False when the lab is off, an hour is already running, or Do Not Disturb could not be turned on. */
export const startQuiet = (minutes = QUIET_DEFAULT_MINUTES): Promise<boolean> => startQuietUntil(Date.now() + minutes * 60_000);
export async function startQuietUntil(endsAt: number): Promise<boolean> {
  // `starting`: a second start asked for while the first is still saving Do Not Disturb would begin a second hour over the first.
  if (!labQuiet.peek() || quietRun.peek() || starting) return false;
  const now = Date.now(), minutes = Math.max(1, Math.round((endsAt - now) / 60_000));
  if (endsAt <= now) return false;
  const until = dndEnds.peek();
  const before: DndBefore = !dnd.peek() ? { kind: "off" } : until ? { kind: "timed", until } : { kind: "on" };
  const w = dndForStart(before, now, endsAt);
  if (w) {
    starting = true;
    try { await setDnd(true, w.ms); } finally { starting = false; }
    // The save failed (setDnd put the old settings back and said why): no hour without Do Not Disturb.
    if (!dnd.peek()) return false;
    // The lab was switched off while that was being saved: no hour, and Do Not Disturb goes back as it stood.
    if (!labQuiet.peek()) {
      const d = dndForEarlyEnd(before, Date.now());
      if (d) void setDnd(d.on, d.on ? d.ms : undefined);
      return false;
    }
  }
  weSetDnd = !!w;
  const pend = pendingRequests.peek().map((r) => r.id);
  seen = new Set(pend);
  dropped = 0;
  quietLog.value = [];
  quietHeldRequests.value = new Set();
  const run: QuietRun = { startedAt: now, endsAt, minutes, dndBefore: before, before: pend };
  quietRun.value = run;
  quietActive.value = true;
  quietNow.value = now;
  quietAccount.value = null;
  takenUp = true;
  setToastGate(gate);
  armEnd(endsAt);
  writeDown();
  dndAtStart = null;
  try {
    const counts = dndCounts(overviewOf(await api.proactive()).apps);
    // Only for the hour that asked: a slow answer must not become the starting count of a later hour.
    if (quietRun.peek() === run) { dndAtStart = counts; writeDown(); }
  } catch { /* an older host: the account says the counts could not be read */ }
  return true;
}

/** Quiet for longer: `ms` after the end it has. */
export async function moreQuiet(ms: number): Promise<void> {
  const run = quietRun.peek();
  if (!run) return;
  const endsAt = run.endsAt + ms, until = dndEnds.peek();
  // One turned on by hand with no end, or a later one, covers it already.
  if (until !== undefined && until < endsAt) { weSetDnd = true; await setDndUntil(endsAt); }
  const now = quietRun.peek();
  if (!now || now.startedAt !== run.startedAt) return;
  quietRun.value = { ...now, endsAt, minutes: Math.round((endsAt - now.startedAt) / 60_000) };
  armEnd(endsAt);
  writeDown();
}

/** Go on where a closed Mini left off: quiet time that still runs, or the account of one that ended meanwhile. Once. */
async function takeUp(): Promise<void> {
  if (takenUp || PREVIEW || quietRun.peek()) return;
  let kept: ReturnType<typeof keptFrom> = {};
  try { kept = keptFrom(JSON.parse(localStorage.getItem(KEPT_KEY) ?? "null")); } catch { /* nothing that reads */ }
  if (!kept.run) { takenUp = true; if (kept.account && !quietAccount.peek()) quietAccount.value = kept.account; return; }
  const cs = await api.coreSettings().catch(() => null);
  if (takenUp || quietRun.peek()) return;
  if (cs) applyProactiveSettings(cs);
  takenUp = true;
  const run = kept.run;
  dropped = kept.dropped ?? 0;
  weSetDnd = kept.ours === true;
  dndAtStart = kept.counts ?? null;
  seen = new Set([...run.before, ...(kept.log ?? []).flatMap((e) => (e.requestId ? [e.requestId] : []))]);
  quietLog.value = kept.log ?? [];
  quietHeldRequests.value = new Set((kept.log ?? []).filter((e) => e.outcome === "held" && e.requestId).map((e) => e.requestId as string));
  quietNow.value = Date.now();
  quietRun.value = run;
  quietActive.value = true;
  setToastGate(gate);
  if (run.endsAt <= Date.now()) await endQuiet("time"); else armEnd(run.endsAt);
}

/** End the running hour and open its account. Held requests are released: still pending, they show again where they did. */
export async function endQuiet(by: QuietEnd): Promise<QuietAccount | null> {
  const run = quietRun.peek();
  if (!run) return null;
  if (endTimer) { clearTimeout(endTimer); endTimer = null; }
  // One that ran out while Mini was closed ended then, not now.
  const now = by === "time" ? Math.min(Date.now(), run.endsAt) : Date.now();
  // A request held before Mini was closed has its words again from the host's own list.
  const entries = quietLog.peek().map((e) => { const r = e.requestId ? pendingRequests.peek().find((x) => x.id === e.requestId) : undefined; return r ? { ...e, text: summaryShown(r) } : e; });
  const lost = dropped;
  // Taken now, before anything is awaited below: an hour started while this one's account is still being put together keeps
  // its own log and its own starting count.
  const countsAtStart = dndAtStart;
  dndAtStart = null;
  quietLog.value = [];
  quietRun.value = null;
  quietActive.value = false;
  quietHeldRequests.value = new Set();
  setToastGate(null);
  // Ended early by you or by the lab switch: put Do Not Disturb back as it stood. Run to time, the timed one ends by itself.
  if ((by === "you" || by === "lab-off") && weSetDnd) {
    const d = dndForEarlyEnd(run.dndBefore, now);
    if (d) void setDnd(d.on, d.on ? d.ms : undefined);
  }
  weSetDnd = false;

  const requestState: Record<string, RequestState> = {};
  const ids = entries.filter((e) => e.kind === "request" && e.requestId).map((e) => e.requestId as string);
  const pendingIds = new Set(pendingRequests.peek().map((r) => r.id));
  let all: ApprovalRequest[] | null = null;
  if (ids.some((id) => !pendingIds.has(id))) all = await api.requests("all").catch(() => null);
  for (const id of ids) requestState[id] = requestStateOf(all?.find((r) => r.id === id), pendingIds.has(id));

  let dndHeld: QuietAccount["dndHeld"] = null;
  if (countsAtStart) {
    try { dndHeld = dndDiff(countsAtStart, dndCounts(overviewOf(await api.proactive()).apps)); } catch { dndHeld = null; }
  }
  const account: QuietAccount = { startedAt: run.startedAt, endedAt: now, plannedEnd: run.endsAt, endedBy: by, entries, dropped: lost, dndHeld, requestState };
  quietAccount.value = account;
  quietAccountOpen.value = true;
  writeDown();
  return account;
}

export const showQuietAccount = () => { if (quietAccount.peek()) quietAccountOpen.value = true; };

let wired = false;
let unwire: (() => void)[] = [];
/** Follow input, new requests, Do Not Disturb and the lab switch. Idempotent. */
export function wireQuiet(): void {
  if (wired) return;
  wired = true;
  const onInput = () => noteInput();
  if (typeof window !== "undefined") {
    window.addEventListener("pointerdown", onInput, true);
    window.addEventListener("keydown", onInput, true);
    unwire.push(() => { window.removeEventListener("pointerdown", onInput, true); window.removeEventListener("keydown", onInput, true); });
  }
  unwire.push(effect(() => {
    const list = pendingRequests.value;
    if (quietRun.value) sortRequests(list);
  }));
  // Do Not Disturb turned off by hand ends the hour: it is the same switch. Near the planned end it is just the time running out.
  unwire.push(effect(() => {
    const run = quietRun.value;
    if (!run || dnd.value) return;
    void endQuiet(Date.now() >= run.endsAt - 2000 ? "time" : "dnd-off");
  }));
  unwire.push(effect(() => { if (!labQuiet.value) { if (quietRun.peek()) void endQuiet("lab-off"); } else void takeUp(); }));
  // A hidden window can delay the end timer; the visible clock catches it up.
  unwire.push(visibleInterval(() => {
    quietNow.value = Date.now();
    const run = quietRun.peek();
    if (run && Date.now() >= run.endsAt) void endQuiet("time");
  }, 15_000));
}

/** Test hook: end everything without an account and forget the last one. */
export function resetQuietForTest(): void {
  for (const u of unwire) u();
  unwire = [];
  wired = false;
  if (endTimer) clearTimeout(endTimer);
  endTimer = null;
  setToastGate(null);
  quietRun.value = null;
  quietActive.value = false;
  quietHeldRequests.value = new Set();
  quietLog.value = [];
  quietAccount.value = null;
  quietAccountOpen.value = false;
  dropped = 0; lastInputAt = null; seen = new Set(); dndAtStart = null; weSetDnd = false; starting = false; takenUp = false;
  try { localStorage.removeItem(KEPT_KEY); } catch { /* none here */ }
}
