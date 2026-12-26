// The view's half of a bot that looks around by itself (core/bot-looks.ts): reading what the bots brought and when they looked,
// the person's Start, and what they do with an update. Loaded on first use by the controller. Only the person's press reaches
// anything here that changes something, and `botLooks` is written nowhere else.
import type { Mini } from "@mini/sdk";
import { eligibleBackgroundModels, resolveBackground } from "../core/background-model";
import { readSpendToday } from "../core/background-spend";
import { lookAskUsd, lookRunUsd, lookStateKey, lookStateOf } from "../core/bot-look-run";
import { type BotLooks, LOOK_DEFAULTS, LOOK_LIMITS, LOOK_TRIGGER_ID, looksOf, oneLine } from "../core/bot-looks";
import { lookTeller } from "../core/bot-look-tell";
import { readBotJobs, stopJob } from "../core/bot-jobs";
import { type BotUpdate, isWaiting, readBotUpdates, setBotUpdate } from "../core/bot-updates";
import { readSettings } from "../core/settings";
import type { AgentStore } from "../core/store";
import type { Conversation, KvStore } from "../core/types";
import { registerBotSchedules } from "./controllerSchedules";
import { backAtAfter } from "./bots/lookWords";
import type { BotLooksView, LookModel, UiState } from "./uiState";

export interface LooksHost {
  readonly mini: Mini;
  readonly store: AgentStore;
  readonly kv: KvStore;
  readonly state: UiState;
  readonly disposed: boolean;
  set(patch: Partial<UiState>): void;
  open(id: string): Promise<unknown>;
  send(text: string, attachments: { kind: "text"; label: string; text: string }[]): Promise<boolean | undefined>;
  patchConv(id: string, patch: Partial<Conversation>): Promise<void>;
  now?(): number;
}

const offsetNow = () => -new Date().getTimezoneOffset();

export class LookActions {
  private seq = 0;
  constructor(private readonly h: LooksHost) {}
  private now(): number { return this.h.now?.() ?? Date.now(); }
  private get view(): BotLooksView { return this.h.state.botLooks ?? { byId: {}, models: [], capUsd: 0, looking: [] }; }
  private patch(p: Partial<BotLooksView>): void { if (!this.h.disposed) this.h.set({ botLooks: { ...this.view, ...p } }); }

  /** Read what every bot brought and how it last looked, today's spend and the models one may be started with. Never throws. */
  async load(): Promise<void> {
    const seq = ++this.seq;
    try {
      const s = readSettings(this.h.mini.settings as Record<string, unknown> | undefined);
      const bots = this.h.state.convs.filter((x) => x.bot && !x.mailOf && !x.workOf);
      const rows = await Promise.all(bots.map(async (b) => {
        const [updates, state, jobs] = await Promise.all([readBotUpdates(this.h.kv, b.id), this.h.kv.get<unknown>(lookStateKey(b.id)), readBotJobs(this.h.kv, b.id)]);
        const st = lookStateOf(state);
        return updates.length || st || jobs.length ? ([b.id, { updates, ...(jobs.length ? { jobs } : {}), ...(st ? { state: { day: st.day, looks: st.looks, usd: st.micros / 1e6, lastAt: st.lastAt, last: st.last, ...(st.why ? { why: st.why } : {}) } } : {}) }] as const) : undefined;
      }));
      const spend = await readSpendToday(this.h.kv, this.now()).catch(() => undefined);
      const st = this.h.state;
      const input = { models: st.models, ...(st.modelProviders ? { providers: st.modelProviders } : {}), modelPrices: s.modelPrices };
      // the model a person already agreed to for background AI comes first: it is the one they know the price of
      const chosen = s.backgroundModel ? resolveBackground({ ...input, setting: s.backgroundModel }) : undefined;
      const usable = eligibleBackgroundModels(input);
      if (chosen?.kind === "model" && !usable.some((m) => m.key === chosen.model.key)) usable.unshift(chosen.model);
      const models: LookModel[] = usable.map((m) => ({ key: m.key, label: m.name ?? m.model, askUsd: lookAskUsd(m), runUsd: lookRunUsd(m) }));
      const suggested = chosen?.kind === "model" ? chosen.model.key : models[0]?.key;
      if (seq !== this.seq) return;
      const byId = Object.fromEntries(rows.filter((r) => !!r));
      const next: BotLooksView = { byId, models, ...(suggested ? { suggested } : {}), capUsd: s.backgroundDailyBudgetUsd, ...(spend ? { usedUsd: spend.usedUsd } : {}), looking: this.view.looking, loaded: true };
      if (JSON.stringify(next) !== JSON.stringify(this.view)) this.patch(next);
    } catch { /* the view keeps what it shows */ }
  }

  /** The terms a bot starts from: what the card shows before anything is changed. Undefined when no model may be used. */
  offer(): BotLooks | undefined {
    const model = this.view.suggested;
    return model ? { v: 1, ...LOOK_DEFAULTS, apps: [...LOOK_DEFAULTS.apps], model, startedAt: 0 } : undefined;
  }

  /** The person's Start, or a change to what they agreed to. The first look follows a Start at once. */
  async save(id: string, terms: BotLooks): Promise<void> {
    const cur = looksOf((await this.h.store.getConversation(id))?.botLooks);
    const next = looksOf({ ...terms, startedAt: cur?.startedAt || this.now() });
    if (!next) throw new Error("Choose at least one app, a model, and hours that end after they start.");
    await this.h.patchConv(id, { botLooks: next });
    const r = await registerBotSchedules(this.h.mini);
    if (!r.ok) throw new Error(`It was saved, but Mini could not set its times: ${r.error ?? "try again"}`);
    if (!cur) void this.lookNow(id);
    else await this.load();
  }

  /** Only when I ask: nothing by itself from now on. What it brought stays. */
  async stop(id: string): Promise<void> {
    const { quiet: _was, ...cur } = (await this.h.store.getConversation(id))?.botLooks ?? {};
    await this.h.patchConv(id, { botLooks: { ...cur, v: 1, level: "ask" } });
    await registerBotSchedules(this.h.mini);
    await this.load();
  }

  private async change(id: string, fn: (l: BotLooks) => BotLooks): Promise<void> {
    const cur = looksOf((await this.h.store.getConversation(id))?.botLooks);
    if (cur) await this.save(id, fn(cur));
  }

  /** Quiet until a moment, until they say (`null`), or no longer (`undefined`). */
  quiet(id: string, until: number | null | undefined): Promise<void> {
    return this.change(id, ({ quiet: _was, ...l }) => (until === undefined ? l : { ...l, quiet: { until } }));
  }
  async quietAll(until: number | null | undefined): Promise<void> {
    for (const b of this.h.state.convs.filter((x) => x.bot && looksOf(x.botLooks))) await this.quiet(b.id, until);
  }

  tell(id: string, text: string): Promise<void> {
    const line = oneLine(text, LOOK_LIMITS.toldText);
    if (!line) return Promise.resolve();
    return this.change(id, (l) => ({ ...l, told: [...(l.told ?? []).filter((t) => t.text !== line), { text: line, at: this.now() }].slice(-LOOK_LIMITS.told) }));
  }
  untell(id: string, text: string): Promise<void> {
    return this.change(id, (l) => ({ ...l, told: (l.told ?? []).filter((t) => t.text !== text) }));
  }

  /** Stop one longer job. What it already got ready stays in its chat. */
  async stopJob(id: string, jobId: string): Promise<void> {
    await stopJob(this.h.kv, id, jobId, this.now());
    await this.load();
  }

  /** Look now, as the person: hours and quiet do not hold it. Resolves with how it ended. */
  async lookNow(id: string): Promise<string | undefined> {
    if (this.view.looking.includes(id)) return undefined;
    this.patch({ looking: [...this.view.looking, id] });
    try {
      const r = await this.h.mini.invoke("agent.bot.trigger.v1", { conversationId: id, triggerId: LOOK_TRIGGER_ID });
      const reason = r.status === "ok" ? (r.output as { reason?: string } | undefined)?.reason : "failed";
      if (reason === "brought") await this.comeBack(id);
      return reason;
    } catch {
      return "failed";
    } finally {
      this.patch({ looking: this.view.looking.filter((x) => x !== id) });
      await this.load();
    }
  }

  /** They pressed Look now and went on to something else: what it brought comes to them there. In front of its chat it is already on screen. */
  private async comeBack(id: string): Promise<void> {
    if (this.h.state.conv?.id === id && typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus()) return;
    const bot = this.h.state.convs.find((x) => x.id === id);
    const due = (await readBotUpdates(this.h.kv, id)).filter((u) => isWaiting(u, this.now()) && this.now() - u.at < 10 * 60_000);
    if (!bot || !due.length) return;
    const t = lookTeller((cap, op, args) => this.h.mini.cap(cap, op, args), bot);
    if (await t.mayTell()) await t.tell(due).catch(() => undefined);
  }

  /** The day's limit all background AI shares: Mini's own setting, changed by the person here. */
  async setCap(usd: number): Promise<void> {
    if (!Number.isFinite(usd) || usd < 0) throw new Error("Choose a limit.");
    await this.h.mini.updateSettings({ backgroundDailyBudgetUsd: String(usd) });
    await this.load();
  }

  private async settle(id: string, uid: string, patch: Parameters<typeof setBotUpdate>[3]): Promise<void> {
    await setBotUpdate(this.h.kv, id, uid, patch);
    await this.load();
  }

  /** Later: back in three hours, or when the bot's hours open after that. Resolves with when. */
  async later(id: string, uid: string): Promise<number> {
    const l = looksOf(this.h.state.convs.find((x) => x.id === id)?.botLooks);
    const backAt = backAtAfter(l, this.now(), offsetNow());
    await this.settle(id, uid, { state: "later", backAt });
    return backAt;
  }
  done(id: string, uid: string): Promise<void> { return this.settle(id, uid, { state: "done" }); }
  useful(id: string, uid: string): Promise<void> { return this.settle(id, uid, { useful: true }); }
  /** Less like this: it goes, and the bot is told, in words the person can take back in its sheet. */
  async lessLikeThis(id: string, u: BotUpdate): Promise<void> {
    await this.tell(id, `Less like this: ${u.title}`);
    await this.settle(id, u.id, { state: "dropped", useful: false });
  }

  /**
   * One press on an answer: said to the bot as the person's own message, with the update it answers beside it. It runs like
   * anything else they type, so what must ask still asks. The update is done only once the message went out.
   */
  async answer(id: string, u: BotUpdate, answer: string): Promise<boolean> {
    if (this.h.state.conv?.id !== id) await this.h.open(id);
    if (this.h.state.conv?.id !== id) return false;
    const text = [u.title, u.why, ...(u.ready ? [`${u.ready.title}:\n${u.ready.text}`] : [])].join("\n\n");
    const sent = await this.h.send(answer, [{ kind: "text", label: u.title, text }]);
    if (!sent) return false;
    await this.done(id, u.id);
    return true;
  }
}
