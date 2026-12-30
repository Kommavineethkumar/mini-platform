// Labs · The night crew: the board on this device, and the one place a night starts and stops. A night starts only from
// `run()`, which only the person's press of "Run the night" calls; the only timer here is the heartbeat that says a running
// night's view is still alive (and a look at the board while another window runs one), and it starts nothing. Stop aborts every colleague's run at once (one signal).
import {
  BEAT_MS, BOARD_KEY, addCard, clampBudget, clearDone, nightRunning, readBoard, reassign, removeCard, requeue, runNight, setOnDuty,
  settleInterrupted, stopNight, type CrewBase, type CrewCard, type CrewBoard, type CrewId,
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

type Change = (b: CrewBoard) => unknown;

const ELSEWHERE = "The night is running in another Agent window.";
const UNREAD = "The board could not be read";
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
  /** Changes made here that are not on the stored board yet, in order. */
  private unsaved: Change[] = [];
  /** While another window runs the night: when this one looks again. */
  private look?: ReturnType<typeof setTimeout>;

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

  private notSaved(e: unknown) { this.error = `The board could not be saved on this device: ${e instanceof Error ? e.message : String(e)}`; this.changed(); }

  /** The running night's board, whole: this view's is the truth while it runs. Writes are kept in order. */
  private save(): Promise<void> {
    const snapshot = structuredClone(this.board);
    this.saving = this.saving.then(async () => {
      try { await this.host.platform.store.set(BOARD_KEY, snapshot); }
      catch (e) { this.notSaved(e); }
    });
    return this.saving;
  }

  /** Write what `make` makes of the stored board, unless it returns undefined; read again when another window wrote meanwhile. */
  private async swap(make: (raw: unknown) => CrewBoard | undefined): Promise<void> {
    const { store } = this.host.platform;
    for (let i = 0; i < 8; i++) {
      const raw = await store.get<unknown>(BOARD_KEY), next = make(raw);
      if (!next) return;
      if (!store.compareExchange) return void (await store.set(BOARD_KEY, next));
      if (await store.compareExchange(BOARD_KEY, raw, next)) return;
    }
    throw new Error("another window kept changing it");
  }

  /**
   * Make the changes of this window on the board as it is stored now, never this window's copy over another's. One that could
   * not be written waits for the next; none is made under a night another window started.
   */
  private saveChanges(): void {
    this.saving = this.saving.then(async () => {
      const mine = this.unsaved.slice();
      if (!mine.length || this.running) return;
      let board: CrewBoard | undefined;
      try {
        await this.swap((raw) => {
          board = settleInterrupted(readBoard(raw), this.now());
          if (nightRunning(board)) return undefined;
          for (const fn of mine) fn(board);
          return board;
        });
      } catch (e) { return this.notSaved(e); }
      this.unsaved = this.unsaved.slice(mine.length);
      if (!board || this.disposed || this.running) return;
      if (nightRunning(board)) { this.error = ELSEWHERE; this.unsaved = []; }
      if (!this.unsaved.length) this.show(board);
      this.changed();
    });
  }

  private show(board: CrewBoard) {
    this.board = board;
    this.elsewhere = nightRunning(board);
    clearTimeout(this.look);
    if (this.elsewhere && !this.disposed) this.look = setTimeout(() => void this.load(), BEAT_MS);
  }

  settled(): Promise<void> { return this.saving; }

  /** Read the board. One that cannot be read is never taken for an empty one: what is on screen stays, and it says why. */
  async load(): Promise<boolean> {
    let raw: unknown;
    // A change still being written lands first: this read must not bring back the board from before it.
    await this.saving;
    if (this.disposed) return false;
    try { raw = await this.host.platform.store.get<unknown>(BOARD_KEY); }
    catch (e) {
      this.error = `${UNREAD}: ${e instanceof Error ? e.message : String(e)}`;
      if (this.elsewhere && !this.disposed) this.show(this.board);
      this.changed();
      return false;
    }
    if (this.disposed || this.running) return false; // a night started here while this read: this view's board is the truth
    const found = JSON.stringify(readBoard(raw)), board = settleInterrupted(readBoard(raw), this.now());
    this.show(board);
    this.loaded = true;
    if (this.error?.startsWith(UNREAD)) this.error = undefined;
    // A night that was cut short is settled where it is kept too, unless its own window is back and wrote meanwhile.
    if (JSON.stringify(board) !== found) await this.swap((now) => (JSON.stringify(readBoard(now)) === found ? board : undefined)).catch((e) => this.notSaved(e));
    this.changed();
    return true;
  }

  /** Change the board (not while another window runs the night) and save it. Returns why not, or undefined. */
  private edit(fn: Change): string | undefined {
    if (this.off) return OFF;
    if (!this.loaded) return this.error ?? UNREAD;
    if (this.elsewhere) return ELSEWHERE;
    const r = fn(this.board);
    if (typeof r === "string") return r;
    this.error = undefined;
    if (this.running) void this.save();
    else { this.unsaved.push(fn); this.saveChanges(); }
    this.changed();
    return undefined;
  }

  add(text: string, member?: CrewId): string | undefined {
    let card: CrewCard | undefined; // the same card wherever it is added, so a later press on it finds it
    return this.edit((b) => {
      const why = addCard(b, text, this.now(), member);
      if (why) return why;
      card = structuredClone(card ?? b.cards[b.cards.length - 1]);
      b.cards[b.cards.length - 1] = card;
      return undefined;
    });
  }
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
    let read = false;
    try { read = await this.load(); } finally { this.starting = false; }
    // The view may have closed or the lab may have gone off while the board was read; one not read is not run.
    if (this.disposed || !read) return;
    if (this.off) { this.error = OFF; this.changed(); return; }
    if (this.elsewhere) { this.error = ELSEWHERE; this.changed(); return; }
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
    clearTimeout(this.look);
    this.listeners.clear();
  }
}
