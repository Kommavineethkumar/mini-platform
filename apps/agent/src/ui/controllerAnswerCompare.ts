// Compare answers (core/answer-compare.ts): the sheet that picks the models, the answers as they are written, and what the person does
// with them. Loaded on first use by the controller. A comparison goes on in its chat while the person is in another one; closing the
// window stops it, and what was finished is there on the next start.
import {
  type AnswerCompare, type AnswerSide, answerCompares, ANSWER_LIMITS, type AnswerEstimate, doItNowText, editAnswerCompares, estimateAnswers, keepAnswer, KEEP_WORDS,
  modelRefusal, runAnswer, settleCutOff, shareOfLimit, STALE_MS, startingSet,
} from "../core/answer-compare";
import { branchFromItem } from "../core/branch";
import { runAnswerText } from "../core/bot-ledger";
import { prices, type PriceTable } from "../core/pricing";
import { readSettings } from "../core/settings";
import { modelKey } from "../core/tools";
import type { AgentPlatform, ContextAttachment, Conversation, ModelInfo, Run, RunOptions } from "../core/types";
import { rewindTo } from "./rewind";
import type { UiState } from "./uiState";

export interface AnswerPick {
  chat?: string;
  /** The chat's message the answers are for ("Try with another model"), and the run that answered it. */
  replaces?: string;
  runId?: string;
  text: string;
  attachments: ContextAttachment[];
  models: string[];
  estimate: AnswerEstimate[];
  /** What each answer may cost at most, when the person set a limit for a message. */
  share?: number;
  error?: string;
  busy?: boolean;
}

export interface AnswerCompareView { [chat: string]: AnswerCompare[] }

export interface AnswerCompareHost {
  readonly platform: AgentPlatform;
  readonly mini: { settings?: Record<string, unknown> };
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  /** Why the chat can't take a new turn now, if so. */
  blocked(chat: string): string | undefined;
  getConversation(id: string): Promise<Conversation | undefined>;
  saveConversation(c: Conversation): Promise<unknown>;
  editConv(fn: (c: Conversation) => false | undefined, id: string): Promise<Conversation>;
  getRun(id: string): Promise<Run | undefined>;
  saveRun(run: Run): Promise<void>;
  runOptions(chat?: string): RunOptions;
  draft(chat: string | undefined): Promise<string>;
  /** Take the words out of the message box, and what was attached to them. */
  clearBox(chat: string | undefined, text: string): void;
  refreshChats(): Promise<void>;
  open(id: string): Promise<unknown>;
  switchBranch(id: string): Promise<boolean>;
  setModel(model: string): void;
  send(text: string): Promise<boolean | undefined>;
}

const LAST_KEY = "ui:answer-models";
const DRAW_MS = 80;
const say = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const nameOfModel = (models: readonly ModelInfo[], key: string) => { const m = models.find((x) => modelKey(x) === key); return m?.name ?? m?.id ?? key.split("::").pop() ?? key; };
const titleOf = (t: string) => { const one = t.replace(/\s+/g, " ").trim(); return one.length > 60 ? `${one.slice(0, 59)}…` : one; };

/** A comparison nobody has settled: it is shown whole, at the end of its chat. */
export const isOpen = (c: AnswerCompare) => !c.kept && !c.closed;
export const isRunning = (c: AnswerCompare) => c.sides.some((s) => s.status === "running");

export class AnswerCompareActions {
  private seq = 0;
  /** What this window is running: one stop per answer, by comparison and model. */
  private readonly live = new Map<string, Map<string, AbortController>>();
  /** Everything the message carried, pictures included, while this window has it. */
  private readonly carried = new Map<string, ContextAttachment[]>();
  private readonly drawing = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly beats = new Map<string, ReturnType<typeof setInterval>>();
  private readonly reads = new Map<string, Promise<void>>();
  private readonly settling = new Set<string>();

  constructor(private readonly h: AnswerCompareHost) {}

  private table(): PriceTable { try { return prices(readSettings(this.h.mini.settings).modelPrices); } catch { return {}; } }
  private get pickNow(): AnswerPick | undefined { return this.h.getState().answerPick; }
  list(chat: string): AnswerCompare[] { return this.h.getState().answerCompares?.[chat] ?? []; }
  private find(chat: string, id: string) { return this.list(chat).find((c) => c.id === id); }
  private show(chat: string, list: AnswerCompare[]): void {
    if (!this.h.isDisposed()) this.h.set({ answerCompares: { ...this.h.getState().answerCompares, [chat]: list } });
  }
  private isLive(id: string) { return (this.live.get(id)?.size ?? 0) > 0; }

  /** Read a chat's comparisons. One whose window closed in the middle keeps what was finished and is no longer running. */
  load(chat: string): Promise<void> {
    const going = this.reads.get(chat);
    if (going) return going;
    const read = (async () => {
      const stored = await answerCompares(this.h.platform.store, chat).catch(() => undefined);
      if (!stored || this.h.isDisposed()) return;
      const settled = stored.map((c) => settleCutOff(c, Date.now(), this.isLive(c.id)));
      // What this window is running is newer here than in storage.
      this.show(chat, settled.map((c) => (this.isLive(c.id) ? this.find(chat, c.id) ?? c : c)));
      if (settled.some((c, i) => c !== stored[i])) await editAnswerCompares(this.h.platform.store, chat, (l) => l.map((c) => settleCutOff(c, Date.now(), this.isLive(c.id)))).catch(() => undefined);
      // Another window is still at it: look again until it is done or gone.
      if (settled.some((c) => isRunning(c) && !this.isLive(c.id))) setTimeout(() => { if (!this.h.isDisposed() && this.h.getState().conv?.id === chat) void this.load(chat); }, STALE_MS / 6);
    })().finally(() => { this.reads.delete(chat); });
    this.reads.set(chat, read);
    return read;
  }

  // -------------------------------------------------------------- choosing

  /** Open the sheet: on the words in the message box, or on the message that `runId` answered. */
  async openPick(o: { runId?: string } = {}): Promise<void> {
    const seq = ++this.seq;
    const s = this.h.getState(), conv = s.conv;
    if (conv?.bot || conv?.mailOf || conv?.workOf) { this.h.set({ error: "A bot answers with its own model. Use the Test Bench in its settings to try another." }); return; }
    const why = conv && this.h.blocked(conv.id);
    if (why) { this.h.set({ error: why }); return; }
    let text: string, attachments = s.attachments, replaces: string | undefined, answered: Run | undefined;
    if (o.runId) {
      const at = conv?.items.findIndex((x) => x.kind === "run" && x.runId === o.runId) ?? -1;
      const user = at > 0 ? conv?.items[at - 1] : undefined;
      if (!conv || user?.kind !== "user") { this.h.set({ error: "The message this answers is no longer in the chat." }); return; }
      answered = s.runs[o.runId] ?? await this.h.getRun(o.runId).catch(() => undefined);
      const back = rewindTo(conv, user.id, await this.runsOf(conv));
      if (!back.ok) { this.h.set({ error: back.reason }); return; }
      text = user.text; attachments = back.rewind.attachments; replaces = user.id;
    } else {
      text = (await this.h.draft(conv?.id).catch(() => "")).trim();
      // A teammate's bot or another bot answers in its own chat: there is nothing to put side by side.
      if (attachments.some((a) => a.kind === "bot")) { this.h.set({ error: "Take the bot out of the message to compare answers." }); return; }
    }
    if (seq !== this.seq || this.h.isDisposed()) return;
    const last = await this.h.platform.store.get<unknown>(LAST_KEY).catch(() => undefined);
    if (seq !== this.seq || this.h.isDisposed()) return;
    const remembered = Array.isArray(last) ? last.filter((x): x is string => typeof x === "string") : [];
    let models = startingSet(s.models, s.modelProviders, remembered, s.model);
    if (answered?.model) {
      // The answer that is there takes one place; its model is not asked again.
      const own = this.keyOf(answered);
      models = models.filter((m) => m !== own).slice(0, ANSWER_LIMITS.max - 1);
    }
    this.pick({ ...(conv ? { chat: conv.id } : {}), ...(replaces ? { replaces, runId: o.runId } : {}), text, attachments, models, estimate: [] });
  }
  private keyOf(run: Run): string { return run.provider ? `${run.provider}::${run.model}` : this.h.getState().models.filter((m) => m.id === run.model).map(modelKey)[0] ?? run.model ?? ""; }

  private pick(next: AnswerPick): void {
    const s = this.h.getState();
    const all = (next.runId ? 1 : 0) + next.models.length;
    const history = !next.replaces ? s.conv?.history ?? [] : (() => { const back = s.conv && rewindTo(s.conv, next.replaces, s.runs); return back?.ok ? back.rewind.patch.history : s.conv?.history ?? []; })();
    const limit = readSettings(this.h.mini.settings).costBudgetUsd;
    this.h.set({ answerPick: { ...next, estimate: estimateAnswers(s.models, next.models, { history, text: next.text, attachments: next.attachments }, this.table()), share: shareOfLimit(limit, all) } });
  }
  setText(text: string): void { const p = this.pickNow; if (p && !p.busy && !p.replaces) this.pick({ ...p, text, error: undefined }); }
  toggle(model: string): void {
    const p = this.pickNow;
    if (!p || p.busy) return;
    const room = ANSWER_LIMITS.max - (p.runId ? 1 : 0);
    if (!p.models.includes(model) && p.models.length >= room) return;
    this.pick({ ...p, models: p.models.includes(model) ? p.models.filter((m) => m !== model) : [...p.models, model], error: undefined });
  }
  closePick(): void { this.seq++; this.h.set({ answerPick: undefined }); }

  // -------------------------------------------------------------- running

  /** The chat's runs, for finding where one of its messages starts. */
  private async runsOf(conv: Conversation): Promise<Record<string, Run | undefined>> {
    const shown = this.h.getState().runs, out: Record<string, Run | undefined> = {};
    for (const x of conv.items) if (x.kind === "run") out[x.runId] = shown[x.runId] ?? await this.h.getRun(x.runId).catch(() => undefined);
    return out;
  }

  /** The chat as it stood when the message was asked. */
  private async before(chat: string, c: Pick<AnswerCompare, "after" | "replaces">): Promise<Conversation> {
    const stored = await this.h.getConversation(chat);
    if (!stored) throw new Error("This chat is no longer here.");
    const conv = structuredClone(stored);
    if (c.replaces) {
      const back = rewindTo(conv, c.replaces, await this.runsOf(conv));
      if (!back.ok) throw new Error(back.reason);
      return { ...conv, ...back.rewind.patch };
    }
    if (conv.items.at(-1)?.id === c.after) return conv;
    const at = c.after ?? conv.items[0]?.id;
    const back = at ? branchFromItem(conv, at, { includeItem: c.after !== undefined }) : undefined;
    if (!back?.ok) throw new Error(KEEP_WORDS[back?.reason ?? "not_found"] ?? KEEP_WORDS.moved);
    return conv;
  }

  async start(): Promise<void> {
    const p = this.pickNow;
    if (!p || p.busy) return;
    const s = this.h.getState();
    const text = p.text.trim();
    const fail = (error: string) => { const cur = this.pickNow; if (cur) this.h.set({ answerPick: { ...cur, busy: false, error } }); };
    if (!text) return fail("Write a message first.");
    if (text.startsWith("/") && !p.replaces) return fail("Commands and skills can't be compared. Take the “/” part out of the message.");
    // Looked at again now: the list of models, and what the organization allows, may have changed while the sheet was open.
    for (const key of p.models) {
      const m = s.models.find((x) => modelKey(x) === key);
      const why = m ? modelRefusal(m, s.modelProviders) : "It is no longer available.";
      if (why) return fail(`${nameOfModel(s.models, key)}: ${why}`);
    }
    if (p.models.length + (p.runId ? 1 : 0) < ANSWER_LIMITS.min) return fail(p.runId ? "Choose a model." : "Choose two or three models.");
    if (p.chat && s.conv?.id !== p.chat) return fail("Open the chat this is for first.");
    const why = p.chat && this.h.blocked(p.chat);
    if (why) return fail(why);
    this.h.set({ answerPick: { ...p, busy: true, error: undefined } });
    try {
      let chat = p.chat;
      if (!chat) {
        const now = Date.now();
        chat = `conv_${crypto.randomUUID()}`;
        await this.h.saveConversation({
          id: chat, title: titleOf(text), createdAt: now, updatedAt: now, items: [], history: [],
          ...(s.setup ? { setup: s.setup } : {}), ...(s.projectFolder ? { projectFolder: s.projectFolder } : {}),
          ...(s.mode !== readSettings(this.h.mini.settings).mode ? { permission: s.mode } : {}),
        });
      }
      const conv = await this.h.getConversation(chat);
      if (!conv) throw new Error("This chat is no longer here.");
      const now = Date.now(), last = conv.items.at(-1)?.id;
      const old = p.runId ? s.runs[p.runId] ?? await this.h.getRun(p.runId) : undefined;
      const existing: AnswerSide[] = old ? [{
        model: this.keyOf(old), name: nameOfModel(s.models, this.keyOf(old)), status: old.status === "error" ? "error" : old.status === "stopped" ? "stopped" : "done", existing: true, runId: old.id, text: runAnswerText(old),
        startedAt: old.startedAt, durationMs: Math.max(0, (old.endedAt ?? old.startedAt) - old.startedAt), tokens: old.tokens, ...(old.cost ? { cost: old.cost } : {}),
      }] : [];
      const compare: AnswerCompare = {
        id: `cmp_${crypto.randomUUID()}`, at: now, text, attachments: p.attachments, thinking: s.thinking, beat: now,
        ...(p.replaces ? { replaces: p.replaces } : last ? { after: last } : {}),
        sides: [...existing, ...p.models.map((model): AnswerSide => ({ model, name: nameOfModel(s.models, model), status: "running", startedAt: now }))],
      };
      const from = await this.before(chat, compare);
      this.carried.set(compare.id, p.attachments);
      const options = this.h.runOptions(p.chat);
      // The one kept later is the chat's: an earlier unsettled comparison gives way, and stays readable.
      const stored = await editAnswerCompares(this.h.platform.store, chat, (l) => [...l.map((c) => (isOpen(c) && !isRunning(c) ? { ...c, closed: true as const } : c)), compare]);
      this.show(chat, stored.map((c) => (c.id === compare.id ? compare : c)));
      await this.h.platform.store.set(LAST_KEY, p.models).catch(() => undefined);
      this.h.set({ answerPick: undefined });
      if (!p.replaces) this.h.clearBox(p.chat, p.text);
      if (!p.chat) { await this.h.refreshChats(); await this.h.open(chat); }
      this.beat(chat, compare.id);
      for (const model of p.models) void this.run(chat, compare.id, model, from, options);
    } catch (e) {
      fail(`Could not start: ${say(e)}`);
    }
  }

  private beat(chat: string, id: string): void {
    if (this.beats.has(id)) return;
    this.beats.set(id, setInterval(() => {
      if (!this.isLive(id)) { clearInterval(this.beats.get(id)); this.beats.delete(id); return; }
      void editAnswerCompares(this.h.platform.store, chat, (l) => l.map((c) => (c.id === id ? { ...c, beat: Date.now() } : c))).catch(() => undefined);
    }, STALE_MS / 3));
  }

  /** One answer. The others do not wait for it and do not hear of it. */
  private async run(chat: string, id: string, model: string, conv: Conversation, options: RunOptions): Promise<void> {
    const c = this.find(chat, id);
    if (!c || this.h.isDisposed()) return;
    const abort = new AbortController();
    const mine = this.live.get(id) ?? new Map<string, AbortController>();
    mine.set(model, abort);
    this.live.set(id, mine);
    const s = this.h.getState();
    let next: Partial<AnswerSide>;
    try {
      next = await runAnswer(this.h.platform, {
        compareId: id, conv, text: c.text, attachments: this.carried.get(id) ?? c.attachments ?? [], model, thinking: c.thinking, prices: this.table(),
        contextWindow: s.models.find((m) => modelKey(m) === model)?.contextWindow,
      }, { ...options, costBudgetUsd: shareOfLimit(options.costBudgetUsd, c.sides.length) }, {
        signal: abort.signal, save: (run) => this.h.saveRun(run),
        onProgress: (x) => { if (!abort.signal.aborted) this.draw(chat, id, model, x); },
      });
    } catch (e) {
      next = { status: "error", error: say(e) };
    }
    if (mine.get(model) === abort) mine.delete(model);
    clearTimeout(this.drawing.get(`${id}:${model}`));
    this.drawing.delete(`${id}:${model}`);
    const settle = (l: AnswerCompare[]) => l.map((x) => (x.id === id ? { ...x, sides: x.sides.map((y) => (y.model === model ? { model: y.model, name: y.name, startedAt: y.startedAt, status: "error" as const, ...next } : y)) } : x));
    this.show(chat, settle(this.list(chat)));
    await editAnswerCompares(this.h.platform.store, chat, settle).catch(() => { this.h.set({ error: "Mini could not save an answer. It is here until you close the window." }); });
  }

  /** What is written so far, a few times a second and never into storage. */
  private draw(chat: string, id: string, model: string, x: Partial<AnswerSide>): void {
    const key = `${id}:${model}`;
    this.waiting.set(key, x);
    if (this.drawing.has(key)) return;
    this.drawing.set(key, setTimeout(() => {
      this.drawing.delete(key);
      const now = this.waiting.get(key);
      if (now) this.show(chat, this.list(chat).map((c) => (c.id === id ? { ...c, sides: c.sides.map((s) => (s.model === model && s.status === "running" ? { ...s, ...now } : s)) } : c)));
    }, DRAW_MS));
  }
  private readonly waiting = new Map<string, Partial<AnswerSide>>();

  /** Stop one answer, or all of them. What was written stays. */
  stop(id: string, model?: string): void {
    for (const [m, abort] of this.live.get(id) ?? []) if (!model || m === model) abort.abort();
  }

  async retry(chat: string, id: string, model: string): Promise<void> {
    const c = this.find(chat, id), side = c?.sides.find((s) => s.model === model);
    if (!c || !side || side.existing || side.status === "running" || this.live.get(id)?.has(model) || !isOpen(c)) return;
    const s = this.h.getState(), m = s.models.find((x) => modelKey(x) === model);
    const why = m ? modelRefusal(m, s.modelProviders) : "This model is no longer available.";
    if (why || (c.lostImages && !this.carried.has(id))) { this.h.set({ error: why ?? "The pictures this message carried are no longer kept, so it can't be asked again. Start a new comparison." }); return; }
    const again = (l: AnswerCompare[]) => l.map((x) => (x.id === id ? { ...x, beat: Date.now(), sides: x.sides.map((y) => (y.model === model ? { model, name: y.name, status: "running" as const, startedAt: Date.now() } : y)) } : x));
    try {
      const conv = await this.before(chat, c);
      if (this.live.get(id)?.has(model)) return;
      this.show(chat, again(this.list(chat)));
      await editAnswerCompares(this.h.platform.store, chat, again);
      this.beat(chat, id);
      await this.run(chat, id, model, conv, this.h.runOptions(chat));
    } catch (e) {
      this.h.set({ error: say(e) });
    }
  }

  // -------------------------------------------------------------- choosing one

  /** The chat goes on from this answer, on the model that wrote it. The ones still being written are stopped and kept as far as they got. */
  async keep(chat: string, id: string, model: string): Promise<boolean> {
    if (this.settling.has(id)) return false;
    this.settling.add(id);
    try {
      const why = this.h.getState().conv?.id === chat ? this.h.blocked(chat) : "Open the chat first.";
      if (why) { this.h.set({ error: why }); return false; }
      this.stop(id);
      for (let i = 0; i < 100 && this.isLive(id); i++) await new Promise((r) => setTimeout(r, 30));
      const stored = (await answerCompares(this.h.platform.store, chat)).find((c) => c.id === id);
      if (!stored || !isOpen(stored)) { await this.load(chat); this.h.set({ error: "This comparison was settled in another window." }); return false; }
      // What this window has still carries the message's pictures; storage may have let them go.
      const c = this.find(chat, id) ?? stored;
      let r: ReturnType<typeof keepAnswer> | undefined;
      await this.h.editConv((conv) => { r = keepAnswer(conv, c, model); return r.ok ? undefined : false; }, chat);
      const done = r as ReturnType<typeof keepAnswer> | undefined;
      if (!done?.ok) { this.h.set({ error: KEEP_WORDS[done?.reason ?? "moved"] ?? KEEP_WORDS.moved }); return false; }
      const put = (l: AnswerCompare[]) => l.map((x) => (x.id === id ? done.compare : x));
      this.show(chat, put(this.list(chat)));
      await editAnswerCompares(this.h.platform.store, chat, put);
      this.carried.delete(id);
      this.useModel(model);
      await this.h.open(chat);
      return true;
    } catch (e) {
      this.h.set({ error: `Could not keep this answer: ${say(e)}` });
      return false;
    } finally {
      this.settling.delete(id);
    }
  }
  private useModel(model: string): void { if (this.h.getState().models.some((m) => modelKey(m) === model)) this.h.setModel(model); }

  /** Put it away with none kept. The answers stay readable; the message goes back to the box when the chat has nothing else. */
  async dismiss(chat: string, id: string): Promise<void> {
    this.stop(id);
    for (let i = 0; i < 100 && this.isLive(id); i++) await new Promise((r) => setTimeout(r, 30));
    const c = this.find(chat, id);
    const existing = c?.sides.find((s) => s.existing);
    // Beside an answer the chat already has, "none of the others" means that one stays, with the others as its versions.
    if (c && existing && c.sides.some((s) => s.turn) && await this.keep(chat, id, existing.model)) return;
    const put = (l: AnswerCompare[]) => l.map((x) => (x.id === id ? { ...x, closed: true as const, beat: undefined } : x));
    this.show(chat, put(this.list(chat)));
    await editAnswerCompares(this.h.platform.store, chat, put).catch((e: unknown) => { this.h.set({ error: say(e) }); });
    if (c && !c.replaces && this.h.getState().conv?.id === chat && !(await this.h.draft(chat).catch(() => "x")).trim()) this.h.set({ prefill: { text: c.text, n: (this.h.getState().prefill?.n ?? 0) + 1 } });
  }
  /** Bring one that was put away back, to keep an answer after all. */
  async reopen(chat: string, id: string): Promise<void> {
    const put = (l: AnswerCompare[]) => l.map((x) => (x.id === id && !x.kept ? { ...x, closed: undefined } : x));
    this.show(chat, put(this.list(chat)));
    await editAnswerCompares(this.h.platform.store, chat, put).catch((e: unknown) => { this.h.set({ error: say(e) }); });
  }

  /** Go on from another of the answers instead. The one that was open keeps everything said after it. */
  async swap(chat: string, id: string, model: string): Promise<boolean> {
    const side = this.find(chat, id)?.sides.find((s) => s.model === model);
    const conv = this.h.getState().conv;
    if (!side?.branchId || conv?.id !== chat) return false;
    if (!conv.branches?.some((b) => b.id === side.branchId)) { this.h.set({ error: "This version was let go to make room for newer ones. You can still read it." }); return false; }
    if (!await this.h.switchBranch(side.branchId)) return false;
    this.useModel(model);
    return true;
  }

  /** Have the kept answer's changes made: once, as an ordinary message, with the ordinary questions. */
  async doItNow(chat: string, id: string, model: string): Promise<void> {
    const key = `${id}:do`;
    if (this.settling.has(key)) return;
    this.settling.add(key);
    let mine = false;
    const mark = (at: number | undefined) => (l: AnswerCompare[]) => l.map((c) => (c.id === id ? { ...c, sides: c.sides.map((s) => (s.model === model ? { ...s, didAt: at } : s)) } : c));
    try {
      const why = this.h.getState().conv?.id === chat ? this.h.blocked(chat) : "Open the chat first.";
      if (why) { this.h.set({ error: why }); return; }
      const at = Date.now();
      // Taken in storage first: pressed in two windows at once, it still goes out once.
      const list = await editAnswerCompares(this.h.platform.store, chat, (l) => {
        mine = l.find((c) => c.id === id)?.sides.find((s) => s.model === model)?.didAt === undefined;
        return mine ? mark(at)(l) : undefined;
      });
      this.show(chat, list);
      const side = list.find((c) => c.id === id)?.sides.find((s) => s.model === model);
      if (!mine || !side?.would?.length) return;
      // Only into the chat it belongs to: the person may have opened another one meanwhile.
      const sent = this.h.getState().conv?.id === chat && (await this.h.send(doItNowText(side.would)) === true || !!this.h.getState().failedSend); // One that did not go out has its own "send again".
      if (!sent) this.show(chat, await editAnswerCompares(this.h.platform.store, chat, mark(undefined)));
    } catch (e) {
      this.h.set({ error: say(e) });
    } finally {
      this.settling.delete(key);
    }
  }

  /** The window is going: nothing is left running, and what was finished is already stored. */
  dispose(): void {
    for (const id of this.live.keys()) this.stop(id);
    for (const t of this.beats.values()) clearInterval(t);
    for (const t of this.drawing.values()) clearTimeout(t);
    this.beats.clear();
    this.drawing.clear();
  }
}
