// Labs · The night crew: the board on this device, and the one place a night starts and stops. A night starts only from
// `run()`, which only the person's press of "Run the night" calls; the only timer here is the heartbeat that says a running
// night's view is still alive, and it starts nothing. Stop aborts every colleague's run at once (one signal).
import {
  BEAT_MS, BOARD_KEY, addCard, clampBudget, clearDone, nightRunning, readBoard, reassign, removeCard, requeue, runNight, setOnDuty,
  settleInterrupted, stopNight, type CrewBase, type CrewBoard, type CrewId,
} from "../core/nightcrew";
import type { TurnInput, TurnResult } from "../core/loop";
import type { ActionInfo, AgentPlatform } from "../core/types";

export interface NightCrewHost {
  /** The Agent view's platform: the store the board is kept in, and the base every crew run is narrowed from. */
  platform: AgentPlatform;
  /** The person's own options for a new run, read when the night starts. */
  base: () => CrewBase;
  /** The person's tool catalog, loaded when the night starts. */
  catalog: () => Promise<readonly ActionInfo[]>;
  runTurn: () => Promise<(p: AgentPlatform, input: TurnInput) => Promise<TurnResult>>;
  now?: () => number;
  /** Whether the lab is on right now (the Agent's live settings). Left out, it is on: the caller has checked. */
  on?: () => boolean;
  /** Tell the desk when the Agent's settings change; returns how to stop telling. */
  watch?: (fn: () => void) => () => void;
}

const OFF = "Overnight tasks are off. Turn it on in Settings › Advanced › Labs › Overnight tasks for helpers.";

export class NightCrewDesk {
  board: CrewBoard = readBoard(undefined);
  loaded = false;
  /** This view is running the night. */
  running = false;
  /** A night another window runs (it said it was alive lately): this one only looks. */
  elsewhere = false;
  error?: string;
  private abort?: AbortController;
  private saving: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  private beat?: ReturnType<typeof setInterval>;
  /** Between the press and the night starting (the board is read again first): a second press does nothing. */
  private starting = false;
  private disposed = false;

  constructor(private readonly host: NightCrewHost) {}

  /** The lab is off right now: nothing here runs, edits or saves. */
  get off(): boolean { return this.host.on ? !this.host.on() : false; }

  /**
   * Follow the lab's switch while the view is open: turned off, a running night stops at once (every colleague, one
   * signal) and the view redraws as off. Returns how to stop following.
   */
  follow(): () => void {
    return this.host.watch?.(() => {
      if (this.off) this.stop();
      this.changed();
    }) ?? (() => undefined);
  }

  private now() { return this.host.now?.() ?? Date.now(); }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() { for (const fn of this.listeners) fn(); }

  /** Writes are kept in order; a failed one is said on screen and the next one tries again. */
  private save(): Promise<void> {
    const snapshot = structuredClone(this.board);
    this.saving = this.saving.then(async () => {
      try { await this.host.platform.store.set(BOARD_KEY, snapshot); }
      catch (e) { this.error = `The board could not be saved on this device: ${e instanceof Error ? e.message : String(e)}`; this.changed(); }
    });
    return this.saving;
  }

  settled(): Promise<void> { return this.saving; }

  async load(): Promise<void> {
    let raw: unknown;
    // A change still being written lands first: this read must not bring back the board from before it.
    await this.saving;
    if (this.disposed) return;
    try { raw = await this.host.platform.store.get<unknown>(BOARD_KEY); }
    catch (e) { this.error = `The board could not be read: ${e instanceof Error ? e.message : String(e)}`; }
    if (this.disposed || this.running) return; // a night started here while this read: this view's board is the truth
    const board = settleInterrupted(readBoard(raw), this.now());
    this.board = board;
    this.elsewhere = nightRunning(board);
    this.loaded = true;
    if (raw !== undefined) await this.save();
    this.changed();
  }

  /** Change the board (not while another window runs the night) and save it. Returns why not, or undefined. */
  private edit(fn: (b: CrewBoard) => unknown): string | undefined {
    if (this.off) return OFF;
    if (this.elsewhere) return "The night is running in another Agent window.";
    const r = fn(this.board);
    if (typeof r === "string") return r;
    this.error = undefined;
    void this.save();
    this.changed();
    return undefined;
  }

  add(text: string, member?: CrewId): string | undefined { return this.edit((b) => addCard(b, text, this.now(), member)); }
  remove(id: string): void { this.edit((b) => removeCard(b, id)); }
  assign(id: string, member: CrewId): void { this.edit((b) => reassign(b, id, member)); }
  again(id: string): void { this.edit((b) => requeue(b, id)); }
  clearDone(): void { this.edit((b) => { clearDone(b); }); }
  setBudget(tokens: number): void { if (!this.running) this.edit((b) => { b.budget = clampBudget(tokens); }); }
  setOnDuty(id: CrewId, on: boolean): void { if (!this.running) this.edit((b) => { setOnDuty(b, id, on); }); }

  /** Run the night. Only the person's press calls this. */
  async run(): Promise<void> {
    if (this.disposed || this.running || this.starting || !this.loaded) return;
    if (this.off) { this.error = OFF; this.changed(); return; }
    // Read again first: another window may have started a night since this one looked.
    this.starting = true;
    try { await this.load(); } finally { this.starting = false; }
    // The view may have closed or the lab may have gone off while the board was read.
    if (this.disposed) return;
    if (this.off) { this.error = OFF; this.changed(); return; }
    if (this.elsewhere) { this.error = "The night is already running in another Agent window."; this.changed(); return; }
    this.running = true;
    this.error = undefined;
    const abort = new AbortController();
    this.abort = abort;
    this.changed();
    this.beat = setInterval(() => {
      if (this.board.night && !this.board.night.endedAt) { this.board.night.beatAt = this.now(); void this.save(); }
    }, BEAT_MS);
    try {
      const [runTurn, catalog] = await Promise.all([this.host.runTurn(), this.host.catalog()]);
      await runNight({
        platform: this.host.platform, runTurn, catalog, base: this.host.base(),
        now: () => this.now(), newChatId: () => `conv_${globalThis.crypto.randomUUID()}`,
        signal: abort.signal,
        onChange: (b) => { if (b.night && !b.night.endedAt) b.night.beatAt = this.now(); void this.save(); this.changed(); },
      }, this.board);
    } catch (e) {
      this.error = `The night stopped: ${e instanceof Error ? e.message : String(e)}`;
      stopNight(this.board, this.now());
    } finally {
      clearInterval(this.beat);
      this.beat = undefined;
      this.running = false;
      this.abort = undefined;
      await this.save();
      this.changed();
    }
  }

  /** End every colleague at once. */
  stop(): void {
    if (!this.abort) return;
    this.abort.abort();
    stopNight(this.board, this.now());
    void this.save();
    this.changed();
  }

  /** The view is going: a running night is stopped (it never goes on without a view to stop it). */
  dispose(): void {
    this.disposed = true;
    this.stop();
    clearInterval(this.beat);
    this.listeners.clear();
  }
}
