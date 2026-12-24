// The results people pinned to the shared pages of a team, and how those pages ran for them, over one room of the app's own. Not in the
// pages' room: that one has room for about 2,000 snippets, and an older Moldable that removes a page there would leave these behind for
// good. A person writes only their own, only on a press: one pin for each snippet, one run for each page. A Moldable from before the runs
// does not take one for a pin: its room leaves out what `pinProblem` refuses, and it writes and removes nothing but its own person's pins.
import type { CollabRoom, CollabStatus, MiniCollab } from "@mini/sdk";
import { MINE_MOST, pinKey, PIN_MOST, pinProblem, pinsOf, type Pin, type PinEntry } from "./core/pins";
import { isRunKey, RUN_MOST, runKey, runProblem, runsOf, type RunEntry, type TeamRun } from "./core/pageRuns";
import { cleanLine, looksAfter } from "./core/teamPages";

export const PINS_ROOM = "pinned-results";

const refused = (keys: readonly string[]): string =>
  `${keys.length && keys.every(isRunKey) ? "How a page ran for you" : "A change to your pinned results"} did not reach the team: it was refused once you were back online.`;

/** What a page or a snippet that is not there any more left here. `part` is absent for how a page ran. */
export interface Place { page: string; part?: string }
type Entry = PinEntry | RunEntry;

/** Why the team did not take a change, for the screen. */
function said(e: unknown, what: "pin results" | "share how a page ran"): Error {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  if (code === "collab_forbidden") return new Error(`Your access is view only, so you cannot ${what}.`);
  if (code === "collab_too_large") return new Error("There is no more room for pinned results here. Remove one that nobody needs.");
  return new Error("Nothing was changed for the team. Check your connection, then try again.");
}

const problemOf = (key: string, value: unknown) => (isRunKey(key) ? runProblem : pinProblem)(key, value);

/** The pinned results of the team this app is open in, and how its pages ran. Rejects when the room cannot be opened. */
export async function openTeamPins(collab: Pick<MiniCollab, "room">): Promise<TeamPins> {
  return new TeamPins(await collab.room<Entry, never>(PINS_ROOM, { scope: "team", presenceMs: 0, validate: problemOf, maxEntryBytes: Math.max(PIN_MOST, RUN_MOST), notifySetConfirmation: true }));
}

export class TeamPins {
  pins: Pin[] = [];
  runs: TeamRun[] = [];
  /** A change made while away that the team refused later. */
  problem = "";
  private listeners = new Set<() => void>();
  private offs: (() => void)[];

  constructor(private room: CollabRoom<Entry, never>) {
    this.offs = [
      ...(["change", "status", "access", "replaced", "unsent"] as const).map((t) => room.subscribe(t, () => this.read())),
      room.subscribe("refused", (e) => { this.problem = refused(e.writes.map((w) => w.id)); this.tell(); }),
    ];
    this.read();
  }

  get status(): CollabStatus { return this.room.status; }
  /** What this person is called here. */
  get me(): string { return cleanLine(this.room.scope.self?.name ?? "", 60).trim() || "A teammate"; }
  get canWrite(): boolean { return !this.room.readOnly && this.room.status !== "closed" && this.room.status !== "access-removed"; }
  /** May remove anyone's: who looks after the team, for when its owner has left. */
  get manages(): boolean { return this.canWrite && looksAfter(this.room.scope.role); }
  of(page: string, part: string): Pin[] { return this.pins.filter((p) => p.page === page && p.part === part); }
  /** How a page ran for people, newest first. */
  ranOf(page: string): TeamRun[] { return this.runs.filter((r) => r.page === page); }

  onChange(f: () => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  dismiss(): void { this.problem = ""; this.tell(); }

  /**
   * Pins a result, in the place of the one this person had there. `gone`: tells a place that is not there any more; what this
   * person has there is cleared away with it, since nobody can see it. Rejects with words for the screen.
   */
  async pin(page: string, part: string, entry: Omit<PinEntry, "by">, gone: (at: Place) => boolean = () => false): Promise<void> {
    const other = this.pins.filter((p) => p.mine && !(p.page === page && p.part === part) && !gone(p));
    if (other.length >= MINE_MOST) throw new Error(`You have ${MINE_MOST} pinned results, the most one person can. Remove one first.`);
    await this.put((me) => pinKey(me, page, part), entry, gone, "pin results");
  }

  /** Tells the team how a page ran for this person, in the place of what they told of it before. Like `pin`. */
  async shareRun(page: string, entry: Omit<RunEntry, "by">, gone: (at: Place) => boolean = () => false): Promise<void> {
    await this.put((me) => runKey(me, page), entry, gone, "share how a page ran");
  }

  private async put(key: (me: string) => string, entry: Omit<PinEntry, "by"> | Omit<RunEntry, "by">, gone: (at: Place) => boolean, what: Parameters<typeof said>[1]): Promise<void> {
    const { self } = this.room.scope;
    if (!self || !this.canWrite) throw said({ collabCode: "collab_forbidden" }, what);
    const id = key(self.id), old = [...this.pins, ...this.runs].filter((x) => x.mine && x.key !== id && gone(x));
    try {
      await this.room.batch([...old.map((x) => ({ op: "del" as const, id: x.key })), { op: "set", id, value: { ...entry, by: cleanLine(self.name, 60).trim() } }]);
    } catch (e) { throw said(e, what); }
  }

  /** Takes one of this person's own away, or anyone's for who looks after the team. */
  async remove(x: Pin | TeamRun): Promise<void> {
    if (!x.mine && !this.manages) return;
    try { await this.room.remove(x.key); } catch (e) { throw said(e, "part" in x ? "pin results" : "share how a page ran"); }
  }

  close(): void { for (const off of this.offs) off(); this.listeners.clear(); this.room.close(); }

  private read(): void {
    const unsent = this.room.unsent();
    if (unsent.length) {
      this.problem = refused(unsent.map((w) => w.id));
      void this.room.discardUnsent(unsent);
    }
    const entries = this.room.status === "access-removed" ? [] : this.room.entries(), me = this.room.scope.self?.id;
    this.pins = pinsOf(entries, me);
    this.runs = runsOf(entries, me);
    this.tell();
  }
  private tell(): void { for (const f of [...this.listeners]) f(); }
}
