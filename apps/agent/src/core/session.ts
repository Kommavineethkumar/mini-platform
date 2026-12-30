// A chat's session: its follow-up queue, steering, pause and resume. Kept apart from the turn engine (`loop.ts`) so
// opening the app to read a chat does not load the engine: the engine is imported the first time a turn runs.
import { Control, remoteSteerKey, steerOf, type RemoteSteer, type RunSlots, type Steer } from "./control";
import type { ContextReview } from "./context-review";
import type { LiveBoardOptions } from "./liveboard/types";
import type { Setup } from "./setups";
import type { ReviewedEdit } from "./reviewed-edit";
import { stricterMode } from "./guard";
import { roleFromBot } from "./roles";
import { AgentStore } from "./store";
import { matchesAllowedAction, parseModelKey } from "./tools";
import type { ActionInfo, AgentPlatform, ContextAttachment, Conversation, InteractionMode, QueuedMessage, RunContext, RunOptions } from "./types";
import { spelledAs } from "./workspaceId";

type LoopModule = typeof import("./engine-entry");
type ResumeModule = typeof import("./resume-entry");
let loopMod: LoopModule | undefined;
let resumeMod: ResumeModule | undefined;

/** The turn engine, loaded on first use and kept. Callers that already hold it skip the await. */
export function loadEngine(): Promise<LoopModule> {
  return loopMod ? Promise.resolve(loopMod) : import("./engine-entry").then((m) => (loopMod = m));
}
/** Called by `loop.ts` / `resume.ts` as they load: once the engine is in memory (a run started, or a caller imported it
 *  statically), sessions use it without another await, so turn ordering matches a static import. */
export function provideEngine(m: LoopModule): void {
  loopMod ??= m;
}
export function provideResume(m: ResumeModule): void {
  resumeMod ??= m;
}
function loadResume(): Promise<ResumeModule> {
  return resumeMod ? Promise.resolve(resumeMod) : import("./resume-entry").then((m) => (resumeMod = m));
}

export function errMessage(e: unknown): string {
  if (!e) return "Something went wrong. Try again.";
  if (typeof e === "string") return e;
  const o = e as { message?: string; error?: { message?: string } };
  return o.error?.message ?? o.message ?? String(e);
}

/** The context a chat's calls run in: its project's when it is scoped to one, a bot's view context, else the caller's scope. */
export function chatScope(conv: Pick<Conversation, "bot" | "projectId" | "projectWorkspace"> | undefined, opts: RunOptions): RunContext | undefined {
  if (conv?.projectId) return { workspace: spelledAs(conv.projectWorkspace, opts.context?.workspace) ?? opts.context?.workspace, project: conv.projectId };
  if (conv?.bot) return { workspace: opts.context?.workspace, project: opts.context?.project };
  return opts.scope;
}

/** Keep only known actions permitted by both independently supplied allowlists. */
export function intersectActions(actions: ActionInfo[], a: string[] | undefined, b: string[] | undefined): string[] | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return actions.filter((action) => matchesAllowedAction(action, a) && matchesAllowedAction(action, b)).map((action) => action.id);
}


export interface Queued {
  id: string;
  text: string;
  attachments?: ContextAttachment[];
  /** A journaled bot message only: the run that admitted it, written under the bot's claim before that run starts
   *  (`admitJournal`). Once set it never goes back: its outcome is that run's, so nothing may cancel or send it again. */
  admitted?: string;
  /** A journaled bot message only: it is being moved into the shared unsent list (a restore) by operation `transfer`,
   *  written under the bot's claim. No run admits it and no view cancels or clears it while it is marked: only that
   *  operation (or its recovery, `Controller.recoverTransfers`) takes it out, or takes the mark off again. */
  transfer?: string;
  /** How it was sent: waiting its turn, or meant to steer a run that had not started yet. */
  how?: FollowUp;
  /** The mode captured when the message was sent, if provided by the session. */
  interactionMode?: InteractionMode;
  /** The setup the chat was on when the message was sent, for a chat that did not exist yet. */
  setup?: Setup;
  /** The project folder the person gave the new chat this message starts. */
  projectFolder?: string;
  /** Explicitly addressed modes always start a separate turn. */
  explicitInteractionMode?: boolean;
  /** A bot that answers this message (with its instructions and limits) instead of the chat's own agent. */
  targetBotId?: string;
  /** The context the person reviewed for this message (Prompt 35): its run reads only that, or does not start. */
  contextReview?: ContextReview;
  /** Exact provider/model for one reviewed goal continuation. Never use a fallback. */
  reviewedGoalRoute?: { provider?: string; model: string; readOnly?: boolean };
  /** Model key explicitly chosen for a separate queued human message. */
  reviewedModelRoute?: string;
  /** Live board (labs): what the person chose for this message's run (draw it, which board, the task it continues from).
   *  It replaces the session's own `liveBoard` for the run this message starts; a message that steers a run carries none. */
  liveBoard?: LiveBoardOptions;
  /** The person typed this message in the composer and sent it unchanged (`RunOptions.typed`). Never set on a steering message handed back as a queued one. */
  typed?: boolean;
  /** The message is the person's own ask (`RunOptions.asked`). */
  asked?: boolean;
  queuedAt?: number;
}

/** Per-message options for `AgentSession.send`. */
export interface SendOptions {
  /** A stable id for the message (e.g. the durable outbox entry it was saved as). */
  id?: string;
  /** Mode captured before an asynchronous send was journaled, without forcing a separate turn. */
  snapshotInteractionMode?: InteractionMode;
  /** The setup a new chat was on when its message was sent (core/setups.ts): moving to another chat before it starts changes nothing. */
  setup?: Setup;
  /** The project folder the person gave the new chat this message starts (core/project-folder.ts). */
  projectFolder?: string;
  interactionMode?: InteractionMode;
  targetBotId?: string;
  /** The context the person reviewed before launching (Prompt 35). A reviewed message always starts a run of its own. */
  contextReview?: ContextReview;
  /** Exact provider/model for one reviewed goal continuation. Never use a fallback. */
  reviewedGoalRoute?: { provider?: string; model: string; readOnly?: boolean };
  /** Model key explicitly chosen for a separate queued human message. */
  reviewedModelRoute?: string;
  /** Live board (labs): the person's board choices for the run this message starts (`Queued.liveBoard`). */
  liveBoard?: LiveBoardOptions;
  /** Asked right before the message joins a run (`Admit`). */
  admit?: Admit;
  /** The person typed this message in the composer and sent it unchanged: its run may count toward a skill offer. */
  typed?: boolean;
  /** The message is the person's own ask (`RunOptions.asked`). */
  asked?: boolean;
}

export interface SessionState {
  conversationId?: string;
  /** A turn is going or waiting for a slot. */
  running: boolean;
  runId?: string;
  queue: Queued[];
  /** The turn waits for a free slot (the limit on runs at once, H3). */
  waiting?: boolean;
  /** The person asked to pause; the run stops at its next step. */
  pauseRequested?: boolean;
  /** The message the current turn answers (for the Tasks view while it waits for a slot). */
  text?: string;
  error?: string;
  /** Messages sent to steer the current run, by id, until they are known to be saved with the chat (the run ended well):
   *  being admitted (`Admit`), or handed to the run. Their sender keeps its durable copy of each meanwhile. */
  steered?: string[];
  /** Steering messages a run took and then failed without confirming it saved them: they may or may not be in the chat.
   *  Also the turn's own message when the chat was saved with it but its run could not be (`TurnInput.onSaved`). */
  uncertain?: string[];
}

/**
 * Asked right before a message joins a run (its turn came, or it steers a run going): false means it must not go, and it
 * is dropped (its sender, who supplied this, already dealt with it). The sender's receiver-side fence: whatever happened
 * between sending and now (a suspended page, a stale view, any clock), the message goes only if this still holds.
 */
export type Admit = () => Promise<boolean>;

export type FollowUp = "queue" | "steer";

/** A changed message sent again: one turn that never joins the queue (`startReviewedEdit`). */
interface EditedTurn { message: Queued; edit: ReviewedEdit; options: RunOptions; finish: (saved: boolean) => void }

/**
 * One conversation's driver. `send` starts a run, or, if one is running, queues the message (sent in order after the
 * current turn) or steers the run with it (the reply stops at once and the run goes on with the new message). `stop`
 * ends the current run and holds the queue. With `slots`, a turn waits its turn when too many runs are going.
 */
export class AgentSession {
  private controller: AbortController | undefined;
  private ctl: Control | undefined;
  private state: SessionState;
  private drainP: Promise<void> | undefined;
  /** The turns under `drainP` are done, though it has not settled yet: a message that comes now is one they will not see. */
  private over = false;
  /** Such a message came: the queue goes on as soon as `drainP` has settled. */
  private again = false;
  private seq = 0;
  private halt = false;
  private failed = false;
  /** Admission checks of queued messages, by id (`Admit`). */
  private admits = new Map<string, Admit>();
  /** Steering messages being admitted, and those handed to the current run (`SessionState.steered`). */
  private admitting = new Set<string>();
  private inRun: string[] = [];
  /** Each steering message handed to a run, to its id (a run hands back the ones it never took, `takeSteers`). */
  private steerIds = new WeakMap<Steer, string>();
  /** Counts `stop` calls: an admission answered after a stop it was asked before holds its message, never starts a run. */
  private stops = 0;
  // A retried remote press belongs only to this run. It cannot turn into a new queued prompt.
  private remoteSteersSeen: { runId: string; keys: Set<string> } | undefined;
  private readonly runBoundRemoteSteers = new WeakSet<Steer>();
  private runningInteractionMode: InteractionMode | undefined;

  constructor(
    private p: AgentPlatform,
    private options: (reviewedModelRoute?: string) => RunOptions,
    conversationId?: string,
    private onState: (s: SessionState) => void = () => {},
    private slots?: RunSlots,
    private followUp: () => FollowUp = () => "queue",
    private onFailed: (q: Queued, conversationId: string | undefined) => Promise<void> = async () => {},
    /** A message delivered (its run done and, for a bot, acknowledged), with the id of the run that delivered it. */
    private onDone: (q: Queued, conversationId: string | undefined, runId: string) => Promise<void> = async () => {},
  ) {
    this.state = { conversationId, running: false, queue: [] };
  }

  get snapshot(): SessionState {
    return { ...this.state, queue: [...this.state.queue] };
  }

  private set(patch: Partial<SessionState>) {
    const before = this.state;
    this.state = { ...this.state, ...patch };
    if (!this.state.running || this.state.runId !== before.runId) this.remoteSteersSeen = undefined;
    this.onState(this.snapshot);
    // The composer shows what waits behind the run: tell it whenever that changes (or the chat it belongs to is known).
    const convId = this.state.conversationId;
    if (convId && (before.queue !== this.state.queue || (before.conversationId !== convId && this.state.queue.length))) {
      this.p.emit({ type: "queue", conversationId: convId, items: this.queuedItems() });
    }
  }

  /** The messages waiting behind the current run, oldest first. */
  queuedItems(): QueuedMessage[] {
    return this.state.queue.map((q) => ({
      id: q.id,
      text: q.text,
      how: q.how ?? "queue",
      ...(q.attachments?.length ? { attachments: q.attachments } : {}),
      ...(q.interactionMode ? { interactionMode: q.interactionMode } : {}),
      ...(q.targetBotId ? { targetBotId: q.targetBotId } : {}),
      queuedAt: q.queuedAt ?? 0,
    }));
  }

  /** Switch to another conversation (only while idle). */
  open(conversationId: string | undefined) {
    if (this.state.running) return false;
    this.admits.clear();
    this.set({ conversationId, queue: [] });
    return true;
  }

  /**
   * `how` defaults to the setting; steering needs a run that has started, otherwise the message queues. The fourth
   * argument is the message's id, or options (id, interaction mode, a bot to answer it, `admit`). `admit` is asked
   * right before the message joins a run (`Admit`): a steering message waits for it, and queues instead if the run it
   * was meant for ended meanwhile (already admitted then). A stop made while it waits holds it queued: it never starts a
   * run on its own (`stops`), only the next send or `resume` does.
   */
  send(text: string, attachments?: ContextAttachment[], how: FollowUp = this.followUp(), idOrOptions?: string | SendOptions, admitCheck?: Admit): Queued {
    const o: SendOptions = typeof idOrOptions === "string" ? { id: idOrOptions } : idOrOptions ?? {};
    const admit = admitCheck ?? o.admit;
    const interactionMode = o.interactionMode ?? o.snapshotInteractionMode ?? this.options().interactionMode;
    const q: Queued = {
      id: o.id ?? `q${++this.seq}`,
      text,
      attachments,
      how,
      ...(interactionMode ? { interactionMode } : {}),
      ...(o.setup ? { setup: o.setup } : {}),
      ...(o.projectFolder ? { projectFolder: o.projectFolder } : {}),
      ...(o.interactionMode ? { explicitInteractionMode: true } : {}),
      ...(o.targetBotId ? { targetBotId: o.targetBotId } : {}),
      ...(o.contextReview ? { contextReview: o.contextReview } : {}),
      ...(o.reviewedGoalRoute ? { reviewedGoalRoute: o.reviewedGoalRoute } : {}),
      ...(o.reviewedModelRoute ? { reviewedModelRoute: o.reviewedModelRoute } : {}),
      ...(o.liveBoard ? { liveBoard: o.liveBoard } : {}),
      ...(o.typed ? { typed: true } : {}),
      ...(o.asked ? { asked: true } : {}),
      queuedAt: this.p.now ? this.p.now() : Date.now(),
    };
    // A message for another mode or another bot, or one with board choices, is a turn of its own: it never steers the running one.
    if (how === "steer" && !o.interactionMode && !o.targetBotId && !o.contextReview && !o.reviewedGoalRoute && !o.reviewedModelRoute && !o.liveBoard && interactionMode === this.runningInteractionMode && this.canSteer()) {
      if (admit) this.steerAdmitted(q, admit);
      else this.steer(q);
      return q;
    }
    if (admit) this.admits.set(q.id, admit);
    this.enqueue(q);
    return q;
  }

  private canSteer(): boolean {
    return !!this.ctl && this.state.running && !this.state.waiting && !this.halt;
  }

  acceptsRemoteSteer(runId: string): boolean {
    return this.state.runId === runId && this.canSteer();
  }

  /** Apply only to the exact running turn, never to the next chat turn if it ended while we read the request. */
  steerFromRemote(runId: string, steer: RemoteSteer): boolean {
    const ctl = this.ctl;
    if (!this.acceptsRemoteSteer(runId) || !ctl) return false;
    if (this.remoteSteersSeen?.runId !== runId) this.remoteSteersSeen = { runId, keys: new Set() };
    const key = remoteSteerKey(steer);
    if (this.remoteSteersSeen.keys.has(key)) return false;
    this.remoteSteersSeen.keys.add(key);
    const bound = steerOf(steer);
    this.runBoundRemoteSteers.add(bound);
    ctl.steer(bound);
    return true;
  }

  private steeredIds(): string[] {
    return [...this.admitting, ...this.inRun];
  }

  /** Hand an admitted message to the run going, as a steer it keeps the id of. */
  private steer(q: Queued) {
    const s: Steer = { text: q.text, attachments: q.attachments };
    this.steerIds.set(s, q.id);
    this.inRun.push(q.id);
    this.set({ steered: this.steeredIds() });
    if (!this.ctl) throw new Error("No run to steer.");
    this.ctl.steer(s);
  }

  /** Hand a message to the run going once its sender's admission check allows it; queue it instead if the run ended meanwhile. */
  private steerAdmitted(q: Queued, admit: Admit) {
    const ctl = this.ctl;
    const stops = this.stops;
    this.admitting.add(q.id);
    this.set({ steered: this.steeredIds() });
    void admit().catch(() => false).then((ok) => {
      this.admitting.delete(q.id);
      if (!ok) this.set({ steered: this.steeredIds() });
      else if (this.stops !== stops) this.enqueue(q, false);
      else if (this.ctl === ctl && this.canSteer()) this.steer(q);
      else this.enqueue(q);
    });
  }

  /** Add to the queue (and, in the same state change, take it out of the steering ones) and start sending, unless `go`
   *  is false (a stop came first: it waits for the next send or `resume`). */
  private enqueue(q: Queued, go = true) {
    this.set({ queue: [...this.state.queue, q], steered: this.steeredIds() });
    if (!go || this.failed) return;
    if (!this.drainP) this.start();
    else if (this.over) this.again = true;
  }

  /** Send what is queued, in order. One at a time: `drainP` is set while it goes. */
  private start(first?: EditedTurn) {
    this.over = false;
    this.drainP = this.drain(first).finally(() => this.settled());
  }

  private settled() {
    this.drainP = undefined;
    const again = this.again;
    this.again = false;
    if (again && !this.failed && this.state.queue.length) this.start();
  }

  remove(id: string) {
    this.removeQueued(id);
  }

  /** Take a waiting message out of the queue. False when it is not there (already sent, or never queued). */
  removeQueued(id: string): boolean {
    this.admits.delete(id);
    if (!this.state.queue.some((q) => q.id === id)) return false;
    this.set({ queue: this.state.queue.filter((q) => q.id !== id) });
    return true;
  }

  /**
   * Edit a waiting message, or switch how it goes: switched to `steer` while a run is going, it joins that run now (after
   * its sender's admission check, if it has one). False when it is not in the queue.
   */
  updateQueued(id: string, patch: { text?: string; how?: FollowUp }): boolean {
    const at = this.state.queue.findIndex((q) => q.id === id);
    if (at < 0) return false;
    const current = this.state.queue[at];
    if (current.reviewedGoalRoute || (current.reviewedModelRoute && patch.how === "steer")) return false;
    const next: Queued = { ...current, ...(typeof patch.text === "string" && patch.text.trim() ? { text: patch.text } : {}), ...(patch.how ? { how: patch.how } : {}) };
    if (next.how === "steer" && !next.explicitInteractionMode && !next.targetBotId && !next.contextReview && next.interactionMode === this.runningInteractionMode && this.canSteer()) {
      const admit = this.admits.get(id);
      this.admits.delete(id);
      this.set({ queue: this.state.queue.filter((q) => q.id !== id) });
      if (admit) this.steerAdmitted(next, admit);
      else this.steer(next);
      return true;
    }
    const queue = [...this.state.queue];
    queue[at] = next;
    this.set({ queue });
    return true;
  }

  /**
   * Reorder the queue: put a waiting message at index `to` (clamped). The queue goes out from the front, so this decides
   * which follow-up runs next. False when the message is not queued or nothing moved.
   */
  moveQueued(id: string, to: number): boolean {
    const at = this.state.queue.findIndex((q) => q.id === id);
    if (at < 0) return false;
    const dest = Math.max(0, Math.min(this.state.queue.length - 1, Math.trunc(to)));
    if (dest === at) return false;
    const queue = [...this.state.queue];
    const [q] = queue.splice(at, 1);
    if (!q) return false;
    queue.splice(dest, 0, q);
    this.set({ queue });
    return true;
  }

  /**
   * Stop the current run. Queued messages stay queued until the next send (or `resume`), unless `returnQueued`: then they
   * leave the queue and are returned (for the composer to put back).
   */
  stop(opts: { returnQueued?: boolean } = {}): QueuedMessage[] {
    this.stops++;
    this.again = false;
    const returned = opts.returnQueued ? this.queuedItems() : [];
    if (opts.returnQueued && this.state.queue.length) {
      for (const q of this.state.queue) this.admits.delete(q.id);
      this.set({ queue: [] });
    }
    if (!this.controller) return returned;
    this.halt = true;
    this.ctl?.resume(); // a paused run must wake up to stop
    this.controller.abort();
    return returned;
  }

  /** Pause at the run's next step; `resumeRun` carries on. */
  pause() {
    if (!this.ctl || !this.state.running) return;
    this.ctl.pause();
    this.set({ pauseRequested: true });
  }

  /** Continue an interrupted run under the same session and slot as a normal turn. */
  resumeInterrupted(runId: string, byItself = false): Promise<void> {
    if (this.state.running || this.drainP) return Promise.reject(new Error("This chat already has a run in progress."));
    this.controller = new AbortController();
    const signal = this.controller.signal;
    const ctl = new Control();
    this.ctl = ctl;
    this.halt = false;
    this.failed = false;
    this.runningInteractionMode = undefined;
    this.set({ running: true, waiting: !!this.slots, runId, error: undefined, uncertain: undefined, pauseRequested: false });
    const work = async () => {
      const release = this.slots ? await this.slots.acquire(runId, signal) : () => {};
      // Stop may arrive after slot grant but before this continuation can claim the interrupted run.
      if (!release || signal.aborted) {
        release?.();
        this.controller = undefined;
        this.ctl = undefined;
        this.halt = false;
        this.set({ running: false, waiting: false, pauseRequested: false });
        return;
      }
      this.set({ waiting: false });
      let saved = false;
      try {
        const result = await (resumeMod ?? await loadResume()).resumeRun(this.p, runId, { options: { control: ctl, ownerView: this.options().ownerView }, signal, byItself, onRun: (run, conv) => {
          this.runningInteractionMode = run.interactionMode ?? "act";
          this.set({ runId: run.id, conversationId: conv.id });
        } });
        saved = result.run.status !== "error";
      } catch (e) {
        this.failed = true;
        this.set({ error: errMessage(e) });
        throw e;
      } finally {
        release();
        const late = ctl.takeSteers().filter((st) => !this.runBoundRemoteSteers.has(st)).map((st): Queued => ({ id: this.steerIds.get(st) ?? `q${++this.seq}`, text: st.text, attachments: st.attachments, how: "queue", interactionMode: this.runningInteractionMode, queuedAt: this.p.now ? this.p.now() : Date.now() }));
        const back = new Set(late.map((q) => q.id));
        const uncertain = saved ? [] : this.inRun.filter((id) => !back.has(id));
        this.inRun = [];
        this.controller = undefined;
        this.ctl = undefined;
        this.set({ running: false, waiting: false, pauseRequested: false, steered: this.steeredIds(), ...(late.length ? { queue: [...late, ...this.state.queue] } : {}), ...(uncertain.length ? { uncertain } : {}) });
      }
      if (!this.halt && this.state.queue.length) await this.drain();
      this.halt = false;
      this.over = true;
    };
    this.over = false;
    this.drainP = work().finally(() => this.settled());
    return this.drainP;
  }

  /** Whether the run in this session can still be moved to another model, and the move (`Control.useModel`). */
  get running() { return !!this.ctl && this.state.running; }
  useModel(m: { provider?: string; model: string }) { this.ctl?.useModel(m); }

  resumeRun() {
    this.ctl?.resume();
    if (this.state.pauseRequested) this.set({ pauseRequested: false });
  }

  /** Take the run over (H8): it pauses at its next step and the page it works on is the person's until `handBack`. */
  takeOver() {
    if (!this.ctl || !this.state.running) return;
    this.ctl.takeOver();
    this.set({ pauseRequested: true });
  }

  /** Give the run back: it carries on from where it paused. */
  handBack() {
    this.ctl?.handBack();
    if (this.state.pauseRequested) this.set({ pauseRequested: false });
  }

  /** Permit a new send after a failure only if no older messages would be replayed. */
  clearFailure() { if (!this.state.queue.length) this.failed = false; }

  /** Send queued messages now (after a stop). */
  resume() {
    this.failed = false;
    if (!this.state.queue.length) return;
    if (!this.drainP) this.start();
    else if (this.over) this.again = true;
  }

  /** Resolves when the current run and all queued messages are done. */
  idle(): Promise<void> {
    return this.drainP ?? Promise.resolve();
  }

  /** The run options for one message: the session's, with the message's own mode and, for a bot, that bot's role. */
  private async optionsFor(q: Queued): Promise<RunOptions> {
    // The setup on screen now can be another new chat's: only the one this message was sent with counts.
    const { setup: _onScreen, ...now } = this.options(q.reviewedModelRoute);
    const base: RunOptions = q.setup ? { ...now, setup: q.setup } : now;
    if (q.projectFolder) base.projectFolder = q.projectFolder;
    let o: RunOptions = q.interactionMode ? { ...base, interactionMode: q.interactionMode } : base;
    if (q.liveBoard) o = { ...o, liveBoard: q.liveBoard };
    // a message to a bot runs under that bot's role and actions, so it is not the person's own work
    if (q.typed && !q.targetBotId) o = { ...o, typed: true };
    if (q.asked && !q.targetBotId) o = { ...o, asked: true };
    if (q.targetBotId) {
      const bot = await new AgentStore(this.p.store).getConversation(q.targetBotId).catch(() => undefined);
      if (!bot?.bot) throw Object.assign(new Error("That bot no longer exists."), { code: "not_found", detail: { conversation: q.targetBotId } });
      const roleSpec = roleFromBot(bot);
      const own = bot.botAllowedActions?.length ? bot.botAllowedActions : undefined;
      const actions = own && o.allowedActions !== undefined ? await this.p.listTools().catch(() => []) : [];
      const allowedActions = intersectActions(actions, o.allowedActions, own);
      const budget = bot.botTokenBudget && bot.botTokenBudget > 0 ? bot.botTokenBudget : undefined;
      o = {
        ...o,
        roleSpec,
        allowedActions,
        mode: stricterMode(o.mode, bot.botMode ?? "read"),
        ...(roleSpec.thinking ? { thinking: roleSpec.thinking } : {}),
        ...(roleSpec.maxSteps ? { maxSteps: Math.min(o.maxSteps || 25, roleSpec.maxSteps) } : {}),
        ...(budget ? { tokenBudget: o.tokenBudget && o.tokenBudget > 0 ? Math.min(o.tokenBudget, budget) : budget } : {}),
        ...(bot.botModel ? parseModelKey(bot.botModel) : {}),
        ...(bot.botFallbackModel ? { fallbackModel: bot.botFallbackModel } : {}),
      };
    }
    return q.reviewedGoalRoute
      ? { ...o, provider: q.reviewedGoalRoute.provider, model: q.reviewedGoalRoute.model,
          fallbackModel: undefined, ...(q.reviewedGoalRoute.readOnly ? { mode: "read" as const } : {}) }
      : q.reviewedModelRoute ? { ...o, ...parseModelKey(q.reviewedModelRoute), fallbackModel: undefined } : o;
  }

  /** A one-shot reviewed edit is never entered into the replayable message queue. */
  startReviewedEdit(text: string, attachments: ContextAttachment[], edit: ReviewedEdit, options = this.options()): Promise<boolean> {
    if (this.drainP || this.state.running || this.state.queue.length || this.state.conversationId !== edit.conversationId || !edit.stillHere()) return Promise.resolve(false);
    const message: Queued = { id: `edit_${globalThis.crypto.randomUUID()}`, text, attachments, interactionMode: options.interactionMode };
    this.failed = false;
    return new Promise(resolve => {
      this.start({ message, edit, options, finish: resolve });
    });
  }

  private async drain(first?: EditedTurn) {
    while (first || this.state.queue.length) {
      const editing = first;
      first = undefined;
      const next = editing?.message ?? this.state.queue[0];
      const rest = editing ? this.state.queue : this.state.queue.slice(1);
      this.runningInteractionMode = next.interactionMode;
      this.controller = new AbortController();
      const signal = this.controller.signal;
      this.ctl = undefined;
      this.set({ queue: rest, running: true, runId: undefined, waiting: !!this.slots, pauseRequested: false, text: next.text, error: undefined, uncertain: undefined });
      const release = this.slots ? await this.slots.acquire(next.id, signal) : () => {};
      if (!release) {
        // Stopped while waiting for a slot: it never started, so it is held first in line with the rest of the queue
        // (its sender keeps its durable copy while it is queued) until the next send or `resume`. A bot's journaled
        // message is its journal's to keep (`onFailed`).
        this.controller = undefined;
        this.halt = false;
        if (editing) {
          this.set({ running: false, waiting: false });
          editing.finish(false);
        } else if (next.id.startsWith("out_")) {
          this.admits.delete(next.id);
          await this.onFailed(next, this.state.conversationId);
          this.set({ running: false, waiting: false });
        } else this.set({ running: false, waiting: false, queue: [next, ...this.state.queue] });
        break;
      }
      // Its sender's last word, right before it joins a run: refused, it never goes (and the queue goes on).
      const admit = this.admits.get(next.id);
      this.admits.delete(next.id);
      const admitted = !admit || await admit().catch(() => false);
      if (this.halt || signal.aborted) {
        // Stopped while its sender was asked: nothing starts. An admitted message is held first in line (asked again
        // when its turn comes, which its sender answers the same while it still holds it) until the next send or `resume`.
        release();
        this.controller = undefined;
        this.halt = false;
        if (admitted && admit) this.admits.set(next.id, admit);
        this.set({ running: false, waiting: false, ...(!editing && admitted ? { queue: [next, ...this.state.queue] } : {}) });
        editing?.finish(false);
        break;
      }
      if (!admitted) {
        release();
        this.controller = undefined;
        this.set({ running: false, waiting: false });
        continue;
      }
      const ctl = new Control();
      this.ctl = ctl;
      this.set({ waiting: false });
      let started = false;
      /** The chat was saved with this message (`onSaved`): it is in the chat even if its run is never saved after it. */
      let inChat = false;
      /** The run came back and said it saved what it took (steering messages included). */
      let saved = false;
      /** It is not known whether the chat was saved with this message (`onUncertain`): possibly in it. */
      let maybeInChat = false;
      /** Saved (or possibly saved) in the chat but its run never reported: neither sent nor unsent, only possibly. */
      let partial = false;
      try {
        const result = await (loopMod ?? await loadEngine()).runTurn(this.p, {
          text: next.text,
          attachments: next.attachments,
          ...(next.contextReview ? { contextReview: next.contextReview } : {}),
          conversationId: this.state.conversationId,
          mustExist: !!this.state.conversationId,
          journalId: next.id.startsWith("out_") ? next.id : undefined,
          options: { ...(editing?.options ?? await this.optionsFor(next)), control: ctl },
          ...(editing ? { reviewedEdit: { ...editing.edit, stillHere: () => !signal.aborted && editing.edit.stillHere() } } : {}),
          signal,
          // The chat's identity is known from its first save: a new chat's session is that chat's from here on, so a
          // run save that fails next never leaves its message looking like one of no chat.
          onSaved: (conv) => { inChat = true; editing?.finish(true); if (this.state.conversationId !== conv.id) this.set({ conversationId: conv.id }); },
          // The session is not bound to a chat that may not exist: a chat that did get the record is listed by its
          // repair marker, and the message is kept as possibly sent (`uncertain`) for the person to check.
          onUncertain: () => { maybeInChat = true; },
          onRun: (run, conv) => { started = true; this.set({ runId: run.id, conversationId: conv.id }); },
        });
        saved = result.run.status !== "error";
        if (!editing) {
          if (result.run.status === "done" && result.botAcknowledged !== false) await this.onDone(next, this.state.conversationId, result.run.id);
          // A message the chat was saved with is in the thread whatever its run came to (stopped, limit, error): the thread
          // shows it, with its own way back (Retry, Continue), so no saved copy is made for it. A bot's journaled message is
          // its journal's to settle either way.
          else if ((!inChat && !started) || next.id.startsWith("out_")) await this.onFailed(next, this.state.conversationId);
        }
      } catch (e) {
        // In the chat already (its first save landed), though its run was never saved: never handed back as unsent (that
        // would invite sending it twice). It is reported uncertain, under the chat it is in, for its sender to keep as
        // possibly sent. A bot's journaled message stays its journal's to settle, as before.
        partial = !started && (inChat || maybeInChat) && !next.id.startsWith("out_");
        if (editing && maybeInChat) this.set({ error: "Storage did not confirm the edit. Open the original chat and check before trying again." });
        else if (partial && !inChat) this.set({ error: `${errMessage(e)} It is not known whether the message was saved in the chat, so it was kept as possibly sent: check the chat before sending it again.` });
        else if (partial) this.set({ error: `${errMessage(e)} The message was saved in the chat, but its run could not be recorded, so it may not have been answered.` });
        else if (!editing && (!started || next.id.startsWith("out_"))) {
          try { await this.onFailed(next, this.state.conversationId); }
          catch (saveError) { this.set({ queue: [next, ...this.state.queue], error: `Could not save unsent message: ${errMessage(saveError)}` }); }
        }
        this.set({ error: this.state.error || errMessage(e) });
        this.halt = true;
        // (A message kept as possibly sent leaves nothing to replay: the chat takes new messages unless some are queued.)
        this.failed = !editing && (!partial || this.state.queue.length > 0);
      } finally {
        release();
        editing?.finish(inChat);
      }
      // Steering messages that arrived as the run ended go out as ordinary messages, first in line, under their own ids
      // (already admitted). Those it took are saved with the chat if it ended well; otherwise it is not known.
      const late = ctl.takeSteers().filter((st) => !this.runBoundRemoteSteers.has(st)).map((st): Queued => ({ id: this.steerIds.get(st) ?? `q${++this.seq}`, text: st.text, attachments: st.attachments, how: "queue", interactionMode: next.interactionMode, queuedAt: this.p.now ? this.p.now() : Date.now() }));
      const back = new Set(late.map((q) => q.id));
      const taken = this.inRun.filter((id) => !back.has(id));
      this.inRun = [];
      this.controller = undefined;
      this.ctl = undefined;
      const uncertain = [...(partial ? [next.id] : []), ...(!saved ? taken : [])];
      if (this.halt) this.over = true; // nothing after this turn: a message sent from here on starts the queue again
      this.set({
        running: false, pauseRequested: false, steered: this.steeredIds(),
        ...(late.length ? { queue: [...late, ...this.state.queue] } : {}),
        ...(uncertain.length ? { uncertain } : {}),
      });
      if (this.halt) {
        this.halt = false;
        break;
      }
    }
    this.over = true;
  }
}
