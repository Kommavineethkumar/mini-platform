// The Dashboard's state, held in signals so that a refresh redraws one widget and nothing else:
// the document (layout), edit mode, the widget declarations, and one state signal per widget instance.
import { batch, computed, effect, signal, untracked, type Signal } from "@preact/signals";
import { doneWithNext } from "@mini/kit";
import type { Context } from "@mini/types";
import { appNameFromId } from "@mini/types/appNames";
import { DashError, asDashError, whyNotRead, withoutTail, type ActivityRow, type HostApi, type PressOptions, type RequestsResult } from "./client";
import { ACTIVITY_CAP, INVOKE_CAP, heard, libraryTarget, pressRefused, refusedAccess, stoppedPart, takenIn, takenLine, tileNeeds, type AccessWord, type FollowedCap, type Taken, type TakenRecord } from "./core/accessTaken";
import { applyMap } from "./core/mapping";
import { normalizeWidgetData, emptyData, nothingChanged, undoAnswer } from "./core/data";
import { DOC_KEY, MAX_ITEMS, addInstance, appKey, defaultDoc, dropUnusedCustoms, newCustom, oddTiles, placeFromCatalog, reconcilePristine, removeInstance, sanitizeDoc, setInput, setOrder, setSize, setTileStyle, uid, upsertCustom, withOddTiles, toTop, type OddTiles } from "./core/doc";
import type { Part } from "./core/dayparts";
import { moveInStack, pinInStack, setStackWhen, stackOf, stackTogether, tidyStacks, unstackAll, unstackOne, wholeOrder } from "./core/stacks";
import { NotYet, firstAnswer, stillComing } from "./core/firstAnswer";
import type { Cols } from "./core/grid";
import { NO_HISTORY, back, carry, forget, forward, record, sameLayout, type History, type Step } from "./core/history";
import { INBOX_KEY, INBOX_PREFIX, applyInbox } from "./core/inbox";
import { builtinSpec } from "./core/builtins";
import { AGENT_APP, BRIEFING_SOURCES, type AppSource, type BriefingInput, type BriefingRun } from "./core/briefing";
import { MAIN, pageKey } from "./core/pages";
import { DayParts } from "./dayPartsState";
import { Pages, emptyDoc } from "./pagesState";
import { ProjectTiles } from "./projectTilesState";
import { Captures } from "./capturesState";
import { Pins } from "./pinState";
import { LOG_ROWS, readRecent } from "./recentState";
import { isDone } from "./core/recent";
import { pinTitle } from "./core/pins";
import { LIVE_SEC, TASKS_MAX } from "./core/livePins";
import { addCommandCenter, presetDoc, presetOf, type PresetId } from "./core/presets";
import { NO_POLICY, chooseDoc, parsePolicy, parseTeamLayout, resolveInline, type DashPolicy, type TeamLayout } from "./core/orgPolicy";
import { labOn } from "./core/labs";
import { Scheduler, realClock, type Clock } from "./core/scheduler";
import { SETUP_DISMISSED_KEY, SETUP_PROGRESS_KEY, readSetup, savedSetup, type PulseData, type SetupFlags, type SetupProgress } from "./core/setup";
import { DATES_HIDDEN_KEY } from "./core/dates";
import { GOALS_HIDDEN_KEY } from "./core/goals";
import { TEAM_HIDDEN_KEY } from "./core/teamToday";
import type { ActionDef, ActionRef, ActionTile, CustomWidget, Doc, Instance, OpenTarget, Size, WidgetData, WidgetDecl } from "./core/types";

export interface Kv { get(key: string, expectedWorkspace?: string): Promise<unknown>; set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>; delete?(key: string, expectedWorkspace?: string): Promise<void>; list?(prefix?: string, expectedWorkspace?: string): Promise<string[]>; compareExchange?(key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string): Promise<boolean | undefined> }
type TileReview = { id: string; label: string; body: string; ref: ActionTile; workspace: string; epoch: number };
export interface WState<T = unknown> {
  status: "loading" | "ok" | "error"; data?: T; error?: string; code?: string; at?: number; busy?: boolean;
  /** Still loading, and its first answer is taking long (core/firstAnswer.ts): what the tile says meanwhile. */
  late?: string;
  /** What the host's widget runtime says about the data (AK19): `stale` (older than two refresh periods), `paused` (it overran its budget, with the reason) or `error` (the last read failed, so this is what it said before). */
  host?: { status: "stale" | "paused" | "error"; reason?: string; updatedAt?: number | null };
}

export interface StoreOptions { host: HostApi; kv: Kv; clock?: Clock; saveDelayMs?: number; now?: () => number; workspace?: () => string; contextKey?: () => string; inOrg?: () => boolean; /** May the person add to what the team has in the place in front? */ mayWrite?: () => boolean; /** This app's own settings (`mini.settings`): the person's choices. */ settings?: Record<string, unknown> }

const UNREAD = "Your dashboard could not be read, so this is the usual one and changes to it are not saved. What you had is still kept: an update of Mini, or a backup, may bring it back. To begin again, reset the Dashboard.";
const APP_GONE = "This widget's app is not installed any more. Remove the widget, or install the app again.";
/** The code of a tile whose app is turned off: ui/Grid.tsx offers to turn it on. */
export const APP_OFF = "app_off";
/** In the shell's words (ui/shell/src/state/widgetButton.ts). */
const UNDECLARED = "That button runs an action its app does not declare, so Mini did not run it.";
const NO_ACTION = "That action is not available. Its app may be off or removed.";
/** Longer than the second in which Mini answers a second Refresh with what it has. */
export const READ_AGAIN_MS = 1200;
/** How long the first drawing waits for the first card (`beforeFirst`). */
const FIRST_WAIT_MS = 600;
/** How long what Mini says of the actions the tiles name is taken as it was. */
const NAMED_KEEP_MS = 60_000;

export class Store {
  readonly doc = signal<Doc | null>(null);
  readonly editing = signal(false);
  readonly decls = signal<WidgetDecl[]>([]);
  readonly declsNote = signal<string | undefined>(undefined);
  readonly loadError = signal<string | undefined>(undefined);
  /** Minute clock for the greeting and the Clock widget; frozen while hidden. */
  readonly minute = signal(Date.now());
  /** Last thing announced to screen readers (moves, resizes, adds). */
  readonly announce = signal("");
  readonly toastText = signal<string | undefined>(undefined);
  /** The toast's mark: a check for something done, a warning for something that failed or was refused. */
  readonly toastIcon = signal<"check" | "warn" | "info">("check");
  /** Counts the toasts, so the same words said twice stay up for the whole time twice. */
  readonly toastN = signal(0);
  /** What the toast's button offers: to take back the change it speaks of, or to do it again. */
  readonly toastOffer = signal<"undo" | "redo" | undefined>(undefined);
  /** What the toast's Undo does when it is not a step of the layout (Team links). */
  readonly toastUndo = signal<(() => void) | undefined>(undefined);
  /** The tile the toast says was just added, which it offers to keep for the project the person is in (ui/ProjectTiles.tsx). */
  readonly toastAdded = signal<string | undefined>(undefined);
  private added: string | undefined;
  /** What the person changed on this dashboard since it opened here, for Undo and Redo. */
  readonly history = signal<History>(NO_HISTORY);
  readonly canUndo = computed(() => !this.fixed.value && this.history.value.undo.length > 0);
  /** The instance whose keyboard focus must survive a re-render. */
  focusId: string | null = null;
  /** The tile to bring into view and mark for a moment once it is laid out: one just added, or changed back. */
  showId: string | null = null;
  /** The organization's published Dashboard policy (D4). Absent outside an org. */
  readonly policy = signal<DashPolicy>(NO_POLICY);
  /** The person's own settings (manifest `settings`). */
  readonly mine = signal<Record<string, unknown>>({});
  /** Approve / Deny on "Needs you": the org's choice when it made one, else the person's. */
  readonly inline = computed(() => resolveInline(this.policy.value.inlineApprovals, this.mine.value.inlineApprovals));
  /** The organization fixed this dashboard: members cannot change it. */
  readonly fixed = signal(false);
  /**
   * What it can touch (core/accessTaken.ts): the Dashboard's own areas the person took back on the map, heard as the shell's
   * word (`mini.on("access")`). A tile that needs one stops asking and says so; the word that it is back reads it again.
   */
  readonly takenAreas = signal<TakenRecord>({});
  /** A dashboard for each part of the day (Labs, `labsDayparts`): the tiles kept for another part are neither drawn nor refreshed. */
  readonly dayParts: DayParts;
  /** Widgets kept for the project the person is in (docs/design/projects.md). */
  readonly projectTiles: ProjectTiles;
  /** Every tile that is not on screen now, whatever it is kept for: neither drawn nor refreshed. */
  readonly aside = computed<{ readonly size: number; has(id: string): boolean }>(() => {
    const day = this.dayParts.aside.value, project = this.projectTiles.aside.value;
    return !project.size ? day : !day.size ? project : new Set([...day.keys(), ...project]);
  });
  /** The dashboards of this workspace, and which one is in front. */
  readonly pages: Pages;
  /** The dashboard that `doc` is: it changes in the same step. */
  readonly page = signal(MAIN);
  /** Pin to Dashboard: what other apps send here. */
  readonly pins: Pins;
  /** What was written down in the box today. */
  readonly captures: Captures;
  private stopParts: () => void;
  /** The dashboard on screen is the team's, not yet the person's own (it is not saved until they change something). */
  private fromTeam = false;
  private team: TeamLayout | null = null;
  private stored: Doc | null = null;

  readonly host: HostApi;
  readonly scheduler: Scheduler;
  readonly kv: Kv;
  private states = new Map<string, Signal<WState>>();
  private runtime: "unknown" | "absent" = "unknown";
  private lastHost = new Map<string, { status: string; reason?: string; updatedAt?: number | null }>();
  private registered = new Map<string, string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private saveDelay: number;
  private now: () => number;
  private epoch = 0;
  readonly workspace: () => string;
  private contextKey: () => string;
  private boardScopeEpoch = signal(0);
  private boardContextSeen: string;

  boardScope(): string { return JSON.stringify([this.boardScopeEpoch.value, this.contextKey()]); }
  expireBoardScope(): void {
    const next = this.contextKey();
    if (next === this.boardContextSeen) return;
    this.boardContextSeen = next;
    this.boardScopeEpoch.value++;
  }
  private inOrg: () => boolean;
  private readWrite: () => boolean;
  /** The person may add to what the team has here; true in a workspace of their own. */
  readonly mayWrite = signal(true);
  private clock: Clock;
  /** NTF-05: requests the person pressed Approve or Deny on, by id, with the widget that showed them and how long to look. */
  private answering = new Map<string, { inst: string; until: number }>();
  private answerTimer: unknown = null;
  private loadedWorkspace = "";
  /** The workspace `doc` was read for. `load` clears `doc` in the same step it moves this on, so a doc on hand is always this workspace's. */
  get docWorkspace(): string { return this.loadedWorkspace; }
  /** Changes that wait to be written, by workspace and dashboard (`slot`). */
  private pending = new Map<string, Doc>();
  private slot(ws = this.loadedWorkspace, page = this.page.peek()): string { return `${ws}\u0000${page}`; }
  private dedupeCache = new Map<string, { at: number; promise: Promise<unknown> }>();
  private lastResumeAt = -Infinity;
  private static readonly DEDUPE_TTL_MS = 2500;
  private static readonly RESUME_COALESCE_MS = 250;

  private deduped<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const now = this.now();
    const hit = this.dedupeCache.get(key);
    if (hit && now - hit.at < Store.DEDUPE_TTL_MS) return hit.promise as Promise<T>;
    const promise = Promise.resolve().then(fn);
    this.dedupeCache.set(key, { at: now, promise });
    void promise.catch(() => {
      if (this.dedupeCache.get(key)?.promise === promise) this.dedupeCache.delete(key);
    });
    return promise;
  }

  cachedRequests(): Promise<RequestsResult> {
    return this.deduped("requests", () => this.host.requests());
  }

  private cachedActivity(limit: number): Promise<ActivityRow[]> {
    const stop = this.stopped(ACTIVITY_CAP);
    if (stop) return Promise.reject(stop);
    const now = this.now();
    if (limit < LOG_ROWS) {
      const full = this.dedupeCache.get(`activity:${LOG_ROWS}`);
      if (full && now - full.at < Store.DEDUPE_TTL_MS) {
        return (full.promise as Promise<ActivityRow[]>).then((rows) => rows.slice(0, limit));
      }
    }
    return this.deduped(`activity:${limit}`, () => this.host.activity(limit));
  }

  cachedAgentRuns(limit = 20): Promise<unknown> {
    const stop = this.stopped(INVOKE_CAP);
    if (stop) return Promise.reject(stop);
    return this.deduped(`agent.runs.list.v1:${limit}`, () => this.host.invokeRead("agent.runs.list.v1", { limit }));
  }

  constructor(o: StoreOptions) {
    this.host = o.host; this.kv = o.kv; this.mine.value = o.settings ?? {}; this.saveDelay = o.saveDelayMs ?? 400; this.now = o.now ?? Date.now;
    this.workspace = o.workspace ?? (() => "");
    this.contextKey = o.contextKey ?? this.workspace;
    this.boardContextSeen = this.contextKey();
    this.inOrg = o.inOrg ?? (() => false);
    this.readWrite = o.mayWrite ?? (() => true);
    this.roleChanged();
    this.clock = o.clock ?? realClock;
    this.scheduler = new Scheduler({ clock: o.clock });
    this.dayParts = new DayParts(this, () => this.now());
    this.projectTiles = new ProjectTiles(this);
    this.pages = new Pages(this);
    this.pins = new Pins(this);
    this.captures = new Captures(this, () => this.now());
    // A tile set aside stops refreshing, and one that comes back reads at once.
    this.stopParts = effect(() => { void this.aside.value; untracked(() => this.schedule()); });
  }

  // ---------------------------------------------------------------- loading
  /** Read the dashboard of the current workspace (kv is per workspace), the apps' widgets, and the agent's inbox. */
  async load(): Promise<void> {
    const epoch = ++this.epoch;
    const workspace = this.workspace();
    if (workspace !== this.loadedWorkspace && [...this.pending.keys()].some((k) => k.startsWith(this.slot(this.loadedWorkspace, "")))) {
      this.say("Your previous dashboard has unsaved changes. Return to that workspace to retry saving them.", "info");
    }
    if (workspace !== this.loadedWorkspace) this.history.value = NO_HISTORY;
    this.left.clear(); this.dropped = false; this.turn++;
    this.loadedWorkspace = workspace;
    this.confirming.value = null;
    this.teamHidden.value = null; this.datesHidden.value = null; this.goalsHidden.value = null;
    this.scheduler.pause();
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    this.doc.value = null;
    for (const id of [...this.registered.keys()]) this.scheduler.remove(id);
    this.registered.clear(); this.states.clear(); this.parked.clear(); this.readAt.clear(); this.dedupeCache.clear(); this.forgetAgain();
    this.lastResumeAt = -Infinity;
    this.loadError.value = undefined;
    type DocRead = { ok: true; value: unknown } | { ok: false; error: unknown };
    type InboxRead = { ok: true; keys: string[]; legacy: unknown } | { ok: false };
    let docPromise: Promise<unknown>;
    const frontRead = this.pages.read(workspace);
    try { docPromise = this.kv.get(DOC_KEY, workspace); } catch (error) { docPromise = Promise.reject(error); }
    // Nearly always the first one, which is on its way already.
    const docRead: Promise<DocRead> = Promise.all([docPromise, frontRead])
      .then(([value, front]) => (front === MAIN ? value : this.kv.get(pageKey(front), workspace)))
      .then((value): DocRead => ({ ok: true, value }), (error): DocRead => ({ ok: false, error }));
    const inboxRead: Promise<InboxRead> = Promise.all([
      this.kv.list ? this.kv.list(INBOX_PREFIX, workspace) : Promise.resolve([]),
      this.kv.get(INBOX_KEY, workspace),
    ]).then(([keys, legacy]): InboxRead => ({ ok: true, keys, legacy }), (): InboxRead => ({ ok: false }));
    const [docRes, , , prefetchedInbox] = await Promise.all([
      docRead,
      this.refreshDecls(false),
      this.readOrg(),
      inboxRead,
      this.dayParts.read(workspace),
      this.projectTiles.read(workspace),
      this.beforeFirst(),
    ]);
    if (epoch !== this.epoch) return;
    if (!docRes.ok) { this.loadError.value = asDashError(docRes.error).message; return; }
    // Where the organisation sets the dashboard there is one, and it is that.
    let front = this.pages.front.peek(), raw = docRes.value;
    if (front !== MAIN && chooseDoc(null, this.team, this.decls.value).fixed) { front = this.pages.front.value = MAIN; raw = null; }
    let doc = this.put(front, raw);
    const inbox = await this.pullInbox(doc, prefetchedInbox.ok ? { keys: prefetchedInbox.keys, legacy: prefetchedInbox.legacy } : undefined);
    if (epoch !== this.epoch) return;
    doc = this.doc.value ?? doc;
    batch(() => { this.doc.value = doc; });
    if (inbox || this.pending.has(this.slot())) this.saveSoon();
    this.sync();
    if (!this.hidden) this.scheduler.resume();
    this.pins.loaded();
    if (this.pages.several.peek()) void this.pages.readOthers();
  }

  /** What was read for a dashboard becomes the one on screen: what is kept of it, or what stands there when nothing is. */
  private put(page: string, raw: unknown): Doc {
    let stored: Doc | null = sanitizeDoc(raw);
    this.page.value = page;
    this.odd = oddTiles(raw);
    // Something is stored and it is no dashboard here: cut short, or made by a newer Mini. It is not written over by the usual one.
    this.unread = !stored && raw !== undefined && raw !== null ? this.slot() : null;
    if (this.unread !== null) this.say(UNREAD, "warn");
    stored = this.pending.get(this.slot()) ?? stored;
    this.stored = stored;
    // The team's layout is for the first one; the others are the person's own.
    const chosen = page === MAIN ? chooseDoc(stored, this.team, this.decls.value) : { doc: stored, fixed: false, fromTeam: false };
    this.fixed.value = chosen.fixed;
    this.fromTeam = chosen.fromTeam;
    if (chosen.fixed) this.editing.value = false;
    if (chosen.fromTeam && chosen.doc) { this.doc.value = chosen.doc; return chosen.doc; }
    const doc = stored ? reconcilePristine(stored, this.decls.value) : page === MAIN ? defaultDoc(this.decls.value) : emptyDoc();
    this.doc.value = doc;
    if (page === MAIN && doc !== stored) this.saveSoon();
    return doc;
  }

  // ---------------------------------------------------------------- several dashboards (pagesState.ts)
  /** What could be undone on the dashboards that were on screen before, and what each tile of theirs was last asked for. */
  private left = new Map<string, { history: History; doc: Doc }>();
  private parked = new Map<string, { sig: string; at: number }>();
  private readAt = new Map<string, number>();
  private turn = 0;
  /** The dashboard on screen is no longer kept where it was, so nothing more of it is written. */
  dropped = false;
  drop(page: string): void {
    this.pending.delete(this.slot(undefined, page));
    this.left.delete(page);
    if (page !== this.page.peek()) return;
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    this.dropped = true;
  }
  /** The person came back before the one they were going to was read: that one does not come any more. */
  stay(): void { this.turn++; }
  /** What was changed here is in storage, if storage took it. */
  async saved(): Promise<void> { if (this.pending.has(this.slot())) await this.flush(); else await this.saving; }
  /**
   * Put another dashboard on screen. The one before stays until this one was read, so nothing blinks; its tiles stop refreshing and
   * keep what they showed for when it comes back. False when it could not be read, or the person had gone on by then.
   */
  async showPage(page: string, name: string): Promise<boolean> {
    const turn = ++this.turn, { epoch } = this, ws = this.loadedWorkspace;
    if (!this.doc.peek()) return false;
    if (!this.dropped) await this.saved();
    let raw: unknown;
    try { raw = await this.kv.get(pageKey(page), ws); }
    catch (e) { if (turn === this.turn) this.say(`Couldn't open ${name}: ${asDashError(e).message}`, "warn"); return false; }
    const was = this.doc.peek();
    if (turn !== this.turn || epoch !== this.epoch || ws !== this.workspace() || !was) return false;
    batch(() => {
      if (!this.dropped) {
        if (this.pending.has(this.slot())) void this.flush();
        if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
        this.pages.note(this.page.peek(), was);
        this.left.set(this.page.peek(), { history: this.history.peek(), doc: was });
      }
      for (const [id, sig] of this.registered) { this.scheduler.remove(id); this.parked.set(id, { sig, at: this.readAt.get(id) ?? 0 }); }
      this.registered.clear();
      this.dropped = false; this.confirming.value = null; this.focusId = null; this.showId = null; this.toastAdded.value = undefined;
      if (this.toastOffer.peek()) this.toastText.value = undefined;
      const now = this.put(page, raw), before = this.left.get(page);
      this.history.value = before ? carry(before.history, before.doc, now) ?? NO_HISTORY : NO_HISTORY;
    });
    this.sync();
    void this.pullInbox();
    return true;
  }
  /**
   * Take a tile to another dashboard, or put a copy of it there, at the end. `whole`: with all that share its spot, still in one spot.
   * It is written there first, so nothing is ever on neither. Undo takes it back from there.
   */
  async send(id: string, to: string, copy = false, whole = false): Promise<boolean> {
    const d = this.doc.peek(), inst = d?.items.find((i) => i.id === id), from = this.page.peek(), page = this.pages.list.peek().find((p) => p.id === to);
    if (!d || !inst || !page || to === from) return false;
    if (this.fixed.peek()) { this.say("Your organisation sets this dashboard, so it can't be changed here.", "info"); return false; }
    const stack = whole ? stackOf(d.items, id) : null, group = stack ?? [inst], spot = stack ? uid("st") : undefined, ids = new Set(group.map((i) => i.id));
    const tiles = group.map((i) => {
      const { stack: _s, stackPin, stackWhen, ...own } = i, custom = i.ref.t === "custom" ? d.customs[i.ref.id] : undefined;
      const item: Instance = { ...own, ...(spot ? { stack: spot, ...(stackPin ? { stackPin } : {}), ...(stackWhen ? { stackWhen } : {}) } : {}), ...(copy || i.id.startsWith("team_") ? { id: uid() } : {}) };
      return { item, index: d.items.indexOf(i), ...(custom ? { custom } : {}) };
    });
    const there = tiles.map((t) => t.item.id), many = group.length > 1, called = many ? `${group.length} widgets` : this.titleOf(inst);
    const done = await this.pages.give(to, tiles);
    if (!done.ok) { this.say(done.why, "warn"); return false; }
    if (copy) {
      this.say(`${called} ${many ? "are" : "is"} on ${page.name} too.`, "check", undefined, () => { void this.pages.takeBack(to, there).then((r) => this.say(r.ok ? `The copy on ${page.name} is gone.` : r.why, r.ok ? "check" : "warn")); });
      return true;
    }
    if (this.page.peek() !== from || group.some((i) => !this.doc.peek()?.items.some((x) => x.id === i.id))) { void this.pages.takeBack(to, there); return false; }
    this.edit((x) => dropUnusedCustoms({ ...x, items: tidyStacks(x.items.filter((i) => !ids.has(i.id))), edited: true }), { said: many ? "They are back." : `${called} is back.`, tile: id, sent: { page: to, tiles } });
    this.did(`${called} ${many ? "are" : "is"} on ${page.name} now.`);
    return true;
  }

  /** When the apps' widgets were last asked for: coming back to the window re-asks, but at most every 20 seconds. */
  private declsAt = 0;
  async refreshDecls(resync = true, force = true): Promise<void> {
    if (!force && this.now() - this.declsAt < 20_000) return;
    this.declsAt = this.now();
    this.namedList = null; this.actionDefs = new Map(); // an app that came, went or changed may say something else of its actions
    try {
      const w = await this.host.widgets();
      batch(() => { this.decls.value = w.decls; this.declsNote.value = w.note; });
      const doc = this.doc.value;
      if (doc && resync && this.fromTeam && !doc.edited) {
        // The team's dashboard follows the apps that are installed here.
        const next = chooseDoc(this.stored, this.team, w.decls).doc;
        if (next && JSON.stringify(next.items.map((i) => i.id)) !== JSON.stringify(doc.items.map((i) => i.id))) { this.doc.value = next; this.sync(); }
      } else if (doc && resync) {
        const next = reconcilePristine(doc, w.decls);
        if (next !== doc) { this.arrived(doc, next); this.doc.value = next; this.saveSoon(); }
        // A widget whose app came or went changes what its instance can load: `sync` notices through the declaration.
        this.sync();
      }
    } catch (e) { this.declsNote.value = asDashError(e).message; }
  }

  /** What `readOrg` last applied: the parsed policy and team layout, so a re-read can tell whether either changed. */
  private orgSig = "";
  /**
   * The org's policy and the team layout. Fail-soft: outside an org, offline, or on a host without these routes there are none.
   * Resolves `true` when either differs from what was applied before (only then are they applied again).
   */
  private async readOrg(): Promise<boolean> {
    const epoch = this.epoch;
    const [pol, cfg] = await Promise.all([
      (this.host.policy?.() ?? Promise.resolve(null)).catch(() => null),
      (this.host.orgConfig?.() ?? Promise.resolve(null)).catch(() => null),
    ]);
    if (epoch !== this.epoch) return false;
    const policy = parsePolicy(pol), team = cfg ? parseTeamLayout(cfg.values) : null;
    const sig = JSON.stringify([policy, team]);
    if (sig === this.orgSig) return false;
    this.orgSig = sig;
    this.policy.value = policy;
    this.team = team;
    return true;
  }

  /**
   * Re-read org settings and refresh visible widgets after a Portal change. `onlyIfChanged` (showing the Dashboard again):
   * re-read the org, but refresh the widgets past the host's cache only if the policy or team layout actually changed.
   */
  async portalChanged(onlyIfChanged = false): Promise<void> {
    if (this.hidden || !this.doc.value) return;
    const epoch = this.epoch;
    const changed = await this.readOrg();
    if (this.hidden || epoch !== this.epoch || !this.doc.value) return;
    // Unchanged: the scheduler's stale-only catch-up on show is enough; the pulse still refreshes.
    if (onlyIfChanged && !changed) { void this.loadPulse(); return; }
    const doc = this.doc.value;
    // Only the first one follows the organisation; when it sets that, it is the only one.
    if (this.page.peek() !== MAIN) { if (chooseDoc(null, this.team, this.decls.value).fixed) { await this.saved(); await this.load(); return; } this.dedupeCache.clear(); this.refreshAll(); void this.loadPulse(); return; }
    const chosen = chooseDoc(this.fromTeam ? this.stored : doc, this.team, this.decls.value);
    if (chosen.fromTeam || this.fromTeam) {
      if (!this.fromTeam && chosen.fromTeam) this.stored = doc;
      this.fixed.value = chosen.fixed;
      this.fromTeam = chosen.fromTeam;
      if (chosen.fixed) this.editing.value = false;
      this.doc.value = chosen.doc ?? defaultDoc(this.decls.value);
      this.sync();
    }
    this.dedupeCache.clear();
    this.refreshAll();
    void this.loadPulse();
  }

  /** The person changed their settings. */
  setMine(settings: Record<string, unknown>): void {
    const parts = labOn(this.mine.peek(), "labsDayparts");
    this.mine.value = settings ?? {};
    this.dayParts.settings(parts);
  }

  private pulling = new Set<number>();
  /** Persist the applied document before deleting individual queue entries. */
  async pullInbox(_base?: Doc, prefetched?: { keys: string[]; legacy: unknown }): Promise<Doc | null> {
    const workspace = this.loadedWorkspace, epoch = this.epoch;
    if (this.pulling.has(epoch) || this.workspace() !== workspace || this.fixed.value) return null;
    this.pulling.add(epoch);
    try {
      const [keys, legacy] = prefetched
        ? [prefetched.keys, prefetched.legacy]
        : await Promise.all([
            this.kv.list ? this.kv.list(INBOX_PREFIX, workspace) : Promise.resolve([]),
            this.kv.get(INBOX_KEY, workspace),
          ]);
      const entries = keys.length ? await Promise.all(keys.map((key) => this.kv.get(key, workspace))) : [];
      if (epoch !== this.epoch || this.workspace() !== workspace || !this.doc.value || this.dropped) return null;
      const page = this.page.peek(), slot = this.slot();
      // Rebase after the reads: the user may have edited while they were in flight.
      const seen = new Set(this.doc.value.inboxSeen ?? []);
      const validId = (entry: any): entry is { id: string } => entry && typeof entry.id === "string" && /^[\w-]{1,100}$/.test(entry.id);
      const old = (Array.isArray(legacy) ? legacy : []).filter((entry) => validId(entry) && !seen.has(entry.id));
      const all = entries.map((entry, index) => ({ entry, key: keys[index] })).filter(({ entry, key }) => validId(entry) && key === INBOX_PREFIX + entry.id);
      // What was asked for another dashboard goes there; the rest, and what names one that is gone, comes here.
      const pageOf = (entry: unknown) => this.pages.place((entry as { page?: unknown }).page);
      const queued = all.filter(({ entry }) => pageOf(entry) === page), away = all.filter(({ entry }) => pageOf(entry) !== page);
      // In the order they were asked for: the keys end in random letters.
      const at = (entry: unknown) => { const n = (entry as { at?: unknown }).at; return typeof n === "number" ? n : 0; };
      const fresh = queued.filter(({ entry }) => !seen.has((entry as { id: string }).id)).sort((a, b) => at(a.entry) - at(b.entry));
      const result = applyInbox(this.doc.value, [...old, ...fresh.map(({ entry }) => entry)], this.decls.value);
      const { added, consumed } = result;
      for (const index of consumed) {
        const entry = index < old.length ? old[index] : fresh[index - old.length].entry;
        if (validId(entry)) seen.add(entry.id);
      }
      const consumedKeys = queued.filter(({ entry }) => seen.has((entry as { id: string }).id)).map(({ key }) => key);
      const doc = seen.size !== (this.doc.value.inboxSeen?.length ?? 0) ? { ...result.doc, inboxSeen: [...seen], edited: true } : result.doc;
      const changed = doc !== this.doc.value;
      let replaced = false;
      // What was taken off, put back or changed is one step for Undo, which leaves what arrived with it.
      if (changed) {
        replaced = this.arrived(this.doc.value, result.before ?? doc);
        if (result.before) this.keep(result.before, { said: "Your Dashboard is as it was before." });
        this.doc.value = doc; this.sync(); this.saveSoon();
      }
      if (changed || consumedKeys.length) {
        await this.flush();
        if (epoch !== this.epoch || this.workspace() !== workspace || this.pending.has(slot)) return doc;
        if (this.kv.delete) for (const key of consumedKeys) await this.kv.delete(key, workspace);
      }
      // ponytail: legacy arrays stay intact because old writers lack compare-and-swap.
      if (result.said) this.say(`${result.said}.`, "check", "undo");
      else if (added.length) this.say(added.length === 1 ? `Added ${added[0] ? `“${added[0]}”` : "a tile"} to your Dashboard` : `Added ${added.length} tiles to your Dashboard`, "check", replaced ? "undo" : undefined);
      await this.pullAway(away as { entry: { id: string }; key: string }[], pageOf, workspace, at);
      return added.length ? doc : null;
    } catch (e) { this.say(`Couldn't process dashboard inbox: ${asDashError(e).message}`, "warn"); return null; }
    finally { this.pulling.delete(epoch); }
  }

  /** What was asked for dashboards that are not on screen: each is changed where it is kept, then its requests go. */
  private async pullAway(away: { entry: { id: string }; key: string }[], pageOf: (entry: unknown) => string, ws: string, at: (entry: unknown) => number): Promise<void> {
    for (const page of new Set(away.map(({ entry }) => pageOf(entry)))) {
      const mine = away.filter(({ entry }) => pageOf(entry) === page).sort((a, b) => at(a.entry) - at(b.entry));
      const { consumed, said, undo } = await this.pages.applyQueued(page, mine.map(({ entry }) => entry));
      if (this.workspace() !== ws) return;
      if (this.kv.delete) for (const { entry, key } of mine) if (consumed.has(entry.id)) await this.kv.delete(key, ws);
      if (said) this.say(said, "check", undefined, undo);
    }
  }

  // ---------------------------------------------------------------- saving
  saveSoon(): void {
    const doc = this.doc.value;
    // The first change of the person's makes a team's dashboard their own: reading the organization again must not take it off screen.
    if (doc?.edited && !this.fixed.value) this.fromTeam = false;
    if (doc && !this.fixed.value && !this.fromTeam && !this.dropped) this.pending.set(this.slot(), doc);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.flush(); }, this.saveDelay);
  }
  /** Another view wrote the dashboard while this one was off screen: read it on show. */
  docOwed = false;
  /**
   * The dashboard as another view of it left it (a second pane, a popped-out window): read again when it changed there, when this one
   * comes back in sight and before something sent here is added, so a view that was open all along never writes its old copy over what
   * the other one added. Not while a change made here still waits to be written.
   */
  async adopt(): Promise<void> {
    this.docOwed = false;
    const ws = this.loadedWorkspace, epoch = this.epoch, mine = this.doc.peek(), page = this.page.peek(), slot = this.slot();
    const busy = () => this.fixed.peek() || this.dropped || this.workspace() !== ws || this.epoch !== epoch || this.page.peek() !== page || this.pending.has(slot) || this.saveTimer !== null || this.doc.peek() !== mine;
    if (!mine || busy()) return;
    const raw = await this.kv.get(pageKey(page), ws).catch(() => null), there = sanitizeDoc(raw);
    if (!there || busy()) return;
    this.odd = oddTiles(raw);
    if (this.fromTeam) { await this.load(); return; } // made their own in the other view
    // A tile added here that was not in storage yet is still this view's to keep: what was read may be from before it was written.
    const kept = mine.items.filter((i) => this.unseen.has(i.id) && !there.items.some((x) => x.id === i.id)).slice(0, Math.max(0, MAX_ITEMS - there.items.length));
    for (const i of there.items) this.unseen.delete(i.id);
    if (kept.length) { there.items.push(...kept); there.edited = true; for (const i of kept) if (i.ref.t === "custom" && mine.customs[i.ref.id]) there.customs[i.ref.id] ??= mine.customs[i.ref.id]; }
    if (JSON.stringify(there) === JSON.stringify(sanitizeDoc(structuredClone(mine)))) return;
    this.history.value = carry(this.history.peek(), mine, there) ?? NO_HISTORY;
    this.doc.value = there;
    this.sync();
    if (kept.length) this.saveSoon();
  }
  /** The dashboard (`slot`) whose stored copy could not be read: nothing is saved there until the person resets it. */
  private unread: string | null = null;
  private toldUnread = false;
  /** The tiles of the stored dashboard that this version cannot show. Each save stores them again. */
  private odd: OddTiles | null = null;
  /** Tiles added in this view that no read of the stored dashboard has shown yet. */
  private unseen = new Set<string>();
  /** Write now (also on hide), one write at a time, last one wins. */
  flush(): Promise<void> {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    const doc = this.doc.value;
    // The team's dashboard is not the person's own until they change something; a fixed one never is.
    if (!doc || this.dropped || this.fixed.value || (this.fromTeam && !doc.edited)) return this.saving;
    if (this.unread === this.slot()) { if (doc.edited && !this.toldUnread) { this.toldUnread = true; this.say(UNREAD, "warn"); } return this.saving; }
    const workspace = this.loadedWorkspace, { odd } = this, slot = this.slot(), key = pageKey(this.page.peek());
    this.pending.set(slot, doc);
    this.saving = this.saving.then(async () => {
      if (this.workspace() !== workspace || this.pending.get(slot) !== doc) return;
      try {
        await this.kv.set(key, odd ? withOddTiles(doc, odd) : doc, workspace);
        if (this.pending.get(slot) === doc) this.pending.delete(slot);
      } catch (e) { this.say(`Couldn't save your dashboard: ${asDashError(e).message}`, "warn"); }
    });
    return this.saving;
  }

  // ---------------------------------------------------------------- edits
  /** The change in progress when several edits are one to the person (`asOne`). */
  private joined: Omit<Step, "before"> | null = null;
  /** The last edit made a step that Undo can take back, and nothing has been said since. */
  private kept = false;

  private keep(before: Doc, what: Omit<Step, "before">): Step {
    // A team's dashboard was not the person's own before this; taking the change back leaves them with their own copy of it.
    const step = { ...what, before: this.fromTeam ? { ...before, edited: true } : before };
    this.history.value = record(this.history.value, step);
    this.kept = true;
    return step;
  }
  /** Tiles arrived that the person did not add themselves. True when a whole layout took the place of theirs, which Undo can take back. */
  private arrived(was: Doc, now: Doc): boolean {
    const next = carry(this.history.value, was, now);
    if (next) this.history.value = next; else this.keep(was, { said: "Back to your old layout." });
    return !next;
  }
  private edit(fn: (d: Doc) => Doc, what: Omit<Step, "before">): void {
    this.kept = false; this.added = undefined;
    const d = this.doc.value; if (!d) return;
    if (this.fixed.value) { this.say("Your organisation sets this dashboard, so it can't be changed here.", "info"); return; }
    const next = fn(d);
    if (next === d) return;
    if (!this.joined && !sameLayout(d, next)) this.keep(d, what);
    this.doc.value = next;
    this.sync();
    this.saveSoon();
  }
  /** Several edits that are one change to the person, so one Undo takes them all back. */
  asOne(said: string, tile: string, fn: () => void): void {
    const before = this.doc.value;
    this.joined = { said, tile };
    try { fn(); } finally { this.joined = null; }
    const now = this.doc.value;
    if (before && now && !sameLayout(before, now)) this.keep(before, { said, tile });
  }
  private name(id: string): string { const i = this.doc.value?.items.find((x) => x.id === id); return i ? this.titleOf(i) : "Widget"; }

  /** Take the last change back. `focus`: the button pressed goes away with it, so the keyboard goes to the tile. False when there is nothing to take back. */
  undo(focus = false): boolean { return this.step("undo", focus); }
  /** Do the change that was taken back last again. */
  redo(focus = false): boolean { return this.step("redo", focus); }
  private step(way: "undo" | "redo", focus: boolean): boolean {
    const now = this.doc.value;
    if (!now || this.fixed.value) return false;
    const r = (way === "undo" ? back : forward)(this.history.value, now);
    if (!r) return false;
    this.history.value = r.history;
    if (focus && r.step.tile) this.focusId = r.step.tile;
    this.showId = r.step.tile ?? null;
    this.doc.value = r.doc;
    this.sync(); this.saveSoon();
    // A tile that had gone to another dashboard leaves it as it comes back here, and goes there again.
    const { sent } = r.step;
    if (sent) void (way === "undo" ? this.pages.takeBack(sent.page, sent.tiles.map((t) => t.item.id)) : this.pages.give(sent.page, sent.tiles)).then((d) => { if (!d.ok) this.say(d.why, "warn"); });
    this.say(way === "undo" ? r.step.said : "Done again.", "check", way === "undo" ? "redo" : "undo");
    return true;
  }

  say(text: string, icon: "check" | "warn" | "info" = "check", offer?: "undo" | "redo", undo?: () => void): void {
    this.kept = false; this.added = undefined;
    batch(() => { this.toastAdded.value = undefined; this.toastOffer.value = offer; this.toastUndo.value = undo; this.toastIcon.value = icon; this.toastText.value = text; this.toastN.value++; this.announce.value = text; });
  }
  /** Say what the person just changed, with Undo beside it. On a dashboard they can't change, what `edit` said stands. */
  did(text: string): void {
    if (this.fixed.value) return;
    const added = this.added;
    this.say(text, "check", this.kept ? "undo" : undefined);
    this.toastAdded.value = added;
  }
  /** Take back a notice that has these words in it: they must not be read any more. */
  unsay(words: string): void {
    if (this.toastText.peek()?.includes(words)) this.toastText.value = undefined;
    if (this.announce.peek().includes(words)) this.announce.value = "";
  }

  /** While editing, an added tile is shown where it landed. Outside it, the row of suggestions it was added from stays in view. */
  private show(id: string | undefined): void { if (id && this.editing.value && !this.fixed.value) this.showId = id; }
  add(inst: Omit<Instance, "id">, custom?: CustomWidget): string {
    const id = uid();
    this.unseen.add(id);
    this.show(id);
    this.edit((d) => addInstance(custom ? upsertCustom(d, custom) : d, { ...inst, id }), { said: `${inst.title ?? custom?.title ?? this.titleOf({ ...inst, id })} taken off again.` });
    this.added = id;
    return id;
  }
  /** `called`: what Undo calls the tile, when its own name must not be read out now. */
  remove(id: string, called = this.name(id)): void { this.edit((d) => dropUnusedCustoms(removeInstance(d, id)), { said: `${called} is back.`, tile: id }); }
  /** Put a removed tile back at its old place (an Undo); a widget of your own comes back with its definition. False when it can't. */
  restore(inst: Instance, index: number, custom?: CustomWidget): boolean {
    const d = this.doc.value;
    if (!d || this.fixed.value || d.items.length >= MAX_ITEMS) return false;
    if (d.items.some((i) => i.id === inst.id)) return true;
    this.focusId = inst.id;
    this.edit((x) => addInstance(custom ? upsertCustom(x, custom) : x, inst, Math.max(0, Math.min(index, x.items.length))), { said: `${this.titleOf(inst)} taken off again.` });
    return true;
  }
  /** This dashboard is the team's layout, and the person has not made it their own by changing it. */
  followsTeam(): boolean { return this.fromTeam && this.doc.peek()?.edited === false; }
  /**
   * What a person ticks inside a tile is not a change to their layout: it is no step of its own to take back, and taking back one from
   * before it keeps the tick.
   */
  keepInput(id: string, input: Record<string, unknown>): void {
    const had = this.history.peek(), put = (d: Doc): Doc => (d.items.some((i) => i.id === id) ? setInput(d, id, input) : d);
    this.edit(put, { said: "" });
    if (this.fixed.peek()) return;
    const all = (list: Step[]) => list.map((s) => ({ ...s, before: put(s.before) }));
    this.history.value = { undo: all(had.undo), redo: all(had.redo) };
    this.kept = false;
  }
  /** Dashboard that writes itself (labs.dashwrite): told when the person presses something in a tile. Set by main.tsx. */
  writer: { press(id: string): void } | null = null;
  /** `moved`: the tile the person took hold of. */
  reorder(order: string[], moved?: string): void {
    // A tile that is set aside keeps its place among the others.
    // Where the tile in front of a stack goes, the tiles behind it go too.
    const all = this.doc.value?.items ?? [], whole = wholeOrder(all, order);
    const left = [...whole], ids = all.map((i) => (whole.includes(i.id) ? left.shift() ?? i.id : i.id));
    this.edit((d) => setOrder(d, ids), moved ? { said: `${this.name(moved)} is back where it was.`, tile: moved } : { said: "Back to the order from before." });
  }
  /** Bring a tile to the top in one step, show where it went, and offer Undo. */
  moveToTop(id: string, called = this.name(id)): void {
    const d = this.doc.value, ids = d && !this.fixed.value ? toTop(d.items, id) : null;
    if (!ids) return;
    this.showId = id;
    this.reorder(ids, id);
    this.did(`${called} is at the top.`);
  }
  // ---- widget stacks (core/stacks.ts): several tiles in one spot. Each is one change with its own Undo.
  /** `id` moves onto `onto`'s spot. False when it can't (a full stack, a dashboard that is set). */
  stackWith(id: string, onto: string): boolean {
    const before = this.doc.value;
    this.edit((d) => stackTogether(d, id, onto), { said: `${this.name(id)} has its own spot again.`, tile: onto });
    return this.doc.value !== before;
  }
  unstack(id: string): void { this.edit((d) => unstackOne(d, id), { said: `${this.name(id)} is back in its stack.`, tile: id }); }
  unstackAll(id: string): void { this.edit((d) => unstackAll(d, id), { said: "The widgets share one spot again.", tile: id }); }
  pinInStack(id: string, on: boolean): void { this.edit((d) => pinInStack(d, id, on), { said: on ? `${this.name(id)} is not pinned any more.` : `${this.name(id)} is pinned in front again.`, tile: id }); }
  stackWhen(id: string, part: Part | null): void { this.edit((d) => setStackWhen(d, id, part), { said: `${this.name(id)} comes forward as before.`, tile: id }); }
  moveInStack(id: string, delta: 1 | -1): void { this.edit((d) => moveInStack(d, id, delta), { said: "The stack has its old order again.", tile: id }); }

  resize(id: string, size: Size): void { this.edit((d) => setSize(d, id, size), { said: `${this.name(id)} is its old size again.`, tile: id }); }
  setSettings(id: string, input: Record<string, unknown> | undefined): void { this.edit((d) => setInput(d, id, input), { said: `${this.name(id)} has its old settings again.`, tile: id }); }
  rename(id: string, title: string): void { this.edit((d) => ({ ...d, edited: true, items: d.items.map((i) => (i.id === id ? { ...i, title: title || undefined } : i)) }), { said: `${this.name(id)} has its old name again.`, tile: id }); }
  /** Change how one tile looks (Edit widget: theme mode, tint, split). `null` puts the default look back. */
  styleTile(id: string, patch: { mode?: unknown; tint?: unknown; split?: unknown; preset?: unknown } | null): void { this.edit((d) => setTileStyle(d, id, patch), { said: `${this.name(id)} has its old look again.`, tile: id }); }

  /**
   * Place an app's widget from the catalog: dropped on `cell` of a grid `cols` wide (the others reflow after it), or at the first free
   * spot. Refuses a widget that does not list the Dashboard, one whose app is not installed here, a full or a fixed dashboard; says why.
   */
  place(o: { app: string; widget: string; size: Size; cell?: { col: number; row: number }; cols?: Cols; style?: unknown; input?: Record<string, unknown> }): { ok: true; id: string; index: number } | { ok: false; reason: string } {
    const d = this.doc.value;
    if (!d) return { ok: false, reason: "Your dashboard is still loading." };
    if (this.fixed.value) { const reason = "Your organisation sets this dashboard, so it can't be changed here."; this.say(reason, "warn"); return { ok: false, reason }; }
    const decl = this.decls.value.find((w) => w.appId === o.app && w.id === o.widget);
    const lib = decl ? undefined : this.library.value.find((w) => w.appId === o.app && w.id === o.widget);
    if (!decl) { const reason = lib ? `Install ${lib.appName} first to use ${lib.title}.` : "That widget is not available any more."; this.say(reason, "warn"); return { ok: false, reason }; }
    if (decl.placements && !decl.placements.includes("dashboard")) { const reason = `${decl.title} is not available on the Dashboard.`; this.say(reason, "warn"); return { ok: false, reason }; }
    if (d.items.length >= MAX_ITEMS) { const reason = `Your dashboard holds at most ${MAX_ITEMS} widgets.`; this.say(reason, "warn"); return { ok: false, reason }; }
    const size = decl.sizes.includes(o.size) ? o.size : decl.sizes.includes(decl.defaultSize) ? decl.defaultSize : decl.sizes[0] ?? "m";
    const r = placeFromCatalog(d, { ...o, size });
    if (!r.placed) { const reason = r.reason === "full" ? `Your dashboard holds at most ${MAX_ITEMS} widgets.` : "That widget can't be added."; this.say(reason, "warn"); return { ok: false, reason }; }
    this.focusId = r.id;
    this.show(r.id);
    this.keep(d, { said: `${decl.title} taken off again.` });
    this.doc.value = r.doc; this.sync(); this.saveSoon();
    this.added = r.id;
    this.did(`${decl.title} added to your dashboard, position ${r.index + 1} of ${r.doc.items.length}.`);
    return { ok: true, id: r.id, index: r.index };
  }

  /** Widgets of Library apps that are not installed (the shell sends them; the Dashboard cannot read the catalogue itself). */
  readonly library = signal<WidgetDecl[]>([]);
  /** Ask the shell to put a widget in its sidebar (set by main.tsx; absent outside the shell). */
  toShell: ((msg: { target: "sidebar" | "gallery"; app: string; widget: string; size: Size }) => void) | null = null;
  /** Add an app's widget to Mini's sidebar (through the shell, which keeps the sidebar list and its six-widget limit). */
  addToSidebar(decl: WidgetDecl, size: Size): boolean {
    if (!decl.placements?.includes("sidebar")) { this.say(`${decl.title} is not available in the sidebar.`, "warn"); return false; }
    if (!this.toShell) { this.say("Open the Dashboard in Mini to add widgets to the sidebar.", "info"); return false; }
    this.toShell({ target: "sidebar", app: decl.appId, widget: decl.id, size: size === "s" ? "s" : "m" });
    this.say(`Asked Mini to add ${decl.title} to the sidebar.`);
    return true;
  }

  replaceDoc(next: Doc): void {
    const before = this.doc.value;
    if (this.fixed.value) return;
    if (before) this.keep(before, { said: "Back to your old layout." });
    // A tile from a file of another dashboard here is one of its own: what goes by a tile's id must not mean both.
    const taken = this.pages.elsewhere(), items = next.items.map((i) => (taken && !taken.has(i.id) ? i : { ...i, id: uid() }));
    this.fromTeam = false; this.doc.value = { ...next, items, inboxSeen: before?.inboxSeen, edited: true }; this.sync(); this.saveSoon();
  }
  /** Switch the whole dashboard to a layout preset. A dashboard the organization fixed never changes. */
  applyPreset(id: PresetId): void {
    const preset = presetOf(id);
    if (!preset || !this.doc.value) return;
    if (this.fixed.value) { this.say("Your organisation sets this dashboard, so it can't be changed here.", "info"); return; }
    if (id === "default") { this.resetToDefault(); this.did("Switched to the Default layout."); return; }
    const { doc, missing } = presetDoc(id, this.decls.value);
    this.replaceDoc(doc);
    this.did(missing.length ? `Switched to ${preset.title}. Left out, because the app is not installed: ${missing.join(", ")}.` : `Switched to ${preset.title}.`);
  }
  /** Add the Today briefing and Bots to this dashboard, keeping everything already on it. */
  addCommandCenter(): void {
    const d = this.doc.value; if (!d) return;
    if (this.fixed.value) { this.say("Your organisation sets this dashboard, so it can't be changed here.", "info"); return; }
    const r = addCommandCenter(d, this.decls.value);
    if (r.doc !== d) this.show(r.doc.items.find((i) => !d.items.includes(i))?.id);
    if (r.doc !== d) this.edit(() => r.doc, { said: `${r.added.join(" and ")} taken off again.` });
    const absent = r.missing.length ? ` ${r.missing.join(", ")} was left out: Agent is not installed.` : "";
    if (r.added.length) this.did(`Added ${r.added.join(" and ")}.${absent}`);
    else this.say(`Today${r.missing.length ? "" : " and Bots"} ${r.missing.length ? "is" : "are"} already on your dashboard.${absent}`, "info");
  }
  resetToDefault(): void {
    if (this.fixed.value) return;
    this.unread = null; // the person's own word to begin again
    // With a team layout, "default" is the team's; the person's own saved dashboard goes away so it stays that way after a reload.
    const t = this.page.peek() === MAIN ? chooseDoc(null, this.team, this.decls.value) : { doc: null, fixed: false, fromTeam: false };
    const before = this.doc.value;
    const step = before ? this.keep(before, { said: "Back to your old layout." }) : null;
    const stays = () => { if (step) this.history.value = forget(this.history.value, step); };
    if (t.fromTeam && t.doc) {
      const workspace = this.loadedWorkspace;
      if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
      this.saving = this.saving.then(async () => {
        if (this.workspace() !== workspace) { stays(); this.say("Return to the previous workspace to reset its dashboard.", "info"); return; }
        // A newer edit supersedes this reset; never delete it.
        if (this.doc.value !== before) { stays(); return; }
        try {
          await (this.kv.delete ? this.kv.delete(DOC_KEY, workspace) : this.kv.set(DOC_KEY, t.doc!, workspace));
          if (this.workspace() !== workspace || this.doc.value !== before) return;
          this.pending.delete(this.slot(workspace));
          this.doc.value = t.doc; this.fromTeam = true; this.stored = null; this.sync();
        } catch (e) { stays(); this.say(`Couldn't reset your dashboard: ${asDashError(e).message}`, "warn"); }
      });
      return;
    }
    this.fromTeam = false;
    this.doc.value = { ...defaultDoc(this.decls.value), inboxSeen: this.doc.value?.inboxSeen }; this.sync(); this.saveSoon();
  }
  saveCustom(w: CustomWidget): void {
    const d = this.doc.value; if (!d || this.fixed.value) return;
    this.keep(d, { said: `${d.customs[w.id]?.title ?? w.title} is as it was before.`, tile: d.items.find((i) => i.ref.t === "custom" && i.ref.id === w.id)?.id });
    this.fromTeam = false;
    this.doc.value = upsertCustom(d, w);
    // A changed source or map reloads every instance of it.
    for (const i of d.items) if (i.ref.t === "custom" && i.ref.id === w.id) { this.registered.delete(i.id); this.scheduler.remove(i.id); }
    this.sync(); this.saveSoon();
  }
  newCustomWidget = newCustom;

  // ---------------------------------------------------------------- what a widget is
  decl(inst: Instance): WidgetDecl | undefined { return inst.ref.t === "app" ? this.decls.value.find((w) => w.appId === (inst.ref as { app: string }).app && w.id === (inst.ref as { widget: string }).widget) : undefined; }
  custom(inst: Instance): CustomWidget | undefined { return inst.ref.t === "custom" ? this.doc.value?.customs[inst.ref.id] : undefined; }

  /** The allowed sizes of an instance's widget. */
  sizesOf(inst: Instance): Size[] {
    if (inst.ref.t === "builtin") return builtinSpec(inst.ref.id)?.sizes ?? ["m"];
    if (inst.ref.t === "app") return this.decl(inst)?.sizes ?? ["s", "m", "l", "xl"];
    if (inst.ref.t === "action") return ["s", "m"];
    return ["s", "m", "l", "xl"];
  }
  titleOf(inst: Instance): string {
    if (inst.title) return inst.title;
    if (inst.ref.t === "builtin") { const pin = this.pins.current(inst); return pin ? pinTitle(pin) : builtinSpec(inst.ref.id)?.title ?? "Widget"; }
    if (inst.ref.t === "app") return this.decl(inst)?.title ?? "Widget";
    if (inst.ref.t === "action") return inst.ref.label;
    return this.custom(inst)?.title ?? "Widget";
  }
  refreshSecOf(inst: Instance): number {
    if (inst.ref.t === "builtin") return this.pins.refOf(inst) ? LIVE_SEC : builtinSpec(inst.ref.id)?.refreshSec ?? 0;
    if (inst.ref.t === "app") return this.decl(inst)?.refreshSec ?? 300;
    if (inst.ref.t === "action") return 0;
    return this.custom(inst)?.refreshSec ?? 300;
  }

  state(id: string): Signal<WState> {
    let s = this.states.get(id);
    if (!s) this.states.set(id, (s = signal<WState>({ status: "loading" })));
    return s;
  }

  // ---------------------------------------------------------------- loading widget data
  /** Keep the scheduler in step with the document: new instances start loading, removed ones stop. */
  sync(): void {
    this.schedule();
    this.dayParts.tidy(this.fromTeam);
    this.projectTiles.tidy(this.fromTeam);
  }
  private schedule(): void {
    const doc = this.doc.value; if (!doc) return;
    const aside = this.aside.peek();
    const live = new Set(doc.items.map((i) => i.id));
    for (const id of [...this.registered.keys()]) if (!live.has(id)) { this.scheduler.remove(id); this.registered.delete(id); this.states.delete(id); }
    for (const inst of doc.items) {
      // Kept for another part of the day or a project: what it showed stays, and nothing asks for it until it is back on screen.
      if (aside.has(inst.id)) { if (this.registered.delete(inst.id)) this.scheduler.remove(inst.id); continue; }
      // Re-register when what the widget loads changed (its settings, or its declaration arrived).
      const taken = !!this.stoppedTile(inst);
      const sig = JSON.stringify([inst.ref, inst.input ?? null, this.refreshSecOf(inst), this.decl(inst)?.action ?? null, this.custom(inst) ?? null, taken]);
      if (this.registered.get(inst.id) === sig) continue;
      this.registered.set(inst.id, sig);
      // A pinned action has nothing to load: it is ready, and runs when pressed.
      if (inst.ref.t === "action") { this.state(inst.id).value = { status: "ok" }; continue; }
      // What it can touch: a tile whose area was taken back is not scheduled, so nothing asks for it; what it showed stays.
      if (taken) { this.scheduler.remove(inst.id); const st = this.state(inst.id); if (st.value.busy) st.value = { ...st.value, busy: false }; continue; }
      // Back on screen soon after it was read: it shows that, and its next read comes when it would have.
      const was = this.parked.get(inst.id), since = was?.sig === sig && this.states.get(inst.id)?.peek().status === "ok" ? was.at : 0;
      this.parked.delete(inst.id);
      this.scheduler.add(inst.id, this.refreshSecOf(inst), () => this.load1(inst.id), inst.ref.t === "app" && !!this.host.widgetRead, since);
    }
    this.watchHost();
  }

  /** Tell the host which app widgets are on screen: it refreshes those (and takes their pushes) and no others. */
  private watchSig = "";
  private watchHost(): void {
    if (!this.host.widgetWatch) return;
    // Watching needs other apps' actions: while it is taken back the host would refuse the list, so none is sent (and the
    // whole list goes again once it is back).
    if (this.stopped(INVOKE_CAP)) { this.watchSig = ""; return; }
    const list = this.hidden ? [] : (this.doc.value?.items ?? []).filter((i) => i.ref.t === "app" && !this.aside.peek().has(i.id)).map((i) => ({ app: (i.ref as { app: string }).app, widget: (i.ref as { widget: string }).widget, input: i.input }));
    const sig = JSON.stringify(list);
    if (sig === this.watchSig) return;
    this.watchSig = sig;
    void this.host.widgetWatch(list).catch(() => { this.watchSig = ""; });
  }

  /** Instances whose next read was asked for by the person (Refresh, Retry): the host runs them now instead of answering from its cache. */
  private readonly forced = new Set<string>();
  refresh(id: string): void {
    const inst = this.doc.value?.items.find((i) => i.id === id);
    if (inst && this.stoppedTile(inst)) { void this.lookAgain(id); return; }
    this.dedupeCache.clear(); this.forced.add(id); this.scheduler.refresh(id);
  }
  /** Read an app's tiles again: something was just sent to it from here, and the tile that shows it should not wait its turn. */
  refreshApp(app: string): void { for (const i of this.doc.peek()?.items ?? []) if ((i.ref.t === "app" && i.ref.app === app) || (this.pins.refOf(i) && i.input?.from === app)) this.refresh(i.id); }
  /** Mini has something newer for this widget. It gives what it has, so nothing runs for it; a hidden Dashboard asks when it is back on screen. */
  widgetChanged(app: string, widget: string): void {
    for (const i of this.doc.peek()?.items ?? []) if (i.ref.t === "app" && i.ref.app === app && i.ref.widget === widget && !this.stoppedTile(i)) { this.dedupeCache.clear(); this.scheduler.refresh(i.id); }
  }
  /** Something went to an app from here: its tiles show it, and so does Recent activity. */
  sent(app: string): void { this.refreshApp(app); this.refreshRecent(); }
  /** An app goes by another name or icon now: what is on screen is drawn again with it. */
  appsRenamed(): void { this.decls.value = [...this.decls.peek()]; this.pins.appsRenamed(); this.refreshRecent(); }
  private refreshRecent(): void { for (const i of this.doc.peek()?.items ?? []) if (i.ref.t === "builtin" && i.ref.id === "activity") this.refresh(i.id); }
  /** The other tiles about the same app: what was just pressed in one of them may show in them too. */
  private refreshBeside(instId: string): void {
    const about = (i: Instance): unknown => (i.ref.t === "app" ? i.ref.app : this.pins.refOf(i) ? i.input?.from : undefined);
    const items = this.doc.peek()?.items ?? [], one = items.find((i) => i.id === instId), app = one && about(one);
    if (app) for (const i of items) if (i.id !== instId && about(i) === app) this.refresh(i.id);
  }
  /**
   * After a press changed something: the tile and those beside it are read at once, and once more a moment later. Mini gives what it
   * read before when it is asked twice within a second or is reading already, and a tile would then show the old list until its turn.
   */
  private readonly again = new Map<string, unknown>();
  private refreshAfter(instId: string): void {
    this.refresh(instId); this.refreshBeside(instId);
    const was = this.again.get(instId);
    if (was !== undefined) this.clock.clearTimer(was);
    this.again.set(instId, this.clock.setTimer(() => {
      this.refresh(instId); this.refreshRecent();
      // By then the read that was under way has ended; this one only takes what Mini has.
      this.again.set(instId, this.clock.setTimer(() => { this.again.delete(instId); this.dedupeCache.clear(); this.scheduler.refresh(instId); }, 2 * READ_AGAIN_MS));
    }, READ_AGAIN_MS));
  }
  private forgetAgain(): void { for (const t of this.again.values()) this.clock.clearTimer(t); this.again.clear(); }
  refreshAll(): void { this.dedupeCache.clear(); for (const id of this.registered.keys()) this.forced.add(id); this.scheduler.refreshAll(); void this.pullInbox(); }

  private async load1(id: string): Promise<void> {
    const inst = this.doc.value?.items.find((i) => i.id === id); if (!inst) return;
    const st = this.state(id), sig = this.registered.get(id);
    // Set to show something else since it was asked: the read for that is on its way, and this answer is not what the tile is about.
    const outdated = () => { const now = this.registered.get(id); return now !== undefined && now !== sig; };
    st.value = { ...st.value, busy: true, status: st.value.data === undefined && st.value.status !== "error" ? "loading" : st.value.status };
    try {
      const data = await this.fetchData(inst);
      // An answer to a read sent before the word never undoes the word.
      if (this.stoppedTile(inst)) { st.value = { ...st.value, busy: false }; return; }
      if (outdated()) return;
      const host = this.lastHost.get(id);
      this.readAt.set(id, this.now());
      st.value = { status: "ok", data, at: host?.updatedAt ?? this.now(), ...(host && (host.status === "stale" || host.status === "paused" || host.status === "error") ? { host: { status: host.status, reason: host.reason, updatedAt: host.updatedAt } } : {}) };
    } catch (e) {
      if (this.stoppedTile(inst)) { st.value = { ...st.value, busy: false }; return; }
      if (outdated()) return;
      // Its first answer is not there yet: the tile stays a loading one, and the scheduler reads again soon.
      if (e instanceof NotYet && st.value.data === undefined) { st.value = { status: "loading", busy: false, late: e.message }; throw e; }
      const d = asDashError(e);
      st.value = { ...st.value, busy: false, status: "error", late: undefined, error: d.message, code: d.code };
      throw e;
    }
  }

  private async fetchData(inst: Instance, look = false): Promise<unknown> {
    const r = inst.ref;
    // `look`: the person's own Refresh on a stopped tile asks once, past the stop, to see whether the area is back.
    if (this.pins.refOf(inst)) return this.pins.read(inst);
    if (r.t === "builtin") return look && r.id === "activity" ? readRecent(this, await this.host.activity(LOG_ROWS)) : this.loadBuiltin(r.id);
    if (r.t === "app") {
      const d = this.decl(inst);
      if (!d) {
        if (this.decls.value.length || this.declsNote.value === undefined) throw await this.whyNotListed(r.app, r.widget, inst.input);
        throw new Error("Dashboard cannot see the apps' widgets right now. Try again in a moment.");
      }
      // The host's widget runtime fetches it (AK19: budgets, `source` widgets, pushes); an older host lacks it and the action is run here.
      return this.readApp(d, inst.input, inst.id, look);
    }
    const c = this.custom(inst);
    if (!c) throw new Error("This widget's definition is missing. Remove it and build it again.");
    const out = await this.readNamed(c.source.action, c.source.input ?? {}, look);
    const data = applyMap(c.template, c.map, out);
    return data.updatedAt ? data : { ...data, updatedAt: this.now() };
  }

  /** Why Mini does not list an app's widget: it lists those of the apps that are on, so one that is off looks like one that is gone until its widget is read. */
  private async whyNotListed(app: string, widget: string, input: Record<string, unknown> | undefined): Promise<Error> {
    if (!this.host.widgetRead || this.runtime === "absent") return new Error(APP_GONE);
    // A host from before the runtime has no such route: nothing more is known than the list says.
    const w = await this.host.widgetRead(app, widget, input).catch((e) => { if (asDashError(e).code === "not_found") return null; throw e; });
    return w && w.status !== "off" ? new Error("Dashboard cannot see this widget right now. Try again in a moment.") : this.offError(appNameFromId(app), w?.reason);
  }
  private offError(appName: string, reason?: string): Error {
    return reason === "disabled" ? new DashError(APP_OFF, `${appName} is turned off. Turn it on in the Library to see this widget.`)
      : new Error(reason === "no_widget" ? `${appName} does not have this widget any more. Remove it from your dashboard.` : APP_GONE);
  }

  /**
   * What a widget built from an action reads. Whatever dashboard, file or layout named the action, it runs only while Mini lists it
   * as one that changes nothing. `look`: past a stop, as in `fetchData`.
   */
  async readNamed(action: string, input: Record<string, unknown>, look = false): Promise<unknown> {
    const stop = look ? null : this.stopped(INVOKE_CAP);
    if (stop) throw stop;
    const def = (await this.namedActions([action]).catch((e) => { throw new DashError(asDashError(e).code, "Mini can't say right now what this widget reads, so it was not read. Dashboard tries again soon."); })).find((a) => a.id === action);
    if (!def) throw new DashError("not_found", "What this widget reads is not here. Its app may be off or removed.");
    if (def.sideEffect !== "none") throw new DashError("forbidden", `A widget only reads, and “${def.title}” can change something. Edit the widget and pick another action.`);
    return this.host.invokeRead(action, input);
  }

  /** What Mini says of the actions this dashboard's tiles name, and of `also`. One ask serves every tile for a minute. */
  private namedList: { key: string; at: number; list: Promise<ActionDef[]> } | null = null;
  private namedActions(also: readonly string[] = []): Promise<ActionDef[]> {
    const doc = this.doc.peek();
    const ids = [...new Set([...also, ...(doc?.items ?? []).flatMap((i) => (i.ref.t === "action" ? [i.ref.action] : i.ref.t === "custom" ? doc?.customs[i.ref.id]?.source.action ?? [] : []))])].sort();
    if (!ids.length) return Promise.resolve([]);
    const key = JSON.stringify([this.contextKey(), ids]), now = this.now(), kept = this.namedList;
    if (kept?.key === key && now - kept.at < NAMED_KEEP_MS) return kept.list;
    const mine = { key, at: now, list: this.host.actions({ ids }) };
    this.namedList = mine;
    void mine.list.catch(() => { if (this.namedList === mine) this.namedList = null; });
    return mine.list;
  }

  /** What each pinned action does, by the action's id, as its app calls it. A tile says it beside the label it was given. */
  readonly pinnedDefs = signal<Record<string, ActionDef>>({});
  async loadPinnedDefs(): Promise<void> {
    const list = await this.namedActions().catch(() => null);
    if (list) this.pinnedDefs.value = Object.fromEntries(list.map((a) => [a.id, a]));
  }

  /**
   * Read one app widget. The host's widget runtime fetches it (AK19: `source` widgets, budgets, pushes) and says if it is stale or
   * paused; a host from before the runtime has no such route and the widget's action is run here instead.
   */
  async readApp(d: WidgetDecl, input: Record<string, unknown> | undefined, instId?: string, look = false): Promise<unknown> {
    const stop = look ? null : this.stopped(INVOKE_CAP);
    if (stop) throw stop;
    const viaHost = this.host.widgetRead && (d.action === "" || this.runtime !== "absent")
      ? await this.host.widgetRead(d.appId, d.id, input, instId ? this.forced.delete(instId) : false).catch((e) => {
        if (asDashError(e).code === "not_found" && d.action) { this.runtime = "absent"; return null; }
        throw e;
      })
      : null;
    if (!viaHost) return normalizeWidgetData(await this.host.invokeRead(d.action, input ?? {}));
    // Mini reads a widget as soon as it is on screen: this read may have found that one under way, with nothing to give yet.
    const epoch = this.epoch, read = this.host.widgetRead;
    const w = read && stillComing(viaHost)
      ? await firstAnswer(viaHost, () => read.call(this.host, d.appId, d.id, input, false), (ms) => new Promise((done) => { this.clock.setTimer(done, ms); }), () => epoch === this.epoch && (look || !this.stopped(INVOKE_CAP)))
      : viaHost;
    if (instId) this.lastHost.set(instId, { status: w.status, reason: w.status === "error" ? whyNotRead(w.error) : w.reason, updatedAt: w.updatedAt });
    if (w.status === "off") throw this.offError(d.appName, w.reason);
    if (w.status === "error" && w.data == null) throw new Error(w.error ? withoutTail(w.error) : "This widget could not be refreshed.");
    if (stillComing(w)) throw new NotYet(d.appName);
    if (w.data == null) throw new Error(w.status === "paused" ? (w.reason ?? "Paused: used too much") : "This widget has nothing to show yet.");
    return normalizeWidgetData(w.data);
  }

  /** The actions a person can pin (Add widget > Pinned actions): everything that does something, not the read-only ones widgets use. */
  readonly pinnable = signal<ActionDef[]>([]);
  async loadPinnable(): Promise<void> {
    try { this.pinnable.value = (await this.host.actions()).filter((a) => a.sideEffect !== "none" && a.appId !== "dev.mini.dashboard"); } catch { this.pinnable.value = []; }
  }

  /** One of the briefing's sources: an app that is missing or failing is said so, never thrown. */
  private async readSource(key: keyof typeof BRIEFING_SOURCES): Promise<AppSource> {
    const s = BRIEFING_SOURCES[key];
    const d = this.decls.value.find((w) => w.appId === s.app && w.id === s.widget);
    if (!d) return { installed: false };
    try { return { installed: true, privacy: d.privacy, data: (await this.readApp(d, s.input)) as WidgetData }; }
    catch (e) { return { installed: true, privacy: d.privacy, ...(e instanceof NotYet ? {} : { error: asDashError(e).message }) }; }
  }
  /** What Schedule says is next, for the greeting. */
  readNext(): Promise<AppSource> { return this.readSource("meetings"); }

  async loadBuiltin(id: string): Promise<unknown> {
    switch (id) {
      case "needs-you": {
        const [requests, runs, conversations] = await Promise.all([
          this.cachedRequests(),
          this.cachedAgentRuns(20).catch(() => null),
          this.readOther("agent.conversations.list.v1", { limit: 100 }).catch(() => null),
        ]);
        return { ...requests, runs: (runs as { runs?: unknown[] } | null)?.runs ?? [], conversations: (conversations as { conversations?: unknown[] } | null)?.conversations ?? [] };
      }
      case "activity": return readRecent(this, await this.cachedActivity(LOG_ROWS));
      case "today": {
        const boardScope = this.boardScope();
        // Each source is read on its own: one app that is missing or failing never takes the briefing down with it.
        const source = (key: keyof typeof BRIEFING_SOURCES) => this.readSource(key);
        const agentInstalled = this.decls.value.some((w) => w.appId === AGENT_APP);
        const runs = async (): Promise<Pick<BriefingInput, "runs" | "runsError">> => {
          try {
            const out = (await this.cachedAgentRuns(20)) as { runs?: unknown } | null;
            return { runs: Array.isArray(out?.runs) ? (out.runs as BriefingRun[]) : [] };
          } catch (e) { return agentInstalled ? { runs: [], runsError: asDashError(e).message } : { runs: null }; }
        };
        const [requests, agentRuns, bots, focus, due, recipes, meetings] = await Promise.all([
          this.cachedRequests().catch(() => null), runs(), source("bots"), source("focus"), source("due"), source("recipes"), source("meetings"),
        ]);
        const input: BriefingInput = { requests, ...agentRuns, bots, focus, due, recipes, meetings, now: this.now(), boardScope };
        return input;
      }
      case "summary": {
        const org = this.inOrg();
        const [summary, activity, tasks] = await Promise.all([
          this.host.summary(), this.cachedActivity(LOG_ROWS).catch(() => null),
          org ? this.readOther("teamboard.tasks.list.v1", { assignee: "me", limit: TASKS_MAX }).catch(() => null) : null,
        ]);
        const midnight = new Date(this.now()); midnight.setHours(0, 0, 0, 0);
        return { summary, widgets: this.decls.value.length, today: activity ? activity.filter((a) => isDone(a) && a.at >= midnight.getTime()).length : null, /* Older rows in it say that all of today is there. */ capped: !!activity && activity.length >= LOG_ROWS && activity.every((a) => a.at >= midnight.getTime()), org, tasks: taskPulse(tasks, this.now()) };
      }
      default: return null;
    }
  }

  // ---------------------------------------------------------------- doing things
  /** The workspace on screen belongs to an organisation (read from the SDK's context, so it follows a workspace switch). */
  orgWorkspace(): boolean { return this.inOrg(); }
  /** The place or the role changed: what is offered follows. */
  roleChanged(): void { this.mayWrite.value = this.readWrite(); }

  /** `context`: where to open it, when that is not here. Never taken from what a widget sent. */
  open(t: OpenTarget, context?: Context): void {
    try { this.host.openView({ app: t.app, view: t.view ?? "main", params: t.params, ...(context ? { context } : {}) }); } catch (e) { this.say(asDashError(e).message, "warn"); }
  }

  /** "Install and add" on a widget whose app is not installed: Mini installs the app from its Library, then places the widget. */
  installAndAdd(e: { appId: string; appName: string; widget: string; title: string }, size: Size): boolean {
    if (!this.toShell) { this.say(`Install ${e.appName} from Mini's Library first.`, "info"); return false; }
    this.toShell({ target: "gallery", app: e.appId, widget: e.widget, size });
    this.say(`Installing ${e.appName}. "${e.title}" goes on your Dashboard when it is ready.`);
    return true;
  }

  /** Settings, Diagnostics, Widgets: where a paused or failing widget is looked into and resumed. */
  openDiagnostics(): void { this.open({ app: "core", view: "settings", params: { section: "diagnostics" } }); }

  /** An item's button: the person pressed it, so approvals are waited for and the widget refreshes after. */
  async runAction(instId: string, a: ActionRef): Promise<boolean> {
    return this.press(instId, this.ownerOf(instId), a);
  }
  private async press(instId: string, app: string | undefined, a: ActionRef): Promise<boolean> {
    if (this.stopped(INVOKE_CAP)) { this.say(pressRefused(), "warn"); return false; }
    try {
      const no = await this.notItsOwn(app, a.id);
      if (no) { this.say(no, "warn"); return false; }
      const output = await this.host.invokePerson(a.id, a.input ?? {});
      this.refreshAfter(instId);
      const back = a.done && !nothingChanged(output) ? (await this.undoOf(a.id, output)) ?? (await this.ownUndo(app, a.undo)) : undefined;
      if (a.done) this.say(doneWithNext(a.done, output), "check", undefined, back ? () => { void this.press(instId, app, { id: back.id, input: back.input, label: "Undo" }); } : undefined);
      return true;
    } catch (e) { this.say(asDashError(e).message, "warn"); return false; }
  }

  /** The app whose widget this tile is: its buttons may only run that app's actions. None for Mini's own cards, pins and the widgets a person built. */
  private ownerOf(instId: string): string | undefined {
    const ref = this.doc.peek()?.items.find((i) => i.id === instId)?.ref;
    return ref?.t === "app" ? ref.app : undefined;
  }
  /** Why a widget of `app` may not run this action, or null (developer/widgets.md: "an action your own app declares"). */
  private async notItsOwn(app: string | undefined, id: string): Promise<string | null> {
    if (!app) return null;
    const [def] = await this.defsOf([id]);
    if (def?.appId === app) return null;
    return def || this.decls.peek().some((d) => d.appId === app) ? UNDECLARED : NO_ACTION;
  }
  /** The way back a button names itself, unless it is another app's. */
  private async ownUndo(app: string | undefined, u: ActionRef["undo"]): Promise<ActionRef["undo"]> {
    return u && !(await this.notItsOwn(app, u.id).catch(() => NO_ACTION)) ? u : undefined;
  }

  /**
   * A list pasted into a widget's box: one after the other, said once with one Undo for all. Answers for each why it was not added, or
   * null; the box says that beside the words.
   */
  async runMany(instId: string, list: readonly ActionRef[]): Promise<(string | null)[]> {
    if (this.stopped(INVOKE_CAP)) return list.map(() => pressRefused());
    const why: (string | null)[] = [], back: NonNullable<ActionRef["undo"]>[] = [], app = this.ownerOf(instId);
    for (const a of list) {
      try {
        const no = await this.notItsOwn(app, a.id);
        if (no) { why.push(no); continue; }
        const u = await this.undoOf(a.id, await this.host.invokePerson(a.id, a.input ?? {}));
        why.push(null);
        if (u) back.push(u);
      } catch (e) { why.push(asDashError(e).message); }
    }
    const added = why.filter((w) => w === null).length;
    if (!added) return why;
    this.refreshAfter(instId);
    // An Undo that left some of them would not be one.
    this.say(`${added} added`, "check", undefined, back.length === added ? () => { void this.takeBack(instId, back); } : undefined);
    return why;
  }
  private async takeBack(instId: string, back: readonly NonNullable<ActionRef["undo"]>[]): Promise<void> {
    let left = 0;
    for (const u of [...back].reverse()) { try { await this.host.invokePerson(u.id, u.input ?? {}); } catch { left++; } }
    this.refreshAfter(instId);
    if (left) this.say(left === back.length ? "They could not be taken back." : `${left} of ${back.length} could not be taken back.`, "warn");
  }

  /** The way back an action answered with, when it is another action of the same app and sends nothing out of Mini. */
  private async undoOf(actionId: string, output: unknown): Promise<ActionRef["undo"]> {
    const u = undoAnswer(output);
    if (!u) return undefined;
    const [ran, takes] = await this.defsOf([actionId, u.id]).catch(() => []);
    return ran?.appId && takes?.appId === ran.appId && takes.sideEffect !== "external" ? u : undefined;
  }
  /** What Mini says of these actions, in their order. Kept until an app comes, goes or changes (`refreshDecls`); one it does not know is asked for again. */
  private async defsOf(ids: readonly string[]): Promise<(ActionDef | undefined)[]> {
    const kept = this.actionDefs, ask = ids.filter((id) => !kept.has(id));
    if (ask.length) for (const d of await this.host.actions({ ids: ask })) kept.set(d.id, d);
    return ids.map((id) => kept.get(id));
  }

  /** A pinned action is waiting for the person to confirm it (destructive actions ask every time). */
  readonly confirming = signal<TileReview | null>(null);
  /** The last result of each pinned action, shown on its tile. */
  readonly ran = signal<Record<string, { ok: boolean; text: string }>>({});
  private actionDefs = new Map<string, ActionDef>();

  /** Tiles whose press is on its way: a second one before it is over is the same press. */
  private readonly pressing = new Set<string>();
  /** Press a pinned action. A `destructive` one asks first, every press; the host may ask again by its own rules. */
  async pressTile(instId: string): Promise<void> {
    if (this.pressing.has(instId)) return;
    this.pressing.add(instId);
    try { await this.pressOnce(instId); } finally { this.pressing.delete(instId); }
  }
  private async pressOnce(instId: string): Promise<void> {
    const workspace = this.workspace(), epoch = this.epoch;
    const r = this.doc.value?.items.find(i => i.id === instId)?.ref;
    if (workspace !== this.loadedWorkspace || r?.t !== "action") return;
    if (this.stopped(INVOKE_CAP)) { this.setRan(instId, false, pressRefused()); return; }
    let defs: ActionDef[];
    try { defs = await this.namedActions(); } catch (e) { this.say(asDashError(e).message, "warn"); return; }
    if (!this.exactTile(instId, r, workspace, epoch)) return;
    const def = defs.find((a) => a.id === r.action && (!a.appId || a.appId === r.app));
    if (!def) { this.setRan(instId, false, NO_ACTION); return; }
    if (def.sideEffect === "destructive") {
      this.confirming.value = { id: instId, label: def.title, body: def.description ?? `${def.title} cannot be undone.`, ref: r, workspace, epoch };
      return;
    }
    await this.invokeTile(instId, r);
  }
  private exactTile(id: string, ref: ActionTile, workspace: string, epoch: number): boolean {
    return this.workspace() === workspace && this.epoch === epoch &&
      this.doc.value?.items.find(i => i.id === id)?.ref === ref;
  }
  /** Run only the action and workspace that were reviewed. */
  async runTile(review: TileReview | null): Promise<void> {
    if (!review || this.confirming.value !== review) return;
    this.confirming.value = null;
    if (!this.exactTile(review.id, review.ref, review.workspace, review.epoch)) return;
    await this.invokeTile(review.id, review.ref);
  }
  private async invokeTile(instId: string, r: ActionTile): Promise<void> {
    if (this.stopped(INVOKE_CAP)) { this.setRan(instId, false, pressRefused()); return; }
    this.setRan(instId, true, "Running");
    try {
      await this.host.invokePerson(r.action, r.input ?? {});
      this.setRan(instId, true, "Done");
    } catch (e) { this.setRan(instId, false, asDashError(e).message); }
  }
  private setRan(id: string, ok: boolean, text: string): void { this.ran.value = { ...this.ran.value, [id]: { ok, text } }; if (!ok) this.say(text, "warn"); }

  empty(text: string): WidgetData { return emptyData(text); }

  // ---------------------------------------------------------------- what it can touch (core/accessTaken.ts)
  /**
   * The shell's word that the person took one of the Dashboard's areas back on the map, or put it back (`mini.on("access")`).
   * Tiles that need a lost area stop asking at once and keep what they showed; an area given back reads them again. It never
   * asks for, grants or changes access. A word about an area the Dashboard does not follow changes nothing.
   */
  access(change: AccessWord): void {
    const before = this.takenAreas.peek();
    const next = heard(before, change, this.now(), this.workspace());
    if (next === before) return;
    this.takenAreas.value = next;
    this.dedupeCache.clear();
    this.sync();
  }

  /** The record standing for `cap` in the workspace on screen, without subscribing. */
  private takenNow(cap: FollowedCap | null): Taken | undefined { return takenIn(this.takenAreas.peek(), cap, this.workspace()); }

  /** A refusal in plain words for a read the Dashboard does not make because `cap` was taken back, or null when it may read. */
  private stopped(cap: FollowedCap): DashError | null {
    return this.takenNow(cap) ? new DashError("capability_not_granted", stoppedPart(cap)) : null;
  }

  /** The area taken back that stops this tile as a whole, without subscribing. */
  private stoppedTile(inst: Instance): FollowedCap | null {
    const cap = tileNeeds(inst.ref);
    return cap && this.takenNow(cap) ? cap : null;
  }

  /** Another app's read-only action, unless other apps' actions were taken back. */
  readOther(action: string, input: unknown, at?: Context): Promise<unknown> {
    const stop = this.stopped(INVOKE_CAP);
    return stop ? Promise.reject(stop) : at ? this.host.invokeRead(action, input, at) : this.host.invokeRead(action, input);
  }

  /** The same, asked once for several tiles that read the same thing (pinned tasks all come from one list). */
  sharedRead(action: string, input: unknown): Promise<unknown> { return this.deduped(`${action}:${JSON.stringify(input)}`, () => this.readOther(action, input)); }

  /** The person's days with their titles, or null: then `readOther` with the list every app may read says it, busy blocks and all. */
  readDay(input: unknown): Promise<unknown> {
    return this.stopped(INVOKE_CAP) || !this.host.readDay ? Promise.resolve(null) : this.host.readDay(input).catch(() => null);
  }

  /** The hours the person works on some days, or null: Schedule is not here or cannot say, or other apps' actions were taken back. */
  readHours(input: unknown): Promise<unknown> {
    return this.stopped(INVOKE_CAP) || !this.host.readHours ? Promise.resolve(null) : this.host.readHours(input).catch(() => null);
  }

  /** The time the person set aside for tasks and for focus, or null, as `readHours`. */
  readBlocks(input: unknown): Promise<unknown> {
    return this.stopped(INVOKE_CAP) || !this.host.readBlocks ? Promise.resolve(null) : this.host.readBlocks(input).catch(() => null);
  }

  /** What came of the person's team meetings on some days; null when Schedule is not here or cannot say. It rejects when it could not be read. */
  readOutcomes(input: unknown): Promise<unknown> {
    return this.stopped(INVOKE_CAP) || !this.host.readOutcomes ? Promise.resolve(null) : this.host.readOutcomes(input);
  }

  /** Another app's action that changes something, on the person's press, unless other apps' actions were taken back. A question from Mini is waited for (`o`). */
  changeOther(action: string, input: unknown, o?: PressOptions): Promise<unknown> {
    const stop = this.stopped(INVOKE_CAP);
    return stop ? Promise.reject(stop) : this.host.invokePerson(action, input, o);
  }

  /** For a tile: the line it shows while stopped, or undefined. Reads the record, so the tile redraws when it comes or goes. */
  takenText(inst: Instance, st: WState): string | undefined {
    const cap = tileNeeds(inst.ref);
    const t = takenIn(this.takenAreas.value, cap, this.workspace());
    return cap && t ? takenLine(cap, t, st.data !== undefined ? st.at : null, this.now()) : undefined;
  }

  /** Open in Library: the Dashboard's own page there, at what it can reach. It only opens the page. */
  openLibrary(): void { this.open(libraryTarget(this.now())); }
  /** "Turn it on" on a tile whose app is off: that app's page in the Library, where the person does it. `n`: each press opens it again. */
  openAppPage(appId: string): void { this.open({ app: "core", view: "library", params: { appId, n: this.now() } }); }

  /**
   * The person pressed Refresh on a stopped tile: one read, past the stop, to see whether the area is back (a put-back that sent
   * no word, such as a newer yes or a line put back from the Trust ledger). Allowed, the tile shows it and every tile that
   * needs the area asks again; refused for want of the grant, the line says it looked again. Nothing asks on a timer.
   */
  private lookingFor = new Set<FollowedCap>();
  async lookAgain(id: string): Promise<void> {
    const inst = this.doc.value?.items.find((i) => i.id === id);
    const cap = inst ? this.stoppedTile(inst) : null;
    const t = cap ? this.takenNow(cap) : undefined;
    if (!inst || !cap || !t || this.lookingFor.has(cap)) return;
    const st = this.state(id);
    this.lookingFor.add(cap);
    st.value = { ...st.value, busy: true };
    try {
      const data = await this.fetchData(inst, true);
      if (this.takenAreas.peek()[cap] !== t) return;
      st.value = { status: "ok", data, at: this.now() };
      this.access({ lost: [], back: [cap] });
    } catch (e) {
      if (this.takenAreas.peek()[cap] !== t || !refusedAccess(e)) return;
      this.takenAreas.value = { ...this.takenAreas.peek(), [cap]: { ...t, lookedAt: this.now() } };
    } finally {
      this.lookingFor.delete(cap);
      if (st.value.busy) st.value = { ...st.value, busy: false };
    }
  }

  // ---------------------------------------------------------------- visibility
  private hiddenBy = new Set<string>();
  /** When the Dashboard went off screen, or null while it is on it. */
  readonly hiddenSince = signal<number | null>(null);
  setHidden(reason: string, hidden: boolean): void {
    const was = this.hiddenBy.size > 0;
    if (hidden) this.hiddenBy.add(reason); else this.hiddenBy.delete(reason);
    const is = this.hiddenBy.size > 0;
    if (is === was) return;
    this.hiddenSince.value = is ? this.now() : null;
    this.watchHost();
    if (is) { this.scheduler.pause(); void this.flush(); }
    else {
      this.minute.value = this.now();
      // The workspace changed while hidden (a `context` event): one reload covers inbox, widgets list, org and every widget.
      if (this.workspace() !== this.loadedWorkspace) { void this.load(); return; }
      this.lastResumeAt = this.now();
      this.dayParts.follow(); // before the catch-up, so it reads the tiles of this part of the day
      this.scheduler.resume();
      if (this.docOwed) void this.adopt().then(() => this.pullInbox()); else void this.pullInbox();
      void this.refreshDecls(true, false);
      void this.portalChanged(true);
    }
  }
  get hidden(): boolean { return this.hiddenBy.size > 0; }
  /** The apps' widgets may have changed while hidden (`apps.changed`, `context`): the ask on show skips the 20 s throttle, once. */
  oweDecls(): void { this.declsAt = -Infinity; }
  focused(): void {
    if (this.hidden) return;
    const now = this.now();
    if (now - this.lastResumeAt < Store.RESUME_COALESCE_MS) return;
    this.lastResumeAt = now;
    this.minute.value = now;
    this.scheduler.onFocus();
    void this.pullInbox();
    void this.refreshDecls(true, false);
  }

  // ---------------------------------------------------------------- first-run checklist and pulse strip
  /** The setup checklist's saved state; null until read, so it never flashes in and out. */
  readonly setup = signal<SetupFlags | null>(null);
  /** What the pulse strip summarizes: pending requests and recent activity, read with the access Dashboard already has. */
  readonly pulse = signal<PulseData | null>(null);

  private kvSafe(op: () => Promise<unknown>): Promise<unknown> { return Promise.resolve().then(op).catch(() => undefined); }

  async loadSetup(): Promise<void> {
    const ws = this.workspace();
    const [dismissed, progress] = await Promise.all([this.kvSafe(() => this.kv.get(SETUP_DISMISSED_KEY, ws)), this.kvSafe(() => this.kv.get(SETUP_PROGRESS_KEY, ws))]);
    // A step done while the read was in flight stays done.
    const read = readSetup(dismissed, progress), cur = this.setup.value;
    this.setup.value = cur ? { dismissed: read.dismissed || cur.dismissed, asked: read.asked || cur.asked, explored: read.explored || cur.explored, goals: [...new Set([...read.goals, ...cur.goals])] } : read;
    this.heardGoals(this.shellGoals);
  }

  /** A step the layout cannot show by itself happened (asked the agent, opened the widget gallery). */
  noteSetup(step: SetupProgress): void {
    const cur = this.setup.value ?? readSetup(false, null);
    if (cur[step]) return;
    const next = { ...cur, [step]: true };
    this.setup.value = next;
    const ws = this.workspace();
    void this.kvSafe(() => this.kv.set(SETUP_PROGRESS_KEY, savedSetup(next), ws));
  }

  /** The first card started a goal: remembered once, so the card can step back after the second (core/firstCard.ts). */
  noteGoal(id: string): void {
    const cur = this.setup.value ?? readSetup(false, null);
    if (cur.goals.includes(id)) return;
    const next = { ...cur, goals: [...cur.goals, id] };
    this.setup.value = next;
    const ws = this.workspace();
    void this.kvSafe(() => this.kv.set(SETUP_PROGRESS_KEY, savedSetup(next), ws));
  }

  /** Goals started from first run or the command bar, as the shell tells them. */
  heardGoals(ids: readonly string[]): void {
    this.shellGoals = ids;
    const cur = this.setup.value;
    if (!cur || ids.every((id) => cur.goals.includes(id))) return;
    this.setup.value = { ...cur, goals: [...new Set([...ids, ...cur.goals])] };
  }
  private shellGoals: readonly string[] = [];

  /** The apps this workspace has, for the first card's goals; null when the host will not say. */
  readonly installed = signal<string[] | null>(null);
  async loadInstalled(): Promise<void> {
    const epoch = this.epoch;
    const out = await this.host.summary().catch(() => null);
    if (out && epoch === this.epoch) this.installed.value = [...new Set([...out.apps.map((a) => a.id), ...this.decls.value.map((d) => d.appId)])];
  }

  /** Whether the Agent has a model to think with (`agent.ready.v1`); null when it is not there, or too old to say. */
  readonly agentModel = signal<boolean | null>(null);
  async loadAgentModel(): Promise<boolean | null> {
    const epoch = this.epoch;
    const out = (await this.readOther("agent.ready.v1", {}).catch(() => null)) as { model?: unknown } | null;
    const model = typeof out?.model === "boolean" ? out.model : null;
    if (epoch === this.epoch) this.agentModel.value = model;
    return model;
  }

  /** What the first card offers has been asked for once, so its goals are drawn whole instead of filling in. */
  readonly firstRead = signal(false);
  /** The Agent has been asked about its model, or there was no answer: until then the card gives no count of what is set up. */
  readonly modelRead = signal(false);
  async loadFirst(): Promise<void> {
    if (!this.setup.value || this.setup.value.dismissed) return;
    void this.loadAgentModel().finally(() => { this.modelRead.value = true; });
    await this.loadInstalled();
    this.firstRead.value = true;
  }

  /**
   * With the dashboard itself, on the way to its first drawing: whether the first card shows and what it offers, so the card comes
   * with the widgets instead of pushing them down a second later. The dashboard waits FIRST_WAIT_MS for it at most. The Agent,
   * which may still be starting, is asked by the card once it is there (`loadFirst`).
   */
  private async beforeFirst(): Promise<void> {
    if (this.setup.value) return;
    const epoch = this.epoch;
    const read = this.loadSetup().then(async () => {
      if (this.setup.value?.dismissed) return;
      await this.loadInstalled();
      if (epoch === this.epoch) this.firstRead.value = true;
    }).catch(() => undefined);
    await new Promise<void>((done) => {
      const late = this.clock.setTimer(done, FIRST_WAIT_MS);
      void read.then(() => { this.clock.clearTimer(late); done(); });
    });
  }

  /** Team today (ui/TeamToday.tsx), the team's dates (ui/TeamDates.tsx) and its goals (ui/Goals.tsx): whether this person hid the card in this workspace. Null until it is read. */
  readonly teamHidden = signal<boolean | null>(null);
  readonly datesHidden = signal<boolean | null>(null);
  readonly goalsHidden = signal<boolean | null>(null);
  async loadTeam(): Promise<void> {
    const ws = this.workspace(), epoch = this.epoch;
    const [team, dates, goals] = await Promise.all([TEAM_HIDDEN_KEY, DATES_HIDDEN_KEY, GOALS_HIDDEN_KEY].map((key) => this.kvSafe(() => this.kv.get(key, ws))));
    if (epoch === this.epoch) batch(() => { this.teamHidden.value = team === true; this.datesHidden.value = dates === true; this.goalsHidden.value = goals === true; });
  }
  showTeam(on: boolean): void { this.teamHidden.value = !on; this.keepHidden(TEAM_HIDDEN_KEY, !on); }
  showDates(on: boolean): void { this.datesHidden.value = !on; this.keepHidden(DATES_HIDDEN_KEY, !on); }
  showGoals(on: boolean): void { this.goalsHidden.value = !on; this.keepHidden(GOALS_HIDDEN_KEY, !on); }
  private keepHidden(key: string, hidden: boolean): void {
    void this.kv.set(key, hidden, this.workspace()).catch((e) => this.say(`Couldn't save that: ${asDashError(e).message}`, "warn"));
  }

  /** Hide the checklist for good in this workspace. The toast offers it back, for a press that was not meant. */
  dismissSetup(): void {
    this.hideSetup(true);
    this.say("First steps are off your Dashboard.", "check", undefined, () => this.hideSetup(false));
  }
  private hideSetup(dismissed: boolean): void {
    this.setup.value = { ...(this.setup.value ?? readSetup(false, null)), dismissed };
    const ws = this.workspace();
    void this.kvSafe(() => this.kv.set(SETUP_DISMISSED_KEY, dismissed, ws));
  }

  async loadPulse(): Promise<void> {
    const [requests, activity, runs] = await Promise.all([this.cachedRequests().catch(() => null), this.cachedActivity(LOG_ROWS).catch(() => null), this.cachedAgentRuns(20).catch(() => null)]);
    this.pulse.value = { requests, activity, at: this.now(), runs: (runs as { runs?: unknown[] } | null)?.runs ?? null };
    // Only while the first card shows, and only until the answer is yes: a model connected meanwhile ticks its step.
    if (this.firstRead.value && !this.setup.value?.dismissed && this.agentModel.value !== true) void this.loadAgentModel();
  }

  // ---------------------------------------------------------------- answering in place (NTF-05)
  /**
   * The person pressed Approve or Deny on a waiting request: Mini's own card takes the answer, and this widget does not hear
   * the host's `request.decided` for another app's request. So it reads the waiting list again every ANSWER_POLL_MS, for at
   * most ANSWER_WATCH_MS, and redraws the widget once that request has left it, so its row clears in place. It reads only
   * what the widget already reads, and stops on its own.
   */
  watchAnswer(instId: string, requestId: string): void {
    this.answering.set(requestId, { inst: instId, until: this.clock.now() + ANSWER_WATCH_MS });
    this.armAnswerWatch();
  }

  /** Whether a request is still being watched for its answer (tests). */
  watchingAnswer(requestId: string): boolean { return this.answering.has(requestId); }

  private armAnswerWatch(): void {
    if (this.answerTimer !== null || this.answering.size === 0) return;
    this.answerTimer = this.clock.setTimer(() => { this.answerTimer = null; void this.answerTick(); }, ANSWER_POLL_MS);
  }

  private async answerTick(): Promise<void> {
    const now = this.clock.now();
    for (const [id, w] of this.answering) if (w.until <= now) this.answering.delete(id);
    if (this.answering.size === 0) return;
    const res = await this.host.requests().catch(() => null);
    if (res?.ok) {
      const still = new Set(res.requests.map((r) => r.id));
      const done = new Set<string>();
      for (const [id, w] of this.answering) if (!still.has(id)) { this.answering.delete(id); done.add(w.inst); }
      for (const inst of done) this.refresh(inst);
    }
    this.armAnswerWatch();
  }

  dispose(): void {
    this.stopParts();
    this.scheduler.dispose(); if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.answerTimer !== null) this.clock.clearTimer(this.answerTimer);
    this.forgetAgain();
    this.answerTimer = null; this.answering.clear();
  }
}

export { appKey };

/** NTF-05: how often a pressed request is looked for again, and for how long at most (the host's requests last ten minutes). */
export const ANSWER_POLL_MS = 2_000;
export const ANSWER_WATCH_MS = 3 * 60_000;

/** Use the board’s configured completed column, or its last column for legacy responses. */
function taskPulse(value: unknown, now: number): { open: number; due: number; /** There may be more than were read. */ more: boolean } | null {
  if (!value || typeof value !== "object" || !("tasks" in value) || !Array.isArray(value.tasks) || !("board" in value) || !value.board || typeof value.board !== "object" || !("columns" in value.board) || !Array.isArray(value.board.columns)) return null;
  const columns: unknown[] = value.board.columns;
  const last = columns[columns.length - 1];
  if (!last || typeof last !== "object" || !("id" in last) || typeof last.id !== "string") return null;
  const until = new Date(now); until.setDate(until.getDate() + 6);
  const date = `${until.getFullYear()}-${String(until.getMonth() + 1).padStart(2, "0")}-${String(until.getDate()).padStart(2, "0")}`;
  const configured = "doneColumn" in value.board ? value.board.doneColumn : undefined;
  const complete = typeof configured === "string" && configured && columns.some((column) =>
    column && typeof column === "object" && "id" in column && column.id === configured,
  ) ? configured : last.id;
  const open = value.tasks.filter((task: unknown) => task && typeof task === "object" && "columnId" in task && typeof task.columnId === "string" && task.columnId !== complete);
  return { open: open.length, due: open.filter((task: { due?: unknown }) => typeof task.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(task.due) && task.due <= date).length, more: value.tasks.length >= TASKS_MAX };
}
