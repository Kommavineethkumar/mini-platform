// UI-side state for the Agent app: conversations, runs, the session (with its follow-up queue), composer options.
import type { InitInfo, Mini } from "@mini/sdk";
import { estimateTokens, shouldCompact } from "../core/compact";
import { AgentSession, compactChat, errMessage, type SessionState } from "../core/loop";
import { hasLaunch, mergeAttachments, parseLaunch, type Launch } from "../core/launch";
import { MemoryError, MemoryStore, type MemoryEntry, type TaskRecord } from "../core/memory";
import { readSettings } from "../core/settings";
import { parseSlash, skillAttachment } from "../core/skills";
import { AgentStore, K, titleFrom } from "../core/store";
import type { ActionInfo, AgentEvent, AgentPlatform, BudgetQuestion, ContextAttachment, Conversation, ConversationSummary, Mode, ModelInfo, Recipe, Run, SkillInfo, Thinking } from "../core/types";
import { asActions, asModels, modelKey, parseModelKey, windowFor } from "../platform/common";
import { createUiPlatform } from "../platform/ui";

export interface AttachSource {
  kind: ContextAttachment["kind"];
  label: string;
  icon: string;
  action: string;
  needsPath?: boolean;
}

export interface UiState {
  ready: boolean;
  convs: ConversationSummary[];
  conv?: Conversation;
  runs: Record<string, Run>;
  session: SessionState;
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
  attaching?: string;
  error?: string;
  /** A short result line ("Summarized 12 earlier messages."), cleared by the next send. */
  info?: string;
  workspaceName?: string;
  thinking: Thinking;
  skills: SkillInfo[];
  compacting: boolean;
  /** A run reached its token budget and waits for the person. */
  budgetAsk?: BudgetQuestion;
  memory: { open: boolean; loading: boolean; text: string; entries: MemoryEntry[]; tasks: TaskRecord[]; error?: string };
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

export class Controller {
  readonly store: AgentStore;
  readonly memory: MemoryStore;
  readonly session: AgentSession;
  private platform: AgentPlatform;
  private budgetResolve: ((a: "continue" | "stop") => void) | undefined;
  private listeners = new Set<() => void>();
  private timers: ReturnType<typeof setInterval>[] = [];
  state: UiState;

  constructor(readonly mini: Mini, readonly init: InitInfo) {
    const platform = createUiPlatform({ mini, token: init.token, hostUrl: init.hostUrl, onEvent: (e) => this.onEvent(e), onBudget: (q, signal) => this.askBudget(q, signal) });
    this.platform = platform;
    this.store = new AgentStore(platform.store);
    this.memory = new MemoryStore(platform.store);
    const cfg = readSettings(init.settings);
    this.state = {
      ready: false,
      convs: [],
      runs: {},
      session: { running: false, queue: [] },
      models: [],
      modelsLoaded: false,
      actions: [],
      mode: cfg.mode,
      model: cfg.model,
      research: cfg.research,
      attachments: [],
      thinking: cfg.thinking,
      skills: [],
      compacting: false,
      memory: { open: false, loading: false, text: "", entries: [], tasks: [] },
    };
    this.session = new AgentSession(
      platform,
      () => {
        const pm = parseModelKey(this.state.model);
        const cfg = readSettings(this.mini.settings);
        return {
          mode: this.state.mode,
          provider: pm.provider,
          model: pm.model,
          research: this.state.research,
          maxSteps: this.maxSteps(),
          thinking: this.state.thinking,
          contextWindow: this.window(),
          tokenBudget: cfg.tokenBudget,
          memory: cfg.memory,
          rememberTasks: cfg.rememberTasks,
          autoCompact: cfg.autoCompact,
          context: { workspace: this.mini.context?.workspace, project: this.mini.context?.project, workspaceName: this.state.workspaceName },
          origin: "ui",
        };
      },
      undefined,
      (st) => this.onSession(st),
    );
    mini.on("settings", (v) => {
      if (!this.state.session.running) this.set({ mode: readSettings(v).mode });
    });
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
    for (const t of this.timers) clearInterval(t);
  }

  // ---------------------------------------------------------------- loading

  async load(opts: { conversationId?: string; openLast?: boolean } = {}) {
    const [convs] = await Promise.all([this.store.listConversations().catch(() => []), this.loadModels(), this.loadActions(), this.loadSkills()]);
    this.set({ convs, ready: true });
    let id = opts.conversationId;
    if (!id && opts.openLast) {
      const last = await this.mini.kv.get<string>(LAST_CONV).catch(() => undefined);
      id = last && convs.some((c) => c.id === last) ? last : convs[0]?.id;
    }
    if (id) await this.open(id);
    this.timers.push(setInterval(() => void this.sync(), 2000));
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
    if (this.state.session.running && id !== this.state.session.conversationId) {
      // The running conversation keeps going; viewing another one is fine but the composer queues into the running one.
    }
    if (!id) {
      if (!this.state.session.running) this.session.open(undefined);
      this.set({ conv: undefined, attachments: [] });
      return;
    }
    const conv = await this.store.getConversation(id);
    if (!conv) return;
    const runIds = conv.items.filter((i) => i.kind === "run").map((i) => (i as { runId: string }).runId);
    const runs = { ...this.state.runs };
    await Promise.all(runIds.map(async (r) => {
      if (this.state.session.runId === r && runs[r]) return;
      const run = await this.store.getRun(r);
      if (run) runs[r] = run;
    }));
    if (!this.state.session.running) this.session.open(id);
    this.set({ conv, runs });
    this.mini.kv.set(LAST_CONV, id).catch(() => {});
    try {
      this.mini.ui.setTitle(conv.title, "Agent");
    } catch {
      // outside the shell
    }
  }

  newChat() {
    if (this.state.session.running) return;
    this.session.open(undefined);
    this.set({ conv: undefined, attachments: [] });
    try {
      this.mini.ui.setTitle("New chat", "Agent");
    } catch {
      // outside the shell
    }
  }

  async remove(id: string) {
    if (this.state.session.running && this.state.session.conversationId === id) return;
    await this.store.deleteConversation(id);
    const convs = this.state.convs.filter((c) => c.id !== id);
    this.set({ convs });
    if (this.state.conv?.id === id) this.newChat();
  }

  /**
   * Send a message. A message that starts with `/name` runs a skill (its instructions go with the message) and
   * `/compact [focus]` summarises older messages. `literal` skips that (text handed in by other views is never a command).
   */
  async send(text: string, opts: { literal?: boolean } = {}): Promise<void> {
    const t = text.trim();
    if (!t) return;
    if (!this.state.models.length) {
      this.set({ error: "Add a model in Settings › Models first." });
      return;
    }
    let attachments = this.state.attachments;
    if (!opts.literal) {
      const slash = parseSlash(t, this.state.skills);
      if (slash.kind === "command") {
        await this.compact(slash.arg);
        return;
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
    if (!this.state.session.running && this.state.conv && this.state.session.conversationId !== this.state.conv.id) this.session.open(this.state.conv.id);
    if (!this.state.session.running && !this.state.conv) this.session.open(undefined);
    this.session.send(t, attachments);
    this.set({ attachments: [], error: undefined, info: undefined });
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
      const r = await compactChat(this.platform, { conversationId: conv.id, provider: pm.provider, model: pm.model, contextWindow: this.window(), focus: focus || undefined });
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
    this.set({ thinking });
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

  // ---------------------------------------------------------------- memory

  async openMemory() {
    this.set({ memory: { ...this.state.memory, open: true, loading: true, error: undefined } });
    await this.loadMemory();
  }

  closeMemory() {
    this.set({ memory: { ...this.state.memory, open: false } });
  }

  async loadMemory() {
    try {
      const [text, tasks] = await Promise.all([this.memory.text(), this.memory.tasks()]);
      this.set({ memory: { ...this.state.memory, loading: false, text, entries: await this.memory.entries(), tasks, error: undefined } });
    } catch (e) {
      this.set({ memory: { ...this.state.memory, loading: false, error: errMessage(e) } });
    }
  }

  /** Save the editor's text as the whole memory file. Returns false (and says why) when it was refused. */
  async saveMemory(text: string): Promise<boolean> {
    try {
      await this.memory.write(text);
      await this.loadMemory();
      return true;
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: e instanceof MemoryError ? e.message : errMessage(e) } });
      return false;
    }
  }

  /** Add a note from the sheet (same rules as the agent's remember: one short line, no secrets). */
  async addNote(text: string): Promise<boolean> {
    try {
      await this.memory.remember(text);
      await this.loadMemory();
      return true;
    } catch (e) {
      this.set({ memory: { ...this.state.memory, error: e instanceof MemoryError ? e.message : errMessage(e) } });
      return false;
    }
  }

  async forgetNote(e: MemoryEntry) {
    await this.memory.forgetLine(e.line, e.text);
    await this.loadMemory();
  }

  async forgetTask(id: string) {
    await this.memory.forgetTask(id);
    await this.loadMemory();
  }

  async keepTask(id: string, kept: boolean) {
    await this.memory.keepTask(id, kept);
    await this.loadMemory();
  }

  stop() {
    this.session.stop();
  }

  removeQueued(id: string) {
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

  /** Ask whichever view runs this run to stop it (works across panes). */
  async requestStop(runId: string) {
    if (this.state.session.runId === runId) {
      this.stop();
      return;
    }
    await this.mini.kv.set(STOP_KEY(runId), Date.now());
  }

  // ---------------------------------------------------------------- events and sync

  private onSession(st: SessionState) {
    const patch: Partial<UiState> = { session: st };
    this.set(patch);
    if (!st.running) void this.refreshList();
  }

  private onEvent(ev: AgentEvent) {
    switch (ev.type) {
      case "run": {
        this.set({ runs: { ...this.state.runs, [ev.run.id]: ev.run } });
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
        const c = ev.conversation;
        const convs = [{ id: c.id, title: c.title, updatedAt: c.updatedAt, lastRunId: c.lastRunId, lastStatus: c.lastStatus }, ...this.state.convs.filter((x) => x.id !== c.id)];
        const patch: Partial<UiState> = { convs };
        // Show it if it is the open conversation, or if a new chat just got its first message.
        if (!this.state.conv || this.state.conv.id === c.id) patch.conv = c;
        this.set(patch);
        if (patch.conv) this.mini.kv.set(LAST_CONV, c.id).catch(() => {});
        break;
      }
      case "island":
        break;
    }
  }

  private async refreshList() {
    const convs = await this.store.listConversations().catch(() => this.state.convs);
    this.set({ convs });
  }

  /** Pick up runs started elsewhere (another pane, the CLI) and stop requests for our run. */
  private async sync() {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const own = this.state.session.runId;
    if (this.state.session.running && own) {
      const flag = await this.mini.kv.get(STOP_KEY(own)).catch(() => undefined);
      if (flag) {
        this.stop();
        this.mini.kv.delete(STOP_KEY(own)).catch(() => {});
      }
      return;
    }
    const convs = await this.store.listConversations().catch(() => undefined);
    if (!convs) return;
    const changed = JSON.stringify(convs) !== JSON.stringify(this.state.convs);
    if (changed) this.set({ convs });
    const cur = this.state.conv;
    if (cur) {
      const s = convs.find((c) => c.id === cur.id);
      if (s && (s.updatedAt !== cur.updatedAt || s.lastStatus === "running" || s.lastStatus === "waiting")) await this.open(cur.id);
    }
  }
}
