// "Right now" in the top bar, the half with the shell in it (nowModel.ts has the rules): what is read, what the person chose, and what
// a press does. Everything shown is state the shell holds already, but for the day's next things: those are asked of Schedule, Platform
// tools and Recipes through their own read-only actions, once after Mini opens, when one of them says it changed, when another
// workspace comes to the front and as the panel opens. Nothing is asked, kept or drawn while Mini is locked.
import * as MINI from "@mini/types/appIds";
import { batch, computed, effect, signal, untracked } from "@preact/signals";
import type { ActionInfo, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { appCommand } from "../frame/appCommand";
import { sidebarCommand } from "../frame/sidebar/commands";
import { routeEnv } from "../frame/voice/routeEnv";
import { denyRequest, dismissFinished, finishedRuns, openAgent } from "./agentAttention";
import { runEnding } from "./agentAttentionLogic";
import { appWords, askSentence, askerOf } from "./askWords";
import { audienceContext, lockedNow } from "./audience";
import type { Thing } from "./dayGlance";
import { DATES_DAY, REMINDERS_LIST, askGlance } from "./dayGlanceAsk";
import { EVENTS_LIST, ROUTINES_LIST } from "./crossSources";
import { glanceRequest, shields } from "./glanceSafe";
import { glanceAudience } from "./glanceSafeStore";
import { activityNow, activityState, routeAct } from "./islandActivities";
import { nameOf, presented } from "./islandPresented";
import {
  GROUP_INFO, NOW_DEFAULT, barItems, comingUp, countsOf, endedFrom, endedKept, hideApp, isDefault, keepInBar, moveGroup, nowSections, readPrefs, showGroup, withEnded,
  type NowEnded, type NowGroup, type NowItem, type NowPrefs,
} from "./nowModel";
import { PREVIEW } from "./packPreview";
import { AGENT_APP, runsFrom, type TailRun } from "./pointerTail";
import { STEER_ACTION, STEER_MAX, islandTailed } from "./pointerTailStore";
import { addDays, startOfDay } from "./quickAdd";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { statusView, wireStatus } from "./status";
import { activeContext, appById, eventTaps, failToast, islandEntries, navigate, openView, pendingRequests, readSetting, reviewRequestId, toast } from "./store";
import { buttonAllowed } from "./widgetsModel";
import { visibleInterval } from "./visibleInterval";

// ---------------------------------------------------------------- what the person chose

const KEY = "mini.now.v1";
const kept = (raw: string | null): NowPrefs => { try { return readPrefs(raw ? JSON.parse(raw) : null); } catch { return readPrefs(null); } };
const stored = (): NowPrefs => { try { return kept(localStorage.getItem(KEY)); } catch { return readPrefs(null); } };
/** The host keeps it (`topbar.now`), so every window and every device on this Mini shows the same bar and a backup has it; a copy here is for
 *  the first draw. What is kept in the bar for as long as it runs (`pins`) stays on this device. */
export const nowPrefs = signal<NowPrefs>(stored());
const SETTING = "topbar.now";
const shared = ({ pins: _, ...rest }: NowPrefs): Omit<NowPrefs, "pins"> => rest;
/** Saves on their way: what the host says meanwhile is older than what is on screen. */
let saving = 0;
function keep(next: NowPrefs): void {
  nowPrefs.value = next;
  if (PREVIEW) return;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode: until this window closes */ }
}
function send(p: NowPrefs): void {
  if (PREVIEW) return;
  saving++;
  void api.saveCoreSettings({ [SETTING]: shared(p) }).catch((e) => console.warn("[mini] could not save topbar.now", e)).finally(() => { saving--; });
}
function save(next: NowPrefs): void {
  const before = JSON.stringify(shared(nowPrefs.peek()));
  keep(next);
  if (JSON.stringify(shared(next)) !== before) send(next);
}
/** Take what the host has. A choice made before the host kept any goes to it once. */
async function pullPrefs(): Promise<void> {
  try {
    const raw = readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, SETTING, null);
    if (saving > 0) return;
    const here = nowPrefs.peek();
    if (raw === null || typeof raw !== "object") { if (!isDefault(here)) send(here); return; }
    const next = { ...readPrefs(raw), pins: here.pins };
    if (JSON.stringify(next) !== JSON.stringify(here)) keep(next);
  } catch { /* offline: what this device has stays */ }
}
export const setNow = (patch: Partial<Pick<NowPrefs, "most" | "icons" | "soon">>): void => save({ ...nowPrefs.peek(), ...patch });
export const setGroupShown = (g: NowGroup, on: boolean): void => save(showGroup(nowPrefs.peek(), g, on));
export const setGroupPlace = (g: NowGroup, to: number): void => save(moveGroup(nowPrefs.peek(), g, to));
export const setAppHidden = (appId: string, on: boolean): void => save(hideApp(nowPrefs.peek(), appId, on));
export const setKept = (key: string, on: boolean): void => save(keepInBar(nowPrefs.peek(), key, on));
export const resetNow = (): void => save({ ...NOW_DEFAULT, pins: nowPrefs.peek().pins });

/** What the bar shows, in a line for Settings. */
export const barSummary = (): string => {
  const p = nowPrefs.value, on = p.order.filter((g) => !p.off.includes(g)).map((g) => GROUP_INFO[g].label);
  return on.length ? `${on.slice(0, 3).join(", ")}${on.length > 3 ? ` and ${on.length - 3} more` : ""}. Up to ${p.most} at once.` : "Only the button that opens everything.";
};

// ---------------------------------------------------------------- what is there

/** The next things on the person's day, of the workspace in front. */
const coming = signal<readonly Thing[]>([]);
const ENDED_KEY = "mini.now.ended.v1";
const readEnded = (): NowEnded[] => { try { return endedFrom(JSON.parse(localStorage.getItem(ENDED_KEY) ?? "null"), Date.now()); } catch { return []; } };
/** What ended in the last hours, on this device: it is there again after Mini was closed. */
const ended = signal<readonly NowEnded[]>(readEnded());
function putEnded(next: readonly NowEnded[]): void {
  const text = JSON.stringify(next.map(endedKept)), before = JSON.stringify(ended.peek().map(endedKept));
  ended.value = next;
  if (PREVIEW || text === before) return;
  try { if (next.length) localStorage.setItem(ENDED_KEY, text); else localStorage.removeItem(ENDED_KEY); } catch { /* private mode: until this window closes */ }
}
/** Moves often enough for "in 8 min"; whatever counts by the second moves with `activityNow`. */
const minute = signal(Date.now());
const clock = computed(() => Math.max(minute.value, activityNow.value));

const covered = computed(() => shields(glanceAudience.value) || !!audienceContext.value.presenting);
const runs = computed(() => runsFrom(entries.value.filter((e) => appById.value.get(e.appId)?.enabled)));

export const nowList = computed(() => {
  if (lockedNow.value) return [];
  const who = glanceAudience.value;
  return nowSections({
    activities: presented(), runs: runs.value, coming: coming.value, covered: covered.value, now: clock.value, nameOf,
    status: [...statusView.value.shown, ...statusView.value.more],
    requests: pendingRequests.value.map((request) => {
      const by = askerOf(request) ?? (request.appId ? nameOf(request.appId) : "Mini");
      const seen = glanceRequest({ summary: askSentence(request), actor: by, kindLabel: request.kind }, who);
      return { request, text: seen.text, who: by, answer: !!seen.inPlace && request.kind !== "question" };
    }),
  });
});
export const nowCounts = computed(() => countsOf(nowList.value));
export const nowEnded = computed(() => (lockedNow.value ? [] : withEnded(ended.value, [], clock.value).map((e) => (covered.value ? { ...e, title: e.appName } : e))));

/** What the island in the middle of the bar says already: the first of its list. */
const onIsland = computed((): string | undefined => {
  if (islandTailed.value) return undefined;
  const top = presented()[0];
  if (!top) return undefined;
  if (top.legacy?.requestId) return `request:${top.legacy.requestId}`;
  // The Agent's one line, while a single run is what it speaks of.
  const own = runs.value.filter((r) => r.appId === top.appId);
  return own.length === 1 && (top.kind === "agent" || top.appId === AGENT_APP) ? `run:${top.appId}/${own[0]?.runId}` : top.key;
});
/** What the bar shows. `taken`: how many of its places something more pressing has. */
export const nowBar = (taken: number): NowItem[] => barItems(nowList.value, nowPrefs.value, clock.value, { island: onIsland.value, taken });

/** How much else runs or waits that neither the bar nor the island says. */
export const nowMore = (shown: readonly NowItem[]): number =>
  nowList.value.reduce((n, s) => n + (s.group === "next" ? 0 : s.items.filter((x) => !x.stale && x.key !== onIsland.value && !shown.some((y) => y.key === x.key)).length), 0);

/** Whether anything is worth the button: something runs, waits, comes up, has a status or has just ended. */
export const nowQuiet = computed(() => nowList.value.length === 0 && nowEnded.value.length === 0);

// ---------------------------------------------------------------- the panel

/** What is left of quiet time, short: "42 min", "1 h 20 min". */
export function quietLeft(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / 60_000)), h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} h${r ? ` ${r} min` : ""}` : `${m} min`;
}
/** `at`: the entry to land on. `choose`: opens on what the bar shows. `quiet`: on quiet time. */
export const nowOpen = signal<{ at?: string; choose?: boolean; quiet?: boolean } | null>(null);
export function openNow(how: { at?: string; choose?: boolean; quiet?: boolean } = {}): void {
  if (lockedNow.peek()) return;
  minute.value = Date.now();
  nowOpen.value = how;
  void readComing(true);
}
export const closeNow = (): void => { nowOpen.value = null; };

// ---------------------------------------------------------------- the day's next things

const SOURCES: readonly string[] = [EVENTS_LIST, DATES_DAY, REMINDERS_LIST, ROUTINES_LIST];
const TELLS: ReadonlySet<string> = new Set([MINI.schedule, MINI.platform, MINI.recipes]);
const FIRST_MS = 4_000, SETTLE_MS = 1_200, AGAIN_MS = 15 * 60_000, FRESH_MS = 20_000;
/** Something was done in an app that has the day's things, by whoever: an action that is more than a look. What an app does by the clock is none. */
export function tellsOfDay(ev: MiniEvent): boolean {
  const e = ev as { type?: unknown; appId?: unknown; activity?: { kind?: unknown; action?: unknown; appId?: unknown; detail?: { sideEffect?: unknown } } }, a = e.activity;
  if (e.type === "widget.changed") return TELLS.has(String(e.appId));
  return e.type === "activity.appended" && a?.kind === "action.invoke" && TELLS.has(String(a.appId)) && typeof a.detail?.sideEffect === "string" && a.detail.sideEffect !== "none" && !/\.(?:tick|sync|check|poll)\./.test(String(a.action));
}
let asking = 0, readAt = 0, reading = false, again = false;

async function readComing(opened = false): Promise<void> {
  if (PREVIEW || lockedNow.peek() || (opened && Date.now() - readAt < FRESH_MS)) return;
  if (reading) { again = true; return; }
  reading = true;
  const at = ++asking, context = activeContext.peek(), now = Date.now(), today = startOfDay(now);
  try {
    const actions = (await api.actions()).filter((a: ActionInfo) => SOURCES.includes(a.id));
    const got = actions.length ? await askGlance({ ask: "day", from: today, to: addDays(today, 1) }, actions, (r) => api.invoke(r), context, now) : null;
    // Locked, or in another workspace, while the apps answered.
    if (at !== asking || lockedNow.peek()) return;
    // An app that kept silent this time may still have the things it named before.
    const silent = new Set(got?.missing ?? []);
    const list = [...(got?.known.things ?? []), ...coming.peek().filter((t) => silent.has(t.kind))];
    batch(() => { coming.value = comingUp(list, new Set(), now); minute.value = now; });
    readAt = now;
  } catch { /* what was read stays; the next look tries again */ } finally {
    reading = false;
    if (again) { again = false; void readComing(); }
  }
}

// ---------------------------------------------------------------- what a press does

const closes = <A extends unknown[]>(run: (...a: A) => void) => (...a: A): void => { closeNow(); run(...a); };
const rowOf = (r: TailRun): SbEntry => entries.peek().find((e) => e.appId === r.appId && e.id === r.entry.id) ?? r.entry;

function openThing(t: Thing): void {
  if (t.kind === "reminder") { navigate("reminders"); return; }
  openView({ appId: t.appId, params: t.date?.params ?? t.hit?.params });
}

/** Open the thing itself: the chat of a run, the event in Schedule, the app an entry belongs to. */
export const openItem = closes((x: NowItem): void => {
  const f = x.from;
  if (f.of === "activity") routeAct(routeEnv, "open", f.key, undefined, activityState.peek(), islandEntries.peek(), audienceContext.peek());
  else if (f.of === "request") reviewRequestId.value = f.request.id;
  else if (f.of === "thing") openThing(f.thing);
  else if (f.of === "status") void appCommand(f.status.appId, "status.click", {});
  else {
    const row = rowOf(f.run), chat = row.parentId ? entries.peek().find((e) => e.appId === row.appId && e.id === row.parentId) : undefined;
    if (chat) void sidebarCommand(chat, "activate"); else openAgent(f.run.appId);
  }
});

/** A button of an entry. The panel stays, unless the app has to be opened to hear of it. */
export function pressItem(x: NowItem, button: string): void {
  const f = x.from;
  if (f.of === "activity") {
    const a = activityState.peek().items[f.key], b = a?.actions?.find((y) => y.id === button);
    if (!x.own && !(b?.action && buttonAllowed(appById.peek().get(x.appId), b.action))) closeNow();
    routeAct(routeEnv, "action", f.key, button, activityState.peek(), islandEntries.peek(), audienceContext.peek());
  } else if (f.of === "run") { if (button === "stop") void sidebarCommand(rowOf(f.run), "action", { action: "stop" }).catch(failToast); }
  else if (f.of === "status") { closeNow(); void appCommand(f.status.appId, "status.menu", { id: button }); }
}
/** Only an activity can be put away: it goes on, and says so again when its app starts it anew. */
export const canPutAway = (x: NowItem): boolean => x.from.of === "activity" && !(x.group === "needs");
export const putAway = (x: NowItem): void => { if (x.from.of === "activity") routeAct(routeEnv, "dismiss", x.from.key, undefined, activityState.peek(), islandEntries.peek()); };

export const turnDown = (x: NowItem): Promise<boolean> => (x.from.of === "request" ? denyRequest(x.from.request.id) : Promise.resolve(false));

/** Only the Agent's own runs take words while they work. */
export const canTell = (x: NowItem): boolean => x.from.of === "run" && x.from.run.appId === AGENT_APP && !x.waits && !!appById.value.get(AGENT_APP)?.manifest.actions?.some((a) => a.id === STEER_ACTION);
let told = 0;
/** One line to a run at work; it takes it at its next step. True once it was handed over. */
export async function tellRun(x: NowItem, words: string): Promise<boolean> {
  const text = words.replace(/\s+/g, " ").trim().slice(0, STEER_MAX);
  if (x.from.of !== "run" || !text) return false;
  try {
    const r = await api.invoke({ action: STEER_ACTION, input: { task: x.from.run.runId, text, id: `now-${Date.now().toString(36)}-${++told}` } });
    if (r.status === "pending") toast("This needs your approval. Open Requests to decide.", { icon: "warn" });
    else if (r.status === "denied") toast(r.error.message || "That was not allowed.", { icon: "warn" });
    else if (r.status !== "ok") toast("That run could not be told.", { icon: "warn" });
    else if ((r.output as { steered?: unknown } | null)?.steered === false) toast("That run has already ended, so nothing was sent.", { icon: "warn" });
    else return true;
  } catch (e) { failToast(e); }
  return false;
}

/** Join the call of an event, by the rule and the words the command bar has for it. */
export const joinItem = closes((x: NowItem): void => {
  const hit = x.from.of === "thing" ? x.from.thing.hit : undefined;
  if (!hit) return;
  void (async () => {
    try {
      const [{ hitVerbs }, { runHit }, actions] = await Promise.all([import("../frame/palette/hitActions"), import("../frame/palette/hitRun"), api.actions()]);
      const verb = hitVerbs(hit, { actions, installed: (id) => appById.peek().has(id), now: Date.now() }).find((v) => v.id === "join");
      if (verb) await runHit(hit, verb.does, actions, true); else toast("There is no call to join now.", { icon: "info" });
    } catch (e) { failToast(e); }
  })();
});

export const openEnded = closes((e: NowEnded): void => { forgetEnded(e.key); if (e.agent) openAgent(e.appId); else if (e.appId.startsWith("core")) navigate("reminders"); else routeEnv.openApp(e.appId); });
export function forgetEnded(key?: string): void {
  const gone = ended.peek().filter((e) => key === undefined || e.key === key);
  putEnded(ended.peek().filter((e) => !gone.includes(e)));
  for (const e of gone) if (e.agent) dismissFinished(e.appId);
}

// ---------------------------------------------------------------- wiring

let wired = false;
/** Idempotent. Called where the bar is drawn. */
export function wireNow(): void {
  if (wired) return;
  wired = true;
  wireStatus();
  if (typeof window !== "undefined") window.addEventListener("storage", (e) => {
    if (e.key === KEY) nowPrefs.value = kept(e.newValue);
    // Cleared or added to in another window. This one keeps the names it knows itself.
    if (e.key === ENDED_KEY) { const mine = ended.peek(); ended.value = readEnded().map((x) => mine.find((y) => y.key === x.key && y.at === x.at) ?? x); }
  });
  void pullPrefs();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => k === SETTING)) void pullPrefs();
  });
  // What ends keeps a line here for some hours: the island lets go of it after a few seconds.
  const seen = new Set<string>();
  effect(() => {
    const add: NowEnded[] = Object.values(activityState.value.items).flatMap((a) => {
      if (!a.endedAt || a.source === "legacy" || a.proactive || seen.has(`${a.key} ${a.endedAt}`)) return [];
      seen.add(`${a.key} ${a.endedAt}`);
      const how = a.tint === "danger" ? "failed" as const : "done" as const;
      return [{ key: a.key, appId: a.appId, appName: untracked(() => nameOf(a.appId)), title: a.title, icon: a.icon ?? "check", how, at: a.endedAt }];
    });
    if (add.length) untracked(() => putEnded(withEnded(ended.peek(), add, Date.now())));
  });
  let known: ReadonlySet<string> = new Set();
  effect(() => {
    const now = finishedRuns.value;
    untracked(() => {
      const add = now.map((r): NowEnded => { const { name, how } = runEnding(r.text); return { key: `run:${r.appId}`, appId: r.appId, appName: appWords(r.appId), title: name || appWords(r.appId), icon: "agent", how, at: r.at, agent: true }; });
      // Seen in the inbox, or opened: it is gone here too. One from before Mini was closed was never in that list, and stays.
      const rest = ended.peek().filter((e) => !e.agent || !known.has(e.key));
      known = new Set(add.map((e) => e.key));
      putEnded(withEnded(rest, add, Date.now()));
    });
  });
  let soon: ReturnType<typeof setTimeout> | undefined;
  const look = (ms: number) => { clearTimeout(soon); soon = setTimeout(() => void readComing(), ms); };
  eventTaps.add((ev: MiniEvent) => { if (tellsOfDay(ev)) look(SETTLE_MS); });
  let first = true;
  effect(() => {
    const locked = lockedNow.value;
    void activeContext.value?.workspace; void activeContext.value?.project;
    untracked(() => { asking++; readAt = 0; coming.value = []; if (locked) { nowOpen.value = null; return; } look(first ? FIRST_MS : SETTLE_MS); first = false; });
  });
  // The words of what comes up move with the clock, and only while there is any.
  effect(() => (coming.value.length ? visibleInterval(() => { minute.value = Date.now(); }, 15_000) : undefined));
  visibleInterval(() => void readComing(), AGAIN_MS);
}

/** Tests only. */
export function setNowForTests(o: { coming?: readonly Thing[]; ended?: readonly NowEnded[]; now?: number }): void {
  batch(() => { if (o.coming) coming.value = o.coming; if (o.ended) ended.value = o.ended; if (o.now) minute.value = o.now; });
}
