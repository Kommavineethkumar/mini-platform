// "Move to another model" (the model menu): the same four steps every time. Choose a model, see what a check costs, run the last
// messages on both and read them side by side, then switch, here and wherever else the old model is used. The check changes
// nothing (core/chat-test.ts) and nothing switches until the person presses Switch. Loaded on first use by the controller.
import { CHECK_LIMITS, checkMessages, estimateCheck, runChatSandboxTest, settingRefusal, verdictOf, type ChatSetting, type CheckMessage, type CheckSide, type NoCheck } from "../core/chat-test";
import { prices, type PriceTable } from "../core/pricing";
import { readSettings } from "../core/settings";
import { modelKey } from "../core/tools";
import type { AgentPlatform, Conversation, Run, RunOptions } from "../core/types";
import { thinkingFor } from "./effort";
import { rewindTo } from "./rewind";
import type { ModelCheckRow, ModelCheckState, UiState } from "./uiState";

export interface ModelCheckHost {
  readonly platform: AgentPlatform;
  readonly mini: { settings?: Record<string, unknown>; updateSettings?: (patch: Record<string, unknown>) => Promise<unknown> };
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  getRun(id: string): Promise<Run | undefined>;
  getConversation(id: string): Promise<Conversation | undefined>;
  runOptions(): RunOptions;
  setModel(model: string): void;
  setEffort(effort: UiState["effort"]): void;
  /** Save a bot's model as Bot Studio does, with a version that can be restored. */
  setBotModel(id: string, model: string): Promise<unknown>;
  /** Save the model in a setup (core/setups.ts); chats that use it follow when they are next opened. */
  setSetupModel(id: string, model: string): Promise<unknown>;
}

export const NO_CHECK: Record<NoCheck, string> = {
  bot: "Use the Test Bench in the bot's settings to try a bot on another model.",
  no_messages: "There is no finished message here to try again. You can still switch.",
  changes_files: "This chat changes files, so running its messages again would not be a fair test. You can still switch.",
  local_agent: "An outside agent works with its own tools, so Mini can't try it without real changes. You can still switch.",
};

export class ModelCheckActions {
  private abort?: AbortController;
  private seq = 0;

  constructor(private readonly h: ModelCheckHost) {}

  private get state(): ModelCheckState | undefined { return this.h.getState().modelCheck; }
  private patch(p: Partial<ModelCheckState>): void {
    const cur = this.state;
    if (cur && !this.h.isDisposed()) this.h.set({ modelCheck: { ...cur, ...p } });
  }
  private table(): PriceTable {
    try { return prices(readSettings(this.h.mini.settings).modelPrices); } catch { return {}; }
  }

  /** Open the sheet on the chat that is showing. Reads what the check could run; no model is called. */
  async open(): Promise<void> {
    const s = this.h.getState();
    const seq = ++this.seq;
    this.abort?.abort();
    const now = { model: s.model, effort: s.effort };
    this.h.set({ modelCheck: { convId: s.conv?.id, now, next: { model: "", effort: s.effort }, phase: "choose", rows: [], also: [] } });
    // What else runs on the old model: the choice for new chats, and each setup and bot that names it.
    const settings = readSettings(this.h.mini.settings);
    const uses = [
      ...(settings.model && settings.model === now.model ? [{ kind: "default" as const, id: "default", name: "New chats" }] : []),
      ...(s.setups ?? []).filter((x) => x.model === now.model).map((x) => ({ kind: "setup" as const, id: x.id, name: x.name })),
      ...s.convs.filter((c) => c.bot && !c.archived && c.botModel === now.model).map((c) => ({ kind: "bot" as const, id: c.id, name: c.title })),
    ];
    const conv = s.conv ? await this.h.getConversation(s.conv.id).catch(() => undefined) : undefined;
    const runs: Record<string, Run | undefined> = {};
    if (conv) for (const item of conv.items) if (item.kind === "run") runs[item.runId] = s.runs[item.runId] ?? await this.h.getRun(item.runId).catch(() => undefined);
    if (seq !== this.seq) return;
    const picked = conv ? checkMessages(conv, runs, CHECK_LIMITS.default) : { ok: false as const, reason: "no_messages" as const };
    this.runs = runs;
    this.messages = picked.ok ? picked.messages : [];
    this.patch({ uses, count: this.messages.length, ...(picked.ok ? {} : { refused: picked.reason }) });
    this.estimate();
  }
  private runs: Record<string, Run | undefined> = {};
  private messages: CheckMessage[] = [];

  close(): void {
    this.seq++;
    this.abort?.abort();
    this.abort = undefined;
    this.h.set({ modelCheck: undefined });
  }

  private setting(x: ModelCheckState["now"]): ChatSetting { return { model: x.model, thinking: thinkingFor(x.effort) }; }

  /** Choose what to move to. A check already made was for another choice, so it goes. */
  choose(next: Partial<ModelCheckState["next"]>): void {
    const cur = this.state;
    if (!cur || cur.phase === "checking" || cur.phase === "switching") return;
    this.patch({ next: { ...cur.next, ...next }, phase: "choose", rows: [], error: undefined });
    this.estimate();
  }

  private estimate(): void {
    const cur = this.state;
    if (!cur?.next.model) return;
    const [now, next] = [this.setting(cur.now), this.setting(cur.next)];
    const outside = settingRefusal(this.h.getState().models, now, next);
    this.patch({ outside: outside === "local_agent", ...(this.messages.length ? { cost: estimateCheck(this.messages, now, next, this.table()) } : {}) });
  }

  /** Run each message on both settings, one after the other. Stop keeps the rows already done. */
  async check(): Promise<void> {
    const cur = this.state;
    if (!cur || cur.phase === "checking" || cur.phase === "switching" || !cur.next.model || cur.refused || cur.outside || !this.messages.length) return;
    const seq = ++this.seq;
    const abort = new AbortController();
    this.abort = abort;
    const live = () => seq === this.seq && !this.h.isDisposed();
    const rows: ModelCheckRow[] = this.messages.map((m) => ({ itemId: m.itemId, text: m.text }));
    this.patch({ phase: "checking", rows, done: 0, error: undefined });
    const base = this.h.runOptions(), table = this.table(), models = this.h.getState().models;
    const show = (i: number, p: Partial<ModelCheckRow>) => { const row = rows[i]; if (row) rows[i] = { ...row, ...p }; if (live()) this.patch({ rows: [...rows] }); };
    let done = 0;
    try {
      // Read again: the chat may have grown while the sheet was open, and the cut has to be made on what it is now.
      const conv = cur.convId ? await this.h.getConversation(cur.convId) : undefined;
      if (!conv) throw new Error("This chat is no longer here.");
      for (const [i, m] of this.messages.entries()) {
        if (abort.signal.aborted) break;
        const back = rewindTo(conv, m.itemId, this.runs);
        if (!back.ok) { show(i, { skipped: "Its earlier messages were summarised, so it can't be run again as it was." }); done += 2; if (live()) this.patch({ done }); continue; }
        const { patch, attachments } = back.rewind;
        const side = async (x: ModelCheckState["now"]): Promise<CheckSide> => {
          const setting = this.setting(x);
          try {
            return await runChatSandboxTest(this.h.platform, {
              conv: { ...conv, ...patch }, text: m.text, attachments, setting, prices: table,
              contextWindow: models.find((k) => modelKey(k) === setting.model)?.contextWindow,
            }, base, abort.signal);
          } finally {
            done++;
            if (live()) this.patch({ done });
          }
        };
        const before = await side(cur.now);
        if (abort.signal.aborted) break;
        show(i, { now: before });
        const after = await side(cur.next);
        if (abort.signal.aborted) break;
        show(i, { next: after, verdict: verdictOf(before, after) });
      }
      if (live()) this.patch({ phase: "compared", stopped: abort.signal.aborted });
    } catch (e) {
      if (live()) this.patch(abort.signal.aborted ? { phase: "compared", stopped: true } : { phase: "choose", rows: [], error: `The check could not finish: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  /** Stop the check. What finished stays on screen. */
  stop(): void { this.abort?.abort(); }

  toggle(id: string, on: boolean): void {
    const cur = this.state;
    if (cur) this.patch({ also: on ? [...new Set([...cur.also, id])] : cur.also.filter((x) => x !== id) });
  }

  /** Switch this chat, and the places ticked. A place that could not be changed is named; the rest stand. */
  async apply(): Promise<void> {
    const cur = this.state;
    if (!cur?.next.model || cur.phase === "checking" || cur.phase === "switching") return;
    const seq = ++this.seq;
    this.patch({ phase: "switching", error: undefined });
    // The composer's choice is for the chat on screen: if the person has moved on, only the ticked places change.
    if (this.h.getState().conv?.id === cur.convId) {
      this.h.setModel(cur.next.model);
      if (cur.next.effort !== cur.now.effort) this.h.setEffort(cur.next.effort);
    }
    const failed: string[] = [];
    for (const use of (cur.uses ?? []).filter((u) => cur.also.includes(u.id))) {
      try {
        if (use.kind === "bot") await this.h.setBotModel(use.id, cur.next.model);
        else if (use.kind === "setup") await this.h.setSetupModel(use.id, cur.next.model);
        else {
          if (typeof this.h.mini.updateSettings !== "function") throw new Error("no settings here");
          await this.h.mini.updateSettings({ defaultModel: cur.next.model });
        }
      } catch { failed.push(use.name); }
    }
    if (seq !== this.seq) return;
    if (failed.length) {
      // The step stays as it is, with only what failed still ticked, so pressing it again tries those.
      this.patch({ phase: "compared", also: cur.also.filter((id) => (cur.uses ?? []).some((u) => u.id === id && failed.includes(u.name))), uses: (cur.uses ?? []).filter((u) => failed.includes(u.name)), error: `This chat has switched. Not changed: ${failed.join(", ")}.` });
      return;
    }
    const moved = cur.also.length;
    this.close();
    this.h.set({ info: moved ? `Switched here and in ${moved} other ${moved === 1 ? "place" : "places"}.` : "Switched. Your next message uses it." });
  }
}
