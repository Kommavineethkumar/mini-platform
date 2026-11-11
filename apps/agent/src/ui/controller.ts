// UI-side state for the Agent app: conversations, runs, the session (with its follow-up queue), composer options.
import type { InitInfo, Mini } from "@mini/sdk";
import { estimateTokens, shouldCompact } from "../core/compact";
import { RunSlots } from "../core/control";
import { AgentSession, compactChat, errMessage, type FollowUp, type Queued, type SessionState } from "../core/loop";
import { hasLaunch, mergeAttachments, parseLaunch, stricterMode, type Launch } from "../core/launch";
import { splitFiles } from "../core/files";
import { MemoryEngine, type ChatForget, type MemoryContext, type MemoryItem, type MemoryType, type SaveResult, type ScopeKind } from "../core/memory";
import { readSettings } from "../core/settings";
import { parseSlash, skillAttachment } from "../core/skills";
import { AgentStore, K, convSummary, titleFrom } from "../core/store";
import type { ActionInfo, AgentEvent, AgentPlatform, BudgetQuestion, ContextAttachment, Conversation, ConversationSummary, Mode, ModelInfo, Recipe, Run, RunSummary, SkillInfo, Thinking, TodoItem, Usage } from "../core/types";
import { asActions, asModels, modelKey, parseModelKey, windowFor } from "../platform/common";
import { createUiPlatform } from "../platform/ui";
import type { EffortLevel } from "@mini/kit";
import { EFFORT_KEY, effortFor, isEffort, thinkingFor } from "./effort";
import { LOCK_QUIET_MS, lockAt, routinesFor, type BotConfig, type BotExtras, type BotRoutine, type BotStatus } from "./bot";
import { LIVE_POLL_MS, WAKE_DEBOUNCE_MS, needsLivePoll, nextPollDelay, viewVisible, type LiveInputs } from "./livesync";

export interface AttachSource {
  kind: ContextAttachment["kind"];
  label: string;
  icon: string;
  action: string;
  needsPath?: boolean;
}

export interface QueuedTask {
  id: string;
  conversationId?: string;
  title: string;
  at: number;
  owner: string;
}

export interface DayUsage {
  /** Local calendar day, `YYYY-MM-DD`. */
  day: string;
  runs: number;
  tokens: number;
}

export interface MemorySheetState {
  open: boolean;
  loading: boolean;
  /** Everything the open chat can see (all states), plus other projects' items in this workspace. */
  items: MemoryItem[];
  /** Person-wide memory works on this host. */
  personWide: boolean;
  /** Where the sheet's "this chat / this project" refer to. */
  ctx: MemoryContext;
  error?: string;
  /** A refusal or an outcome worth saying ("Saved to this workspace instead"). */
  notice?: string;
  /** The last change that can be undone. */
  undo?: { id: string; text: string };
}

/** The open bot's responsibilities: Recipes routines that send it a message on a schedule. */
export interface RoutinesState {
  convId: string;
  loading: boolean;
  list: BotRoutine[];
  /** Recipes answered (it is installed and lets the Agent read its routines). */
  available: boolean;
  /** The routine an action is going for (Run now, Pause, Resume). */
  busy?: string;
  /** The outcome of the last action, in words. */
  notice?: string;
  error?: string;
}

/** A first responsibility the blueprint suggests, shown once on the bot it made. */
export interface BotSuggestion {
  convId: string;
  when: string;
  prompt: string;
}

export interface ProjectChoice {
  workspace: string;
  workspaceName: string;
  org?: string;
  projects: { id: string; name: string }[];
}

/** What deleting a chat would remove, for its confirmation (DC3). */
export interface DeletePreview {
  /** Memory only this chat taught. */
  learned: MemoryItem[];
  /** Files the agent made that can be removed here, and files that stay (replaced something, or the app has no delete action). */
  removable: { title: string; app: string }[];
  kept: { title: string; app: string }[];
}

export interface DeleteChoices {
  /** Forget what only this chat taught (default: the setting). */
  forgetMemory?: boolean;
  /** Delete the files the agent made for it (default: no, they are the person's). */
  deleteFiles?: boolean;
}

export interface DeleteOutcome {
  forgotten: number;
  filesDeleted: number;
  filesAsked: number;
  filesKept: number;
}

export interface TasksState {
  loaded: boolean;
  runs: RunSummary[];
  queued: QueuedTask[];
  days: DayUsage[];
  totals: { runs: number; input: number; output: number };
  /** Runs the person asked to pause that have not reached their next step yet: shown as "Pausing…", not "Paused" (H3). */
  pausing: string[];
}

export interface SearchHit {
  id: string;
  title: string;
  excerpt?: string;
}

export interface UiState {
  ready: boolean;
  convs: ConversationSummary[];
  conv?: Conversation;
  runs: Record<string, Run>;
  /** The open chat's session (or the new chat's). */
  session: SessionState;
  /** Every session that is running or waiting, by chat id (H3: several run at once). */
  sessions: Record<string, SessionState>;
  /** The limit on runs at once, how many go now, how many wait. */
  slots: { limit: number; running: number; queued: number };
  tasks: TasksState;
  search: { query: string; hits: SearchHit[] | null };
  showArchived: boolean;
  /** The chat whose name is being edited in the list. */
  renaming?: string;
  models: ModelInfo[];
  modelsLoaded: boolean;
  modelsError?: string;
  actions: ActionInfo[];
  mode: Mode;
  model: string;
  research: boolean;
  attachments: ContextAttachment[];
  /** Text another view asked us to put in the composer; `n` changes on every hand-off so the composer notices. */
  prefill?: { text: string; n: number };
  failedSend?: Queued;
  attaching?: string;
  error?: string;
  /** A short result line ("Summarized 12 earlier messages."), cleared by the next send. */
  info?: string;
  workspaceName?: string;
  thinking: Thinking;
  /** The composer's effort step; `thinking` follows it (Low is off, Medium on, High and Max hard). */
  effort: EffortLevel;
  skills: SkillInfo[];
  compacting: boolean;
  /** A run reached its token budget and waits for the person. */
  budgetAsk?: BudgetQuestion;
  memory: MemorySheetState;
  /** Real workspaces and projects a chat can be scoped to (the project picker). Null until loaded, or when the host cannot list them. */
  contexts: ProjectChoice[] | null;
  /** Ensemble (2×2 verify): the next message is answered by two teams of two and compared (`team:`). */
  ensemble: boolean;
  /** The open bot's lock and deletion claims, as last checked (the recovery banner reads them). */
  botStatus?: BotStatus;
  routines?: RoutinesState;
  botSuggestion?: BotSuggestion;
}

export interface ContextMeter {
  used: number;
  window: number;
  /** 0..1+ */
  ratio: number;
  estimated: boolean;
  /** At or past the point where the next message compacts automatically. */
  near: boolean;
}

const STOP_KEY = K.stop;
const LAST_CONV = "ui:lastConversation";
/** A waiting start older than this is from a view that is gone. */
const QUEUED_FRESH_MS = 20_000;
const idleSession = (): SessionState => ({ running: false, queue: [] });

const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Runs of the last seven days (today included) by day, oldest first, and their totals. Sub-agent runs are not in the index. */
export function usageLast7Days(runs: readonly RunSummary[], now: number): { days: DayUsage[]; totals: TasksState["totals"] } {
  const days: DayUsage[] = [];
  for (let i = 6; i >= 0; i--) days.push({ day: dayKey(now - i * 86_400_000), runs: 0, tokens: 0 });
  const totals = { runs: 0, input: 0, output: 0 };
  for (const r of runs) {
    const d = days.find((x) => x.day === dayKey(r.startedAt));
    if (!d) continue;
    d.runs++;
    d.tokens += r.tokens.inputTokens + r.tokens.outputTokens;
    totals.runs++;
    totals.input += r.tokens.inputTokens;
    totals.output += r.tokens.outputTokens;
  }
  return { days, totals };
}

const SCOPE_RE = /^[a-z0-9_-]+(\.[a-z0-9_*-]+)*$/i;

/** The persisted bot fields of a Studio config. `clear` also writes empty values (an edit that removes the model or every scope). */
function botExtras(x: Partial<Pick<BotConfig, "mode" | "model" | "scopes">>, clear = false): BotExtras {
  const out: BotExtras = {};
  if (x.mode === "read" || x.mode === "ask" || x.mode === "full") out.botMode = x.mode;
  if (typeof x.model === "string") {
    const m = x.model.trim().slice(0, 200);
    if (m || clear) out.botModel = m || undefined;
  }
  if (Array.isArray(x.scopes)) {
    const scopes = [...new Set(x.scopes.filter((v) => typeof v === "string" && v.length <= 80 && SCOPE_RE.test(v)))].slice(0, 20);
    if (scopes.length || clear) out.botAllowedActions = scopes;
  }
  return out;
}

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
  private timers: ReturnType<typeof setInterval>[] = [];
  // ---- live sync (zero idle work): events wake the view; a timer runs only while a run is live and the view is seen
  private liveStarted = false;
  private disposed = false;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private pollDelay = LIVE_POLL_MS;
  private wakeTimer: ReturnType<typeof setTimeout> | undefined;
  private lockRecheck: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<boolean> | undefined;
  private syncAgain = false;
  private shellVisible = true;
  private liveOffs: (() => void)[] = [];
  private channel: BroadcastChannel | undefined;
  private draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private pendingDrafts = new Map<string, string>();
  private newChatDraft = "";
  /** Tells entries in the shared "waiting" list apart from other views'. */
  private readonly owner = `v${Math.random().toString(36).slice(2, 8)}`;
  /** The person picked an effort in this view, so the saved one must not overwrite it when it arrives. */
  private effortPicked = false;
  state: UiState;

  constructor(readonly mini: Mini, readonly init: InitInfo) {
    const platform = createUiPlatform({ mini, token: init.token, hostUrl: init.hostUrl, onEvent: (e) => this.onEvent(e), onBudget: (q, signal) => this.askBudget(q, signal) });
    this.platform = platform;
    this.store = new AgentStore(platform.store);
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
    return { used, window, ratio: used / window, estimated, near: shouldCompact(used, window) };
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
    for (const t of this.timers) clearInterval(t);
    this.stopPoll();
    clearTimeout(this.wakeTimer);
    clearTimeout(this.lockRecheck);
    for (const off of this.liveOffs.splice(0)) { try { off(); } catch { /* already gone */ } }
    try { this.channel?.close(); } catch { /* closed */ }
    this.channel = undefined;
  }

  // ---------------------------------------------------------------- loading

  async load(opts: { conversationId?: string; openLast?: boolean } = {}) {
    const [convs] = await Promise.all([this.store.listConversations().catch(() => []), this.loadModels(), this.loadActions(), this.loadSkills(), this.loadEffort()]);
    this.set({ convs, ready: true });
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
    return out;
  }

  async attach(src: AttachSource, path?: string) {
    this.set({ attaching: src.kind, error: undefined });
    try {
      const res = await this.mini.invoke(src.action, src.needsPath ? { path } : {});
      if (res.status !== "ok") throw new Error(res.status === "denied" ? res.error.message : "Waiting for approval to read it.");
      const out = res.output as Record<string, unknown> | string;
      const text = typeof out === "string" ? out : String(out?.text ?? out?.content ?? out?.output ?? JSON.stringify(out, null, 1));
      const label =
        src.kind === "page" && typeof out === "object" && (out?.title || out?.url)
          ? String(out.title ?? out.url).slice(0, 40)
          : src.kind === "file" && path
            ? path.split("/").pop() || path
            : src.label;
      const a: ContextAttachment = { kind: src.kind, label, text: text.slice(0, 40_000) };
      this.set({ attachments: [...this.state.attachments.filter((x) => !(x.kind === a.kind && x.label === a.label)), a] });
    } catch (e) {
      this.set({ error: `Could not attach ${src.label.toLowerCase()}: ${errMessage(e)}` });
    } finally {
      this.set({ attaching: undefined });
    }
  }

  detach(i: number) {
    this.set({ attachments: this.state.attachments.filter((_, j) => j !== i) });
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

  /** Listen for hand-offs to an already open view: `palette.ask {text}` and `view.params {params}`. Returns the unsubscribe. */
  watchHandoffs(): () => void {
    return this.mini.on("command", (cmd) => {
      const args = (cmd.args ?? {}) as { text?: unknown; params?: unknown };
      if (cmd.name === "palette.ask") this.applyLaunch(parseLaunch({ prefill: args.text, source: "palette" }));
      else if (cmd.name === "view.params") this.applyLaunch(parseLaunch(args.params));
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

  /**
   * A bot is a named persistent conversation, using the same permissions and agent runtime as chat. `extras` sets how much
   * it may do (never more than the person's agent mode allows), the model it runs with and the actions it may use.
   */
  async createBot(name: string, role = "Assistant", instructions = "", extras: Partial<Pick<BotConfig, "mode" | "model" | "scopes">> & { suggest?: { when: string; prompt: string } } = {}) {
    const title = name.trim();
    if (!title || title.length > 80) throw new Error("Enter a name of up to 80 characters.");
    if (role.length > 500 || instructions.length > 20_000) throw new Error("Role or instructions are too long.");
    const now = Date.now();
    const conv: Conversation = { id: `conv_${crypto.randomUUID()}`, bot: true, botRole: role.trim(), botInstructions: instructions.trim(), title, titleSet: true, createdAt: now, updatedAt: now, items: [], history: [], ...botExtras(extras) };
    const cas = this.platform.store.compareExchange;
    if (!cas) throw new Error("This host does not support safe bot runs.");
    const probe = { id: crypto.randomUUID(), at: now };
    if (!await cas(K.lock(conv.id), undefined, probe)) throw new Error("Could not verify atomic storage.");
    if (!await cas(K.lock(conv.id), probe, undefined)) throw new Error("Could not release the bot setup claim.");
    await this.store.saveConversation(conv);
    this.set({ convs: await this.store.listConversations(), ...(extras.suggest ? { botSuggestion: { convId: conv.id, ...extras.suggest } } : {}) });
    await this.open(conv.id);
    this.announce();
  }

  async configureBot(id: string, role: string, instructions: string, extras?: Partial<Pick<BotConfig, "mode" | "model" | "scopes">>) {
    if (role.length > 500 || instructions.length > 20_000) throw new Error("Role or instructions are too long.");
    await this.patchConv(id, { botRole: role.trim(), botInstructions: instructions.trim(), ...(extras ? botExtras(extras, true) : {}) } as Parameters<AgentStore["updateConversation"]>[1]);
    this.announce();
  }

  /** The Studio's "Not now" on a blueprint's suggested responsibility. */
  dismissSuggestion() {
    if (this.state.botSuggestion) this.set({ botSuggestion: undefined });
  }

  async botLock(id: string) { return this.platform.store.get(K.lock(id)); }
  async recoverBot(id: string, observed: unknown) {
    const ok = await this.store.recoverBotLock(id, observed);
    await this.refreshBotStatus(id);
    if (ok) this.announce();
    return ok;
  }
  async botDeletion(id: string) {
    const value = await this.platform.store.get<{ deleted?: boolean }>(K.outbox(id));
    return value?.deleted === true ? value : undefined;
  }
  async recoverBotDeletion(id: string, observed: unknown) {
    const ok = await this.store.recoverBotDeletion(id, observed);
    await this.refreshBotStatus(id);
    return ok;
  }

  /**
   * Look at the open bot's claims again: the lock a run (or a settings change) holds while it works, and an interrupted
   * deletion. The recovery banner shows only what is stuck; a healthy bot shows nothing.
   */
  async refreshBotStatus(id: string | undefined = this.state.conv?.id): Promise<BotStatus | undefined> {
    if (!id || this.state.conv?.id !== id || !this.state.conv.bot) return undefined;
    const [locked, deletion] = await Promise.all([this.botLock(id).catch(() => undefined), this.botDeletion(id).catch(() => undefined)]);
    if (this.state.conv?.id !== id) return undefined;
    const status: BotStatus = { convId: id, ...(locked ? { locked } : {}), ...(deletion ? { deletion } : {}), checkedAt: Date.now() };
    const prev = this.state.botStatus;
    // While a lock is held its age decides whether the banner shows, so a look that finds the same lock still re-renders.
    const same = prev?.convId === id && JSON.stringify(prev.locked) === JSON.stringify(status.locked) && JSON.stringify(prev.deletion) === JSON.stringify(status.deletion);
    if (!same || locked) this.set({ botStatus: status });
    // A lock that is still young may be a settings change or a run starting elsewhere: look once more when it would show.
    clearTimeout(this.lockRecheck);
    const age = Date.now() - (lockAt(locked) ?? 0);
    if (locked && lockAt(locked) !== undefined && age <= LOCK_QUIET_MS && !this.state.sessions[id]?.running && !this.disposed) {
      this.lockRecheck = setTimeout(() => void this.refreshBotStatus(id), LOCK_QUIET_MS - age + 500);
    }
    return status;
  }

  /** A new, empty chat. Runs in other chats keep going. */
  newChat() {
    // A draft that already started keeps running (it is in `pending` until its chat exists); an unused one is dropped.
    this.draftSession = undefined;
    clearTimeout(this.lockRecheck);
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
   */
  async send(text: string, opts: { literal?: boolean; how?: FollowUp } = {}): Promise<boolean | void> {
    const t = text.trim();
    if (!t) return;
    if (this.state.failedSend) { this.set({ error: "Resolve the unsent message before sending another." }); return; }
    if (!this.state.models.length) {
      this.set({ error: "Add a model in Settings › Models first." });
      return;
    }
    let attachments = this.state.attachments;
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
      const q: Queued = { id: journalId, text, attachments };
      try {
        await this.store.updateOutbox<Queued>(convId, (items) => [...items, q]);
      } catch {
        this.set({ error: "Could not safely save this message; it was not sent." });
        return;
      }
    }
    sess.send(t, attachments, journalId ? "queue" : opts.how, journalId);
    if (!convId && !this.pending.includes(sess)) this.pending.push(sess);
    this.set({ attachments: this.state.attachments.filter((a) => !attachments.includes(a)), error: undefined, info: undefined });
    return true;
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

  stop() {
    this.session.stop();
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
    this.set({ attachments: mergeAttachments(this.state.attachments, q.attachments ?? []), prefill: { text: q.text, n: (this.state.prefill?.n ?? 0) + 1 } });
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

  async saveRecipe(run: Run): Promise<Recipe> {
    const r: Recipe = {
      id: `rcp_${Date.now().toString(36)}`,
      title: titleFrom(run.prompt),
      prompt: run.prompt,
      actions: [...new Set(run.steps.filter((s) => s.kind === "tool" && s.status === "ok" && s.action).map((s) => s.action!))],
      fromRun: run.id,
      createdAt: Date.now(),
      mode: run.mode,
      model: run.model,
    };
    await this.store.saveRecipe(r);
    return r;
  }

  // ---------------------------------------------------------------- Ensemble and responsibilities (Bot Studio)

  /** Ensemble (2×2 verify) for the next message: two teams of two answer it independently and the answers are compared. */
  setEnsemble(on: boolean) {
    if (this.state.ensemble !== on) this.set({ ensemble: on });
  }

  private hasAction(id: string): boolean {
    return this.state.actions.some((a) => a.id === id);
  }

  /** The open bot's responsibilities: Recipes routines that message it on a schedule. Quietly empty without Recipes. */
  async loadRoutines(convId: string | undefined = this.state.conv?.id) {
    if (!convId || this.state.conv?.id !== convId || !this.state.conv.bot) return;
    const prev = this.state.routines?.convId === convId ? this.state.routines : undefined;
    this.set({ routines: { convId, list: prev?.list ?? [], available: prev?.available ?? false, loading: true, notice: prev?.notice, error: prev?.error } });
    let next: RoutinesState;
    try {
      const res = await this.mini.invoke("recipes.routine.list.v1", {});
      next = res.status === "ok" ? { convId, loading: false, available: true, list: routinesFor(res.output, convId) } : { convId, loading: false, available: false, list: [] };
    } catch {
      next = { convId, loading: false, available: false, list: [] }; // Recipes is not installed, or this is not inside Mini
    }
    if (this.state.conv?.id !== convId) return;
    const cur = this.state.routines;
    this.set({ routines: { ...next, notice: cur?.notice, error: cur?.error } });
  }

  /** Run a responsibility now: it sends its message to the bot as if its time had come. */
  async runRoutine(id: string) {
    await this.routineAction(id, "recipes.routine.run.v1", { id }, (out) => {
      const o = (out ?? {}) as { started?: boolean; skipped?: boolean; reason?: string };
      return o.skipped ? `Not started: ${o.reason ?? "it is already running"}.` : "Started. The bot reports here when it is done.";
    });
  }

  /** Pause or resume a responsibility. */
  async setRoutineEnabled(id: string, on: boolean) {
    // Recipes has pause and resume; a newer one may offer only a general update.
    const direct = on ? "recipes.routine.resume.v1" : "recipes.routine.pause.v1";
    const viaUpdate = !this.hasAction(direct) && this.hasAction("recipes.routine.update.v1");
    await this.routineAction(id, viaUpdate ? "recipes.routine.update.v1" : direct, viaUpdate ? { id, enabled: on } : { id }, () => (on ? "Resumed." : "Paused. It won't run until you resume it."));
  }

  private async routineAction(id: string, action: string, input: unknown, ok: (out: unknown) => string) {
    const r = this.state.routines;
    if (!r || r.busy) return;
    this.set({ routines: { ...r, busy: id, notice: undefined, error: undefined } });
    let notice: string | undefined;
    let error: string | undefined;
    try {
      const res = await this.mini.invoke(action, input);
      if (res.status === "ok") notice = ok(res.output);
      else if (res.status === "pending") notice = "Waiting for your OK in Requests.";
      else error = res.error?.message ?? "Recipes did not allow that.";
    } catch (e) {
      error = errMessage(e);
    }
    const cur = this.state.routines;
    if (cur && cur.convId === r.convId) this.set({ routines: { ...cur, busy: undefined, notice, error } });
    await this.loadRoutines(r.convId);
  }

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

  /** The chat as the person has it in the list (pin, name, project), over a copy a run holds in memory. */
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
        break;
      }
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
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      const onVisibility = () => (viewVisible(this.shellVisible) ? this.wake() : this.stopPoll());
      document.addEventListener("visibilitychange", onVisibility);
      this.liveOffs.push(() => document.removeEventListener("visibilitychange", onVisibility));
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("focus", wake);
      this.liveOffs.push(() => window.removeEventListener("focus", wake));
    }
    // The shell says when this view is shown or parked: a parked pane is still a visible document.
    try {
      this.liveOffs.push(this.mini.on("visibility", (v) => {
        this.shellVisible = v !== false;
        if (this.shellVisible) this.wake();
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
    if (cur && this.state.sessions[cur.id]?.running) return true; // the open chat streams in through events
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
    // The Tasks view lists runs of every chat: keep it in step while something there is live.
    if (this.state.tasks.loaded && this.state.tasks.runs.some((r) => r.status === "running" || r.status === "waiting")) await this.loadTasks();
    return changed || ownRunning;
  }
}
