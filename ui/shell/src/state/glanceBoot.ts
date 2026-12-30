// Connects the glance relay to the main shell's state: what is published to the menu bar popover and the notch island, and which
// existing shell functions carry out what the person presses there. Only the main window runs this; it is the single owner of live
// state (islandActivities.ts), so the surfaces outside it are told what to show rather than keeping lists of their own.
import * as MINI from "@mini/types/appIds";
import { countedDown, countsDownTo, saysLeft, widgetCount } from "@mini/kit";
import { computed, effect, signal, untracked } from "@preact/signals";
import type { Context, WidgetAction, WidgetData } from "@mini/types";
import { api, explain } from "../api/client";
import { sidebarCommand } from "../frame/sidebar/commands";
import { routeEnv } from "../frame/voice/routeEnv";
import { setMicElsewhere } from "../frame/micRuntime";
import { SESSION_ITEM_ID } from "../frame/voice/hostState";
import { voiceAvailable } from "../frame/voice/start";
import { frameById, post } from "../frame/bridge";
import { audienceContext, lockedNow, presenting, setPresenting } from "./audience";
import { openLauncher, sidebarAppSet } from "./launcher";
import { AGENT_APP, BUILDER_APP } from "./builderHook";
import { glancePopoverOpen, postGlance, postGlanceResult, setGlanceDispatchHandler, setGlanceResendHandler } from "./desktopBridge";
import { ASK_ACTION, createAsker } from "./glanceAsk";
import { GLANCE_ASK_TO, type GlanceAskTo, type GlanceBot, type GlanceChat, type GlanceMade } from "./glanceChat";
import { atWork, buildGlance, glanceButton, GLANCE_TEXT_MAX, widgetKey, type GlanceAudience, type GlanceKeep, type GlanceModel, type GlanceTarget } from "./glanceModel";
import { BOTS_LIST, readBots } from "./glanceBots";
import { LEFT_CHATS_MAX, leftChatEntry, type LeftChat, recentFrom, workFrom } from "./glanceRows";
import { canUnfold, pressedAction, rowTarget, unfoldOf, type UnfoldInput } from "./glanceUnfold";
import { createTalker, type GlanceSaid, type GlanceTalk } from "./glanceTalk";
import { createGlancePublisher, createSteady, performGlanceAct, type GlanceEnv } from "./glanceWire";
import { activityNow, activityState, buildPresented, routeAct, withoutShellActivities } from "./islandActivities";
import { shownLegacy, shownState } from "./inProgress";
import { wireHandedRoutines } from "./handedRoutines";
import { broker, wireIsland } from "./islandWire";
import { hasMenubarWidget, menubarChoices, menubarPrefs, placedInMenubar, wireMenubarPrefs } from "./menubarPrefs";
import { dnd, dndEnds, dndNow, setDnd, setDndUntil } from "./proactive";
import { dndEndText } from "./proactiveModel";
import { entries } from "./sidebar";
import { stainLabOn, wireStainLab } from "./stainLab";
import { statusView, wireStatus } from "./status";
import { VOICE_ID } from "./island";
import { createMicElsewhere, type MicRequest } from "./micElsewhere";
import { keyOf } from "./sidebarModel";
import { appWords } from "./askWords";
import { sameContext } from "./contextSwitch";
import { activeContext, activeWorkspaceId, appById, islandEntries, islands, navigate, openCore, openView, pendingRequests, reviewRequestId } from "./store";
import type { OfferId } from "./trustModel";
import { pressTopbarAction } from "./topbarActions";
import { audienceFilter } from "./widgetAudience";
import { isCovered } from "./widgetsCovered";
import { openWidgetTarget, readWidget, unwatchWidgets, watchWidgets, widgetNow, widgetStates, wireWidgets } from "./widgets";
import { pressedAt, pressWidgetButton, stillAt } from "./widgetButton";
import { buttonAllowed, instanceKey, oldWords, topbarChip } from "./widgetsModel";
import { takenAreas, takenGlanceText, takenLibraryParams, widgetTakenBy } from "./widgetsTaken";

/** Opens the Customize menu bar dialog in the main window (it clears it). The popover's "Customize…" now opens Settings › Menu bar. */
export const menubarCustomizeOpen = signal(false);

/** What the host left after refusing a decision made in the popover or the island, by request id (glanceModel `refused`). */
export const glanceRefused = signal<Readonly<Record<string, readonly OfferId[]>>>({});

const WIDGET_HOLDER = "menubar";
/** The longest the answer to a widget's button waits for the widget to be read again. */
const WIDGET_REREAD_MS = 1500;
const NOTES_APP = MINI.notes;
/** The entry Voice keeps while a session is open. */
const VOICE_ENTRY = `${VOICE_ID}/voice.session`;
const FOCUS_WIDGET = { app: MINI.focus, widget: "active" };
const ASK_APP: Record<GlanceAskTo, string> = { agent: AGENT_APP, builder: BUILDER_APP, notes: NOTES_APP };

/** The conversation held in the menu bar and what its box last made. In memory only: the Agent, the Builder and Notes keep their own. */
export const glanceChat = signal<GlanceChat | null>(null);
export const glanceMade = signal<GlanceMade | null>(null);
/** The bots the box can talk to: read again each time the window opens. */
export const glanceBots = signal<readonly GlanceBot[]>([]);
/** What the menu bar window was last closed with. */
export const glanceKeep = signal<GlanceKeep | null>(null);
const leftChats = signal<readonly LeftChat[]>([]);
export const asker = createAsker({
  invoke: (r) => api.invoke(r),
  now: () => Date.now(),
  newId: () => crypto.randomUUID().replace(/-/g, ""),
  every: (ms, fn) => { const t = setInterval(fn, ms); return () => clearInterval(t); },
  appOfAction: (action) => [...appById.peek().values()].find((a) => a.manifest.actions?.some((x) => x.id === action))?.manifest.name,
  explain, chat: glanceChat, made: glanceMade,
  putAway: (c) => { leftChats.value = [{ ...c, title: c.title.slice(0, GLANCE_TEXT_MAX), workspace: activeWorkspaceId.peek() }, ...leftChats.peek().filter((x) => x.id !== c.id)].slice(0, LEFT_CHATS_MAX); },
});
/** The person talks to Mini in the menu bar window, what it is asked to record, and what was left unsent when it closed. In memory only. */
export const glanceTalk = signal<GlanceTalk | null>(null);
const talkMic = signal<MicRequest | null>(null);
const talkSaid = signal<GlanceSaid | null>(null);
const after = (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); };
const newId = () => crypto.randomUUID().replace(/-/g, "");
const micThere = createMicElsewhere({ request: talkMic, newId, after });
const talker = createTalker({
  tell(name, args) {
    const ctx = frameById(SESSION_ITEM_ID);
    if (!ctx?.ready || ctx.appId !== VOICE_ID) return false;
    post(ctx, { type: "command", name, args });
    return true;
  },
  after, newId, talk: glanceTalk, said: talkSaid,
  chat: () => glanceChat.peek(),
  ask: (text, bot) => asker.ask("agent", text, bot),
  stopRun: () => asker.stop(),
});
/** Where the box can send words now: an app that is installed, on, and has the action. */
const askTo = computed(() => GLANCE_ASK_TO.filter((to) => {
  const a = appById.value.get(ASK_APP[to]);
  return a?.enabled === true && !!a.manifest.actions?.some((x) => x.id === ASK_ACTION[to]);
}));
/** The sidebar's rows of apps that are on (already redacted for whoever is looking). */
const rows = computed(() => entries.value.filter((e) => appById.value.get(e.appId)?.enabled));

/** Those, and the chats put away in this window that have no row yet. */
const withLeft = computed(() => {
  const left = leftChats.value.filter((c) => c.workspace === activeWorkspaceId.value && !rows.value.some((e) => e.appId === AGENT_APP && e.id === c.id));
  return left.length ? [...rows.value, ...left.map(leftChatEntry)] : rows.value;
});

/** The pins of the sidebar, all of them, in its order. */
const pinnedApps = computed(() => sidebarAppSet.value.pinned.map((a) => ({ appId: a.id, name: a.manifest.name })));

const nameOf = appWords;
const manifestOf = (appId: string) => appById.value.get(appId)?.manifest;

/** The widgets (placed, and the default ones) and pinned actions installed apps still offer (menubarPrefs.ts). */
const placed = computed(() => placedInMenubar(menubarChoices.value, manifestOf));

/** The widget as the person set it (`input`): what its row and every press on it read. Each stands here once. */
const setAs = (appId: string, widget: string) => ({ app: appId, widget, input: placed.value.widgets.find((w) => w.appId === appId && w.widget === widget)?.input });
const keyAs = (appId: string, widget: string) => instanceKey(appId, widget, setAs(appId, widget).input);

/** The widget whose row is unfolded in the menu bar window. In memory only, and folded again when that window closes. */
export const glanceUnfold = signal<{ appId: string; widget: string } | null>(null);
const unfoldedNow = (appId: string, widget: string) => glancePopoverOpen.value && glanceUnfold.value?.appId === appId && glanceUnfold.value.widget === widget;
/**
 * What was unfolded when the window closed. A press that goes somewhere in Mini closes the window first (the desktop does, app.rs), so
 * by the time it arrives nothing is unfolded any more: for a moment it is still checked against what the shell would show there now.
 */
let leftOpen: { appId: string; widget: string; at: number } | null = null;
const LEFT_OPEN_MS = 3_000;
export function modelForPress(act: unknown): GlanceModel {
  const model = glanceNow.peek(), a = act as { kind?: unknown; target?: { row?: unknown } } | null, left = leftOpen;
  if (a?.kind !== "open" || !a.target?.row || model.unfolded || !left || Date.now() - left.at > LEFT_OPEN_MS) return model;
  const unfolded = untracked(() => under(left.appId, left.widget));
  return unfolded ? { ...model, unfolded } : model;
}
/** The longest a box in the menu bar waits for its action. One that takes longer goes on by itself: it was handed over. */
const WIDGET_ADD_MS = 45_000;

/** How long a row offers Undo after its button, in place of the button. */
export const WIDGET_UNDO_MS = 10_000;
/** After a row's button that names its `undo`: the row says what was done and its button is Undo. In memory only. */
export const glanceUndo = signal<{ appId: string; widget: string; text: string; button: WidgetAction } | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | undefined;
function offerUndo(next: typeof glanceUndo.value): void {
  clearTimeout(undoTimer);
  glanceUndo.value = next;
  if (next) undoTimer = setTimeout(() => { glanceUndo.value = null; }, WIDGET_UNDO_MS);
}
// It would run in the workspace in front, which is not the one the button was pressed in.
let undoAt: Context | undefined;
effect(() => {
  const now = activeContext.value;
  if (undoAt && !sameContext(undoAt, now)) untracked(() => offerUndo(null));
  undoAt = now;
});
const undoFor = (appId: string, widget: string) => { const u = glanceUndo.value; return u?.appId === appId && u.widget === widget ? u : undefined; };

/**
 * A widget's data where the person could press its buttons on the widget itself (the shared redaction function's `interactive` for the
 * sidebar: not while Mini is locked, nor where what is shown is redacted), never while Presenting, never on a widget that is off or
 * stopped. What is under its row, its button and every press ask this, so a press runs what the data says now and not what the menu
 * bar sent.
 */
function pressable(appId: string, widget: string): Pick<UnfoldInput, "data" | "privacy" | "allowed"> | undefined {
  if (lockedNow.value || audienceContext.value.presenting) return undefined;
  const st = widgetStates.value[keyAs(appId, widget)];
  if (!st?.data || st.status === "off" || widgetTakenBy({ app: appId, widget })) return undefined;
  const privacy = manifestOf(appId)?.widgets?.find((x) => x.id === widget)?.privacy;
  const seen = audienceFilter(st.data, privacy, "sidebar", keyAs(appId, widget));
  if (!seen.interactive || !seen.data) return undefined;
  const app = appById.value.get(appId);
  return { data: seen.data as unknown as WidgetData, privacy, allowed: (id) => buttonAllowed(app, id) };
}

/** The button a widget's row offers: its first one (`WidgetData.actions`), or Undo just after that; only an action its own app declares. */
function rowButton(appId: string, widget: string): WidgetAction | undefined {
  const w = pressable(appId, widget);
  const button = w && (undoFor(appId, widget)?.button ?? (Array.isArray(w.data.actions) ? w.data.actions[0] : undefined));
  return button && w.allowed(button.id) ? button : undefined;
}

/** What is under a widget's row, as it may be published. */
function under(appId: string, widget: string) {
  const w = pressable(appId, widget);
  return w && unfoldOf({ ...w, appId, widget, appName: nameOf(appId), total: widgetCount(w.data), now: Date.now() });
}

/**
 * A placed widget as one line: its title and the text of its `glance`, after the shared redaction function for the top bar surface
 * (never above a glance, whoever is looking). A widget that has not answered yet, or is off, shows its title alone.
 *
 * A widget that says it has nothing (`kind: "empty"`) is left out. One the person did not place themselves (menubarPrefs.ts
 * `MENUBAR_DEFAULT_WIDGETS`) is drawn only when it has words, and not while Presenting: nobody chose to put it on a shared screen.
 *
 * Round one hundred and eighteen: a widget stopped because the person took back an area it needs (round one hundred and nine's
 * record, widgetsTaken.ts) says so in place of the value it last showed, which would otherwise read as live. A widget the
 * redaction hides still shows nothing. The record ending (a put-back) brings the value back, read at once by widgets.ts.
 *
 * Round one hundred and thirty-six: such a row also offers Open in Library (`library`), to the app's own page there, at what it
 * can reach, the same page the sidebar card's Open in Library opens. Only the row that says it stopped offers it.
 * Round one hundred and forty-five: the row also carries the ids of the areas it stopped for, so the press lands on them there.
 *
 * A row offers one button (`rowButton`). After one that can be taken back, the row stays for its Undo even when the widget has
 * nothing left to say (the last task was finished). So does the row that is unfolded: it does not go while the person is in it.
 */
export const glanceWidgets = computed(() => placed.value.widgets.flatMap(({ input, ...w }) => {
  const chosen = hasMenubarWidget(menubarPrefs.value, { app: w.appId, widget: w.widget });
  if (!chosen && audienceContext.value.presenting) return [];
  const key = instanceKey(w.appId, w.widget, input), st = widgetStates.value[key];
  // Covered (state/widgetsCovered.ts): the rows the person chose stay, with their names alone.
  if (isCovered(key)) return chosen ? [{ ...w, text: "" }] : [];
  const def = manifestOf(w.appId)?.widgets?.find((x) => x.id === w.widget);
  const chip = st && st.status !== "off" && st.data ? topbarChip(audienceFilter(countedDown(st.data, Date.now()), def?.privacy, "topbar", key), w.title) : null;
  const taken = st?.status === "off" ? undefined : widgetTakenBy({ app: w.appId, widget: w.widget });
  if (taken && (chip || !st?.data)) return { ...w, text: takenGlanceText(taken, nameOf(w.appId), GLANCE_TEXT_MAX), library: true as const, areas: takenAreas(taken) };
  const button = glanceButton(rowButton(w.appId, w.widget));
  const undo = button && undoFor(w.appId, w.widget);
  if (undo) return { ...w, text: undo.text, button };
  if (!(chip && unfoldedNow(w.appId, w.widget)) && (chip ? st?.data?.kind === "empty" || (!chosen && !chip.text) : !chosen)) return [];
  const endsAt = saysLeft(chip?.text) ? countsDownTo(st?.data) : null;
  // Words that are not of now say how old they are.
  const old = chip?.text ? oldWords(st, widgetNow.value) : "";
  return { ...w, text: `${chip?.text ?? ""}${old && ` · ${old}`}`, ...(endsAt === null ? {} : { endsAt }), ...(button ? { button } : {}) };
}));

export const glanceAudience = computed<GlanceAudience>(() => (lockedNow.value ? "locked" : audienceContext.value.presenting ? "presenting" : dnd.value ? "dnd" : "open"));

/** What is going on in the apps the person did not hide from the menu bar. */
const activitiesNow = computed(() => {
  const hidden = menubarPrefs.value.hideActivities;
  // A pending request is already listed under "Needs you"; the old-style island entry for it would say the same thing twice.
  return buildPresented(withoutShellActivities(shownState.value), shownLegacy.value, nameOf, activityNow.value, audienceContext.value)
    // A talk in this window is on the window itself: its entry would say it twice.
    .filter((a) => !(glanceTalk.value && a.key === VOICE_ENTRY))
    .filter((a) => !a.legacy?.requestId && a.legacy?.state !== "needs" && !hidden.includes(a.appId));
});
const work = computed(() => workFrom(rows.value, nameOf));
/** The chat that is on screen in the window. The asker's place is no signal: it is read again each time the conversation changes. */
const heldChat = computed(() => { void glanceChat.value; return asker.chatPlace()?.conversationId; });
/** Read again as the window opens, so a session that began or ended meanwhile is where it belongs. The words then follow its own clock. */
const recent = computed(() => { void glancePopoverOpen.value; return recentFrom(withLeft.value, nameOf, heldChat.value, Date.now()); });
/** Something has been at work for a moment (`createSteady`): what the icon in the menu bar says. */
const busy = signal(false);

/** The rows that open in place. The open one stays open when a press left nothing under it. */
const unfolds = computed(() => glanceWidgets.value.filter((w) => {
  const u = under(w.appId, w.widget);
  return !!u && (canUnfold(u) || unfoldedNow(w.appId, w.widget));
}).map(widgetKey));

export const glanceNow = computed(() => {
  const prefs = menubarPrefs.value;
  const open = glanceUnfold.value;
  const status = statusView.value.shown.filter((s) => !prefs.hideStatus.includes(s.appId))
    .map((s) => ({ appId: s.appId, icon: s.icon, text: s.text, tint: s.tint, progress: s.progress }));
  return buildGlance({
    audience: glanceAudience.value, requests: pendingRequests.value, activities: activitiesNow.value, status,
    widgets: glanceWidgets.value, unfolds: unfolds.value, unfolded: open && unfoldedNow(open.appId, open.widget) ? under(open.appId, open.widget) : null, actions: placed.value.actions, nameOf, refused: glanceRefused.value, stainLab: stainLabOn.value,
    work: work.value, recent: recent.value, ask: askTo.value, voice: voiceAvailable(), apps: pinnedApps.value, bots: glanceBots.value,
    chat: glanceChat.value, made: glanceMade.value, talk: glanceTalk.value, mic: talkMic.value, said: talkSaid.value,
    busy: busy.value,
    keep: glanceKeep.value ?? undefined,
    switches: { dnd: dnd.value, presenting: presenting.value, ...(dnd.value && dndEnds.value !== undefined ? { dndEnds: dndEndText(dndEnds.value, dndNow.value) } : {}) },
  });
});

const rowOf = (key: string) => rows.peek().find((e) => keyOf(e) === key);

function open(target: GlanceTarget) {
  // The desktop has already brought the main window forward; this only goes to the right place in it.
  if (target === "mini") return;
  if (target === "chat") {
    const at = asker.chatPlace();
    if (at) openView({ appId: AGENT_APP, params: at });
    return;
  }
  if (target === "made") {
    const at = asker.madePlace();
    if (at) openView({ appId: ASK_APP[at.to], params: at.to === "builder" ? { project: at.id } : { noteId: at.id } });
    return;
  }
  if (typeof target === "object" && ("work" in target || "recent" in target)) {
    const key = "work" in target ? target.work : target.recent;
    const row = rowOf(key);
    // A run is shown in its chat.
    const chat = row?.kind === "run" && row.parentId ? rows.peek().find((e) => e.appId === row.appId && e.id === row.parentId) : row;
    if (chat) void sidebarCommand(chat, "activate");
    return;
  }
  if (target === "fix") {
    const fix = glanceTalk.peek()?.error?.fix;
    if (fix === "voice") openView({ appId: VOICE_ID });
    else if (fix === "models") navigate("settings/models");
    else if (fix === "library") openCore("library", `app/${VOICE_ID}`, {});
    return;
  }
  if (target === "requests") routeEnv.openRequests();
  else if (target === "apps") openLauncher();
  else if (target === "progress") navigate("progress");
  else if (target === "customize") navigate("settings/menubar"); // Settings › Menu bar holds what the dialog held (VOI-13)
  else if ("request" in target) reviewRequestId.value = target.request;
  else if ("library" in target) openCore("library", `app/${target.library}`, takenLibraryParams(target.library, target.areas)); // rounds 136, 145
  else if ("row" in target) {
    const w = pressable(target.appId, target.widget), to = w && rowTarget(w, target.row);
    if (!to) throw new Error("No longer available");
    openWidgetTarget(to);
  }
  else routeEnv.openApp(target.appId);
}

/** Run a widget's button for the menu bar, offer its Undo on the row, and read the widget again. Rejects with words to read. */
async function runHere(appId: string, widget: string, button: WidgetAction): Promise<void> {
  const at = pressedAt(appId);
  const r = await pressWidgetButton(appId, button).catch((e: unknown) => { throw new Error(explain(e)); });
  if (r.status === "refused") throw new Error(r.why);
  // One that needs a yes is now listed under Needs you, above the row.
  if (r.status === "pending") return;
  offerUndo(r.undo && stillAt(at) ? { appId, widget, text: button.done?.slice(0, GLANCE_TEXT_MAX) || "Done", button: { ...r.undo, label: "Undo" } } : null);
  // The answer waits for what the press changed, but not for long: a slow widget is no reason to say the press failed.
  await Promise.race([readWidget(untracked(() => setAs(appId, widget)), true), new Promise((done) => setTimeout(done, WIDGET_REREAD_MS))]);
}

export const glanceEnv: GlanceEnv = {
  // Only Allow once or Don't allow, sent via the surface the person pressed it on (TRUST-SPEC 5.11, safety rule 7).
  async decide(id, decision, via) { await api.decide(id, decision === "allow" ? "allow_once" : "deny", undefined, undefined, undefined, via); },
  refused(id, keep) {
    // Kept only for requests still waiting, so the map never outgrows the list.
    const waiting = new Set(pendingRequests.peek().map((r) => r.id));
    glanceRefused.value = { ...Object.fromEntries(Object.entries(glanceRefused.peek()).filter(([k]) => waiting.has(k))), [id]: keep };
  },
  routeActivity: (key, action) => routeAct(routeEnv, "action", key, action, activityState.value, islandEntries.value, audienceContext.peek()) === "ok" ? "ok" : "ignored",
  async invokeAction(appId, id) {
    const a = appById.value.get(appId)?.manifest.topbar?.actions?.find((x) => x.id === id);
    if (!a) throw new Error("No longer available");
    await pressTopbarAction(appId, a);
  },
  async pressWidget(appId, widget, shown) {
    const first = shown.row === undefined ? rowButton(appId, widget) : undefined, now = glanceButton(first), here = pressable(appId, widget);
    const button = first && now?.id === shown.id && now.label === shown.label ? first : here && pressedAction(here, shown);
    if (!button) throw new Error("No longer available");
    await runHere(appId, widget, button);
  },
  unfold(appId, widget, on) {
    if (on) glanceUnfold.value = { appId, widget };
    else if (glanceUnfold.peek()?.appId === appId && glanceUnfold.peek()?.widget === widget) glanceUnfold.value = null;
  },
  async addToWidget(appId, widget, id, text, read = {}) {
    const add = pressable(appId, widget)?.data.add;
    if (!add || under(appId, widget)?.add?.id !== id) throw new Error("No longer available");
    const parts = (["day", "when", "minutes"] as const).filter((k) => read[k] !== undefined);
    if (parts.some((k) => !add[k])) throw new Error("No longer available");
    const run = runHere(appId, widget, { id, label: add.label, input: { ...add.input, [add.field]: text, ...Object.fromEntries(parts.map((k) => [add[k], read[k]])) }, done: add.done });
    await Promise.race([run, new Promise((done) => setTimeout(done, WIDGET_ADD_MS))]);
  },
  open,
  ask(to, text, bot, files) {
    const who = bot === undefined ? undefined : glanceBots.peek().find((b) => b.id === bot) ?? glanceChat.peek()?.with;
    asker.ask(to, text, who, files);
  },
  chat: (op) => (op === "stop" ? asker.stop() : asker.clearChat()),
  steer: (text) => asker.steer(text),
  clearMade: () => asker.clearMade(),
  async talk(act) {
    switch (act.op) {
      case "start":
        if (!talker.start(act.bot === undefined ? undefined : glanceBots.peek().find((b) => b.id === act.bot) ?? glanceChat.peek()?.with)) throw new Error("Voice is not ready yet. Try again in a moment.");
        break;
      case "tap": talker.tap(); break;
      case "retry": talker.retry(); break;
      case "end": talker.end(); break;
      case "took": talker.took(act.id); break;
    }
  },
  mic: (id, said) => micThere.receive(id, said),
  async resume(key) {
    const row = withLeft.peek().find((e) => keyOf(e) === key);
    if (!row) throw new Error("No longer available");
    await asker.resume(row.id);
  },
  setSwitch: (name, on, until) => { if (name === "presenting") setPresenting(on); else if (on && until) void setDndUntil(until); else void setDnd(on); },
  keep: (k) => { glanceKeep.value = k; },
  async stopWork(key) {
    const row = rowOf(key);
    if (!row) return false;
    await sidebarCommand(row, "action", { action: "stop" });
    return true;
  },
};

let wired = false;
/** Idempotent. Main window only. */
export function wireGlance(): void {
  if (wired) return;
  wired = true;
  wireStainLab();
  wireStatus();
  wireIsland();
  wireHandedRoutines(); // What a teammate hands over starts the routines that wait for it
  wireWidgets();
  wireMenubarPrefs();
  // Placed widgets refresh only while the popover is on screen and Mini is unlocked, like a hidden or locked top bar.
  // They are read afresh on opening: the host's last answer can be five minutes old (`refreshSec`), and a task just ticked off or an
  // event just added would be missing from the one look the person takes.
  const shownHere = computed(() => (glancePopoverOpen.value && !lockedNow.value ? placed.value.widgets.map((w) => ({ app: w.appId, widget: w.widget, input: w.input })) : []));
  effect(() => {
    const list = shownHere.value;
    if (list.length) void watchWidgets(WIDGET_HOLDER, list).then(() => Promise.all(list.map((w) => readWidget(w, true))));
    else void unwatchWidgets(WIDGET_HOLDER);
  });
  effect(() => {
    if (!glancePopoverOpen.value || lockedNow.value || !appById.value.get(AGENT_APP)?.manifest.actions?.some((a) => a.id === BOTS_LIST)) return;
    void readBots((r) => api.invoke(r)).then((bots) => { glanceBots.value = bots; });
  });
  // The focus timer also when Focus says it started, paused or ended while the window is up.
  const focusSaid = computed(() => islands.value[FOCUS_WIDGET.app]);
  effect(() => {
    void focusSaid.value;
    if (shownHere.peek().some((w) => w.app === FOCUS_WIDGET.app && w.widget === FOCUS_WIDGET.widget)) untracked(() => { void readWidget(setAs(FOCUS_WIDGET.app, FOCUS_WIDGET.widget), true); });
  });
  // What was asked here is not kept while Mini is locked: the menu bar opens on nothing after an unlock.
  effect(() => { if (lockedNow.value) { talker.forget(); asker.forget(); leftChats.value = []; glanceKeep.value = null; offerUndo(null); } });
  // What was unfolded goes with the window, a lock or a shared screen.
  effect(() => {
    if (glancePopoverOpen.value && !lockedNow.value && !audienceContext.value.presenting) return;
    const was = glanceUnfold.peek();
    if (was) leftOpen = { ...was, at: Date.now() };
    glanceUnfold.value = null;
  });
  const steady = createSteady((on) => { busy.value = on; });
  effect(() => { steady(atWork({ activities: activitiesNow.value, work: work.value, chat: glanceChat.value })); });
  // The Agent lists it now, with the name it gave it: from here on its row decides, also when the chat is deleted.
  effect(() => {
    const there = new Set(rows.value.flatMap((e) => (e.kind === "chat" && e.appId === AGENT_APP ? [e.id] : [])));
    const left = leftChats.value;
    if (left.some((c) => there.has(c.id))) leftChats.value = left.filter((c) => !there.has(c.id));
  });
  // A talk: Voice says how far it is, the window's chat says when the answer is in, and both the window closing and a shared screen end it.
  setMicElsewhere({ on: () => glanceTalk.peek() !== null && glancePopoverOpen.peek(), open: (device) => micThere.open(device) });
  const before = broker.onState;
  broker.onState = (link, appId, data) => { before(link, appId, data); if (link === "voice.session" && appId === VOICE_ID) talker.follow(data); };
  effect(() => { const c = glanceChat.value; untracked(() => talker.chatMoved(c)); });
  effect(() => { if (!glancePopoverOpen.value) untracked(() => talker.leave()); });
  effect(() => { if (!glanceTalk.value) untracked(() => micThere.close()); });
  effect(() => { if (audienceContext.value.presenting) untracked(() => talker.end()); });
  const publisher = createGlancePublisher(postGlance);
  let turn: unknown = null;
  effect(() => {
    const model = glanceNow.value, now = `${JSON.stringify(model.talk ?? null)}${model.said?.id ?? ""}`;
    publisher.offer(model, now !== turn);
    turn = now;
  });
  setGlanceResendHandler(() => publisher.resend());
  setGlanceDispatchHandler((msg) => {
    void performGlanceAct(modelForPress(msg.act), msg.act, glanceEnv, msg.from).then((r) => {
      // Twenty levels a second need no answer.
      if ((msg.act as { kind?: unknown } | null)?.kind === "mic") return;
      publisher.flush();
      postGlanceResult(msg.from, msg.id, r.ok, r.message);
    });
  });
}

export { glancePopoverOpen };
