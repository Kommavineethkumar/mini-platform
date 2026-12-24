// The results people pinned to the shared pages of a team, over one room of the app's own. Not in the pages' room: that one has room for
// about 2,000 snippets, and an older Moldable that removes a page there would leave its pins behind for good. A person writes only their
// own pins, only on a press, and one for each snippet.
import type { CollabRoom, CollabStatus, MiniCollab } from "@mini/sdk";
import { MINE_MOST, pinKey, PIN_MOST, pinProblem, pinsOf, type Pin, type PinEntry } from "./core/pins";
import { cleanLine } from "./core/teamPages";

export const PINS_ROOM = "pinned-results";

const REFUSED = "A change to your pinned results did not reach the team: it was refused once you were back online.";

/** Why the team did not take a change, for the screen. */
function said(e: unknown): Error {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  if (code === "collab_forbidden") return new Error("Your access is view only, so you cannot pin results.");
  if (code === "collab_too_large") return new Error("There is no more room for pinned results here. Remove one that nobody needs.");
  return new Error("Nothing was changed for the team. Check your connection, then try again.");
}

/** The pinned results of the team this app is open in. Rejects when the room cannot be opened. */
export async function openTeamPins(collab: Pick<MiniCollab, "room">): Promise<TeamPins> {
  return new TeamPins(await collab.room<PinEntry, never>(PINS_ROOM, { scope: "team", presenceMs: 0, validate: pinProblem, maxEntryBytes: PIN_MOST, notifySetConfirmation: true }));
}

export class TeamPins {
  pins: Pin[] = [];
  /** A pin or a removal made while away that the team refused later. */
  problem = "";
  private listeners = new Set<() => void>();
  private offs: (() => void)[];

  constructor(private room: CollabRoom<PinEntry, never>) {
    this.offs = [
      ...(["change", "status", "access", "replaced", "unsent"] as const).map((t) => room.subscribe(t, () => this.read())),
      room.subscribe("refused", () => { this.problem = REFUSED; this.tell(); }),
    ];
    this.read();
  }

  get status(): CollabStatus { return this.room.status; }
  get canWrite(): boolean { return !this.room.readOnly && this.room.status !== "closed" && this.room.status !== "access-removed"; }
  of(page: string, part: string): Pin[] { return this.pins.filter((p) => p.page === page && p.part === part); }

  onChange(f: () => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  dismiss(): void { this.problem = ""; this.tell(); }

  /**
   * Pins a result, in the place of the one this person had there. `gone`: tells a pin whose snippet is not there any more; this
   * person's own are cleared away with it, since nobody can see them. Rejects with words for the screen.
   */
  async pin(page: string, part: string, entry: Omit<PinEntry, "by">, gone: (p: Pin) => boolean = () => false): Promise<void> {
    const { self } = this.room.scope;
    if (!self || !this.canWrite) throw said({ collabCode: "collab_forbidden" });
    const id = pinKey(self.id, page, part), old = this.pins.filter((p) => p.mine && p.key !== id && gone(p));
    if (this.pins.filter((p) => p.mine && p.key !== id).length - old.length >= MINE_MOST) throw new Error(`You have ${MINE_MOST} pinned results, the most one person can. Remove one first.`);
    try {
      await this.room.batch([...old.map((p) => ({ op: "del" as const, id: p.key })), { op: "set", id, value: { ...entry, by: cleanLine(self.name, 60).trim() } }]);
    } catch (e) { throw said(e); }
  }

  /** Takes one of this person's own away. */
  async remove(pin: Pin): Promise<void> {
    if (!pin.mine) return;
    try { await this.room.remove(pin.key); } catch (e) { throw said(e); }
  }

  close(): void { for (const off of this.offs) off(); this.listeners.clear(); this.room.close(); }

  private read(): void {
    const unsent = this.room.unsent();
    if (unsent.length) {
      this.problem = REFUSED;
      void this.room.discardUnsent(unsent);
    }
    this.pins = this.room.status === "access-removed" ? [] : pinsOf(this.room.entries(), this.room.scope.self?.id);
    this.tell();
  }
  private tell(): void { for (const f of [...this.listeners]) f(); }
}
