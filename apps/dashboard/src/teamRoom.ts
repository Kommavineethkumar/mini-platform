// What every list a team shares on the Dashboard needs of its room (Team links, notices, dates): it is open only while something holds
// it and the Dashboard is on screen, what was read stays on screen until it is open again, the last known copy is kept on this
// device for the same person in the same team, and a change never lands in a workspace the person has since left. No presence:
// nobody is told who has it open.
import { mini, type CollabRoom, type CollabScope, type CollabUnsentWrite, type MiniCollab } from "@mini/sdk";
import { effect, signal } from "@preact/signals";
import type { RoomEntry } from "./core/teamLinks";
import type { Store } from "./store";

export type Room<T> = CollabRoom<T, never>;
/** What a change came to: nothing to say, or the sentence that says why it was not made. */
export type Said = string | null;
/** The rooms Mini gives this app; none where it is not hosted, or on an older Mini. */
export const collab = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
/** Which room error it was (`CollabError`); a host error of another kind has none. */
export const codeOf = (e: unknown): string => (e as { collabCode?: string } | null)?.collabCode ?? "";

/** A room that would not open is tried again after this long, at the Dashboard's next minute tick (`tryAgain`). */
const AGAIN_MS = 2 * 60_000;
/** The kept copy says when it was last right. While nothing changes that is written this often, and once more when the room closes, unless it was just now. */
const RIGHT_MS = 10 * 60_000, JUST_MS = 60_000;

/** One of these for each Dashboard, made when it is first asked for. */
export function perStore<T>(make: (store: Store) => T): (store: Store) => T {
  const made = new WeakMap<object, T>();
  return (store) => { const t = made.get(store) ?? make(store); made.set(store, t); return t; };
}

export interface RoomOf {
  name: string;
  /** Where the last known copy is, in `storage.kv` (per workspace). */
  lastKey: string;
  validate: (id: string, v: unknown) => string | null;
  /** The sentences for a change that was not made. */
  words: { forbidden: string; shut: string; personal: string; moved: string };
}

export abstract class TeamRoom<T> {
  /** The team's scope, as the shell says it before the room is open. Null: this is not a team's copy. */
  readonly scope = signal<CollabScope | null>(null);
  readonly canWrite = signal(false);
  readonly offline = signal(false);
  readonly failed = signal(false);
  /** The Portal has said what there is since the room was opened. */
  readonly answered = signal(false);
  /** The person may not see it any more. */
  readonly shut = signal(false);
  protected room: Room<T> | null = null;
  /** Changes on their way. */
  protected busy = 0;
  private opening: Promise<Room<T> | null> = Promise.resolve(null);
  private gen = 0;
  private holds = 0;
  private offs: (() => void)[] = [];
  private stop: (() => void) | undefined;
  private kept = "";
  private keptAt = -Infinity;
  private triedAt = -Infinity;
  private swept = new Set<string>();

  constructor(protected store: Store, private of: RoomOf, protected now: () => number = Date.now) {}

  /** Another team's, or nobody's: nothing of the last one stays. */
  protected abstract forget(): void;
  /** Whether there is something on screen already, so a kept copy or an empty offline room does not replace it. */
  protected abstract known(): boolean;
  /** Take what the room (or, before it is open, the kept copy) holds. */
  protected abstract take(entries: readonly RoomEntry[], from: "live" | "offline" | "kept"): void;
  /** Changes the Portal would not take after all: say so once, and give back words the person would have to write again. */
  protected abstract unsent(r: Room<T>, lost: readonly CollabUnsentWrite[]): void;
  /** The team is known and its room is about to open. */
  protected entering(_scope: CollabScope): void {}
  /** A change made offline met somebody else's, which was kept: what is there now, or nothing when it was removed. */
  protected conflict(_id: string, _theirs: RoomEntry | undefined): void {}

  /** Something that shows it is on the page. The room is open while there is one, and the Dashboard is on screen. */
  hold(): () => void {
    if (this.holds++ === 0) {
      const offScope = collab()?.onScope((s) => {
        if (s.key !== this.scope.peek()?.key || this.room?.status === "closed") this.open();
        else if (!this.room) this.access(s);
      });
      const offShown = effect(() => { if (this.store.hiddenSince.value === null) this.open(); else this.close(); });
      this.stop = () => { offScope?.(); offShown(); this.close(); };
    }
    let held = true;
    return () => {
      if (!held) return;
      held = false; this.holds--;
      if (this.holds === 0) { this.stop?.(); this.stop = undefined; }
    };
  }

  /** Until the room is open the shell's word on the role stands, so nothing jumps in later. */
  private access(s: CollabScope): void { this.scope.value = s; this.canWrite.value = s.capabilities.canWrite && !!s.self; }

  private open(): void {
    this.close();
    const gen = this.gen, api = collab();
    let scope: CollabScope | null = null;
    try { const s = api?.scope(); if (s && s.kind !== "personal" && this.store.orgWorkspace()) scope = s; } catch { /* not hosted */ }
    if (scope?.key !== this.scope.peek()?.key) { this.forget(); this.kept = ""; }
    this.failed.value = false; this.offline.value = false; this.shut.value = false;
    if (!api || !scope) { this.scope.value = null; this.canWrite.value = false; this.opening = Promise.resolve(null); return; }
    this.access(scope);
    this.triedAt = this.now();
    this.entering(scope);
    if (!this.known()) void this.recall(scope, gen);
    this.opening = api.room<T, never>(this.of.name, { validate: this.of.validate, presenceMs: 0 }).then((r) => {
      if (gen !== this.gen || r.scope.kind === "personal") { r.close(); return null; }
      const read = () => this.read(r);
      this.offs = [
        r.subscribe("change", read), r.subscribe("status", read), r.subscribe("access", read),
        r.subscribe("refused", ({ writes }) => {
          const [met, lost] = [true, false].map((yes) => writes.filter((w) => /conflict/.test(w.code) === yes));
          for (const w of met) this.conflict(w.id, r.get(w.id));
          if (lost.length) this.unsent(r, lost);
        }),
        r.subscribe("unsent", () => this.letGo(r)),
      ];
      this.room = r;
      read();
      this.letGo(r);
      return r;
    }, () => { if (gen === this.gen) this.failed.value = true; return null; });
  }

  /** What the room kept back is said, and not kept any longer. */
  private letGo(r: Room<T>): void {
    const lost = r.unsent();
    if (!lost.length) return;
    this.unsent(r, lost);
    void r.discardUnsent().catch(() => {});
  }

  private close(): void {
    this.gen++;
    for (const off of this.offs) off();
    this.offs = [];
    this.stillRight(JUST_MS);
    this.room?.close();
    this.room = null;
    this.answered.value = false;
  }

  /** Open it again after a failure; settles once it is open or has failed again. */
  async retry(): Promise<void> { if (this.holds && this.store.hiddenSince.peek() === null) this.open(); await this.opening; }

  /** At a minute tick: a room that would not open is tried once more, now and then. */
  protected tryAgain(): void {
    this.stillRight(RIGHT_MS);
    if (!this.room && this.failed.peek() && this.now() - this.triedAt >= AGAIN_MS) void this.retry();
  }

  protected read(r: Room<T>): void {
    if (r !== this.room || r.status === "closed") return;
    this.scope.value = r.scope;
    this.canWrite.value = !r.readOnly && !!r.scope.self;
    this.offline.value = r.status === "offline";
    this.shut.value = r.status === "access-removed";
    const entries = this.shut.peek() ? [] : r.entries();
    this.take(entries, this.offline.peek() ? "offline" : "live");
    if (r.status === "live") this.answered.value = true; else if (this.shut.peek()) this.answered.value = false;
    if (r.status === "live" || this.shut.peek()) this.remember(r, entries);
  }

  // ---------------------------------------------------------------- the last known copy
  /** Nothing changed, and the kept copy is as good as new: it says so once it is older than this. */
  private stillRight(age: number): void {
    const r = this.room;
    if (r?.status === "live" && this.kept && this.now() - this.keptAt >= age) { this.kept = ""; this.remember(r, r.entries()); }
  }
  private remember(r: Room<T>, entries: readonly RoomEntry[]): void {
    let here = "";
    try { here = collab()?.scope().key ?? ""; } catch { /* not hosted */ }
    if (here !== r.scope.key) return; // storage is the workspace's on screen
    const rows = entries.filter((e) => !e.pending && this.of.validate(e.id, e.value) === null).map(({ id, value, seq, by, at }) => ({ id, value, seq, by, at }));
    const text = JSON.stringify(rows);
    if (text === this.kept) return;
    this.kept = text; this.keptAt = this.now();
    void this.store.kv.set(this.of.lastKey, { v: 1, scope: r.scope.key, me: r.scope.self?.id ?? "", at: this.keptAt, place: this.place(), rows }, this.store.workspace()).catch(() => { this.kept = ""; });
  }
  private async recall(scope: CollabScope, gen: number): Promise<void> {
    const kept = await this.store.kv.get(this.of.lastKey, this.store.workspace()).catch(() => null) as { v?: unknown; scope?: unknown; me?: unknown; rows?: unknown } | null | undefined;
    if (gen !== this.gen || this.known() || !scope.capabilities.canRead) return;
    if (kept?.v !== 1 || kept.scope !== scope.key || kept.me !== (scope.self?.id ?? "") || !Array.isArray(kept.rows)) return;
    this.take(kept.rows.filter((e): e is RoomEntry => !!e && typeof e.id === "string" && typeof e.by === "string" && typeof e.at === "number" && typeof e.seq === "number"), "kept");
  }

  // ---------------------------------------------------------------- changing it
  /** The team or project whose people see it. */
  place(): string { const l = this.scope.value?.label; return l?.project || l?.workspace || "this workspace"; }
  me(): string | undefined { return this.scope.value?.self?.id; }

  protected whyNot(e: unknown): string {
    switch (codeOf(e)) {
      case "collab_forbidden": return this.of.words.forbidden;
      case "collab_offline": return "Mini couldn't keep your change while offline. Try again when you are back online.";
      default: return "Your change was not saved. Try again.";
    }
  }
  /** One change to the room. Null when it was made (or waits to be sent); otherwise why it was not. */
  protected async change(run: (r: Room<T>, self: { id: string; name: string }) => Promise<unknown>): Promise<Said> {
    const key = this.scope.peek()?.key;
    let r = this.room ?? await this.opening;
    // It would not open before: a press is a reason to try once more, not to be told what happened then.
    if (!r && key && this.failed.peek()) { await this.retry(); r = this.room; }
    if (!r) return key ? this.of.words.shut : this.of.words.personal;
    const self = r.scope.self;
    if (!self || r.readOnly) return this.whyNot({ collabCode: "collab_forbidden" });
    this.busy++;
    try { const why = await run(r, self); return typeof why === "string" ? why : null; }
    catch (e) {
      // The room closed under the write: the person is somewhere else now.
      if (key !== this.scope.peek()?.key) { this.store.say(this.of.words.moved, "warn"); return null; }
      return this.whyNot(e);
    } finally { this.busy--; this.read(r); } // the Portal's answer says who and when, and comes with no event of its own
  }

  /**
   * Put an entry back that this person took out, unless a teammate has already. The room is not told a version: while the
   * removal still waits here, only the room knows which one it was made on, and saying "there is none" would be refused.
   */
  protected async putBack(r: Room<T>, id: string, value: T): Promise<void> {
    if (!r.get(id)) await r.update(id, value).catch((x) => { if (codeOf(x) !== "collab_conflict") throw x; });
  }

  /** Say what was done, with an Undo that is never made in a workspace the person has gone to since. `done` is said once it is undone. */
  protected offerUndo(said: string, back: (r: Room<T>, self: { id: string; name: string }) => Promise<unknown>, done: string, moved: string): void {
    const key = this.scope.peek()?.key;
    this.store.say(said, "check", undefined, () => {
      if (key !== this.scope.peek()?.key) { this.store.say(moved, "warn"); return; }
      const release = this.hold(); // what showed it may be gone by now
      void this.change(back).then((why) => { release(); this.store.say(why ?? done, why ? "warn" : "check"); });
    });
  }

  /** Clear entries nothing needs any more, so the room does not grow for ever: quietly, each asked for once, and only as it was read. */
  protected sweep(old: readonly RoomEntry[]): void {
    const r = this.room, due = old.filter((e) => !this.swept.has(`${e.id}:${e.seq}`));
    if (!r || r.readOnly || r.status !== "live" || !due.length) return;
    for (const e of due) this.swept.add(`${e.id}:${e.seq}`);
    this.busy++;
    void r.batch(due.map((e) => ({ op: "del" as const, id: e.id, ifSeq: e.seq }))).catch(() => {}).then(() => { this.busy--; });
  }
}
