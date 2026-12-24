// "What went wrong?" about one finished run: shows what would be sent and what it costs, asks the person's background model
// once when they press, and holds the answer in memory only. Nothing is written to the run, its health notes, the Issues or
// the chat; the only thing kept is the day's spend (core/background-spend.ts). Loaded on first use by the controller.
import { abandonBackgroundCall, BG_CONSENT_KEY, confirmedModelOf, finishBackgroundCall, prepareBackgroundCall, type SkipReason } from "../core/background-gate";
import { type BackgroundModel, callUsd, eligibleBackgroundModels, resolveBackground } from "../core/background-model";
import { readSpendToday, toMicros } from "../core/background-spend";
import { askDiagnosis, type AskResult, type Diagnosis, diagnosePayload, type DiagnoseSends, fitPatch, readDiagnosis } from "../core/diagnose";
import { THRESHOLDS } from "../core/run-health";
import type { RunNotice } from "../core/run-health-view";
import { readSettings } from "../core/settings";
import type { AgentStore } from "../core/store";
import type { AgentPlatform, Conversation, KvStore, Run } from "../core/types";
import { modelView } from "./backgroundWords";
import type { BackgroundActions } from "./controllerBackground";
import type { NoticeRead } from "./controllerHealth";
import type { DiagnoseModel, DiagnoseNote, DiagnoseState, UiState } from "./uiState";

export interface DiagnoseHost {
  readonly mini: { settings?: Record<string, unknown> };
  readonly store: AgentStore;
  readonly kv: KvStore;
  complete: AgentPlatform["complete"];
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  /** The model list is read once at start; a view opened a moment ago may not have it yet. */
  loadModels(): Promise<unknown>;
  runNotice(run: Run): Promise<NoticeRead>;
  /** The one place that saves the model and the switch (controllerBackground.ts). */
  background(): Promise<BackgroundActions>;
  openBotStudio(botId: string): void;
  now?(): number;
}

/** What one answer is kept with, so opening it again does not ask (or pay) again. This view only, never stored. */
interface Kept { answer: Diagnosis; model: string; usd?: number }
const KEPT_MAX = 20;

const modelOf = (m: BackgroundModel): DiagnoseModel => {
  const v = modelView(m);
  return { key: m.key, label: v.label, rates: v.rates, usd: callUsd(m, "diagnose") };
};
const SKIPPED: Record<Exclude<SkipReason, "cap_reached">, DiagnoseNote> = {
  switch_off: "turned_off", not_confirmed: "turned_off", not_chosen: "turned_off", no_model: "turned_off", cap_off: "cap_off", storage: "spend_unread",
};
const ENDED: Record<Exclude<Extract<AskResult, { ok: false }>["why"], "failed">, DiagnoseNote> = { refused: "refused", stopped: "stopped", slow: "slow", too_long: "unreadable" };

export class DiagnoseActions {
  private seq = 0;
  private abort: AbortController | undefined;
  private notice: RunNotice | undefined;
  private readonly kept = new Map<string, Kept>();

  constructor(private readonly h: DiagnoseHost) {}

  private get state(): DiagnoseState | undefined { return this.h.getState().diagnose; }
  private live(seq: number): boolean { return seq === this.seq && !this.h.isDisposed() && this.state !== undefined; }
  private patch(p: Partial<DiagnoseState>): void {
    const cur = this.state;
    if (cur && !this.h.isDisposed()) this.h.set({ diagnose: { ...cur, ...p } });
  }
  private now(): number { return this.h.now?.() ?? Date.now(); }

  /** Open it on a run. Reads only: no model is asked, nothing is saved. */
  async open(runId: string): Promise<void> {
    const seq = ++this.seq;
    this.abort?.abort();
    this.notice = undefined;
    this.h.set({ diagnose: { runId, phase: "loading", on: false, options: [], capUsd: 0, room: "unknown" } });
    try {
      const found = await this.read(runId);
      if (!this.live(seq)) return;
      if (!found) return this.patch({ phase: "unavailable", none: "gone" });
      if (!readSettings(this.h.mini.settings).runHealth) return this.patch({ phase: "unavailable", none: "health_off" });
      const read = await this.h.runNotice(found.run).catch((): NoticeRead => ({ state: "none" }));
      if (!this.live(seq)) return;
      this.notice = read.state === "notice" ? read.notice : undefined;
      const sends = diagnosePayload({ run: found.run, conversation: found.conv, notice: this.notice });
      const who = { title: found.run.title, convId: found.conv.id, ...(found.conv.bot ? { bot: { id: found.conv.id, name: found.conv.title } } : {}) };
      if (!sends.ok) return this.patch({ ...who, phase: "unavailable", none: sends.reason });
      const kept = this.kept.get(runId);
      const terms = await this.terms();
      if (!this.live(seq)) return;
      this.patch({ ...who, sends, ...terms, phase: "ready" });
      if (kept) this.show(kept, found);
    } catch {
      if (this.live(seq)) this.patch({ phase: "unavailable", none: "unread" });
    }
  }

  close(): void {
    this.seq++;
    this.abort?.abort();
    this.abort = undefined;
    this.h.set({ diagnose: undefined });
  }

  private async read(runId: string): Promise<{ run: Run; conv: Conversation } | undefined> {
    const run = await this.h.store.getRun(runId, { readOnly: true });
    if (!run) return undefined;
    const conv = await this.h.store.getConversation(run.conversationId);
    return conv ? { run, conv } : undefined;
  }

  /** The switch, the model with its price, and what is left of the day. `pick` is a suggestion the person chose from the list. */
  private async terms(pick?: string): Promise<Pick<DiagnoseState, "on" | "model" | "options" | "problem" | "capUsd" | "room">> {
    if (!this.h.getState().modelsLoaded) await this.h.loadModels().catch(() => undefined);
    const s = readSettings(this.h.mini.settings);
    const st = this.h.getState();
    const input = { models: st.models, ...(st.modelProviders ? { providers: st.modelProviders } : {}), modelPrices: s.modelPrices };
    const r = s.backgroundModel ? resolveBackground({ ...input, setting: s.backgroundModel }) : undefined;
    const chosen = r?.kind === "model" ? modelOf(r.model) : undefined;
    const options = chosen ? [] : eligibleBackgroundModels(input).map(modelOf);
    const model = chosen ?? options.find((o) => o.key === pick) ?? options[0];
    const confirmed = confirmedModelOf(await this.h.kv.get<unknown>(BG_CONSENT_KEY).catch(() => undefined));
    const spend = await readSpendToday(this.h.kv, this.now());
    const cap = s.backgroundDailyBudgetUsd;
    // The same sums the ledger does (whole micro-dollars); the ledger itself decides when the button is pressed.
    const used = spend === undefined ? undefined : toMicros(spend.usedUsd) + toMicros(model?.usd ?? 0);
    const room = !(cap > 0) ? "off" : used === undefined ? "unknown" : used <= toMicros(cap) ? "fits" : used <= toMicros(cap) * THRESHOLDS.bgOverCapMultiple ? "over" : "none";
    return {
      on: s.backgroundAi && chosen !== undefined && confirmed === chosen.key, model, options, capUsd: cap, room,
      problem: r?.kind === "none" ? r.reason : model === undefined ? "none_known" : undefined,
    };
  }

  /** Choose among the suggested models. Nothing is saved until the switch is turned on. */
  async pick(key: string): Promise<void> {
    const seq = this.seq;
    if (this.state?.phase !== "ready") return;
    const terms = await this.terms(key);
    if (this.live(seq) && this.state?.phase === "ready") this.patch({ ...terms, note: undefined });
  }

  /** Turn background AI on with the model and price on screen. It sends nothing: asking is its own press. */
  async turnOn(): Promise<void> {
    const cur = this.state;
    const model = cur?.model;
    if (!cur || !model || cur.phase !== "ready" || cur.on) return;
    const seq = this.seq;
    this.patch({ phase: "turning_on", note: undefined });
    let ok = false;
    try {
      const b = await this.h.background();
      ok = (readSettings(this.h.mini.settings).backgroundModel === model.key || await b.choose(model.key)) && await b.setOn(true, model.key) === "on";
    } catch { /* said below */ }
    const terms = await this.terms(model.key).catch(() => undefined);
    if (this.live(seq)) this.patch({ ...terms, phase: "ready", ...(ok ? {} : { note: "not_saved" }) });
  }

  /** Ask once, for the price on screen. `overCap` is "Run anyway", after the day's limit is reached. */
  async ask(overCap = false): Promise<void> {
    const cur = this.state;
    const { model, sends } = cur ?? {};
    if (!cur || !model || !sends || cur.phase !== "ready" || !cur.on) return;
    const seq = this.seq;
    const abort = new AbortController();
    this.abort = abort;
    this.patch({ phase: "asking", note: undefined, error: undefined });
    const back = async (note: DiagnoseNote | undefined, more: Partial<DiagnoseState> = {}): Promise<void> => {
      const terms = await this.terms().catch(() => undefined);
      if (this.live(seq)) this.patch({ ...terms, phase: "ready", note, ...more });
    };
    try {
      // Read again: what goes must be what was shown, so a run or a bot that changed meanwhile is shown afresh instead.
      const found = await this.read(cur.runId);
      if (!this.live(seq)) return;
      if (!found) return this.patch({ phase: "unavailable", none: "gone" });
      const again = diagnosePayload({ run: found.run, conversation: found.conv, notice: this.notice });
      if (!again.ok) return this.patch({ phase: "unavailable", none: again.reason });
      if (again.user !== sends.user || again.system !== sends.system) return await back("changed", { sends: again });
      const settings = readSettings(this.h.mini.settings);
      const st = this.h.getState();
      const deps = { kv: this.h.kv, now: () => this.now(), settings, models: st.models, ...(st.modelProviders ? { providers: st.modelProviders } : {}) };
      const p = await prepareBackgroundCall(deps, { kind: "diagnose", overCap });
      if (!p.ok) return await back(p.skipped === "cap_reached" ? (overCap ? "cap_twice" : undefined) : SKIPPED[p.skipped]);
      if (abort.signal.aborted || p.model.key !== model.key || p.usd > model.usd) {
        await abandonBackgroundCall(deps, p);
        return await back(abort.signal.aborted ? "stopped" : "price_changed");
      }
      const r = await askDiagnosis(this.h.complete, { model: p.model, system: sends.system, user: sends.user, signal: abort.signal });
      // Turned away before a model saw it: nothing was spent. Anything else that was sent counts, whole when its size is not known.
      if (!r.ok && r.why === "refused") await abandonBackgroundCall(deps, p);
      else await finishBackgroundCall(deps, p, r.usd);
      if (!r.ok) return await back(r.why === "failed" ? "failed" : ENDED[r.why], r.why === "failed" ? { error: r.error } : {});
      const answer = readDiagnosis(r.text, this.reading(found, sends));
      if (!answer) return await back("unreadable");
      const kept: Kept = { answer, model: model.label, ...(r.usd === undefined ? {} : { usd: r.usd }) };
      this.keep(cur.runId, kept);
      const now = await this.read(cur.runId).catch(() => undefined);
      if (this.live(seq)) this.show(kept, now ?? found, now === undefined);
    } catch {
      await back("failed");
    } finally {
      if (this.abort === abort) this.abort = undefined;
    }
  }

  private reading(found: { run: Run; conv: Conversation }, sends: DiagnoseSends) {
    const steps = (JSON.parse(sends.user) as { steps?: { id: string }[] }).steps ?? [];
    return { bot: found.conv.bot === true, stepIds: steps.map((x) => x.id), known: found.conv.bot ? found.conv.botInstructions ?? "" : found.run.prompt };
  }

  private keep(runId: string, k: Kept): void {
    this.kept.delete(runId);
    this.kept.set(runId, k);
    const oldest = this.kept.keys().next();
    if (this.kept.size > KEPT_MAX && !oldest.done) this.kept.delete(oldest.value);
  }

  /** `gone`: the run or its chat was deleted while the model answered; the advice stands, a change has nowhere to go. */
  private show(k: Kept, found: { run: Run; conv: Conversation }, gone = false): void {
    const { patch, unusable } = k.answer;
    const fit = patch && !gone ? fitPatch(found.conv.botInstructions ?? "", patch) : undefined;
    this.patch({
      phase: "answered", note: undefined, error: undefined, answer: k.answer, answeredBy: k.model, answeredUsd: k.usd,
      change: fit ? { before: fit.before, after: fit.after } : undefined,
      unfit: gone ? "gone" : unusable || (patch && !fit) ? "unfit" : undefined,
      looked: k.answer.steps.flatMap((id) => found.run.steps.filter((x) => x.id === id).map((x) => ({ action: x.action, failed: x.status === "error" }))),
    });
  }

  stop(): void { this.abort?.abort(); }

  /** Back to the price, to ask again. Only the person asks again. */
  async again(): Promise<void> {
    if (this.state?.phase !== "answered") return;
    const seq = this.seq;
    const terms = await this.terms().catch(() => undefined);
    if (this.live(seq)) this.patch({ ...terms, phase: "ready", answer: undefined, change: undefined, unfit: undefined, note: undefined });
  }

  /** Put the suggested message in the message box of the chat it is about. Never sent. */
  toComposer(): boolean {
    const cur = this.state;
    const st = this.h.getState();
    const text = cur?.answer?.prompt;
    if (!text || cur.bot || st.conv?.id !== cur.convId) return false;
    this.close();
    this.h.set({ prefill: { text, n: (st.prefill?.n ?? 0) + 1 } });
    return true;
  }

  /** Open the bot's settings with the change typed in and not saved. Bot Studio checks it against the bot as it is then. */
  toStudio(): void {
    const cur = this.state;
    const patch = cur?.answer?.patch;
    if (!cur?.bot || !patch || !cur.change) return;
    const { id } = cur.bot;
    this.close();
    this.h.set({ studioFix: { botId: id, ...patch } });
    this.h.openBotStudio(id);
  }
}
