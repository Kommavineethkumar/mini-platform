// UI-side state for the Agent app: conversations, runs, the session (with its follow-up queue), composer options.
import type { InitInfo, Mini } from "@mini/sdk";
import { AgentSession, errMessage, type SessionState } from "../core/loop";
import { hasLaunch, mergeAttachments, parseLaunch, type Launch } from "../core/launch";
import { AgentStore, K, titleFrom } from "../core/store";
import type { ActionInfo, AgentEvent, ContextAttachment, Conversation, ConversationSummary, Mode, ModelInfo, Recipe, Run } from "../core/types";
import { asActions, asModels, modelKey, parseModelKey } from "../platform/common";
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
  workspaceName?: string;
}

const MODES: Mode[] = ["ask", "full", "read"];
const STOP_KEY = K.stop;
const LAST_CONV = "ui:lastConversation";

export class Controller {
  readonly store: AgentStore;
  readonly session: AgentSession;
  private listeners = new Set<() => void>();
  private timers: ReturnType<typeof setInterval>[] = [];
  state: UiState;

  constructor(readonly mini: Mini, readonly init: InitInfo) {
    const platform = createUiPlatform({ mini, token: init.token, hostUrl: init.hostUrl, onEvent: (e) => this.onEvent(e) });
    this.store = new AgentStore(platform.store);
    const s = init.settings ?? {};
    this.state = {
      ready: false,
      convs: [],
      runs: {},
      session: { running: false, queue: [] },
      models: [],
      modelsLoaded: false,
      actions: [],
      mode: MODES.includes(s.defaultMode as Mode) ? (s.defaultMode as Mode) : "ask",
      model: typeof s.defaultModel === "string" ? s.defaultModel : "",
      research: s.research === true,
      attachments: [],
    };
    this.session = new AgentSession(
      platform,
      () => {
        const pm = parseModelKey(this.state.model);
        return {
          mode: this.state.mode,
          provider: pm.provider,
          model: pm.model,
          research: this.state.research,
          maxSteps: this.maxSteps(),
          context: { workspace: this.mini.context?.workspace, project: this.mini.context?.project, workspaceName: this.state.workspaceName },
          origin: "ui",
        };
      },
      undefined,
      (st) => this.onSession(st),
    );
    mini.on("settings", (v) => {
      if (!this.state.session.running && MODES.includes(v.defaultMode as Mode)) this.set({ mode: v.defaultMode as Mode });
    });
  }

  maxSteps(): number {
    const n = Number(this.mini.settings?.maxSteps);
    return Number.isFinite(n) && n > 0 ? Math.min(200, Math.floor(n)) : 25;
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
    const [convs] = await Promise.all([this.store.listConversations().catch(() => []), this.loadModels(), this.loadActions()]);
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
      this.send(l.prefill);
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

  send(text: string) {
    const t = text.trim();
    if (!t) return;
    if (!this.state.models.length) {
      this.set({ error: "Add a model in Settings › Models first." });
      return;
    }
    if (!this.state.session.running && this.state.conv && this.state.session.conversationId !== this.state.conv.id) this.session.open(this.state.conv.id);
    if (!this.state.session.running && !this.state.conv) this.session.open(undefined);
    const attachments = this.state.attachments;
    this.session.send(t, attachments);
    this.set({ attachments: [], error: undefined });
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
