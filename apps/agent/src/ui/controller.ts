// UI-side state for the Agent app: conversations, runs, the session (with its follow-up queue), composer options.
// The state's types live in uiState.ts; the bot actions (Bot Studio, responsibilities, Save as recipe) in
// controllerBots.ts; images, rewinding a turn and bot schedules have pure helpers of their own.
import type { InitInfo, Mini } from "@mini/sdk";
import { estimateTokens, shouldCompact } from "../core/compact";
import { RunSlots } from "../core/control";
import { MAIN_BRANCH_ID, branchFromItem, forkConversation, switchBranch } from "../core/branch";
import { rewindFiles, type RewindFilesOptions } from "../core/rewind-files";
import { AgentSession, compactChat, errMessage, runTurn, type FollowUp, type Queued, type SessionState } from "../core/loop";
import { hasLaunch, mergeAttachments, parseLaunch, stricterMode, type Launch } from "../core/launch";
import { splitFiles } from "../core/files";
import { MemoryEngine, type ChatForget, type MemoryContext, type MemoryType, type SaveResult, type ScopeKind } from "../core/memory";
import { readSettings } from "../core/settings";
import { parseSlash, skillAttachment } from "../core/skills";
import { AgentStore, K, convSummary, titleFrom } from "../core/store";
import { INTERACTION_MODES, type ActionInfo, type AgentEvent, type AgentPlatform, type BudgetQuestion, type ContextAttachment, type Conversation, type InteractionMode, type Mode, type PermissionRule, type PinnedContextItem, type PromptTemplate, type RewindFilesResult, type RewindPlanStep, type Run, type RunSummary, type Thinking, type TodoItem } from "../core/types";
import { asActions, asModels, modelKey, parseModelKey, windowFor } from "../platform/common";
import { createUiPlatform } from "../platform/ui";
import type { EffortLevel } from "@mini/kit";
import { EFFORT_KEY, effortFor, isEffort, thinkingFor } from "./effort";
import { BotActions, type RecoverBotOptions } from "./controllerBots";
import { IMAGE_ERRORS, MAX_IMAGES, blobOf, imageAttachment, imageFromOutput, imageLabel, readImage, uniqueLabel } from "./images";
import { LIVE_POLL_MS, WAKE_DEBOUNCE_MS, needsLivePoll, nextPollDelay, viewVisible, type LiveInputs } from "./livesync";
import { rewindTo } from "./rewind";
import { usageLast7Days, type AttachSource, type ContextMeter, type DeleteChoices, type DeleteOutcome, type DeletePreview, type MemorySheetState, type ProjectChoice, type QueuedTask, type UiState, type BotStudioTab, type ChatFilter, type InspectorTab } from "./uiState";

export * from "./uiState";
export { recipeIdFor } from "./controllerBots";

const STOP_KEY = K.stop;
const LAST_CONV = "ui:lastConversation";
/** A waiting start older than this is from a view that is gone. */
const QUEUED_FRESH_MS = 20_000;
/** While the Tasks view is open, a burst of run events refreshes it once, this long after the last one. */
const TASKS_REFRESH_MS = 300;
/** A bot's unsent-message journal keeps its images only while it stays this small (one storage value holds 1 MiB). */
const OUTBOX_MAX_CHARS = 700_000;
const idleSession = (): SessionState => ({ running: false, queue: [] });

/** The settings a bot run never changes (it holds the bot's claim): saved from this view, they win over a run's older copy. */
const BOT_SETTINGS = ["botRole", "botInstructions", "botMode", "botModel", "botTriageModel", "botScheduleHint", "botAllowedActions", "botPersona", "botFallbackModel", "botThinking", "botMaxSteps", "botTokenBudget", "botMaxRunsPerHour", "botCircuitThreshold", "botSkills", "botTriggers", "botHandoffs"] as const;
/** The person's own prompt templates (this app's storage for the person). */
const TEMPLATES_KEY = "ui:promptTemplates";
const MAX_TEMPLATES = 50;
const MAX_PINS = 20;
const MAX_RULES = 100;
const BRANCH_REASONS: Record<string, string> = {
  busy: "Wait for the run to finish before changing branches.",
  not_found: "That message is no longer in this chat.",
  item_not_found: "That message is no longer in this chat.",
  compacted: "That part of the chat was summarised; a branch can only start after the summary.",
};
const partId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
type BotSettings = Partial<Pick<Conversation, (typeof BOT_SETTINGS)[number]>>;
const sameSettings = (c: Conversation, edits: BotSettings) => (Object.keys(edits) as (keyof BotSettings)[]).every((k) => JSON.stringify(c[k] ?? null) === JSON.stringify(edits[k] ?? null));

/**
 * Agent panes of one window share an origin: a run started, stopped or steered in one wakes the others at once. Only
 * inside an app frame (tests and standalone pages run several controllers in one process, which must not wake each other).
 */
function openLiveChannel(onMessage: () => void): BroadcastChannel | undefined {
  try {
    if (typeof window === "undefined" || window.parent === window || typeof BroadcastChannel === "undefined") return undefined;
    const ch = new BroadcastChannel("mini.agent.live");
    ch.onmessage = () => onMessage();
    return ch;
  } catch {
    return undefined;
  }
}

/** Most characters of a page, file or terminal attachment that go with a message. */
export const ATTACH_MAX_CHARS = 40_000;

/** What restoring a checkpoint's files did (or, for a dry run, would do). `steps` is the plan, file by file. */
export type RestoreFilesResult = Pick<RewindFilesResult, "restored" | "errors"> & Partial<Omit<RewindFilesResult, "restored" | "errors">> & { steps?: RewindPlanStep[] };

export class Controller {
  readonly store: AgentStore;
  readonly memory: MemoryEngine;
  /** The limit on runs at once, shared by every chat's session. */
  readonly slots: RunSlots;
  private sessionMap = new Map<string, AgentSession>();
  private draftSession: AgentSession | undefined;
  /** Sessions of new chats that started but whose chat does not exist yet, in the order they started. */
  private pending: AgentSession[] = [];
  private lastQueued = "";
  private platform: AgentPlatform;
  private budgetResolve: ((a: "continue" | "stop") => void) | undefined;
  private listeners = new Set<() => void>();
  /** Bot Studio, responsibilities, a bot's working state and Save as recipe (controllerBots.ts). */
  private readonly bots: BotActions;
  /**
   * Bot settings saved here, so a copy of the chat read before they were saved cannot undo them (see `withListFields`).
   * Dropped once the chat is read again: opened, a copy with them arrives, or a run or compaction of it starts here.
   */
  private botEdits = new Map<string, BotSettings>();
  // ---- live sync (zero idle work): events wake the view; a timer runs only while a run is live and the view is seen
  private liveStarted = false;
  private disposed = false;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private pollDelay = LIVE_POLL_MS;
  private wakeTimer: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<boolean> | undefined;
  private syncAgain = false;
  private shellVisible = true;
  private liveOffs: (() => void)[] = [];
  private channel: BroadcastChannel | undefined;
  private draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private pendingDrafts = new Map<string, string>();
  private newChatDraft = "";
  // ---- the Tasks view refreshes on events while it is open (no interval): how many are open, one load at a time
  private tasksWatchers = 0;
  private tasksTimer: ReturnType<typeof setTimeout> | undefined;
  private tasksLoading: Promise<void> | undefined;
  private tasksAgain = false;
  /** Tells entries in the shared "waiting" list apart from other views'. */
  private readonly owner = `v${Math.random().toString(36).slice(2, 8)}`;
  /** The person picked an effort in this view, so the saved one must not overwrite it when it arrives. */
  private effortPicked = false;
  /** Attachments whose text was cut at `ATTACH_MAX_CHARS`, and how long it really was. */
  private cutAttachments = new WeakMap<ContextAttachment, number>();
  state: UiState;

  constructor(readonly mini: Mini, readonly init: InitInfo) {
    const platform = createUiPlatform({ mini, token: init.token, hostUrl: init.hostUrl, onEvent: (e) => this.onEvent(e), onBudget: (q, signal) => this.askBudget(q, signal) });
    this.platform = platform;
    this.store = new AgentStore(platform.store);
    const ctl = this;
    this.bots = new BotActions({
      mini, store: this.store, kv: platform.store,
      get state() { return ctl.state; },
      set: (patch) => this.set(patch),
      open: (id) => this.open(id),
      announce: () => this.announce(),
      patchConv: (id, patch) => this.patchConv(id, patch),
      runBotTurn: (convId, text, extra, onRun, signal) => runTurn(this.platform, {
        text, conversationId: convId, mustExist: true,
        options: { ...this.runOptions(convId), ...extra },
        ...(signal ? { signal } : {}),
        ...(onRun ? { onRun: (run: Run) => onRun(run) } : {}),
      }),
    });
    const cfg = readSettings(init.settings);
    this.memory = new MemoryEngine({ kv: platform.store, person: platform.personStore, config: cfg.memoryConfig });
    this.slots = new RunSlots(() => readSettings(this.mini.settings).maxRuns);
    this.state = {
      ready: false,
      convs: [],
      runs: {},
      session: idleSession(),
      sessions: {},
      slots: { limit: cfg.maxRuns, running: 0, queued: 0 },
      tasks: { loaded: false, runs: [], queued: [], days: [], totals: { runs: 0, input: 0, output: 0 }, pausing: [] },
      search: { query: "", hits: null },
      showArchived: false,
      models: [],
      modelsLoaded: false,
      actions: [],
      mode: cfg.mode,
      model: cfg.model,
      research: cfg.research,
      attachments: [],
      thinking: cfg.thinking,
      effort: effortFor(cfg.thinking),
      skills: [],
      compacting: false,
      memory: { open: false, loading: false, items: [], personWide: false, ctx: {} },
      contexts: null,
      ensemble: false,
      interactionMode: cfg.interactionMode,
      fallbackModel: cfg.fallbackModel,
      chatFilter: "all",
      paletteOpen: false,
      shortcutsOpen: false,
      inspectorOpen: false,
      inspectorTab: "run",
      studioOpen: false,
      studioTab: "overview",
      queuedMessages: {},
      templates: [],
      deadLetters: [],
    };
    this.slots.onChange(() => {
      this.set({ slots: { limit: this.slots.limit, running: this.slots.running, queued: this.slots.queued } });
      void this.publishQueued();
    });
    mini.on("settings", (v) => {
      // A higher limit starts runs that were waiting; a new default mode only applies to the next chat.
      this.slots.pump();
      this.set({ slots: { limit: this.slots.limit, running: this.slots.running, queued: this.slots.queued } });
      if (!this.anyRunning()) this.set({ mode: readSettings(v).mode });
      if (readSettings(v).fallbackModel !== this.state.fallbackModel) this.set({ fallbackModel: readSettings(v).fallbackModel });
    });
  }

  /** What each new run starts with: the composer's choices (clamped/pinned by Bot Studio settings on a bot chat) and the app's settings. */
  private runOptions(conversationId?: string) {
    const conv = conversationId
      ? (this.state.conv?.id === conversationId ? this.state.conv : this.state.convs.find((c) => c.id === conversationId))
      : this.state.conv;
    const chosenModel = conv?.bot && conv.botModel ? conv.botModel : this.state.model;
    const pm = parseModelKey(chosenModel);
    const cfg = readSettings(this.mini.settings);
    const mode = conv?.bot && conv.botMode ? stricterMode(this.state.mode, conv.botMode) : this.state.mode;
    // The chat's rules, pins and plan come from the open copy; a run in another chat reads its own from storage.
    const full = this.state.conv && (!conversationId || this.state.conv.id === conversationId) ? this.state.conv : undefined;
    const fallback = (full?.bot && full.botFallbackModel) || this.state.fallbackModel;
    const plan = full?.activePlan?.status === "approved" || full?.activePlan?.status === "executing" ? full.activePlan : undefined;
    return {
      mode,
      provider: pm.provider,
      model: pm.model,
      research: this.state.research,
      maxSteps: this.maxSteps(),
      thinking: this.state.thinking,
      contextWindow: windowFor(this.state.models, pm.provider, pm.model),
      tokenBudget: cfg.tokenBudget,
      memory: cfg.memory,
      memoryConfig: cfg.memoryConfig,
      rememberTasks: cfg.rememberTasks,
      autoCompact: cfg.autoCompact,
      tzOffsetMinutes: -new Date().getTimezoneOffset(),
      context: { workspace: this.mini.context?.workspace, project: this.mini.context?.project, workspaceName: this.state.workspaceName, org: this.mini.context?.org },
      origin: "ui" as const,
      // Always sent, "act" included: an explicit mode overrides a stored `conv.interactionMode` (e.g. "plan" after approving a plan).
      interactionMode: this.state.interactionMode,
      ...(fallback ? { fallbackModel: fallback } : {}),
      ...(full?.permissionRules?.length ? { permissionRules: full.permissionRules } : {}),
      ...(full?.pinnedContext?.length ? { pinnedContext: full.pinnedContext } : {}),
      ...(plan ? { activePlan: plan } : {}),
    };
  }

  private makeSession(conversationId?: string): AgentSession {
    const sess: AgentSession = new AgentSession(
      this.platform,
      () => this.runOptions(conversationId),
      conversationId,
      (st) => this.onSession(sess, st),
      this.slots,
      () => readSettings(this.mini.settings).followUp,
      async (q, id) => {
        if (!id) throw new Error("No conversation for recovery");
        const outbox = await this.platform.store.get<Queued[]>(K.outbox(id));
        if (q.id.startsWith("out_")) {
          if (this.state.conv?.id === id) this.set({ failedSend: outbox?.[0] });
          return;
        }
        if (this.state.conv?.id === id) this.set({ failedSend: q });
        await this.platform.store.set(K.failedSend(id), q);
      },
      async (q, id) => {
        if (!id || !q.id.startsWith("out_")) return;
        const remaining = await this.store.updateOutbox<Queued>(id, (items) => items.filter((item) => item.id !== q.id));
        if (this.state.conv?.id === id && this.state.failedSend?.id === q.id) this.set({ failedSend: remaining[0] });
      },
    );
    return sess;
  }

  /** The session of the open chat (a new one for a chat that has none yet). */
  get session(): AgentSession {
    const id = this.state.conv?.id;
    if (id) {
      let s = this.sessionMap.get(id);
      if (!s) this.sessionMap.set(id, (s = this.makeSession(id)));
      return s;
    }
    return (this.draftSession ??= this.makeSession(undefined));
  }

  private sessionOf(convId: string): AgentSession | undefined {
    return this.sessionMap.get(convId);
  }

  private anyRunning(): boolean {
    return Object.values(this.state.sessions).some((x) => x.running);
  }

  /** Every conversation with a turn going or waiting. */
  runningConversations(): Set<string> {
    return new Set(Object.entries(this.state.sessions).filter(([, v]) => v.running).map(([k]) => k));
  }

  private currentSessionState(): SessionState {
    const id = this.state.conv?.id;
    const s = id ? this.sessionMap.get(id) : this.draftSession;
    return s ? s.snapshot : idleSession();
  }

  /** What a message sent while a run is going does by default: queue it, or steer the run (the setting). */
  followUpDefault(): FollowUp {
    return readSettings(this.mini.settings).followUp;
  }

  maxSteps(): number {
    return readSettings(this.mini.settings).maxSteps;
  }

  /** The chosen model's context window, when the host says. */
  window(): number | undefined {
    const pm = parseModelKey(this.state.model);
    return windowFor(this.state.models, pm.provider, pm.model);
  }

  /** How full the open conversation's context is (what the provider reported last, or an estimate). */
  contextMeter(): ContextMeter | undefined {
    const conv = this.state.conv;
    const window = this.window();
    if (!conv || !window) return undefined;
    const rec = conv.context;
    const estimated = !rec || rec.estimated === true;
    const used = rec && !rec.estimated ? rec.used : Math.max(rec?.used ?? 0, estimateTokens(conv.history));
    if (!used) return undefined;
    return { used, window, ratio: used / window, estimated, near: shouldCompact(used, window), ...(rec?.breakdown ? { breakdown: rec.breakdown } : {}) };
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  set(patch: Partial<UiState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  dispose() {
    this.disposed = true;
    this.bots.dispose();
    this.stopPoll();
    clearTimeout(this.wakeTimer);
    clearTimeout(this.tasksTimer);
    this.tasksWatchers = 0;
    for (const off of this.liveOffs.splice(0)) { try { off(); } catch { /* already gone */ } }
    try { this.channel?.close(); } catch { /* closed */ }
    this.channel = undefined;
  }

  // ---------------------------------------------------------------- loading

  async load(opts: { conversationId?: string; openLast?: boolean } = {}) {
    const [convs] = await Promise.all([this.store.listConversations().catch(() => []), this.loadModels(), this.loadActions(), this.loadSkills(), this.loadEffort()]);
    this.set({ convs, ready: true });
    void this.loadTemplates();
    let id = opts.conversationId;
    if (!id && opts.openLast) {
      const last = await this.mini.kv.get<string>(LAST_CONV).catch(() => undefined);
      id = last && convs.some((c) => c.id === last) ? last : convs[0]?.id;
    }
    if (id) await this.open(id);
    this.startLiveSync();
  }

  async loadModels() {
    try {
      const models = asModels(await this.mini.model.models());
      const keys = models.map(modelKey);
      let model = this.state.model;
      if (model && !keys.includes(model)) {
        // A bare model id from settings: find it under any provider.
        const m = models.find((x) => x.id === model);
        model = m ? modelKey(m) : "";
      }
      if (!model) {
        const d = models.find((m) => m.default) ?? models[0];
        model = d ? modelKey(d) : "";
      }
      this.set({ models, model, modelsLoaded: true, modelsError: undefined });
    } catch (e) {
      this.set({ models: [], modelsLoaded: true, modelsError: errMessage(e) });
    }
  }

  async loadSkills() {
    try {
      this.set({ skills: (await this.platform.listSkills?.()) ?? [] });
    } catch {
      this.set({ skills: [] });
    }
  }

  async loadActions() {
    try {
      let list: ActionInfo[];
      try {
        list = asActions(await this.mini.cap("actions.invoke", "list", {}));
      } catch {
        list = asActions(await this.mini.actions.list());
      }
      this.set({ actions: list });
    } catch {
      this.set({ actions: [] });
    }
  }

  /** Context sources the composer can offer, from the installed apps' read actions. */
  attachSources(): AttachSource[] {
    const out: AttachSource[] = [];
    const find = (re: RegExp) => this.state.actions.filter((a) => re.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0];
    const page = find(/^browser\.read\.v\d+$/);
    if (page) out.push({ kind: "page", label: "This page", icon: "doc", action: page.id });
    const term = find(/^terminal\.(output|read|buffer|last)[a-z_]*\.v\d+$/);
    if (term) out.push({ kind: "terminal", label: "Terminal output", icon: "term", action: term.id });
    const file = find(/^(files|editor|fs)\.(read|open)[a-z_]*\.v\d+$/);
    if (file) out.push({ kind: "file", label: "File", icon: "file", action: file.id, needsPath: true });
    const shot = find(/^browser\.screenshot\.v\d+$/);
    if (shot) out.push({ kind: "image", label: "Browser screenshot", icon: "window", action: shot.id });
    return out;
  }

  async attach(src: AttachSource, path?: string) {
    this.set({ attaching: src.kind, error: undefined });
    try {
      const res = await this.mini.invoke(src.action, src.needsPath ? { path } : {});
      if (res.status !== "ok") throw new Error(res.status === "denied" ? res.error.message : "Waiting for approval to read it.");
      if (src.kind === "image") {
        // A screenshot goes through the same checks and shrinking as a picture the person pastes.
        const shot = imageFromOutput(res.output);
        if (!shot) throw new Error("it did not return an image");
        if (this.state.attachments.filter((a) => a.kind === "image").length >= MAX_IMAGES) throw new Error(IMAGE_ERRORS.tooMany);
        const img = await readImage(blobOf(shot));
        this.set({ attachments: [...this.state.attachments, imageAttachment(uniqueLabel(src.label, this.state.attachments), img)] });
        return;
      }
      const out = res.output as Record<string, unknown> | string;
      const text = typeof out === "string" ? out : String(out?.text ?? out?.content ?? out?.output ?? JSON.stringify(out, null, 1));
      const label =
        src.kind === "page" && typeof out === "object" && (out?.title || out?.url)
          ? String(out.title ?? out.url).slice(0, 40)
          : src.kind === "file" && path
            ? path.split("/").pop() || path
            : src.label;
      const a: ContextAttachment = { kind: src.kind, label, text: text.slice(0, ATTACH_MAX_CHARS) };
      if (text.length > ATTACH_MAX_CHARS) this.cutAttachments.set(a, text.length);
      this.set({ attachments: [...this.state.attachments.filter((x) => !(x.kind === a.kind && x.label === a.label)), a] });
    } catch (e) {
      this.set({ error: `Could not attach ${src.label.toLowerCase()}: ${errMessage(e)}` });
    } finally {
      this.set({ attaching: undefined });
    }
  }

  /** How long an attachment's text was before it was cut to fit, when it was cut. */
  attachmentCut(a: ContextAttachment): number | undefined {
    return this.cutAttachments.get(a);
  }

  detach(i: number) {
    this.set({ attachments: this.state.attachments.filter((_, j) => j !== i) });
  }

  /**
   * Images the person pasted, dropped or picked: each is checked, scaled down when it is big, and added as a chip. What
   * cannot be attached (not an image, too large, too many) is said in the composer; the rest are still attached.
   */
  async attachImageFiles(files: readonly File[], label = "Image"): Promise<number> {
    const errors: string[] = [];
    let added = 0;
    this.set({ attaching: "image", error: undefined });
    try {
      for (const f of files) {
        if (this.state.attachments.filter((a) => a.kind === "image").length >= MAX_IMAGES) {
          errors.push(IMAGE_ERRORS.tooMany);
          break;
        }
        try {
          const img = await readImage(f);
          this.set({ attachments: [...this.state.attachments, imageAttachment(uniqueLabel(imageLabel(f, label), this.state.attachments), img)] });
          added++;
        } catch (e) {
          errors.push(`${imageLabel(f, label)}: ${errMessage(e)}`);
        }
      }
    } finally {
      this.set({ attaching: undefined, ...(errors.length ? { error: [...new Set(errors)].join(" ") } : {}) });
    }
    return added;
  }

  // ---------------------------------------------------------------- hand-off from other views

  /**
   * Take a hand-off (view params, `view.params` or `palette.ask`): attach its context as chips and prefill the composer.
   * The message is only sent when the hand-off asks for it (`send: true`, or the palette) and a model is available;
   * otherwise it waits in the composer for the person to read and send.
   */
  applyLaunch(l: Launch) {
    if (!hasLaunch(l)) return;
    const attachments = mergeAttachments(this.state.attachments, l.attachments);
    // RC4: a hand-off can make the run stricter (a read-only recipe), never looser than the person's own mode.
    if (l.mode) this.set({ mode: stricterMode(this.state.mode, l.mode) });
    if (l.send && l.prefill.trim() && this.state.models.length) {
      this.set({ attachments });
      void this.send(l.prefill, { literal: true });
      return;
    }
    this.set({ attachments, ...(l.prefill ? { prefill: { text: l.prefill, n: (this.state.prefill?.n ?? 0) + 1 } } : {}) });
  }

  /** The composer calls this once it has put the prefill in the textarea. */
  consumePrefill(n: number) {
    if (this.state.prefill?.n === n) this.set({ prefill: undefined });
  }

  /**
   * Listen for hand-offs to an already open view: `palette.ask {text}` and `view.params {params}`. A `conversationId`
   * (Portal's "Open in Agent", a bot just made elsewhere) opens that chat first. Returns the unsubscribe.
   */
  watchHandoffs(): () => void {
    return this.mini.on("command", (cmd) => {
      const args = (cmd.args ?? {}) as { text?: unknown; params?: unknown };
      if (cmd.name === "palette.ask") this.applyLaunch(parseLaunch({ prefill: args.text, source: "palette" }));
      else if (cmd.name === "view.params") {
        const id = (args.params as { conversationId?: unknown } | undefined)?.conversationId;
        const launch = parseLaunch(args.params);
        if (typeof id === "string" && id) void this.open(id).catch(() => undefined).then(() => this.applyLaunch(launch));
        else this.applyLaunch(launch);
      }
    });
  }

  // ---------------------------------------------------------------- conversations

  async open(id: string | undefined) {
    if (!id) {
      this.newChat();
      return;
    }
    const conv = await this.store.getConversation(id);
    if (!conv) return;
    // Fresh from storage: settings saved here are in it.
    this.botEdits.delete(id);
    // Made elsewhere since the list was read (a bot from Portal, Recipes or another app's `agent.bot.create.v1`).
    if (!this.state.convs.some((c) => c.id === id)) await this.refreshList();
    const runIds = conv.items.filter((i) => i.kind === "run").map((i) => (i as { runId: string }).runId);
    const runs = { ...this.state.runs };
    const live = this.state.sessions[id]?.runId;
    await Promise.all(runIds.map(async (r) => {
      if (live === r && runs[r]) return; // the running run streams in through events
      const run = await this.store.getRun(r);
      if (run) runs[r] = run;
    }));
    const outbox = await this.platform.store.get<Queued[]>(K.outbox(id));
    const failedSend = outbox?.[0] ?? await this.platform.store.get<Queued>(K.failedSend(id));
    const sameBot = this.state.conv?.id === id;
    this.set({
      conv, runs, failedSend,
      interactionMode: conv.interactionMode ?? readSettings(this.mini.settings).interactionMode,
      ...(sameBot ? {} : { botStatus: undefined, botSuggestion: this.state.botSuggestion?.convId === id ? this.state.botSuggestion : undefined }),
      ...(this.state.routines?.convId === id ? {} : { routines: undefined }),
    });
    this.set({ session: this.currentSessionState() });
    this.mini.kv.set(LAST_CONV, id).catch(() => {});
    void this.markSeen(conv);
    if (conv.bot) {
      void this.refreshBotStatus(id);
      if (!sameBot || !this.state.routines) void this.loadRoutines(id);
    }
    this.schedulePoll();
    try {
      this.mini.ui.setTitle(conv.title, "Agent");
    } catch {
      // outside the shell
    }
  }

  // ---------------------------------------------------------------- bots: Bot Studio, claims and recovery (controllerBots.ts)

  createBot(...a: Parameters<BotActions["createBot"]>) { return this.bots.createBot(...a); }
  configureBot(...a: Parameters<BotActions["configureBot"]>) { return this.bots.configureBot(...a); }
  updateBot(...a: Parameters<BotActions["updateBot"]>) { return this.bots.updateBot(...a); }
  scheduleSuggestion(...a: Parameters<BotActions["scheduleSuggestion"]>) { return this.bots.scheduleSuggestion(...a); }
  dismissSuggestion(...a: Parameters<BotActions["dismissSuggestion"]>) { this.bots.dismissSuggestion(...a); }
  botLock(id: string) { return this.bots.botLock(id); }
  recoverBot(id: string, observed: unknown, o: RecoverBotOptions = {}) { return this.bots.recoverBot(id, observed, o); }
  botDeletion(id: string) { return this.bots.botDeletion(id); }
  recoverBotDeletion(id: string, observed: unknown) { return this.bots.recoverBotDeletion(id, observed); }
  refreshBotStatus(...a: Parameters<BotActions["refreshBotStatus"]>) { return this.bots.refreshBotStatus(...a); }
  saveBotTriggers(...a: Parameters<BotActions["saveBotTriggers"]>) { return this.bots.saveBotTriggers(...a); }
  saveBotHandoffs(...a: Parameters<BotActions["saveBotHandoffs"]>) { return this.bots.saveBotHandoffs(...a); }
  createCustomSchedule(...a: Parameters<BotActions["createCustomSchedule"]>) { return this.bots.createCustomSchedule(...a); }
  runBotPlayground(...a: Parameters<BotActions["runBotPlayground"]>) { return this.bots.runBotPlayground(...a); }
  stopBotPlayground() { this.bots.stopBotPlayground(); }
  resetBotCircuitBreaker(convId: string) { return this.bots.resetBotCircuitBreaker(convId); }
  loadDeadLetters(convId?: string) { return this.bots.loadDeadLetters(convId); }
  retryDeadLetter(id: string) { return this.bots.retryDeadLetter(id); }
  discardDeadLetter(id: string) { return this.bots.discardDeadLetter(id); }
  reconcileDeadLetter(id: string, decision?: "resolved" | "pending" | "discarded") { return this.bots.reconcileDeadLetter(id, decision); }
  importLegacyDeadLetters(oldWritersStopped: boolean) { return this.bots.importLegacyDeadLetters(oldWritersStopped); }
  listHeldKeys(convId: string) { return this.bots.listHeldKeys(convId); }
  recoverHeldKey(convId: string, key: string, decision?: "ran" | "rerun") { return this.bots.recoverHeldKey(convId, key, decision); }

  /** A new, empty chat. Runs in other chats keep going. */
  newChat() {
    // A draft that already started keeps running (it is in `pending` until its chat exists); an unused one is dropped.
    this.draftSession = undefined;
    this.bots.forgetRecheck();
    this.set({ conv: undefined, attachments: [], failedSend: undefined, session: idleSession(), botStatus: undefined, routines: undefined, ensemble: false });
    try {
      this.mini.ui.setTitle("New chat", "Agent");
    } catch {
      // outside the shell
    }
  }

  /** What deleting this chat would take with it besides its messages: for the confirmation (DC3). */
  async deletePreview(id: string): Promise<DeletePreview> {
    const [learned, { files }] = await Promise.all([this.memory.learnedFrom(id, this.memoryContext(this.state.convs.find((c) => c.id === id))).catch(() => []), this.store.chatFiles(id)]);
    const { removable, kept } = splitFiles(files);
    const label = (f: (typeof files)[number]) => ({ title: f.title || f.path || f.id || f.action, app: f.app });
    return { learned, removable: removable.map(label), kept: kept.map(label) };
  }

  /**
   * Delete a chat and everything kept for it (DC3). A run still going in it is stopped first. What only this chat taught is
   * forgotten (the setting says whether that is the default), its finished-task records go with it, and the files the agent
   * made for it are removed when the person chose to and the app has a delete action. Files that replaced something stay.
   */
  async remove(id: string, choices: DeleteChoices = {}): Promise<DeleteOutcome> {
    const chat = await this.store.getConversation(id);
    if (!chat) {
      const deletion = await this.botDeletion(id) as { started?: boolean } | undefined;
      if (!deletion?.started) throw new Error("Conversation no longer exists.");
      return this.store.withBotDeletion(id, (check) => this.store.withBotLock(id, async () => {
        if (await this.store.getConversation(id)) throw new Error("Conversation changed; retry deletion.");
        await check();
        await this.store.finishBotDeletion(id);
        this.set({ convs: this.state.convs.filter((c) => c.id !== id) });
        if (this.state.conv?.id === id) this.newChat();
        return { forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 };
      }, true, true));
    }
    if (!chat.bot) return this.removeUnlocked(id, choices);
    // ponytail: external file deletes are not journaled; retrying partial cleanup could repeat them.
    if (choices.deleteFiles) throw new Error("Delete bot-created files separately before deleting the bot; automatic file deletion cannot be retried safely.");
    return this.store.withBotDeletion(id, (check) => this.store.withBotLock(id, async () => {
      if (!(await this.store.getConversation(id))?.bot) throw new Error("Bot no longer exists.");
      await check();
      return this.removeUnlocked(id, choices);
    }, true));
  }

  private async removeUnlocked(id: string, choices: DeleteChoices): Promise<DeleteOutcome> {
    const sess = this.sessionOf(id);
    if (sess) {
      sess.stop();
      await sess.idle();
      this.sessionMap.delete(id);
    }
    clearTimeout(this.draftTimers.get(id));
    this.draftTimers.delete(id);
    this.pendingDrafts.delete(id);
    const out: DeleteOutcome = { forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 };
    const chat = (await this.store.getConversation(id)) ?? undefined;
    const mctx = this.memoryContext(chat);
    // Files first: the run records that list them go with the chat.
    const { files } = await this.store.chatFiles(id).catch(() => ({ files: [] as Awaited<ReturnType<AgentStore["chatFiles"]>>["files"] }));
    const { removable, kept } = splitFiles(files);
    out.filesKept = kept.length;
    if (choices.deleteFiles) {
      for (const f of removable) {
        try {
          const r = await this.mini.invoke(f.deleteAction!, { id: f.id });
          if (r.status === "ok") out.filesDeleted++;
          else if (r.status === "pending") out.filesAsked++;
          else out.filesKept++;
        } catch {
          out.filesKept++;
        }
      }
    } else out.filesKept += removable.length;
    const forgetting = this.memory.forgetChat(id, mctx, { forget: choices.forgetMemory, strict: !!chat?.bot });
    const gone = chat?.bot ? await forgetting : await forgetting.catch((): ChatForget => ({ forgotten: [], revived: 0, detached: 0 }));
    out.forgotten = gone.forgotten.length;
    const runIds = Object.values(this.state.runs).filter((r) => r.conversationId === id).map((r) => r.id);
    await this.store.deleteConversation(id);
    const convs = this.state.convs.filter((c) => c.id !== id);
    const runs = { ...this.state.runs };
    for (const r of runIds) delete runs[r];
    const sessions = { ...this.state.sessions };
    delete sessions[id];
    this.set({ convs, runs, sessions });
    if (this.state.conv?.id === id) this.newChat();
    if (this.state.memory.open) void this.loadMemory();
    void this.publishQueued();
    return out;
  }

  // ---------------------------------------------------------------- the chat list (H1c)

  private async patchConv(id: string, patch: Parameters<AgentStore["updateConversation"]>[1]) {
    const c = await this.store.withBotLock(id, () => this.store.updateConversation(id, patch), true);
    if (!c) return;
    // As stored (a cleared model or scope list is gone), so an older copy of the chat cannot bring the old ones back.
    const edits = Object.fromEntries(BOT_SETTINGS.filter((k) => k in patch).map((k) => [k, c[k]])) as BotSettings;
    if (Object.keys(edits).length) this.botEdits.set(id, { ...this.botEdits.get(id), ...edits });
    this.set({
      convs: this.state.convs.map((x) => (x.id === id ? { ...x, ...convSummary(c) } : x)),
      ...(this.state.conv?.id === id ? { conv: { ...this.state.conv, ...patch } as Conversation } : {}),
    });
    await this.refreshList();
  }

  pin(id: string, on: boolean) {
    return this.patchConv(id, { pinned: on });
  }

  archive(id: string, on: boolean) {
    return this.patchConv(id, { archived: on, ...(on ? { pinned: false } : {}) });
  }

  /** Rename a chat. An empty name goes back to the automatic title. */
  async rename(id: string, title: string) {
    const t = title.replace(/\s+/g, " ").trim().slice(0, 120);
    if (t) return this.patchConv(id, { title: t, titleSet: true });
    const c = await this.store.getConversation(id);
    const first = c?.items.find((i) => i.kind === "user");
    return this.patchConv(id, { title: first && first.kind === "user" ? titleFrom(first.text) : "New chat", titleSet: false });
  }

  /** Put a chat under a real project: its runs, its memory and the calls it makes use that project's context. Null: none. */
  async setProject(id: string, choice: { workspace: string; project: string; name: string } | null) {
    await this.patchConv(id, choice ? { project: choice.name.slice(0, 40), projectId: choice.project, projectWorkspace: choice.workspace } : { project: "", projectId: undefined, projectWorkspace: undefined });
  }

  /** The workspaces and projects the picker offers, from the host. Left null when this host cannot list them (the picker then shows nothing to pick). */
  async loadContexts() {
    try {
      const r = (await this.mini.cap("storage.person", "contexts", {})) as { workspaces?: { id: string; name: string; org?: string; projects?: { id: string; name: string }[] }[] } | undefined;
      const list: ProjectChoice[] = (r?.workspaces ?? [])
        .filter((w) => Array.isArray(w.projects) && w.projects.length > 0)
        .map((w) => ({ workspace: w.id, workspaceName: w.name, org: w.org, projects: w.projects! }));
      this.set({ contexts: list });
    } catch {
      this.set({ contexts: null });
    }
  }

  /** The picker's choices: real projects, with the project a chat is in marked. Chats made before projects were real keep their label. */
  projects(): string[] {
    return [...new Set(this.state.convs.map((c) => c.project).filter((p): p is string => !!p))].sort((a, b) => a.localeCompare(b));
  }

  startRename(id: string | undefined) {
    this.set({ renaming: id });
  }

  setShowArchived(on: boolean) {
    this.set({ showArchived: on });
  }

  /** Chats that ended or need you since you last looked at them. */
  unreadCount(): number {
    return this.state.convs.filter((c) => c.unread && c.id !== this.state.conv?.id && !c.archived).length;
  }

  private async markSeen(conv: Pick<Conversation, "id" | "doneAt" | "seenAt" | "lastStatus">) {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (conv.lastStatus === "waiting" || conv.lastStatus === "running") return;
    if (!((conv.doneAt ?? 0) > (conv.seenAt ?? 0))) return;
    await this.patchConv(conv.id, { seenAt: Date.now() }).catch(() => {});
  }

  /** Search titles and what you wrote. An empty query clears the search. */
  async runSearch(query: string) {
    const q = query.trim();
    if (!q) {
      this.set({ search: { query: "", hits: null } });
      return;
    }
    this.set({ search: { query: q, hits: this.state.search.hits } });
    const hits = await this.store.searchConversations(q).catch(() => []);
    if (this.state.search.query === q) this.set({ search: { query: q, hits } });
  }

  // ---- drafts (DC3: deleted with the chat)

  draftOf(convId: string | undefined): Promise<string> {
    if (!convId) return Promise.resolve(this.newChatDraft);
    return this.pendingDrafts.has(convId) ? Promise.resolve(this.pendingDrafts.get(convId)!) : this.store.getDraft(convId).catch(() => "");
  }

  /** Keep the composer's text for a chat so it is there when you come back (saved a moment after you stop typing). */
  saveDraft(convId: string | undefined, text: string) {
    if (!convId) {
      this.newChatDraft = text;
      return;
    }
    clearTimeout(this.draftTimers.get(convId));
    this.pendingDrafts.set(convId, text);
    this.draftTimers.set(convId, setTimeout(() => {
      this.draftTimers.delete(convId);
      void this.store.setDraft(convId, text).then(() => {
        if (this.pendingDrafts.get(convId) === text) this.pendingDrafts.delete(convId);
      }).catch(() => {});
    }, 600));
  }

  // ---- the checklist the model keeps (H19)

  todoItems(): TodoItem[] {
    const conv = this.state.conv;
    if (!conv) return [];
    const live = this.state.sessions[conv.id]?.runId;
    const run = (live && this.state.runs[live]) || (conv.lastRunId ? this.state.runs[conv.lastRunId] : undefined);
    return run?.todo ?? conv.todo ?? [];
  }

  /**
   * Send a message. A message that starts with `/name` runs a skill (its instructions go with the message) and
   * `/compact [focus]` summarises older messages. `literal` skips that (text handed in by other views is never a command).
   * `attachments` sends these instead of the composer's (which then stay where they are): Retry, Edit and Continue.
   */
  async send(text: string, opts: { literal?: boolean; how?: FollowUp; attachments?: ContextAttachment[] } = {}): Promise<boolean | void> {
    const t = text.trim();
    if (!t) return;
    const sendMode = this.state.interactionMode;
    if (this.state.failedSend) { this.set({ error: "Resolve the unsent message before sending another." }); return; }
    if (!this.state.models.length) {
      this.set({ error: "Add a model in Settings › Models first." });
      return;
    }
    const own = opts.attachments;
    let attachments = own ?? this.state.attachments;
    if (!opts.literal) {
      const slash = parseSlash(t, this.state.skills);
      if (slash.kind === "command") {
        await this.compact(slash.arg);
        return true;
      }
      if (slash.kind === "unknown") {
        this.set({ error: `There is no skill or command called /${slash.name}.` });
        return;
      }
      if (slash.kind === "skill") {
        try {
          const body = await this.platform.readSkill?.(slash.skill.id);
          if (!body) throw new Error("The skill is no longer available.");
          attachments = [...attachments.filter((a) => !(a.kind === "skill" && a.label === body.name)), skillAttachment(body)];
        } catch (e) {
          this.set({ error: `Could not read the skill /${slash.skill.name}: ${errMessage(e)}` });
          return;
        }
      }
    }
    const sess = this.session;
    const convId = this.state.conv?.id;
    let journalId: string | undefined;
    if (convId && this.state.conv?.bot) {
      journalId = `out_${globalThis.crypto.randomUUID()}`;
      const q: Queued = { id: journalId, text, attachments, interactionMode: sendMode };
      // The run gets every image; the journal (one storage value for all unsent messages) keeps them only while it is small.
      const slim: Queued = { ...q, attachments: attachments.map(({ data, ...a }) => (a.kind === "image" ? a : { ...a, ...(data !== undefined ? { data } : {}) })) };
      try {
        await this.store.updateOutbox<Queued>(convId, (items) => (JSON.stringify([...items, q]).length > OUTBOX_MAX_CHARS ? [...items, slim] : [...items, q]));
      } catch {
        this.set({ error: "Could not safely save this message; it was not sent." });
        return;
      }
    }
    // An `@bot` chip hands this message to that bot (with its instructions and limits).
    const target = attachments.find((a) => a.kind === "bot" && a.refId && a.refId !== convId)?.refId;
    sess.send(t, attachments, journalId ? "queue" : opts.how, { ...(journalId ? { id: journalId } : {}), ...(target ? { targetBotId: target } : {}), snapshotInteractionMode: sendMode });
    if (!convId && !this.pending.includes(sess)) this.pending.push(sess);
    this.set({ attachments: own ? this.state.attachments : this.state.attachments.filter((a) => !attachments.includes(a)), error: undefined, info: undefined });
    return true;
  }

  // ---------------------------------------------------------------- Continue, Retry, Edit & resend

  /** Why a turn of the open chat cannot be taken back or sent again right now, if it cannot. */
  private turnBlocked(convId: string): string | undefined {
    if (this.state.conv?.id !== convId) return "Open the chat first.";
    const sess = this.state.sessions[convId];
    if (sess?.running) return "Wait for the agent to finish, or stop it first.";
    if (sess?.queue.length) return "Send or remove the queued messages first.";
    const st = this.state.conv.lastStatus;
    if (st === "running" || st === "waiting") return "This chat is still working somewhere else. Wait for it to finish.";
    if (this.state.failedSend) return "Resolve the unsent message first.";
    if (!this.state.models.length) return "Add a model in Settings › Models first.";
    return undefined;
  }

  /** A run stopped at its step limit: carry on in the same chat. */
  async continueAfterMaxSteps(runId: string): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.loadRun(runId));
    if (!run) return false;
    if (this.state.conv?.id !== run.conversationId) await this.open(run.conversationId);
    const why = this.turnBlocked(run.conversationId);
    if (why) { this.set({ error: why }); return false; }
    return (await this.send("Continue from where you left off.", { literal: true, attachments: [] })) === true;
  }

  /**
   * Send a run's message again. When the run is the chat's last turn, the failed or stopped attempt is taken out first
   * (the thread and the model's history go back to before it), so the thread stays clean; otherwise it is asked again
   * at the end of the chat.
   */
  async retryRun(runId: string): Promise<boolean> {
    const run = this.state.runs[runId] ?? (await this.loadRun(runId));
    if (!run?.prompt) return false;
    if (this.state.conv?.id !== run.conversationId) await this.open(run.conversationId);
    const conv = this.state.conv;
    const at = conv?.items.findIndex((i) => i.kind === "run" && i.runId === runId) ?? -1;
    const user = at > 0 ? conv!.items[at - 1] : undefined;
    if (conv && user?.kind === "user" && at === conv.items.length - 1) return this.editAndResend(user.id, user.text);
    const why = this.turnBlocked(run.conversationId);
    if (why) { this.set({ error: why }); return false; }
    // An earlier turn is asked again at the end, with what it carried.
    const back = conv && user?.kind === "user" ? rewindTo(conv, user.id, this.state.runs) : undefined;
    const carried = back?.ok ? back.rewind : { attachments: [], literal: false };
    return (await this.send(run.prompt, { literal: carried.literal, attachments: carried.attachments })) === true;
  }

  /**
   * Edit one of your messages and send it again: the chat goes back to just before it (its later messages and the
   * model's history after it are taken out), then the new text is sent with what the message carried (its images and
   * the page, file or terminal text). Nothing is taken out when the cut cannot be found safely.
   */
  async editAndResend(itemId: string, newText: string): Promise<boolean> {
    const conv = this.state.conv;
    const text = newText.trim();
    if (!conv || !text) return false;
    const why = this.turnBlocked(conv.id);
    if (why) { this.set({ error: why }); return false; }
    const first = rewindTo(conv, itemId, this.state.runs);
    if (!first.ok) { this.set({ error: first.reason }); return false; }
    const same = text === (conv.items.find((i) => i.id === itemId) as { text?: string } | undefined)?.text;
    const literal = same ? first.rewind.literal : false;
    if (!literal && text.startsWith("/")) {
      // Check the command before anything is taken out: a typo must not cost the person their turn.
      const slash = parseSlash(text, this.state.skills);
      if (slash.kind === "command") { this.set({ error: "Commands like /compact can't be sent as an edit. Send them from the composer." }); return false; }
      if (slash.kind === "unknown") { this.set({ error: `There is no skill or command called /${slash.name}.` }); return false; }
    }
    let attachments: ContextAttachment[];
    try {
      // Cut the stored copy (under the bot's claim for a bot), and only if it is still the thread the person sees.
      const saved = await this.store.withBotLock(conv.id, async () => {
        const cur = await this.store.getConversation(conv.id);
        if (!cur || cur.items.length !== conv.items.length || cur.items[cur.items.length - 1]?.id !== conv.items[conv.items.length - 1]?.id) throw new Error("This chat changed in the meantime. Look at it again, then retry.");
        const r = rewindTo(cur, itemId, this.state.runs);
        if (!r.ok) throw new Error(r.reason);
        attachments = r.rewind.attachments;
        const next: Conversation = { ...cur, ...r.rewind.patch, updatedAt: Date.now() };
        await this.store.saveConversation(next);
        return next;
      }, true);
      const runs = { ...this.state.runs };
      for (const it of conv.items) if (it.kind === "run" && !saved.items.some((x) => x.kind === "run" && x.runId === it.runId)) delete runs[it.runId];
      this.set({ conv: saved, runs, convs: this.state.convs.map((x) => (x.id === saved.id ? { ...x, ...convSummary(saved) } : x)), error: undefined });
    } catch (e) {
      this.set({ error: errMessage(e) });
      return false;
    }
    return (await this.send(text, { literal, attachments: attachments! })) === true;
  }

  /** `/compact`: replace older messages of the open chat by a summary. */
  async compact(focus = ""): Promise<void> {
    const conv = this.state.conv;
    if (!conv) {
      this.set({ error: "There is nothing to summarize yet." });
      return;
    }
    if (this.state.session.running) {
      this.set({ error: "Wait for the agent to finish before summarizing the chat." });
      return;
    }
    if (!this.state.models.length) {
      this.set({ error: "Add a model in Settings › Models first." });
      return;
    }
    this.set({ compacting: true, error: undefined, info: undefined });
    this.botEdits.delete(conv.id); // the summary is made from the chat as stored
    try {
      const pm = parseModelKey(this.state.model);
      const r = await this.store.withBotLock(conv.id, () => compactChat(this.platform, { conversationId: conv.id, provider: pm.provider, model: pm.model, contextWindow: this.window(), focus: focus || undefined }));
      this.set({
        info: !r ? "Nothing to summarize yet." : r.replaced ? `Summarized ${r.replaced} earlier message${r.replaced === 1 ? "" : "s"}.` : `Shortened ${r.shrunk} old tool result${r.shrunk === 1 ? "" : "s"}.`,
      });
    } catch (e) {
      this.set({ error: `Could not summarize the chat: ${errMessage(e)}` });
    } finally {
      this.set({ compacting: false });
    }
  }

  setThinking(thinking: Thinking) {
    this.set({ thinking, effort: effortFor(thinking, this.state.effort) });
  }

  /** Step reasoning effort; it sets the thinking level of the next run and is saved for the next chat. */
  setEffort(effort: EffortLevel) {
    if (!isEffort(effort)) return;
    this.effortPicked = true;
    this.set({ effort, thinking: thinkingFor(effort) });
    Promise.resolve()
      .then(() => this.mini.kv.set(EFFORT_KEY, effort))
      .catch(() => {});
  }

  /** The effort last chosen (kept in `storage.kv`), over the settings' thinking default. */
  private async loadEffort() {
    const saved = await Promise.resolve()
      .then(() => this.mini.kv.get<string>(EFFORT_KEY))
      .catch(() => undefined);
    if (this.effortPicked || !isEffort(saved)) return;
    this.set({ effort: saved, thinking: thinkingFor(saved) });
  }

  // ---------------------------------------------------------------- token budget

  private askBudget(q: BudgetQuestion, signal?: AbortSignal): Promise<"continue" | "stop"> {
    return new Promise((resolve) => {
      const done = (a: "continue" | "stop") => {
        signal?.removeEventListener("abort", onAbort);
        this.budgetResolve = undefined;
        this.set({ budgetAsk: undefined });
        resolve(a);
      };
      const onAbort = () => done("stop");
      this.budgetResolve = done;
      if (signal?.aborted) return done("stop");
      signal?.addEventListener("abort", onAbort, { once: true });
      this.set({ budgetAsk: q });
    });
  }

  /** How many tokens "Continue" adds: the configured budget. */
  budgetStep(): number {
    return readSettings(this.mini.settings).tokenBudget;
  }

  answerBudget(a: "continue" | "stop") {
    this.budgetResolve?.(a);
  }

  // ---------------------------------------------------------------- memory (MEM4: type, scope and source on every item)

  /** Where the open chat is: its workspace, its (real) project, its id. */
  memoryContext(chat: Pick<Conversation, "id" | "project" | "projectId"> | undefined = this.state.conv): MemoryContext {
    const cx = this.mini.context;
    return { workspace: cx?.workspace, org: cx?.org, project: chat?.projectId ?? cx?.project, chatId: chat?.id, workspaceName: this.state.workspaceName, projectName: chat?.project };
  }

  async openMemory() {
    this.set({ memory: { ...this.state.memory, open: true, loading: true, error: undefined, notice: undefined } });
    await this.loadMemory();
  }

  closeMemory() {
    this.set({ memory: { ...this.state.memory, open: false } });
  }

  async loadMemory() {
    const ctx = this.memoryContext();
    try {
      const [mine, others] = await Promise.all([this.memory.items(ctx, { all: true }), this.memory.allProjects(ctx)]);
      this.set({ memory: { ...this.state.memory, loading: false, items: [...mine, ...others], personWide: this.memory.hasPerson, ctx, error: undefined } });
    } catch (e) {
      this.set({ memory: { ...this.state.memory, loading: false, error: errMessage(e) } });
    }
  }

  private async afterMemory(r?: SaveResult | boolean, text?: string): Promise<boolean> {
    let notice: string | undefined;
    let undo: MemorySheetState["undo"];
    let ok = true;
    if (typeof r === "object") {
      ok = r.status !== "refused";
      if (r.status === "refused") notice = r.reason;
      else if (r.status === "proposed") notice = r.item?.why ?? "Saved as a suggestion.";
      else if (r.status === "duplicate") notice = "Already in memory.";
      else if (r.superseded?.length) notice = `Replaced: ${r.superseded.map((i) => `“${i.text.slice(0, 60)}”`).join(", ")}`;
      else if (r.conflicts?.length) notice = `May disagree with: ${r.conflicts.map((i) => `“${i.text.slice(0, 60)}”`).join(", ")}`;
      else if (r.reason) notice = r.reason;
      if (r.undo && r.status === "saved") undo = { id: r.undo, text: text ?? r.item?.text ?? "" };
    } else ok = r !== false;
    await this.loadMemory();
    this.set({ memory: { ...this.state.memory, error: ok ? undefined : notice, notice: ok ? notice : undefined, undo } });
    return ok;
  }

  /** Add an item from the sheet. The person typing it is the author: a note about their health is allowed, a password never. */
  async addMemory(text: string, o: { type?: MemoryType; scope?: ScopeKind } = {}): Promise<boolean> {
    const ctx = this.memoryContext();
    try {
      const r = await this.memory.save({ text, type: o.type, scope: o.scope, aboutMe: o.scope === "person" }, ctx, { author: "person", chatId: ctx.chatId });
      return await this.afterMemory(r, text);
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: errMessage(e) } });
      return false;
    }
  }

  async editMemory(id: string, text: string): Promise<boolean> {
    return this.afterMemory(await this.memory.edit(id, text, this.memoryContext()), text);
  }

  async pinMemory(id: string, on: boolean) {
    await this.memory.pin(id, on, this.memoryContext());
    await this.loadMemory();
  }

  async forgetMemory(id: string) {
    await this.memory.remove(id, this.memoryContext());
    await this.loadMemory();
    this.set({ memory: { ...this.state.memory, undo: undefined } });
  }

  async acceptMemory(id: string) {
    await this.memory.accept(id, this.memoryContext());
    await this.loadMemory();
  }

  async declineMemory(id: string) {
    await this.memory.decline(id, this.memoryContext());
    await this.loadMemory();
  }

  async keepTask(id: string, kept: boolean) {
    await this.memory.keep(id, kept, this.memoryContext());
    await this.loadMemory();
  }

  async moveMemory(id: string, to: ScopeKind): Promise<boolean> {
    return this.afterMemory(await this.memory.move(id, to, this.memoryContext()));
  }

  async undoMemory() {
    const u = this.state.memory.undo;
    if (!u) return;
    await this.memory.undo(u.id, this.memoryContext());
    await this.loadMemory();
    this.set({ memory: { ...this.state.memory, undo: undefined, notice: undefined } });
  }

  /** Everything the sheet shows, as text to keep (Markdown or JSON). */
  exportMemory(format: "markdown" | "json", scope?: ScopeKind): Promise<string> {
    return this.memory.export(this.memoryContext(), { format, scope });
  }

  /** "Don't remember" for one chat: nothing in it is recalled or saved. */
  async setMemoryOff(id: string, off: boolean) {
    await this.patchConv(id, { memoryOff: off });
  }

  /**
   * Stop the open chat's run. Messages still waiting behind it come back to the composer (their text joined, their
   * attachments as chips) unless it already has text on its way; a bot's stay queued, since its journal holds them.
   */
  stop() {
    const giveBack = !this.state.conv?.bot && !this.state.prefill;
    const returned = this.session.stop(giveBack ? { returnQueued: true } : {});
    if (!returned.length) return;
    const text = returned.map((q) => q.text.trim()).filter(Boolean).join("\n\n");
    const back = returned.flatMap((q) => q.attachments ?? []).filter((a) => !this.state.attachments.includes(a));
    this.set({
      ...(text ? { prefill: { text, n: (this.state.prefill?.n ?? 0) + 1 } } : {}),
      ...(back.length ? { attachments: [...this.state.attachments, ...back] } : {}),
    });
  }

  // ---------------------------------------------------------------- v2: modes, plans and reviews

  setInteractionMode(mode: InteractionMode) {
    this.set({ interactionMode: mode });
    // Remember the choice on the open chat too, so reopening it comes back in the same mode. A running chat is left alone.
    const conv = this.state.conv;
    if (conv && !this.state.session.running && conv.interactionMode !== mode) {
      void this.editConv((c) => { c.interactionMode = mode; }).catch(() => undefined);
    }
  }

  /** Approve the open chat's plan and start carrying it out (in act mode, and in `modeOverride` when given). */
  async approvePlan(modeOverride?: Mode): Promise<void> {
    if (!this.state.conv?.activePlan) throw new Error("There is no plan to approve in this chat.");
    await this.editConv((c) => {
      if (!c.activePlan) return false;
      c.activePlan = { ...c.activePlan, status: "approved", approvedAt: Date.now() };
    });
    this.set({ interactionMode: "act", ...(modeOverride ? { mode: modeOverride } : {}) });
    await this.send("Execute the approved plan step by step.", { literal: true });
  }

  /** Ask for a changed plan: the chat stays in plan mode and the feedback is sent. */
  async revisePlan(feedback: string): Promise<void> {
    const text = feedback.trim();
    if (!text) return;
    if (this.state.conv?.activePlan && this.state.conv.activePlan.status !== "revised" && !this.state.session.running) {
      await this.editConv((c) => {
        if (!c.activePlan) return false;
        c.activePlan = { ...c.activePlan, status: "revised" };
      }).catch(() => undefined);
    }
    this.set({ interactionMode: "plan" });
    await this.send(text, { literal: true });
  }

  /** Have the agent fix a review finding: act mode, and the finding's fix prompt as the message. */
  async applyReviewFix(fixPrompt: string): Promise<void> {
    const text = fixPrompt.trim();
    if (!text) return;
    this.set({ interactionMode: "act" });
    await this.send(text, { literal: true });
  }

  // ---------------------------------------------------------------- v2: the queue behind a run

  removeQueuedMessage(id: string) {
    if (this.state.conv?.bot) {
      this.set({ error: "Queued bot messages cannot be removed while they may be dispatched." });
      return;
    }
    this.session.removeQueued(id);
  }

  updateQueuedMessage(id: string, patch: { text?: string; how?: "queue" | "steer" }) {
    if (this.state.conv?.bot) {
      this.set({ error: "Queued bot messages cannot be changed while they may be dispatched." });
      return;
    }
    this.session.updateQueued(id, patch);
  }

  /**
   * "Interrupt & send now": the queued message steers the run at once. A message that cannot steer (it is for another
   * mode or bot, or the run has not started) stops the run instead, and the queue goes out as soon as it has stopped.
   */
  interruptAndSend(id: string) {
    if (this.state.conv?.bot) {
      this.set({ error: "Queued bot messages cannot be changed while they may be dispatched." });
      return;
    }
    const sess = this.session;
    if (!sess.snapshot.queue.some((q) => q.id === id)) return;
    if (!sess.snapshot.running) {
      sess.resume();
      return;
    }
    sess.updateQueued(id, { how: "steer" });
    if (!sess.snapshot.queue.some((q) => q.id === id)) return; // it steered the run
    sess.stop();
    void sess.idle().then(() => sess.resume());
  }

  // ---------------------------------------------------------------- v2: branches, forks and checkpoints

  /** Change the open chat's stored object (not while it runs), and show the result. Throws with the reason when it cannot. */
  private async editConv(fn: (c: Conversation) => void | false): Promise<Conversation> {
    const id = this.state.conv?.id;
    if (!id) throw new Error("Send a first message in this chat first.");
    if (this.state.sessions[id]?.running) throw new Error("Wait for the run to finish first.");
    const saved = await this.store.withBotLock(id, () => this.store.modifyConversation(id, fn), true);
    if (!saved) throw new Error("This chat no longer exists.");
    if (this.state.conv?.id === id) this.set({ conv: this.withListFields(saved) });
    this.announce();
    return saved;
  }

  /**
   * Start a branch of the open chat at an item; the thread it leaves is kept. With `edit` on a person's message the
   * branch ends before it and the message (text and attachments) goes to the composer; otherwise the branch keeps the
   * item. False, with the reason in `error`, when it cannot.
   */
  async branchChatFromItem(itemId: string, opts: { edit?: boolean; label?: string } = {}): Promise<boolean> {
    let res: ReturnType<typeof branchFromItem> | undefined;
    try {
      await this.editConv((c) => {
        res = branchFromItem(c, itemId, { ...(opts.label ? { label: opts.label } : {}), includeItem: !opts.edit });
        if (!res.ok) return false;
      });
    } catch (e) {
      this.set({ error: errMessage(e) });
      return false;
    }
    const r = res as ReturnType<typeof branchFromItem> | undefined;
    if (!r?.ok) {
      this.set({ error: BRANCH_REASONS[r?.reason ?? ""] ?? "Could not start a branch there." });
      return false;
    }
    const id = this.state.conv?.id;
    if (id) await this.open(id);
    const add = (r.prefillAttachments ?? []).filter((a) => a.kind !== "image" || !!a.data);
    this.set({
      error: undefined,
      ...(r.prefillText ? { prefill: { text: r.prefillText, n: (this.state.prefill?.n ?? 0) + 1 } } : {}),
      ...(add.length ? { attachments: [...this.state.attachments, ...add] } : {}),
    });
    return true;
  }

  /** Make another branch of the open chat the active one. */
  async switchChatBranch(branchId: string): Promise<boolean> {
    let ok = false;
    try {
      await this.editConv((c) => {
        ok = switchBranch(c, branchId);
        if (!ok) return false;
      });
    } catch (e) {
      this.set({ error: errMessage(e) });
      return false;
    }
    if (!ok) {
      this.set({ error: "Could not switch to that branch." });
      return false;
    }
    const id = this.state.conv?.id;
    if (id) await this.open(id);
    return true;
  }

  /** Step to the branch before (-1) or after (1) the open one, in the order they were made. */
  async stepChatBranch(d: 1 | -1): Promise<boolean> {
    const conv = this.state.conv;
    const list = conv?.branches ?? [];
    if (!conv || list.length < 2) return false;
    const at = Math.max(0, list.findIndex((b) => b.id === (conv.activeBranchId ?? MAIN_BRANCH_ID)));
    return this.switchChatBranch(list[(at + d + list.length) % list.length]!.id);
  }

  /** Act, then Plan, then Review, and round again. */
  cycleInteractionMode() {
    const at = INTERACTION_MODES.indexOf(this.state.interactionMode ?? "act");
    this.setInteractionMode(INTERACTION_MODES[(at + 1) % INTERACTION_MODES.length]!);
  }

  /** Copy the open chat (whole, or up to an item) into a new chat and open it. Returns the new chat's id. */
  async forkChat(itemId?: string, title?: string): Promise<string | undefined> {
    const id = this.state.conv?.id;
    if (!id) return undefined;
    try {
      const r = await forkConversation(this.store, id, { ...(itemId ? { itemId } : {}), ...(title ? { title } : {}) });
      if (!r.ok) {
        this.set({ error: BRANCH_REASONS[r.reason] ?? "Could not fork this chat." });
        return undefined;
      }
      await this.refreshList();
      await this.open(r.conversation.id);
      this.announce();
      return r.conversation.id;
    } catch (e) {
      this.set({ error: `Could not fork this chat: ${errMessage(e)}` });
      return undefined;
    }
  }

  /**
   * Put the files and notes a run changed back to how its checkpoint has them, from the full copies kept out of band.
   * A file changed since the run is a conflict and is left alone unless `force`; `dryRun` only plans and checks;
   * `paths` narrows it to some files. `restored` counts everything put back (files rewritten and new files removed).
   */
  async restoreCheckpointFiles(checkpointId: string, opts: Pick<RewindFilesOptions, "dryRun" | "force" | "paths"> = {}): Promise<RestoreFilesResult> {
    const none = (error: string): RestoreFilesResult => ({ checkpointId, plan: [], steps: [], restored: 0, deleted: 0, skipped: 0, conflicts: [], errors: [error] });
    const conv = this.state.conv;
    if (!conv?.checkpoints?.some((c) => c.id === checkpointId)) return none("That checkpoint is no longer kept.");
    if (!opts.dryRun && this.state.sessions[conv.id]?.running) return none("Wait for the run to finish first.");
    try {
      const r = await rewindFiles(this.platform, conv, checkpointId, opts);
      return { ...r, restored: r.restored + r.deleted, steps: r.plan };
    } catch (e) {
      return none(errMessage(e));
    }
  }

  // ---------------------------------------------------------------- v2: pinned context, rules, templates, mentions

  async pinContext(item: Omit<PinnedContextItem, "id" | "addedAt">): Promise<void> {
    if (!item.content?.trim()) throw new Error("There is nothing to pin.");
    await this.editConv((c) => {
      const list = c.pinnedContext ?? [];
      if (list.length >= MAX_PINS) throw new Error(`A chat can pin at most ${MAX_PINS} items; unpin one first.`);
      c.pinnedContext = [...list, { ...item, label: item.label.trim().slice(0, 120) || "Pinned", id: partId("pin"), addedAt: Date.now() }];
    });
  }

  async unpinContext(id: string): Promise<void> {
    await this.editConv((c) => {
      if (!c.pinnedContext?.some((p) => p.id === id)) return false;
      const rest = c.pinnedContext.filter((p) => p.id !== id);
      if (rest.length) c.pinnedContext = rest;
      else delete c.pinnedContext;
    });
  }

  async addPermissionRule(rule: Omit<PermissionRule, "id" | "createdAt">): Promise<void> {
    if (!rule.actionPattern?.trim()) throw new Error("A rule needs an action pattern.");
    await this.editConv((c) => {
      const list = c.permissionRules ?? [];
      if (list.length >= MAX_RULES) throw new Error(`A chat can hold at most ${MAX_RULES} rules; remove one first.`);
      c.permissionRules = [...list, { ...rule, actionPattern: rule.actionPattern.trim(), id: partId("rule"), createdAt: Date.now() }];
    });
  }

  async removePermissionRule(id: string): Promise<void> {
    await this.editConv((c) => {
      if (!c.permissionRules?.some((r) => r.id === id)) return false;
      const rest = c.permissionRules.filter((r) => r.id !== id);
      if (rest.length) c.permissionRules = rest;
      else delete c.permissionRules;
    });
  }

  private async loadTemplates() {
    try {
      const list = await this.mini.kv.get<PromptTemplate[]>(TEMPLATES_KEY);
      if (Array.isArray(list)) this.set({ templates: list.filter((t) => t && typeof t.name === "string" && typeof t.body === "string") });
    } catch {
      // no storage: only the built-in templates
    }
  }

  /** Save one of the person's prompt templates; one with the same name is replaced. */
  async saveTemplate(tpl: Omit<PromptTemplate, "id" | "createdAt">): Promise<void> {
    const name = tpl.name.trim().replace(/^\//, "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(name)) throw new Error("A template's name is 1 to 40 letters, digits, - or _.");
    if (!tpl.body?.trim()) throw new Error("A template needs a body.");
    const { builtin: _builtin, ...rest } = tpl;
    const next: PromptTemplate = { ...rest, name, id: partId("tpl"), createdAt: Date.now() };
    const others = this.state.templates.filter((t) => t.name !== name);
    if (others.length >= MAX_TEMPLATES) throw new Error(`You can keep at most ${MAX_TEMPLATES} templates; delete one first.`);
    const templates = [next, ...others];
    await this.mini.kv.set(TEMPLATES_KEY, templates);
    this.set({ templates });
  }

  async deleteTemplate(id: string): Promise<void> {
    const templates = this.state.templates.filter((t) => t.id !== id);
    if (templates.length === this.state.templates.length) return;
    await this.mini.kv.set(TEMPLATES_KEY, templates);
    this.set({ templates });
  }

  /** Attach one memory note to the next message. */
  async attachMemory(itemId: string): Promise<void> {
    const item = this.state.memory.items.find((m) => m.id === itemId) ?? (await this.memory.items(this.memoryContext(), { all: true })).find((m) => m.id === itemId);
    if (!item) throw new Error("That memory is no longer kept.");
    const label = item.text.length > 40 ? `${item.text.slice(0, 39)}…` : item.text;
    const text = item.detail ? `${item.text}\n${item.detail}` : item.text;
    this.set({ attachments: [...this.state.attachments.filter((a) => !(a.kind === "memory" && a.refId === itemId)), { kind: "memory", label, refId: itemId, text }] });
  }

  /** Hand the next message to a bot: an `@bot` chip, which `send` turns into the message's target. One bot at a time. */
  attachBotMention(botId: string) {
    const bot = this.state.convs.find((c) => c.id === botId && c.bot);
    if (!bot) {
      this.set({ error: "That bot no longer exists." });
      return;
    }
    if (botId === this.state.conv?.id) return;
    this.set({ attachments: [...this.state.attachments.filter((a) => a.kind !== "bot"), { kind: "bot", label: bot.title, refId: botId, text: "" }] });
  }

  // ---------------------------------------------------------------- v2: workspace navigation

  setChatFilter(f: ChatFilter) {
    this.set({ chatFilter: f });
  }

  togglePalette(open?: boolean) {
    this.set({ paletteOpen: open ?? !this.state.paletteOpen });
  }

  toggleShortcuts(open?: boolean) {
    this.set({ shortcutsOpen: open ?? !this.state.shortcutsOpen });
  }

  toggleInspector(open?: boolean, tab?: InspectorTab) {
    // Asking for another tab of an open inspector shows that tab instead of closing it.
    const next = open ?? (tab && tab !== this.state.inspectorTab ? true : !this.state.inspectorOpen);
    this.set({ inspectorOpen: next, ...(tab ? { inspectorTab: tab } : {}) });
  }

  /** Open Bot Studio on a bot (or, without one, on a new bot's builder). */
  openBotStudio(botId?: string, tab?: BotStudioTab) {
    this.set({ studioOpen: true, studioBotId: botId, studioTab: tab ?? (botId ? "overview" : "builder") });
    void this.bots.loadDeadLetters(botId);
  }

  closeBotStudio() {
    this.set({ studioOpen: false });
  }

  async restoreFailedSend(currentText = "") {
    if (currentText || this.state.attachments.length) {
      this.set({ error: "Empty the composer and remove its attachments before restoring a saved message." });
      return;
    }
    const id = this.state.conv?.id;
    const q = this.state.failedSend;
    if (!id || !q) return;
    // Restoring is explicit; it never starts a run. Keep the stored copy until the user discards it.
    // A large message was saved without its images (see `send`): those have to be attached again.
    const kept = (q.attachments ?? []).filter((a) => a.kind !== "image" || !!a.data);
    const lost = (q.attachments?.length ?? 0) - kept.length;
    this.set({
      attachments: mergeAttachments(this.state.attachments, kept),
      ...(q.interactionMode ? { interactionMode: q.interactionMode } : {}),
      prefill: { text: q.text, n: (this.state.prefill?.n ?? 0) + 1 },
      ...(lost ? { info: `${lost === 1 ? "An image was" : `${lost} images were`} too large to keep with the saved copy. Attach ${lost === 1 ? "it" : "them"} again before sending.` } : {}),
    });
  }

  async discardFailedSend() {
    const id = this.state.conv?.id;
    if (!id) return;
    try {
      const q = this.state.failedSend;
      if (!q) return;
      if (q.id.startsWith("out_")) {
        const remaining = await this.store.withBotLock(id, async () => {
          if (!(await this.store.getConversation(id))?.bot) throw new Error("Bot no longer exists.");
          return this.store.updateOutbox<Queued>(id, (items) => items.filter((item) => item.id !== q.id));
        }, true);
        this.set({ failedSend: remaining[0] });
      } else {
        await this.platform.store.delete?.(K.failedSend(id));
        this.set({ failedSend: undefined });
      }
      this.session.clearFailure();
    } catch (e) { this.set({ error: `Could not clear unsent message: ${errMessage(e)}` }); }
  }

  removeQueued(id: string) {
    // ponytail: bot queues cannot be removed without coordinating dispatch and journal ownership.
    if (this.state.conv?.bot) {
      this.set({ error: "Queued bot messages cannot be removed while they may be dispatched." });
      return;
    }
    this.session.remove(id);
  }

  setMode(mode: Mode) {
    this.set({ mode });
  }
  setModel(model: string) {
    this.set({ model });
  }
  setResearch(research: boolean) {
    this.set({ research });
  }

  // ---------------------------------------------------------------- Ensemble

  /** Ensemble (2×2 verify) for the next message: two teams of two answer it independently and the answers are compared. */
  setEnsemble(on: boolean) {
    if (this.state.ensemble !== on) this.set({ ensemble: on });
  }

  // ---------------------------------------------------------------- bots: responsibilities, working state, Save as recipe (controllerBots.ts)

  loadRoutines(...a: Parameters<BotActions["loadRoutines"]>) { return this.bots.loadRoutines(...a); }
  runRoutine(id: string) { return this.bots.runRoutine(id); }
  setRoutineEnabled(id: string, on: boolean) { return this.bots.setRoutineEnabled(id, on); }
  turnOnSchedule(...a: Parameters<BotActions["turnOnSchedule"]>) { return this.bots.turnOnSchedule(...a); }
  getBotState(convId: string) { return this.bots.getBotState(convId); }
  clearBotState(convId: string) { return this.bots.clearBotState(convId); }
  saveRecipe(...a: Parameters<BotActions["saveRecipe"]>) { return this.bots.saveRecipe(...a); }

  // ---------------------------------------------------------------- runs of other chats (H3)

  private allSessions(): AgentSession[] {
    const out = new Set<AgentSession>(this.sessionMap.values());
    for (const p of this.pending) out.add(p);
    if (this.draftSession) out.add(this.draftSession);
    return [...out];
  }

  private sessionByRun(runId: string): AgentSession | undefined {
    return this.allSessions().find((x) => x.snapshot.runId === runId && x.snapshot.running);
  }

  /** Ask whichever view runs this run to stop it (works across panes). */
  async requestStop(runId: string) {
    const own = this.sessionByRun(runId);
    if (own) {
      own.stop();
      return;
    }
    await this.mini.kv.set(STOP_KEY(runId), Date.now());
    this.announce();
  }

  /**
   * Pause a run at its next step. The view that owns it does so (this one, or another pane or a headless runner through a
   * flag). The run is "pausing" until it really holds at a checkpoint; only then is it "paused".
   */
  async requestPause(runId: string) {
    const own = this.sessionByRun(runId);
    if (own) own.pause();
    else {
      await this.mini.kv.set(K.ctl(runId), { cmd: "pause", at: Date.now() });
      this.announce();
    }
    this.markPause(runId, "pausing");
  }

  async requestResume(runId: string) {
    const own = this.sessionByRun(runId);
    if (own) own.resumeRun();
    else {
      await this.mini.kv.set(K.ctl(runId), { cmd: "resume", at: Date.now() });
      this.announce();
    }
    this.markPause(runId, "none");
  }

  private markPause(runId: string, how: "pausing" | "paused" | "none") {
    const t = this.state.tasks;
    const pausing = t.pausing.filter((x) => x !== runId);
    if (how === "pausing") pausing.push(runId);
    this.set({ tasks: { ...t, pausing, runs: t.runs.map((r) => (r.id === runId ? { ...r, paused: how === "paused" || undefined, ...(how === "none" ? { takenOver: undefined } : {}) } : r)) } });
  }

  /**
   * Take over a run (H8): it pauses at its next step, its chat opens and the Browser tab it works in comes to the front, so
   * the person can read, steer or act on the page themselves. `handBack` gives it back.
   */
  async takeOver(runId: string, conversationId: string) {
    const own = this.sessionByRun(runId);
    if (own) own.takeOver();
    else {
      await this.mini.kv.set(K.ctl(runId), { cmd: "takeover", at: Date.now() });
      this.announce();
    }
    this.markPause(runId, "pausing");
    this.set({ tasks: { ...this.state.tasks, runs: this.state.tasks.runs.map((r) => (r.id === runId ? { ...r, takenOver: true } : r)) } });
    await this.open(conversationId);
    const run = await this.store.getRun(runId).catch(() => undefined);
    const tab = run?.tabId ?? this.state.runs[runId]?.tabId;
    if (tab) {
      try {
        this.mini.ui.openView({ app: "dev.mini.browser", view: "main", slot: "pane", params: { tabId: tab } });
      } catch {
        // outside the shell
      }
    }
  }

  /** Hand a run back: it carries on from where it paused. */
  async handBack(runId: string) {
    const own = this.sessionByRun(runId);
    if (own) own.handBack();
    else {
      await this.mini.kv.set(K.ctl(runId), { cmd: "handback", at: Date.now() });
      this.announce();
    }
    this.markPause(runId, "none");
  }

  /** Load a run record (a sub-agent's, or one the chat shows) into the state. */
  async loadRun(id: string): Promise<Run | undefined> {
    const have = this.state.runs[id];
    if (have && have.status !== "running") return have;
    const run = await this.store.getRun(id).catch(() => undefined);
    if (run && !(have && have.status === "running")) this.set({ runs: { ...this.state.runs, [id]: run } });
    return run ?? have;
  }

  /** The Tasks view: every run (running ones first), those waiting for a slot, and the last seven days' usage. */
  async loadTasks() {
    const [runs, queuedRaw] = await Promise.all([this.store.listRuns().catch((): RunSummary[] => []), this.mini.kv.get<QueuedTask[]>(K.queued).catch(() => undefined)]);
    const now = Date.now();
    const queued = (Array.isArray(queuedRaw) ? queuedRaw : []).filter((q) => now - q.at < QUEUED_FRESH_MS);
    const top = runs.filter((r) => !r.parentRunId);
    const { days, totals } = usageLast7Days(top, now);
    const order = (r: RunSummary) => (r.status === "running" || r.status === "waiting" ? 0 : 1);
    const sorted = [...top].sort((a, b) => order(a) - order(b) || b.startedAt - a.startedAt).slice(0, 100);
    // A pause that was asked for stays "pausing" until the run's record says it holds; a run that ended is no longer pausing.
    const pausing = this.state.tasks.pausing.filter((id) => sorted.some((r) => r.id === id && (r.status === "running" || r.status === "waiting") && !r.paused));
    this.set({ tasks: { loaded: true, runs: sorted, queued, days, totals, pausing } });
    this.schedulePoll();
  }

  /**
   * The Tasks view is open: load it now, then keep it in step with events (runs starting, changing and ending in this
   * view; the host and other panes waking it; the live poll while something runs) instead of on a timer of its own.
   * Returns the function to call when the view closes.
   */
  watchTasks(): () => void {
    this.tasksWatchers++;
    void this.refreshTasks();
    let off = false;
    return () => {
      if (off) return;
      off = true;
      this.tasksWatchers = Math.max(0, this.tasksWatchers - 1);
      if (!this.tasksWatchers) {
        clearTimeout(this.tasksTimer);
        this.tasksTimer = undefined;
      }
    };
  }

  /** Something the Tasks view lists changed: refresh it, once per burst (a streaming run sends many events). */
  private tasksChanged() {
    if (!this.tasksWatchers || this.disposed || this.tasksTimer) return;
    this.tasksTimer = setTimeout(() => {
      this.tasksTimer = undefined;
      if (this.tasksWatchers && !this.disposed) void this.refreshTasks();
    }, TASKS_REFRESH_MS);
  }

  /** One load at a time; a change that arrives meanwhile loads once more. */
  private refreshTasks(): Promise<void> {
    if (this.tasksLoading) {
      this.tasksAgain = true;
      return this.tasksLoading;
    }
    const go = async () => {
      try {
        do {
          this.tasksAgain = false;
          await this.loadTasks().catch(() => {});
        } while (this.tasksAgain && this.tasksWatchers > 0 && !this.disposed);
      } finally {
        this.tasksLoading = undefined;
      }
    };
    this.tasksLoading = go();
    return this.tasksLoading;
  }

  /** Publish this view's runs that wait for a slot so the Tasks view in any pane lists them. */
  private async publishQueued() {
    const mine: QueuedTask[] = [];
    for (const sess of this.allSessions()) {
      const st = sess.snapshot;
      if (st.running && st.waiting) mine.push({ id: `${this.owner}:${st.conversationId ?? st.text ?? ""}`, conversationId: st.conversationId, title: titleFrom(st.text ?? "New chat"), at: Date.now(), owner: this.owner });
    }
    const key = JSON.stringify(mine.map((m) => m.id));
    if (!mine.length && !this.lastQueued) return;
    this.lastQueued = mine.length ? key : "";
    try {
      const cur = await this.mini.kv.get<QueuedTask[]>(K.queued).catch(() => undefined);
      const others = (Array.isArray(cur) ? cur : []).filter((q) => q.owner !== this.owner && Date.now() - q.at < QUEUED_FRESH_MS);
      await this.mini.kv.set(K.queued, [...others, ...mine]);
    } catch {
      // the list is a convenience
    }
  }

  // ---------------------------------------------------------------- events and sync

  private isCurrent(sess: AgentSession, id: string | undefined): boolean {
    return id ? this.state.conv?.id === id : sess === this.draftSession;
  }

  private onSession(sess: AgentSession, st: SessionState) {
    const id = st.conversationId;
    const wasRunning = !!(id ? this.state.sessions[id]?.running : this.state.session.running && this.isCurrent(sess, id));
    const sessions = { ...this.state.sessions };
    if (id) {
      if (st.running || st.queue.length) sessions[id] = st;
      else delete sessions[id];
    }
    const patch: Partial<UiState> = { sessions };
    if (this.isCurrent(sess, id)) patch.session = st;
    // A run starting here reads the chat fresh from storage: it already has the settings saved here (and any made since).
    if (id && st.running && !wasRunning) this.botEdits.delete(id);
    this.set(patch);
    if (!st.running) {
      if (!id) this.pending = this.pending.filter((x) => x !== sess);
      void this.refreshList();
      if (id && this.state.conv?.id === id) {
        void this.store.getConversation(id).then((c) => c && this.markSeen(c));
        if (this.state.conv.bot) void this.refreshBotStatus(id);
      }
    }
    void this.publishQueued();
    this.tasksChanged();
    // A run started or ended here: other panes look now, and this view polls only while one of its runs goes.
    if (wasRunning !== st.running) {
      this.announce();
      this.schedulePoll(true);
    }
  }

  /** A new chat's first conversation event belongs to the oldest session that started without one. */
  private claim(c: Conversation): boolean {
    if (this.sessionMap.has(c.id)) return false;
    const sess = this.pending.shift();
    if (!sess) return false;
    this.sessionMap.set(c.id, sess);
    const wasDraft = this.draftSession === sess;
    if (wasDraft) this.draftSession = undefined;
    return wasDraft;
  }

  /**
   * The chat as the person has it in the list (pin, name, project) and its bot settings, over a copy a run holds in
   * memory: settings saved from this view win until a copy that has them arrives, a bot stays a bot, and the newest
   * quiet-check count is kept (the run itself adds to it).
   */
  private withListFields(c: Conversation): Conversation {
    const cur = this.state.conv?.id === c.id ? this.state.conv : undefined;
    const sum = this.state.convs.find((x) => x.id === c.id);
    const out = { ...c };
    if (cur) {
      out.pinned = cur.pinned;
      out.archived = cur.archived;
      out.project = cur.project;
      out.projectId = cur.projectId;
      out.projectWorkspace = cur.projectWorkspace;
      out.memoryOff = cur.memoryOff;
      if (cur.titleSet) {
        out.title = cur.title;
        out.titleSet = true;
      }
      if ((cur.seenAt ?? 0) > (out.seenAt ?? 0)) out.seenAt = cur.seenAt;
    } else if (sum) {
      out.pinned = sum.pinned;
      out.archived = sum.archived;
      out.project = sum.project;
    }
    if (cur?.bot || sum?.bot) out.bot = true;
    for (const q of [cur?.quietChecks, sum?.quietChecks]) if (q && q.lastAt > (out.quietChecks?.lastAt ?? 0)) out.quietChecks = { ...q };
    const edits = this.botEdits.get(c.id);
    if (edits) {
      if (sameSettings(c, edits)) this.botEdits.delete(c.id);
      else Object.assign(out, edits);
    }
    return out;
  }

  private onEvent(ev: AgentEvent) {
    switch (ev.type) {
      case "run": {
        this.set({ runs: { ...this.state.runs, [ev.run.id]: ev.run } });
        // The loop saves the run as paused when it really holds at a checkpoint: that is when "pausing" becomes "paused".
        const known = this.state.tasks.runs.find((r) => r.id === ev.run.id);
        if (ev.run.paused && (!known?.paused || this.state.tasks.pausing.includes(ev.run.id))) this.markPause(ev.run.id, "paused");
        else if (!ev.run.paused && known?.paused) this.markPause(ev.run.id, "none");
        this.tasksChanged();
        break;
      }
      case "thinking": {
        const run = this.state.runs[ev.runId];
        if (!run) break;
        const segs = [...run.segments];
        const last = segs[segs.length - 1];
        if (last && last.type === "thinking") segs[segs.length - 1] = { type: "thinking", text: last.text + ev.delta };
        else segs.push({ type: "thinking", text: ev.delta });
        this.set({ runs: { ...this.state.runs, [ev.runId]: { ...run, segments: segs } } });
        break;
      }
      case "text": {
        const run = this.state.runs[ev.runId];
        if (!run) break;
        const segs = [...run.segments];
        const last = segs[segs.length - 1];
        if (last && last.type === "text") segs[segs.length - 1] = { type: "text", text: last.text + ev.delta };
        else segs.push({ type: "text", text: ev.delta });
        this.set({ runs: { ...this.state.runs, [ev.runId]: { ...run, segments: segs } } });
        break;
      }
      case "conversation": {
        const claimedByDraft = this.claim(ev.conversation);
        const c = this.withListFields(ev.conversation);
        const convs = [convSummary(c), ...this.state.convs.filter((x) => x.id !== c.id)];
        const patch: Partial<UiState> = { convs };
        // Show it if it is the open conversation, or if the open new chat just got its first message.
        if (this.state.conv ? this.state.conv.id === c.id : claimedByDraft) patch.conv = c;
        this.set(patch);
        if (patch.conv) {
          this.mini.kv.set(LAST_CONV, c.id).catch(() => {});
          if (claimedByDraft) this.set({ session: this.currentSessionState() });
          if (c.lastStatus !== "running" && c.lastStatus !== "waiting") void this.markSeen(c);
        }
        this.tasksChanged();
        break;
      }
      case "queue": {
        const queuedMessages = { ...this.state.queuedMessages };
        if (ev.items.length) queuedMessages[ev.conversationId] = ev.items;
        else delete queuedMessages[ev.conversationId];
        this.set({ queuedMessages });
        break;
      }
      case "settled":
        // Everything after the run (memory, delivery, a bot's health and dead letters) is saved now.
        this.tasksChanged();
        if (this.state.studioOpen && (!this.state.studioBotId || this.state.studioBotId === ev.conversationId)) void this.bots.loadDeadLetters(this.state.studioBotId);
        break;
      case "island":
        break;
    }
  }

  private async refreshList() {
    const convs = await this.store.listConversations().catch(() => this.state.convs);
    this.set({ convs });
    this.schedulePoll();
  }

  // ---------------------------------------------------------------- live sync: no idle work

  /**
   * Follow changes made elsewhere without a timer while idle. The view wakes when it comes back into sight or the window gets
   * focus, on the host's events for this app (its requests, its schedules, `app.event`s its worker sends) and when another Agent
   * pane says something changed. It polls only while a run is going or waiting somewhere, only while it can be seen.
   */
  private startLiveSync() {
    if (this.liveStarted || this.disposed) return;
    this.liveStarted = true;
    const wake = () => this.wake();
    // Back in sight: look now, and read the list even while the open chat streams, so chats and bots made elsewhere in
    // the meantime (Portal, Recipes, another app's `agent.bot.create.v1`) show up at once.
    const seen = () => {
      if (!viewVisible(this.shellVisible)) return;
      this.wake();
      void this.refreshList();
    };
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      const onVisibility = () => (viewVisible(this.shellVisible) ? seen() : this.stopPoll());
      document.addEventListener("visibilitychange", onVisibility);
      this.liveOffs.push(() => document.removeEventListener("visibilitychange", onVisibility));
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("focus", seen);
      this.liveOffs.push(() => window.removeEventListener("focus", seen));
    }
    // The shell says when this view is shown or parked: a parked pane is still a visible document.
    try {
      this.liveOffs.push(this.mini.on("visibility", (v) => {
        this.shellVisible = v !== false;
        if (this.shellVisible) seen();
        else this.stopPoll();
      }));
    } catch {
      // outside the shell
    }
    for (const type of ["request.created", "request.decided", "schedule.fired", "app.event"]) {
      try {
        this.liveOffs.push(this.mini.on(type, wake));
      } catch {
        // no event socket here (outside Mini)
      }
    }
    this.channel = openLiveChannel(wake);
    this.schedulePoll(true);
  }

  /** Something may have changed elsewhere: look now (a burst of reasons is read as one), then poll only if a run is live. */
  wake() {
    if (this.disposed || !this.liveStarted) return;
    clearTimeout(this.wakeTimer);
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = undefined;
      if (this.disposed || !viewVisible(this.shellVisible)) return;
      void this.runSync().then(() => this.schedulePoll(true));
    }, WAKE_DEBOUNCE_MS);
  }

  /** Tell the other Agent panes of this window to look (a run started, ended, or was asked to stop or pause). */
  private announce() {
    try {
      this.channel?.postMessage({ at: Date.now() });
    } catch {
      // closed
    }
  }

  private ownRunning(): boolean {
    return this.allSessions().some((x) => x.snapshot.running);
  }

  private liveInputs(): LiveInputs {
    const t = this.state.tasks;
    return {
      ownRunning: this.ownRunning(),
      publishedQueue: !!this.lastQueued,
      statuses: [this.state.conv?.lastStatus, ...this.state.convs.map((c) => c.lastStatus), ...(t.loaded ? t.runs.map((r) => r.status) : [])],
    };
  }

  private stopPoll() {
    clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
  }

  /** Poll if (and only if) something live needs it and the view can be seen. `reset`: start again from the shortest delay. */
  private schedulePoll(reset = false) {
    if (this.disposed || !this.liveStarted) return;
    if (reset) {
      this.stopPoll();
      this.pollDelay = LIVE_POLL_MS;
    }
    if (!viewVisible(this.shellVisible) || !needsLivePoll(this.liveInputs())) {
      this.stopPoll();
      this.pollDelay = LIVE_POLL_MS;
      return;
    }
    if (this.pollTimer || this.inflight) return; // the poll in flight schedules the next one
    this.pollTimer = setTimeout(() => void this.pollOnce(), this.pollDelay);
  }

  private async pollOnce() {
    this.pollTimer = undefined;
    if (this.disposed) return;
    const changed = await this.runSync();
    // A run that keeps changing is followed every 2 s; one that looks stuck is checked less and less often, up to every 30 s.
    this.pollDelay = nextPollDelay(this.pollDelay, changed, this.ownRunning());
    this.schedulePoll();
  }

  /** One sync at a time; a reason that arrives meanwhile runs it once more. */
  private runSync(): Promise<boolean> {
    if (this.inflight) {
      this.syncAgain = true;
      return this.inflight;
    }
    const run = async () => {
      let changed = false;
      try {
        do {
          this.syncAgain = false;
          changed = (await this.sync().catch(() => false)) || changed;
        } while (this.syncAgain && !this.disposed);
      } finally {
        this.inflight = undefined;
      }
      return changed;
    };
    this.inflight = run();
    return this.inflight;
  }

  /** Is a poll timer set right now (tests: an idle view has none), and with which delay. */
  livePoll(): { polling: boolean; delay: number } {
    return { polling: !!this.pollTimer, delay: this.pollTimer ? this.pollDelay : 0 };
  }

  /** Pick up runs started elsewhere (another pane, the CLI), stop and pause requests for our runs, and our waiting list. */
  /** Runs one poll now (tests). */
  sync_forTest() {
    return this.sync();
  }

  private async sync(): Promise<boolean> {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
    let ownRunning = false;
    let changed = false;
    for (const sess of this.allSessions()) {
      const rid = sess.snapshot.runId;
      if (!sess.snapshot.running) continue;
      ownRunning = true;
      if (!rid) continue;
      const stop = await this.mini.kv.get(STOP_KEY(rid)).catch(() => undefined);
      if (stop) {
        sess.stop();
        this.mini.kv.delete(STOP_KEY(rid)).catch(() => {});
        changed = true;
        continue;
      }
      const ctl = await this.mini.kv.get<{ cmd?: string }>(K.ctl(rid)).catch(() => undefined);
      if (ctl && typeof ctl === "object") {
        changed = true;
        this.mini.kv.delete(K.ctl(rid)).catch(() => {});
        if (ctl.cmd === "pause") {
          sess.pause();
          this.markPause(rid, "pausing");
        } else if (ctl.cmd === "resume") {
          sess.resumeRun();
          this.markPause(rid, "none");
        } else if (ctl.cmd === "takeover") {
          sess.takeOver();
          this.markPause(rid, "pausing");
        } else if (ctl.cmd === "handback") {
          sess.handBack();
          this.markPause(rid, "none");
        }
      }
    }
    if (ownRunning || this.lastQueued) void this.publishQueued();
    const cur = this.state.conv;
    if (cur && this.state.sessions[cur.id]?.running) {
      this.tasksChanged(); // an open Tasks view still follows the other chats' runs
      return true; // the open chat streams in through events
    }
    const convs = await this.store.listConversations().catch(() => undefined);
    if (!convs) return changed;
    const listChanged = JSON.stringify(convs) !== JSON.stringify(this.state.convs);
    if (listChanged) this.set({ convs });
    changed ||= listChanged;
    if (cur) {
      const s = convs.find((c) => c.id === cur.id);
      if (s && (s.updatedAt !== cur.updatedAt || s.lastStatus === "running" || s.lastStatus === "waiting")) {
        const moved = s.updatedAt !== cur.updatedAt;
        changed ||= moved;
        await this.open(cur.id);
        // A responsibility just ran (or one is going): its next run time moved.
        if (moved && cur.bot) void this.loadRoutines(cur.id);
      } else if (cur.bot) await this.refreshBotStatus(cur.id);
    }
    // The Tasks view lists runs of every chat: keep it in step while it is open, or while something it showed is live.
    if (this.tasksWatchers > 0 || (this.state.tasks.loaded && this.state.tasks.runs.some((r) => r.status === "running" || r.status === "waiting"))) await this.refreshTasks();
    return changed || ownRunning;
  }
}
