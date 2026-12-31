import { nextRun, scheduleExpression } from "../core/scheduler";
// The Agent view's bot actions: making and configuring bots (Bot Studio), their recovery claims, their responsibilities
// (Recipes routines) and schedule suggestion, their working state, and Save as recipe. The controller owns the chat and
// run state these share and exposes each action under the same name (controller.ts).
import type { Mini } from "@mini/sdk";
import { type BotIconAsk, drawBotIcon, type DrawnBotIcon } from "../core/bot-icon";
import { type Drafted, type DraftedBot, type DraftModel, draftBotWith, draftInstructionsWith } from "../core/bot-drafting";
import { type BotVersion, readBotHistory, recordBotVersion, restorePatch } from "../core/bot-history";
import { BOT_LIMITS, BOT_NAME_MAX, heldPicture, isValidTimeZone, portableBotIdentity } from "../core/bot-limits";
import { parseModelKey } from "../platform/common";
import { parsePrecheck, prunePrechecks, readPrecheckLast, readPrechecks, runPrecheck, setPrecheck, type BotPrecheck, type PrecheckLast, type PrecheckResult } from "../core/bot-precheck";
import { clearBotState, readBotState } from "../core/bot-state";
import { cancelBotWake, pendingWakes, readBotWakes, type BotWake } from "../core/bot-wakes";
import { readSettings } from "../core/settings";
import {
  admitDeadLetterRetry, claimDeadLetterRetry, countLegacyDeadLetters, discardDeadLetter, getDeadLetter, importLegacyDeadLetters, listDeadLetters, listPendingTriggerIdempotency, parseTriggerPayload, reconcileDeadLetterRetry,
  recoverTriggerIdempotency, releaseDeadLetterRetry, resetBotCircuit, sameDeadLetterEvidence, settleRetryingDeadLetter, triggerEventBlock,
  type DeadLetterEvidence, type IdempotencyEntry, type IdempotencyRecovery, type LegacyDeadLetterImport,
} from "../core/bot-engine";
import { errMessage } from "../core/session";
import type { TurnResult } from "../core/loop";
import { type AgentStore, K, convSummary, titleFrom } from "../core/store";
import type { BotHandoffRule, BotIdentity, BotPastChat, BotPastChatSummary, BotTrigger, BotTriggerOutput, Conversation, DeadLetterEntry, KvStore, Recipe, Run, RunOptions } from "../core/types";
import { DEFAULT_CHECKIN_PROMPT, LOCK_QUIET_MS, MAX_SHOWN_RECONCILE, botExtras, configExtras, lockAt, routinesFor, rowExpression, scheduleSuggestion, type BotConfig, type BotExtrasInput, type BotStatus } from "./bot";
import { firedWords } from "./bots/firedWords";
import { freshRefusalText } from "./bots/pastChatWords";
import { HANDOFF_SOURCE } from "./bots/startedWork";
import { toast } from "./common";
import { botPictureSrc, readBotPicture } from "./images";
import { registerBotSchedules } from "./controllerSchedules";
import { zoneOffsetMinutes as zoneOffset } from "../core/bot-schedules";
import type { BotPicture, RoutinesState, SavedRecipe, StartedRun, UiState } from "./uiState";

/** The person's words a release may need (see `AgentStore.recoverBotLock`). */
/** What a retry of an undelivered run came to: the run went through, it failed again, or what it did is not known. */
export type RetryOutcome = { status: "delivered" } | { status: "failed" | "unknown"; reason: string };

/** This device's time zone by name, so a daily time stays at its hour when the clocks change; an offset alone does not. */
function hereZone(): { timeZone?: string } {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return timeZone ? { timeZone } : {};
}

/** What making a schedule came to. `field` names the input at fault when the failure is about one of them. */
export type ScheduleOutcome = { status: "created" | "waiting"; message: string } | { status: "failed"; message: string; field?: "timeZone" };

export type RecoverBotOptions = { holderStopped?: boolean; resolvedRequests?: readonly string[]; reconciled?: boolean };

type BotExtras = BotExtrasInput;

/** The Recipes id of a run's recipe: its title as a slug and a short tag of the run, so saving the run again updates it. */
export function recipeIdFor(runId: string, title: string): string {
  const slug = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/, "") || "task";
  let h = 7;
  for (const ch of runId) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return `${slug}-${h.toString(36)}`.slice(0, 48);
}

/** How a run names the bot that handed it over: this prefix, then that bot's id. */

/** What the bot actions use of the view's controller. */
export interface BotHost {
  readonly mini: Mini;
  readonly store: AgentStore;
  /** The Agent's own storage: bot claims, deletion journals and working state. */
  readonly kv: KvStore;
  readonly state: UiState;
  set(patch: Partial<UiState>): void;
  open(id: string): Promise<void>;
  /** Tell the other Agent panes to look. */
  announce(): void;
  schedulesChanged?(): Promise<void>;
  /** Change a chat's stored fields (under its bot claim) and the list with them. */
  patchConv(id: string, patch: Parameters<AgentStore["updateConversation"]>[1]): Promise<void>;
  /** Run one turn in a bot's chat with the view's run options (and `extra` over them), outside the chat's session. */
  runBotTurn(convId: string, text: string, extra: Partial<RunOptions>, onRun?: (run: Run) => void, signal?: AbortSignal): Promise<TurnResult>;
  /** The app's one-off model call (no run, no tools, nothing saved): what a draft is asked through. */
  complete: DraftModel["complete"];
}

/** How long a drawn icon waits between tries to be kept, while its bot is working (ms). */
const ICON_WAITS = [0, 5_000, 15_000, 30_000, 60_000, 120_000, 300_000] as const;

/** Minutes a time zone is ahead of UTC right now. The device's own offset when the zone cannot be read. */
const zoneOffsetMinutes = (timeZone: string, at = Date.now()): number => zoneOffset(timeZone, at);

export class BotActions {
  private lockRecheck: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private playAbort: AbortController | undefined;
  /** The bot whose dead letters were loaded last (undefined: every bot's). */
  private deadLetterScope: string | undefined;
  /** Bots whose picture is being read right now, so a list that changes twice does not read it twice. */
  private picturesLoading = new Set<string>();
  /** The read of handed-over runs that is going, and whether another was asked for meanwhile. */
  private startedLoading: Promise<void> | undefined;
  private startedAgain = false;

  constructor(private readonly h: BotHost) {}

  dispose() {
    this.disposed = true;
    this.forgetRecheck();
    this.playAbort?.abort();
  }

  /** The open bot changed: a look planned for the one before is not needed. */
  forgetRecheck() {
    clearTimeout(this.lockRecheck);
  }

  // ---------------------------------------------------------------- Bot Studio

  /**
   * A bot is a named persistent conversation, using the same permissions and agent runtime as chat. `extras` sets how much
   * it may do (never more than the person's agent mode allows), the model it runs with (and the fast one for scheduled
   * check-ins) and the actions it may use. Opens the new bot's chat and returns its id.
   */
  async createBot(name: string, role = "Assistant", instructions = "", extras: BotExtras & { suggest?: { when: string; prompt: string } } = {}) {
    const { h } = this;
    const title = name.trim();
    if (!title || title.length > BOT_NAME_MAX) throw new Error(`Enter a name of up to ${BOT_NAME_MAX} characters.`);
    if (role.length > BOT_LIMITS.role || instructions.length > BOT_LIMITS.instructions) throw new Error("Role or instructions are too long.");
    const now = Date.now();
    const conv: Conversation = { id: `conv_${crypto.randomUUID()}`, bot: true, botRole: role.trim(), botInstructions: instructions.trim(), title, titleSet: true, createdAt: now, updatedAt: now, items: [], history: [], ...botExtras(extras) };
    const cas = h.kv.compareExchange?.bind(h.kv);
    if (!cas) throw new Error("This host does not support safe bot runs.");
    const probe = { id: crypto.randomUUID(), at: now };
    if (!await cas(K.lock(conv.id), undefined, probe)) throw new Error("Could not verify atomic storage.");
    if (!await cas(K.lock(conv.id), probe, undefined)) throw new Error("Could not release the bot setup claim.");
    await h.store.saveConversation(conv);
    h.set({ convs: await h.store.listConversations(), ...(extras.suggest ? { botSuggestion: { convId: conv.id, ...extras.suggest } } : {}) });
    await h.open(conv.id);
    h.announce();
    return conv.id;
  }

  async configureBot(id: string, role: string, instructions: string, extras?: BotExtras) {
    if (role.length > BOT_LIMITS.role || instructions.length > BOT_LIMITS.instructions) throw new Error("Role or instructions are too long.");
    const was = await this.h.store.getConversation(id);
    const prior = extras && "triggers" in extras ? was?.botTriggers : undefined;
    await this.saveKept(id, was, { botRole: role.trim(), botInstructions: instructions.trim(), ...(extras ? botExtras(extras, true, prior) : {}) });
    if (extras && "triggers" in extras) await this.dropOrphanChecks(id);
    this.h.announce();
  }

  /**
   * Write a change to who a bot is or how it behaves, then keep the version (core/bot-history.ts). `was` is the bot as
   * read just before. The save is what the person asked for, so history failing never fails it: the next save finds
   * the bot ahead of the list and puts this one in then.
   */
  private async saveKept(id: string, was: Conversation | undefined, patch: Parameters<BotHost["patchConv"]>[1], restoredFrom?: number): Promise<void> {
    await this.h.patchConv(id, patch);
    if (!was?.bot) return;
    try {
      const now = await this.h.store.getConversation(id);
      if (now) this.showHistory(id, await recordBotVersion(this.h.kv, id, was, now, Date.now(), restoredFrom));
    } catch { /* the save stands; see above */ }
  }

  /** Put a bot's kept versions in the view, so every screen that lists them follows a save made anywhere. */
  private showHistory(id: string, list: readonly BotVersion[]): void {
    this.h.set({ botHistory: { ...this.h.state.botHistory, [id]: list } });
  }

  /** Read a bot's kept versions into the view, newest first. Throws when they cannot be read, so the list can say so. */
  async loadBotHistory(id: string): Promise<void> {
    this.showHistory(id, await readBotHistory(this.h.kv, id));
  }

  /**
   * Put a kept version back: its name and every setting a version holds, in one write. The restore is itself a new
   * version, so it can be undone. The picture, schedules, triggers and handoffs stay as they are now.
   */
  async restoreBotVersion(id: string, at: number): Promise<void> {
    const was = await this.h.store.getConversation(id);
    if (!was?.bot) throw new Error("Only a bot has a history.");
    const version = (await readBotHistory(this.h.kv, id)).find((v) => v.at === at);
    if (!version) throw new Error("That version is no longer kept. Nothing was changed.");
    await this.saveKept(id, was, restorePatch(version, heldPicture(was.botIdentity?.look)), version.at);
    this.h.announce();
  }

  // ---------------------------------------------------------------- a bot's past chats ("Start fresh")

  /** Put a bot's filed chats in the view, so the profile's list follows a fresh start made from the header. */
  private showPast(id: string, list: readonly BotPastChatSummary[]): void {
    this.h.set({ botPast: { ...this.h.state.botPast, [id]: list } });
  }

  /** Read a bot's filed chats into the view, newest first. Throws when they cannot be read, so the list can say so. */
  async loadBotPastChats(id: string): Promise<void> {
    this.showPast(id, await this.h.store.listBotPastChats(id));
  }

  /**
   * File a bot's chat and leave it an empty one (`AgentStore.startBotFresh`). The bot stays the bot it was: one id, its
   * settings, identity, memory, schedules and mail. Throws with the reason in words when the bot cannot be started
   * fresh now (a run of its own here counts, before storage is asked); nothing is changed then.
   */
  async startBotFresh(id: string): Promise<BotPastChatSummary> {
    const { h } = this;
    const name = h.state.convs.find((x) => x.id === id)?.title.trim() || "This bot";
    if (h.state.sessions[id]?.running) throw new Error(freshRefusalText("running", name));
    const r = await h.store.startBotFresh(id);
    if (!r.ok) throw new Error(freshRefusalText(r.reason, name));
    h.set({ convs: await h.store.listConversations() });
    // The chat is filed whether or not its list can be read back now; the profile reads it again when it opens.
    await this.loadBotPastChats(id).catch(() => undefined);
    if (h.state.conv?.id === id) await h.open(id);
    h.announce();
    return r.past;
  }

  /** Read only the main thread or one explicitly selected branch of the exact filed chat. */
  async readBotPastChat(id: string, pastId: string, branchId?: string): Promise<{ chat: BotPastChat; runs: Record<string, Run> } | undefined> {
    const store = this.h.store;
    const chat = await store.getBotPastChat(id, pastId);
    if (!chat) return undefined;
    if (chat.id !== pastId) throw new Error("Could not confirm this past chat.");
    let items = chat.items;
    if (branchId !== undefined) {
      const matches = Array.isArray(chat.branches) ? chat.branches.filter(b => b?.id === branchId) : [];
      if (matches.length !== 1 || !Array.isArray(matches[0]?.items)) throw new Error("This branch is unavailable in this past chat.");
      items = matches[0].items;
    }
    const ids = [...new Set(items.flatMap(it => it?.kind === "run" && typeof it.runId === "string" && it.runId ? [it.runId] : []))];
    const runs: Record<string, Run> = Object.create(null);
    for (let i = 0; i < ids.length; i += 8) {
      await Promise.all(ids.slice(i, i + 8).map(async (runId) => {
        // History must not settle child jobs or look past the exact archived thread's references.
        const run = await store.getRun(runId, { readOnly: true });
        if (run?.id === runId && run.conversationId === id && (run.rootConversationId === undefined || run.rootConversationId === id)) {
          runs[runId] = run;
        }
      }));
    }
    return { chat, runs };
  }

  /** Delete one filed chat with its runs and file copies. One that is already gone only leaves the list. */
  async deleteBotPastChat(id: string, pastId: string): Promise<void> {
    await this.h.store.deleteBotPastChat(id, pastId);
    await this.loadBotPastChats(id);
    this.h.announce();
  }

  /**
   * Save a bot's profile: its name and its identity (tagline, about, first words, look) in one write, so a refusal
   * leaves both as they were. The identity is replaced whole, except for whether the bot has a picture: that stays as
   * its record says, because the picture has its own actions.
   */
  async saveBotProfile(id: string, name: string, identity: BotIdentity): Promise<void> {
    const title = name.replace(/\s+/g, " ").trim();
    if (!title || title.length > BOT_NAME_MAX) throw new Error(`Enter a name of up to ${BOT_NAME_MAX} characters.`);
    const conv = await this.h.store.getConversation(id);
    if (!conv?.bot) throw new Error("Only a bot has a profile.");
    const kept = portableBotIdentity(identity, heldPicture(conv.botIdentity?.look)) ?? {};
    await this.saveKept(id, conv, { title, titleSet: true, ...botExtras({ identity: kept }, true) });
    this.h.announce();
  }

  // ---------------------------------------------------------------- a bot's own picture

  /**
   * Give a bot a picture of its own, drawn in place of its artwork. The file is cut square and made small here
   * (`readBotPicture`), kept under the bot's picture key, and the bot's record only says it has one. The record is
   * changed like any other Studio edit, so a bot in the middle of a run refuses; then the key is put back as it was
   * and nothing is half done.
   */
  async setBotPicture(id: string, file: Blob): Promise<void> {
    if (!(await this.h.store.getConversation(id))?.bot) throw new Error("Only a bot can be given a picture.");
    await this.keepBotPicture(id, await readBotPicture(file));
  }

  /** Give a bot an icon that was drawn for it (`drawBotIcon`): kept as its picture, and shown in its own outline. */
  async setDrawnBotIcon(id: string, drawing: string): Promise<void> {
    const src = botPictureSrc(drawing);
    if (!src) throw new Error("That drawing cannot be kept.");
    await this.keepBotPicture(id, src, true);
  }

  /** Draw an icon for a bot with the person's model (two to four requests). Nothing is saved: the caller shows it and keeps it, or not. */
  drawBotIcon(about: BotIconAsk, o: { model?: string | undefined; signal?: AbortSignal | undefined } = {}): Promise<DrawnBotIcon> {
    return drawBotIcon(this.draftModel(o.model), about, o.signal ?? new AbortController().signal);
  }

  /**
   * A new bot's own icon, drawn after the bot exists so that nobody waits for it. Until it is there, and when it does not come out, the
   * bot wears the one of Mini's icons that goes with its job. A face the person chose meanwhile is left alone, and so is a bot of someone
   * on the Classic icons, who asked for no drawings.
   */
  async drawNewBotIcon(id: string): Promise<void> {
    const free = (c: Conversation | undefined): c is Conversation => { const l = c?.botIdentity?.look; return !!c?.bot && !l?.picture && !l?.glyph && !l?.icon; };
    if (typeof document !== "undefined" && document.documentElement.dataset.iconPack === "classic") return;
    const conv = await this.h.store.getConversation(id);
    if (!free(conv) || !this.draftModel(conv.botModel)) return;
    const out = await this.drawBotIcon({ name: conv.title, role: conv.botRole, tagline: conv.botIdentity?.tagline, instructions: conv.botInstructions, hue: conv.botIdentity?.look?.hue }, { model: conv.botModel });
    if (!out.ok) return;
    // A bot that is answering its first message refuses a change to its record: the icon waits for it.
    for (const wait of ICON_WAITS) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (this.disposed || !free(await this.h.store.getConversation(id))) return;
      if (await this.setDrawnBotIcon(id, out.src).then(() => true, () => false)) return;
    }
  }

  /**
   * Give bot `to` a copy of bot `from`'s picture, under `to`'s own key, so each bot's picture is deleted with that bot
   * alone. False, and nothing is changed, when `from` has no picture that can be shown.
   */
  async copyBotPicture(from: string, to: string): Promise<boolean> {
    const src = botPictureSrc(await this.h.kv.get<unknown>(K.botPicture(from)));
    if (!src) return false;
    await this.keepBotPicture(to, src, heldPicture((await this.h.store.getConversation(from))?.botIdentity?.look) === "drawn");
    return true;
  }

  /** Store `src` as a bot's picture and have its record say so; the key is put back as it was if the record refuses. */
  private async keepBotPicture(id: string, src: string, drawn = false): Promise<void> {
    const { h } = this;
    const conv = await h.store.getConversation(id);
    if (!conv?.bot) throw new Error("Only a bot can be given a picture.");
    const key = K.botPicture(id);
    const before = await h.kv.get<unknown>(key);
    await h.kv.set(key, src);
    try {
      const held = drawn ? "drawn" : true;
      if (heldPicture(conv.botIdentity?.look) !== held) await h.patchConv(id, { botIdentity: portableBotIdentity(conv.botIdentity ?? {}, held) });
      if (!(await h.store.getConversation(id))?.botIdentity?.look?.picture) throw new Error("That bot is no longer here.");
    } catch (e) {
      await (before === undefined ? h.kv.delete?.(key) : h.kv.set(key, before))?.catch(() => undefined);
      throw e;
    }
    h.set({ botPictures: { ...h.state.botPictures, [id]: { src } } });
    h.announce();
  }

  /** Take a bot's picture away: its record stops saying it has one, then the picture is deleted. Its artwork is drawn again. */
  async clearBotPicture(id: string): Promise<void> {
    const { h } = this;
    const conv = await h.store.getConversation(id);
    if (conv?.botIdentity?.look?.picture) await h.patchConv(id, { botIdentity: portableBotIdentity(conv.botIdentity) });
    await h.kv.delete?.(K.botPicture(id));
    this.forgetBotPicture(id);
    h.announce();
  }

  /** A bot left this view (deleted): its picture goes with it. */
  forgetBotPicture(id: string): void {
    if (!(id in this.h.state.botPictures)) return;
    const { [id]: _gone, ...rest } = this.h.state.botPictures;
    this.h.set({ botPictures: rest });
  }

  /** The model a draft is asked of: the one named (a bot's own), else the composer's. None when no model is set up. */
  private draftModel(key: string | undefined): DraftModel | undefined {
    const k = key?.trim() || this.h.state.model;
    return k ? { ...parseModelKey(k), complete: this.h.complete } : undefined;
  }

  /** "Describe your bot": the create form's fields from a sentence or two. One model call; nothing is saved. */
  draftBot(description: string, o: { model?: string; signal?: AbortSignal } = {}): Promise<Drafted<DraftedBot>> {
    return draftBotWith(this.draftModel(o.model), description, o.signal);
  }

  /** "Write the instructions for me": full instructions from a role or a goal. One model call; nothing is saved. */
  draftInstructions(about: Parameters<typeof draftInstructionsWith>[1], o: { model?: string; signal?: AbortSignal } = {}): Promise<Drafted<string>> {
    return draftInstructionsWith(this.draftModel(o.model), about, o.signal);
  }

  /**
   * Read the runs bots handed to other bots, grouped by the bot that handed them over. A run still marked as going
   * is read whole for its owner's last report, so a view can tell one that nobody is running any more. The view's
   * list is replaced only when it differs, so a quiet poll redraws nothing. Nothing is read while the list has no bot,
   * and a call made while one is reading waits for that one and reads once more after it.
   */
  loadBotStarted(): Promise<void> {
    if (this.startedLoading) { this.startedAgain = true; return this.startedLoading; }
    const once = async (): Promise<void> => {
      do { this.startedAgain = false; await this.readBotStarted(); } while (this.startedAgain && !this.disposed);
    };
    const loading = once().finally(() => { this.startedLoading = undefined; });
    this.startedLoading = loading;
    return loading;
  }

  private async readBotStarted(): Promise<void> {
    const { h } = this;
    if (!h.state.convs.some((c) => c.bot)) {
      if (Object.keys(h.state.botStarted).length) h.set({ botStarted: {} });
      return;
    }
    const indexed = await h.store.listRuns().catch(() => undefined);
    if (!indexed) return; // A failed poll is not evidence that the work ended.
    const listed = indexed.filter((r) => !r.dryRun && r.triggerSource?.startsWith(HANDOFF_SOURCE));
    const read = await Promise.all(listed.map(async (r): Promise<[string, StartedRun]> => {
      const going = r.status === "running" || r.status === "waiting";
      const whole = going ? await h.store.getRun(r.id).catch(() => undefined) : undefined;
      const beatAt = whole?.resume?.heartbeatAt;
      return [(r.triggerSource ?? "").slice(HANDOFF_SOURCE.length), {
        id: r.id, conversationId: r.conversationId, title: r.title, status: whole?.status ?? r.status, startedAt: r.startedAt,
        ...((whole?.endedAt ?? r.endedAt) !== undefined ? { endedAt: whole?.endedAt ?? r.endedAt } : {}),
        ...(beatAt !== undefined ? { beatAt } : {}),
      }];
    }));
    if (this.disposed) return;
    const botStarted: Record<string, StartedRun[]> = {};
    for (const [from, run] of read) botStarted[from] = [...(botStarted[from] ?? []), run];
    if (JSON.stringify(botStarted) !== JSON.stringify(h.state.botStarted)) h.set({ botStarted });
  }

  /**
   * Read the pictures of the listed bots whose record says they have one and this view has not read yet (`again`: read
   * them all once more, for a picture changed in another view), and drop those of bots that no longer have one. A
   * picture that cannot be read right now keeps what the view had.
   */
  async loadBotPictures(again = false): Promise<void> {
    const { h } = this;
    const marked = () => new Set(h.state.convs.filter((c) => c.bot && c.botIdentity?.look?.picture).map((c) => c.id));
    const wanted = [...marked()].filter((id) => !this.picturesLoading.has(id) && (again || !(id in h.state.botPictures)));
    for (const id of wanted) this.picturesLoading.add(id);
    const read = await Promise.all(wanted.map(async (id) => {
      try {
        return { id, src: botPictureSrc(await h.kv.get<unknown>(K.botPicture(id))) };
      } catch {
        return { id, failed: true };
      } finally {
        this.picturesLoading.delete(id);
      }
    }));
    if (this.disposed) return;
    const still = marked();
    const next: Record<string, BotPicture> = {};
    for (const [id, pic] of Object.entries(h.state.botPictures)) if (still.has(id)) next[id] = pic;
    for (const r of read) {
      if (!still.has(r.id) || r.failed) continue;
      if (r.src) next[r.id] = { src: r.src };
      else delete next[r.id];
    }
    const had = h.state.botPictures;
    const same = Object.keys(next).length === Object.keys(had).length && Object.entries(next).every(([id, pic]) => had[id]?.src === pic.src);
    if (!same) h.set({ botPictures: next });
  }

  /**
   * Save the Studio's settings: role, instructions, mode, model, check-in model and scopes, and every v2 field the config
   * has (persona, fallback model, thinking, limits, skills, triggers, handoffs). A v2 field the config does not have is
   * left as saved; one it has as `undefined` (or an empty list) is cleared.
   */
  updateBot(id: string, cfg: BotConfig) {
    return this.configureBot(id, cfg.role, cfg.instructions, configExtras(cfg));
  }

  async saveBotTriggers(convId: string, triggers: BotTrigger[]): Promise<void> {
    const before = (await this.h.store.getConversation(convId))?.botTriggers;
    await this.h.patchConv(convId, botExtras({ triggers }, true, before));
    await this.dropOrphanChecks(convId);
    const stored = await this.h.store.listSchedules();
    // The row of a trigger that goes, goes too, whatever made it (a template, `/schedule`): one left behind would be taken for a
    // schedule from before the host kept them, and bring the trigger back when Mini opens again.
    for (const schedule of stored.filter(s => s.chatId === convId && s.bot && (s.id.startsWith("trg_") || before?.some(t => t.id === s.id)))) {
      if (!triggers.some(t => t.id === schedule.id)) await this.h.store.deleteSchedule(schedule.id);
    }
    for (const trigger of triggers.filter(t => t.kind === "schedule")) {
      const previous = stored.find(s => s.id === trigger.id);
      const expression = rowExpression(trigger, previous);
      // a time a row cannot say ("first Monday of the month") has none: one left from before would say the old time
      if (!expression) {
        if (previous) await this.h.store.deleteSchedule(previous.id);
        continue;
      }
      const same = previous?.expression === expression && previous.timeZone === trigger.timeZone;
      await this.h.store.saveSchedule({ ...previous, id: trigger.id, chatId: convId, bot: true, expression, prompt: trigger.prompt ?? DEFAULT_CHECKIN_PROMPT, enabled: trigger.enabled, timeZone: trigger.timeZone, nextRunAt: same ? previous.nextRunAt : nextRun(expression, Date.now(), trigger.timeZone) });
    }
    // the host fires them from now on, with no window open (the rows above only show them)
    const registered = await registerBotSchedules(this.h.mini);
    if (!registered.ok && registered.error && triggers.some(t => t.kind === "schedule")) this.h.set({ error: `The schedule is saved but Mini's host did not take it: ${registered.error}` });
    await this.h.schedulesChanged?.();
    this.h.announce();
  }

  async saveBotHandoffs(convId: string, handoffs: BotHandoffRule[]): Promise<void> {
    await this.h.patchConv(convId, botExtras({ handoffs }, true));
    this.h.announce();
  }

  /** The schedule to suggest to the open bot while it has none (its blueprint's, or the one it proposed), unless dismissed. */
  scheduleSuggestion(conv: Conversation = this.h.state.conv!): ReturnType<typeof scheduleSuggestion> {
    if (!conv?.bot || this.h.state.suggestionDismissed?.includes(conv.id)) return undefined;
    return scheduleSuggestion(conv, this.h.state.botSuggestion);
  }

  /** The Studio's "Not now" on a suggested responsibility (for the rest of this session). */
  dismissSuggestion(convId: string | undefined = this.h.state.conv?.id) {
    const { h } = this;
    if (convId && !h.state.suggestionDismissed?.includes(convId)) h.set({ suggestionDismissed: [...(h.state.suggestionDismissed ?? []), convId] });
    if (h.state.botSuggestion) h.set({ botSuggestion: undefined });
  }

  // ---------------------------------------------------------------- claims: a run's hold, an interrupted deletion

  async botLock(id: string) { return this.h.kv.get(K.lock(id)); }

  /**
   * Release a stuck claim (see `AgentStore.recoverBotLock`). A claim its holder sealed is released on the person's check;
   * one it never sealed only with `holderStopped`, the person's word that what held it has stopped. Approval requests
   * the run left pending need each id in `resolvedRequests`; follow-up writes Mini cannot finish need `reconciled`.
   */
  async recoverBot(id: string, observed: unknown, o: RecoverBotOptions = {}) {
    const ok = await this.h.store.recoverBotLock(id, observed, o);
    await this.refreshBotStatus(id);
    if (ok) this.h.announce();
    return ok;
  }

  async botDeletion(id: string) {
    const value = await this.h.kv.get<{ deleted?: boolean }>(K.outbox(id));
    return value?.deleted === true ? value : undefined;
  }

  async recoverBotDeletion(id: string, observed: unknown) {
    const ok = await this.h.store.recoverBotDeletion(id, observed);
    await this.refreshBotStatus(id);
    return ok;
  }

  /**
   * Look at the open bot's claims again: the lock a run (or a settings change) holds while it works, and an interrupted
   * deletion. The recovery banner shows only what is stuck; a healthy bot shows nothing.
   */
  async refreshBotStatus(id: string | undefined = this.h.state.conv?.id): Promise<BotStatus | undefined> {
    const { h } = this;
    if (!id || h.state.conv?.id !== id || !h.state.conv.bot) return undefined;
    const [locked, deletion, log] = await Promise.all([
      this.botLock(id).catch(() => undefined),
      this.botDeletion(id).catch(() => undefined),
      h.store.listBotReconcile(id).catch(() => []),
    ]);
    if (h.state.conv?.id !== id) return undefined;
    const reconcileLog = log.slice(0, MAX_SHOWN_RECONCILE);
    const status: BotStatus = { convId: id, ...(locked ? { locked } : {}), ...(deletion ? { deletion } : {}), ...(reconcileLog.length ? { reconcileLog } : {}), checkedAt: Date.now() };
    const prev = h.state.botStatus;
    // While a lock is held its age decides whether the banner shows, so a look that finds the same lock still re-renders.
    const same = prev?.convId === id && JSON.stringify(prev.locked) === JSON.stringify(status.locked) && JSON.stringify(prev.deletion) === JSON.stringify(status.deletion) && JSON.stringify(prev.reconcileLog) === JSON.stringify(status.reconcileLog);
    if (!same || locked) h.set({ botStatus: status });
    // A lock that is still young may be a settings change or a run starting elsewhere: look once more when it would show.
    this.forgetRecheck();
    const age = Date.now() - (lockAt(locked) ?? 0);
    if (locked && lockAt(locked) !== undefined && age <= LOCK_QUIET_MS && !h.state.sessions[id]?.running && !this.disposed) {
      this.lockRecheck = setTimeout(() => void this.refreshBotStatus(id), LOCK_QUIET_MS - age + 500);
    }
    return status;
  }

  // ---------------------------------------------------------------- what a bot keeps between check-ins (`bot_state_set`)

  /**
   * The open bot's saved working state (cursors, what it already reported), or undefined when it has none. Throws when
   * the state cannot be read or is not readable as JSON: that is not the same as having none.
   */
  async getBotState(convId: string): Promise<Record<string, unknown> | undefined> {
    const raw = await readBotState(this.h.kv, convId);
    let v: unknown;
    try {
      v = raw === undefined ? undefined : JSON.parse(raw);
    } catch {
      throw new Error("What it keeps is saved in a form Mini cannot read.");
    }
    return v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length ? (v as Record<string, unknown>) : undefined;
  }

  /** Forget a bot's working state, so its next check-in starts fresh. Refused while the bot works (its run would write it back). */
  async clearBotState(convId: string): Promise<void> {
    if (this.h.state.sessions[convId]?.running) throw new Error("Wait for the bot to finish its run before clearing its state.");
    await this.h.store.withBotLock(convId, () => clearBotState(this.h.kv, convId), true);
  }

  // ---------------------------------------------------------------- Labs: Wake me later (core/bot-wakes.ts)

  /** The wake-ups a bot set itself and that have not fired, and whether the lab is on (off: none are shown or kept). */
  async getBotWakes(convId: string): Promise<{ on: boolean; list: BotWake[] }> {
    const on = readSettings(this.h.mini.settings as Record<string, unknown> | undefined).labsWakeLater;
    return { on, list: on ? pendingWakes(await readBotWakes(this.h.kv, convId)) : [] };
  }

  /** Cancel one of a bot's wake-ups; Mini's host drops its entry at once. */
  async cancelBotWake(convId: string, id: string): Promise<boolean> {
    const removed = await cancelBotWake(this.h.kv, convId, id, Date.now());
    if (removed) await registerBotSchedules(this.h.mini);
    return removed;
  }

  // ---------------------------------------------------------------- a schedule's "check first" command (core/bot-precheck.ts)

  /** The checks on a bot's schedules and each one's last result. */
  async getBotPrechecks(convId: string): Promise<{ checks: Record<string, BotPrecheck>; last: Record<string, PrecheckLast> }> {
    const [checks, last] = await Promise.all([readPrechecks(this.h.kv, convId), readPrecheckLast(this.h.kv, convId)]);
    return { checks, last };
  }

  /**
   * Set the check of one of a bot's saved schedules, or remove it (a blank command). Only this writes a check: it is the
   * person's own act in Bot Studio. Throws with the reason when the check is not valid.
   */
  async setBotPrecheck(convId: string, triggerId: string, value: unknown, reviewed: BotPrecheck | null): Promise<void> {
    const parsed = parsePrecheck(value);
    if (!parsed.ok) throw new Error(parsed.error);
    const triggers = (await this.h.store.getConversation(convId))?.botTriggers ?? [];
    if (!triggers.some((t) => t.id === triggerId && t.kind === "schedule")) throw new Error("Save the schedule first.");
    await setPrecheck(this.h.kv, convId, triggerId, parsed.value, triggers.map((t) => t.id), Date.now(), reviewed);
  }

  /** Run a check now, as the bot's schedule would (same command, time limit and rules). Nothing is recorded. */
  async testBotPrecheck(convId: string, triggerId: string, value: unknown): Promise<PrecheckResult> {
    const parsed = parsePrecheck(value);
    if (!parsed.ok) throw new Error(parsed.error);
    if (!parsed.value) throw new Error("Enter a command to run.");
    const conv = await this.h.store.getConversation(convId);
    if (!conv?.bot || !conv.botTriggers?.some(t => t.id === triggerId && t.kind === "schedule")) {
      throw new Error("This saved schedule is no longer available. Nothing ran.");
    }
    return runPrecheck((input) => this.h.mini.cap("host.process", "run", input), parsed.value, { rules: conv.permissionRules });
  }

  /** After a bot's triggers were saved: forget the checks of those it no longer has. An orphan runs nothing, so best effort. */
  private async dropOrphanChecks(convId: string): Promise<void> {
    try {
      const conv = await this.h.store.getConversation(convId);
      if (conv) await prunePrechecks(this.h.kv, convId, (conv.botTriggers ?? []).map((t) => t.id));
    } catch { /* inert until the next save prunes it */ }
  }

  // ---------------------------------------------------------------- responsibilities (Recipes routines)

  private hasAction(id: string): boolean {
    return this.h.state.actions.some((a) => a.id === id);
  }

  /** The open bot's responsibilities: Recipes routines that message it on a schedule. Quietly empty without Recipes. */
  async loadRoutines(convId: string | undefined = this.h.state.conv?.id) {
    const { h } = this;
    if (!convId || h.state.conv?.id !== convId || !h.state.conv.bot) return;
    const prev = h.state.routines?.convId === convId ? h.state.routines : undefined;
    h.set({ routines: { convId, list: prev?.list ?? [], available: prev?.available ?? false, loading: true, notice: prev?.notice, error: prev?.error } });
    let next: RoutinesState;
    try {
      const res = await h.mini.invoke("recipes.routine.list.v1", {});
      next = res.status === "ok" ? { convId, loading: false, available: true, list: routinesFor(res.output, convId) } : { convId, loading: false, available: false, list: [] };
    } catch {
      next = { convId, loading: false, available: false, list: [] }; // Recipes is not installed, or this is not inside Mini
    }
    if (h.state.conv?.id !== convId) return;
    const cur = h.state.routines;
    h.set({ routines: { ...next, notice: cur?.notice, error: cur?.error } });
  }

  /** Run a responsibility now: it sends its message to the bot as if its time had come. */
  async runRoutine(id: string) {
    await this.routineAction(id, "recipes.routine.run.v1", { id }, (out) => {
      const o = (out ?? {}) as { started?: boolean; skipped?: boolean; reason?: string };
      return o.skipped ? `Not started: ${o.reason ?? "it is already running"}.` : "Started. The bot reports here when it is done.";
    });
  }

  /**
   * Run one of the bot's own schedules now, as the person: the same gate as when its time comes (its work rules, its runs per
   * hour, a bot that stopped itself). Resolves when it is over, with what became of it in words.
   */
  async runBotSchedule(convId: string, triggerId: string): Promise<{ ok: boolean; text: string }> {
    if (this.h.state.sessions[convId]?.running) return { ok: false, text: "Wait for the bot to finish its run first." };
    try {
      const r = await this.h.mini.invoke("agent.bot.trigger.v1", { conversationId: convId, triggerId });
      if (r.status === "pending") return { ok: true, text: "Waiting for your OK in Requests." };
      return r.status === "ok" ? firedWords(r.output as BotTriggerOutput) : { ok: false, text: r.error?.message ?? "Mini did not allow that." };
    } catch (e) {
      return { ok: false, text: errMessage(e) };
    }
  }

  /** Pause or resume a responsibility. */
  async setRoutineEnabled(id: string, on: boolean) {
    // Recipes has pause and resume; a newer one may offer only a general update.
    const direct = on ? "recipes.routine.resume.v1" : "recipes.routine.pause.v1";
    const viaUpdate = !this.hasAction(direct) && this.hasAction("recipes.routine.update.v1");
    await this.routineAction(id, viaUpdate ? "recipes.routine.update.v1" : direct, viaUpdate ? { id, enabled: on } : { id }, () => (on ? "Resumed." : "Paused. It won't run until you resume it."));
  }

  private async routineAction(id: string, action: string, input: unknown, ok: (out: unknown) => string) {
    const { h } = this;
    const r = h.state.routines;
    if (!r || r.busy) return;
    h.set({ routines: { ...r, busy: id, notice: undefined, error: undefined } });
    let notice: string | undefined;
    let error: string | undefined;
    try {
      const res = await h.mini.invoke(action, input);
      if (res.status === "ok") notice = ok(res.output);
      else if (res.status === "pending") notice = "Waiting for your OK in Requests.";
      else error = res.error?.message ?? "Recipes did not allow that.";
    } catch (e) {
      error = errMessage(e);
    }
    const cur = h.state.routines;
    if (cur && cur.convId === r.convId) h.set({ routines: { ...cur, busy: undefined, notice, error } });
    await this.loadRoutines(r.convId);
  }

  /**
   * "Turn on schedule": make the suggested responsibility a Recipes routine that messages this bot (one click, no form).
   * Returns false (with the reason in words) when the suggestion is not a plain schedule or Recipes says no.
   */
  async turnOnSchedule(convId: string | undefined = this.h.state.conv?.id): Promise<boolean> {
    const { h } = this;
    const conv = h.state.conv;
    const sug = conv && conv.id === convId ? this.scheduleSuggestion(conv) : undefined;
    const r = h.state.routines;
    if (!conv || !sug || r?.busy) return false;
    const base = r?.convId === conv.id ? r : { convId: conv.id, loading: false, available: true, list: [] };
    if (!sug.args) {
      h.set({ routines: { ...base, notice: undefined, error: `“${sug.when}” isn't a schedule Mini can set up by itself. Use Customise… to pick the time.` } });
      return false;
    }
    h.set({ routines: { ...base, busy: "schedule", notice: undefined, error: undefined } });
    const input = { label: conv.title, conversationId: conv.id, prompt: sug.prompt, mode: conv.botMode ?? "ask", tzOffsetMinutes: -new Date().getTimezoneOffset(), ...hereZone(), ...sug.args };
    let notice: string | undefined;
    let error: string | undefined;
    try {
      const res = await h.mini.invoke("recipes.routine.create.v1", input);
      if (res.status === "ok") notice = `Schedule on: ${sug.when}. ${conv.title} checks in on its own while Mini is open.`;
      else if (res.status === "pending") notice = "Waiting for your OK in Requests to turn on the schedule.";
      else error = res.error?.message ?? "Recipes did not allow that.";
    } catch (e) {
      error = (e as { code?: string })?.code === "not_found" ? "Install Recipes to give this bot a schedule." : errMessage(e);
    }
    const cur = h.state.routines;
    if (cur?.convId === conv.id) h.set({ routines: { ...cur, busy: undefined, notice, error } });
    if (!error && h.state.botSuggestion?.convId === conv.id) h.set({ botSuggestion: undefined });
    await this.loadRoutines(conv.id);
    if (notice) toast(h, notice);
    return !error;
  }

  /**
   * Give a bot a schedule made in Bot Studio (`scheduleFromDraft`): a Recipes routine that messages it. Without Recipes
   * the schedule is kept on the bot as a trigger and runs through the in-app scheduler. It answers with what happened
   * (`ScheduleOutcome`): made, waiting for the host's approval, or failed with the reason (also in the responsibilities'
   * error when the bot is open).
   */
  async createCustomSchedule(convId: string, args: Record<string, unknown>, whenLabel: string, prompt: string, timeZone?: string): Promise<ScheduleOutcome> {
    const { h } = this;
    // A schedule read in a named zone: Recipes takes that zone's offset now, and the trigger keeps the zone's name.
    // A zone Mini does not know is refused here, before anything is made, never swapped for this device's zone.
    const askedZone = timeZone?.trim();
    if (askedZone && !isValidTimeZone(askedZone)) return { status: "failed", message: `Mini does not know the time zone "${askedZone}". Pick one from the list, or use this device's time zone.`, field: "timeZone" };
    const tz = askedZone || undefined;
    const tzOffsetMinutes = tz ? zoneOffsetMinutes(tz) : -new Date().getTimezoneOffset();
    const open = h.state.conv;
    const conv = open?.id === convId ? open : await h.store.getConversation(convId).catch(() => undefined);
    if (!conv?.bot) return { status: "failed", message: "That bot is no longer here." };
    const mine = () => (h.state.routines?.convId === convId ? h.state.routines : undefined);
    if (mine()?.busy) return { status: "failed", message: "Wait for the other change to this bot's schedules to finish." };
    const when = whenLabel.replace(/\s+/g, " ").trim().slice(0, 80) || "Custom schedule";
    const text = prompt.trim() || DEFAULT_CHECKIN_PROMPT;
    const base: RoutinesState = mine() ?? { convId, loading: false, available: true, list: [] };
    const say = (patch: Partial<RoutinesState>) => {
      if (h.state.conv?.id === convId) h.set({ routines: { ...(mine() ?? base), ...patch } });
    };
    say({ busy: "schedule", notice: undefined, error: undefined });
    let notice: string | undefined;
    let error: string | undefined;
    let noRecipes = false;
    let waiting = false;
    try {
      const res = await h.mini.invoke("recipes.routine.create.v1", { label: conv.title, conversationId: conv.id, prompt: text, mode: conv.botMode ?? "ask", tzOffsetMinutes, ...(tz ? { timeZone: tz } : hereZone()), ...args });
      if (res.status === "ok") notice = `Schedule on: ${when}. ${conv.title} checks in on its own while Mini is open.`;
      else if (res.status === "pending") {
        waiting = true;
        notice = "Waiting for your OK in Requests to turn on the schedule.";
      } else if (res.error?.code === "not_found") noRecipes = true;
      else error = res.error?.message ?? "Recipes did not allow that.";
    } catch (e) {
      if ((e as { code?: string })?.code === "not_found") noRecipes = true;
      else error = errMessage(e);
    }
    if (noRecipes) {
      try {
        const stored = await h.store.getConversation(convId);
        const trigger: BotTrigger = { id: `trg_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`, kind: "schedule", label: when, enabled: true, scheduleHint: when, prompt: text, ...(tz ? { timeZone: tz } : {}) };
        await this.saveBotTriggers(convId, [...(stored?.botTriggers ?? []), trigger]);
        const expression = scheduleExpression(args);
        await h.store.saveSchedule({ id: trigger.id, chatId: convId, bot: true, expression, prompt: text, enabled: true, timeZone: tz, nextRunAt: nextRun(expression, Date.now(), tz) });
        await h.schedulesChanged?.();
        notice = `Schedule on: ${when}. Mini runs it on time, with or without this window, and catches up once on a run it missed.`;
      } catch (e) {
        error = errMessage(e);
      }
    }
    say({ busy: undefined, notice, error });
    if (!noRecipes) await this.loadRoutines(convId);
    if (notice) toast(h, notice);
    if (error) return { status: "failed", message: error };
    return { status: waiting ? "waiting" : "created", message: notice ?? "" };
  }

  // ---------------------------------------------------------------- playground, circuit breaker, dead letters

  /**
   * Send a bot one test message from Bot Studio. A dry run (the default) writes and sends nothing, and keeps the bot's
   * working state and memory as they were; the turn itself still shows in the bot's chat. `payloadJson` goes with the
   * message the way an event's or webhook's body would. Returns the run's id, or undefined when it did not start (the
   * reason is in `error`).
   */
  async runBotPlayground(convId: string, prompt: string, opts: { payloadJson?: string; dryRun?: boolean } = {}): Promise<string | undefined> {
    const { h } = this;
    const fail = (m: string) => {
      h.set({ error: m });
      return undefined;
    };
    let text = prompt.trim();
    if (!text) return fail("Enter a message to test the bot with.");
    if (h.state.playgroundRunning) return fail("A test run is already going.");
    if (h.state.sessions[convId]?.running) return fail("Wait for the bot to finish its run first.");
    if (!h.state.models.length) return fail("Add a model in Settings › Agent › Models first.");
    if (opts.payloadJson?.trim()) {
      const p = parseTriggerPayload(opts.payloadJson);
      if (!p.ok) return fail(`The test payload can't be used: ${p.error}`);
      if (p.value) text = `${text}\n\n${triggerEventBlock(p.value, { source: "playground" })}`;
    }
    const abort = new AbortController();
    this.playAbort = abort;
    let runId: string | undefined;
    h.set({ playgroundRunning: true, playgroundRunId: undefined, error: undefined });
    try {
      const r = await h.runBotTurn(convId, text, { ...(opts.dryRun === false ? {} : { dryRun: true }), triggerSource: "playground" }, (run) => {
        runId = run.id;
        h.set({ playgroundRunId: run.id });
      }, abort.signal);
      runId = r.run.id;
    } catch (e) {
      h.set({ error: `The test run ${runId ? "did not finish" : "did not start"}: ${errMessage(e)}` });
    } finally {
      if (this.playAbort === abort) this.playAbort = undefined;
      h.set({ playgroundRunning: false, ...(runId ? { playgroundRunId: runId } : {}) });
      if (h.state.conv?.id === convId) void this.refreshBotStatus(convId);
      h.announce();
    }
    return runId;
  }

  /** Stop the playground's run, if one is going. */
  stopBotPlayground() {
    this.playAbort?.abort();
  }

  /** Close a bot's circuit so it runs by itself again; its counts stay. */
  async resetBotCircuitBreaker(convId: string): Promise<void> {
    const { h } = this;
    if (h.state.sessions[convId]?.running) throw new Error("Wait for the bot to finish its run before resetting it.");
    const saved = await h.store.withBotLock(convId, () => h.store.modifyConversation(convId, (c) => {
      if (!c.bot) return false;
      resetBotCircuit(c);
    }), true);
    if (!saved?.bot) throw new Error("Bot no longer exists.");
    h.set({
      convs: h.state.convs.map((x) => (x.id === convId ? { ...x, ...convSummary(saved) } : x)),
      ...(h.state.conv?.id === convId ? { conv: { ...h.state.conv, botHealth: saved.botHealth } } : {}),
    });
    h.announce();
  }

  /**
   * Failed bot runs kept for a retry, newest first: one bot's, or every bot's. With them, how many an older version kept
   * across the whole workspace (`countLegacyDeadLetters`): the listing is capped and per bot, so whether there is anything
   * to import is asked on its own, never read off the listing. A count that cannot be read keeps the import offered.
   */
  async loadDeadLetters(convId?: string): Promise<void> {
    this.deadLetterScope = convId;
    let unreadable: string | undefined;
    const [list, legacy] = await Promise.all([
      listDeadLetters(this.h.kv, { ...(convId ? { conversationId: convId } : {}), limit: 200 }).catch((e): DeadLetterEntry[] | undefined => {
        unreadable = errMessage(e);
        return undefined;
      }),
      countLegacyDeadLetters(this.h.kv).catch(() => this.h.state.legacyDeadLetters ?? 0),
    ]);
    // A list that could not be read keeps what was last loaded and says why (`deadLettersError`); it is never taken for none.
    if (this.deadLetterScope === convId) this.h.set({ ...(list ? { deadLetters: list } : {}), deadLettersError: unreadable, legacyDeadLetters: legacy });
  }

  /**
   * Move every dead letter an older version kept (the whole workspace's, not only one bot's) into this version's store
   * (`importLegacyDeadLetters`). Only on the person's word that every older version has stopped (`oldWritersStopped`):
   * an older writer still running may retry or change its copy afterwards, so Mini refuses without it and writes nothing.
   */
  async importLegacyDeadLetters(oldWritersStopped: boolean): Promise<LegacyDeadLetterImport> {
    try {
      return await importLegacyDeadLetters(this.h.kv, { oldWritersStopped });
    } finally {
      await this.loadDeadLetters(this.deadLetterScope);
    }
  }

  /** A bot's trigger idempotency keys still pending (firings running or held, and orphans to recover), oldest first. */
  async listHeldKeys(convId: string): Promise<IdempotencyEntry[]> {
    return (await listPendingTriggerIdempotency(this.h.kv, convId, Date.now())).map(({ result: _r, settledAt: _s, ...k }) => k);
  }

  /**
   * Recover one pending key whose firing looks orphaned (`recoverTriggerIdempotency`): without a `decision` Mini settles
   * only what it can prove (revoked before a run, or settled to the dead letter it was held as); an unknown outcome
   * needs the person's `decision`: `ran` keeps it as fired, `rerun` gives it back so a repeat of the event may run.
   */
  async recoverHeldKey(convId: string, key: string, decision?: "ran" | "rerun", reviewed?: string): Promise<IdempotencyRecovery> {
    if (decision && !reviewed) throw new Error("Check the exact firing before deciding its outcome.");
    try {
      return await recoverTriggerIdempotency(this.h.kv, convId, key, Date.now(), decision ? { decision, reviewed } : {});
    } finally {
      // A key settled to its held dead letter (or a decision that fenced one) changes what the queue shows.
      await this.loadDeadLetters(this.deadLetterScope);
    }
  }

  /**
   * Send a failed bot run's message to its bot again, once: the entry is claimed for this retry atomically (another view
   * or worker retrying it at the same time is refused), fenced to the run under the bot's claim, and settled only while
   * this retry still owns it (a discard meanwhile stands). Resolved only when the run ended well; a stopped or failed
   * run waits again; a run whose outcome is unknown stays `retrying` for the person to reconcile. It says which of
   * those happened (`RetryOutcome`), so a retry that failed again is never reported as delivered.
   */
  async retryDeadLetter(id: string): Promise<RetryOutcome> {
    const { h } = this;
    const entry = await getDeadLetter(h.kv, id);
    if (!entry) throw new Error("That failed run is no longer kept.");
    if (entry.legacy) throw new Error("An older version of the agent still owns that failed run. Stop every older version, then import its dead letters before retrying it.");
    if (entry.status !== "pending") throw new Error(entry.status === "retrying" ? "That run is already being retried." : `That failed run is ${entry.status}; there is nothing to retry.`);
    if (h.state.sessions[entry.conversationId]?.running) throw new Error("Wait for the bot to finish its run first.");
    const claim = await claimDeadLetterRetry(h.kv, id, Date.now());
    if (!claim.ok) throw new Error(claim.reason === "retrying" ? "That run is already being retried." : claim.reason === "not_found" ? "That failed run is no longer kept." : `That failed run is ${claim.reason}; there is nothing to retry.`);
    const { attemptId } = claim;
    await this.loadDeadLetters(this.deadLetterScope);
    let admitted = false;
    const admission: NonNullable<RunOptions["admission"]> = {
      record: { deadLetterRetry: { deadLetterId: id, attemptId } },
      admit: async (runId) => {
        await admitDeadLetterRetry(h.kv, id, attemptId, runId);
        admitted = true;
      },
    };
    let result: TurnResult | undefined;
    let failure: unknown;
    let outcome: RetryOutcome = { status: "failed", reason: "The run did not start." };
    try {
      result = await h.runBotTurn(entry.conversationId, entry.prompt, { triggerSource: `deadletter:${entry.id}`, admission });
    } catch (e) {
      failure = e;
    }
    try {
      if (!admitted) {
        // Never reached a run (the bot was busy, or the entry was discarded meanwhile): given back untouched if still ours.
        await releaseDeadLetterRetry(h.kv, id, attemptId);
      } else {
        const run = result?.run;
        const unknown = result?.botOutcomeUnknown === true || (failure as { botAmbiguous?: boolean } | undefined)?.botAmbiguous === true;
        const reason = failure ? errMessage(failure) : run?.status === "stopped" ? "The retry was stopped before it finished." : run?.error ?? `The run ended as ${run?.status ?? "failed"}.`;
        const runInfo = run ? { lastRunId: run.id } : {};
        outcome = unknown ? { status: "unknown", reason } : !failure && run?.status === "done" ? { status: "delivered" } : { status: "failed", reason };
        await settleRetryingDeadLetter(h.kv, id, unknown
          ? { attempts: entry.attempts + 1, ...runInfo, outcomeUnknown: { at: Date.now(), ...(run ? { runId: run.id } : {}), error: reason.slice(0, 2000) } }
          : !failure && run?.status === "done"
            ? { status: "resolved", attempts: entry.attempts + 1, ...runInfo }
            : { status: "pending", attempts: entry.attempts + 1, error: reason.slice(0, 2000), failedAt: Date.now(), ...runInfo }, attemptId);
      }
    } finally {
      await this.loadDeadLetters(this.deadLetterScope);
      h.announce();
    }
    if (failure) throw failure;
    return outcome;
  }

  async discardDeadLetter(id: string): Promise<void> {
    await discardDeadLetter(this.h.kv, id);
    await this.loadDeadLetters(this.deadLetterScope);
  }

  async inspectDeadLetterRetry(id: string, conversationId: string, reviewed: DeadLetterEvidence): Promise<Run | undefined> {
    const { kv } = this.h;
    const entry = await getDeadLetter(kv, id, { repairDeleted: false });
    if (!entry || entry.legacy || entry.conversationId !== conversationId || !sameDeadLetterEvidence(entry, reviewed)) {
      throw new Error("This retry changed. Refresh and review the new attempt.");
    }
    const runId = entry.retryAttempt?.runId;
    if (!runId || (entry.outcomeUnknown?.runId && entry.outcomeUnknown.runId !== runId)) return;
    // The normal run loader can reconcile orphaned children; reviewing evidence is read-only.
    const run = await kv.get<Run>(K.run(runId));
    const fresh = await getDeadLetter(kv, id, { repairDeleted: false });
    if (!fresh || fresh.legacy || fresh.conversationId !== conversationId || !sameDeadLetterEvidence(fresh, reviewed)) {
      throw new Error("This retry changed. Refresh and review the new attempt.");
    }
    if (run?.id === runId && run.conversationId === conversationId && run.triggerSource === `deadletter:${id}`) return run;
  }

  /**
   * Recover a dead letter stuck `retrying` (`reconcileDeadLetterRetry`): one whose retry never reached a run goes back to
   * waiting; one whose run's outcome is unknown needs the person's `decision`. Resolves what happened, for the view to say.
   */
  async reconcileDeadLetter(id: string, decision?: "resolved" | "pending" | "discarded", reviewed?: DeadLetterEvidence): Promise<"released" | "unknown" | "decided"> {
    if (decision && !reviewed) throw new Error("Review the exact retry before deciding its outcome.");
    const r = await reconcileDeadLetterRetry(this.h.kv, id, Date.now(), { decision, reviewed });
    await this.loadDeadLetters(this.deadLetterScope);
    if (r.status === "changed") throw new Error("This retry changed. Review the new attempt before deciding.");
    if (r.status === "held") throw new Error("That retry may still be starting, or its run still holds the bot. Wait, or recover the bot first.");
    if (r.status === "not_found") throw new Error("That failed run is no longer kept.");
    if (r.status === "not_retrying") throw new Error("That failed run is not being retried.");
    return r.status;
  }

  // ---------------------------------------------------------------- Save as recipe

  /**
   * Save a finished run as a recipe in Recipes (`recipes.save.v1`): its message, the apps it used and its mode. Saving the
   * same run again updates that recipe. Only when Recipes is not installed is it kept in the Agent's own list.
   */
  async saveRecipe(run: Run): Promise<SavedRecipe> {
    const { h } = this;
    const title = (run.title || run.prompt.slice(0, 60)).replace(/\s+/g, " ").trim().slice(0, 80) || "Saved task";
    const used = [...new Set(run.steps.filter((s) => s.kind === "tool" && s.status === "ok" && s.action && !s.virtual).map((s) => s.action!))];
    const usedApps = used.map((id) => h.state.actions.find((a) => a.id === id)?.appId).filter((a): a is string => !!a && a !== "dev.mini.agent");
    const recipe = { id: recipeIdFor(run.id, title), title, description: "Saved from Agent task", category: "mine", prompt: run.prompt.slice(0, 8000), apps: [...new Set(usedApps)], mode: run.mode, steps: [] };
    try {
      const res = await h.mini.invoke("recipes.save.v1", { recipe });
      if (res.status === "ok") {
        const out = ((res.output ?? {}) as { recipe?: { id?: unknown; title?: unknown; prompt?: unknown; mode?: unknown } }).recipe;
        if (out?.id !== recipe.id || out.prompt !== recipe.prompt || out.mode !== recipe.mode) return { where: "unconfirmed", title };
        return { where: "recipes", title: typeof out.title === "string" ? out.title : title, recipeId: recipe.id };
      }
      if (res.status === "pending") return { where: "pending", title };
      if (res.error?.code !== "not_found") throw Object.assign(new Error(res.error?.message || "Recipes did not save it."), { code: res.error?.code });
    } catch (e) {
      if ((e as { code?: string })?.code !== "not_found") throw e;
    }
    // Recipes is not installed: the Agent keeps it in its own list.
    const local: Recipe = { id: `rcp_${Date.now().toString(36)}`, title: titleFrom(run.prompt), prompt: run.prompt, actions: used, fromRun: run.id, createdAt: Date.now(), mode: run.mode, model: run.model };
    await h.store.saveRecipe(local);
    return { where: "local", title: local.title, recipeId: local.id };
  }
}
