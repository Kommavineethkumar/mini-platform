// What a team put in one view that is used together: a room for each such view, so that a busy one never crowds another. Opened only
// while somebody has the view open. A change goes there only on that person's press, one entry for each thing it changes, so two
// people who change different things both keep theirs; of two who change the same thing at once, the second is told.
import type { CollabOp, CollabRoom, CollabStatus, MiniCollab } from "@mini/sdk";
import { sha256Hex } from "@mini/sdk/sha256";
import { MINE_MOST, readEntry, ROWS_MOST, rowsOf, valueProblem, VALUE_MOST, type Changes, type Place, type ValueEntry, type ValueRow } from "./core/together";
import { cleanLine } from "./core/teamPages";

/** Changes one person may make in ten seconds. */
export const FAST_MOST = 40;
const FAST_MS = 10_000;

/** The room of the view with this key. */
export const valueRoom = (viewKey: string): string => `together.${sha256Hex(viewKey).slice(0, 40)}`;

/** Why the team did not take a change, for the screen. */
function said(e: unknown): Error {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  if (code === "collab_forbidden") return new Error("Your access is view only: you can see this, but not change it.");
  if (code === "collab_conflict") return new Error("Someone changed that at the same moment, so yours was not kept. Look again, then press once more.");
  if (code === "collab_too_large") return new Error("There is no more room in this view. Take something away first.");
  return new Error("Nothing was changed for the team. Check your connection, then try again.");
}

/** Opens what the team put in a view. Rejects when the room cannot be opened. */
export async function openTeamValue(collab: Pick<MiniCollab, "room">, viewKey: string): Promise<TeamValue> {
  return new TeamValue(await collab.room<ValueEntry, never>(valueRoom(viewKey), { scope: "team", presenceMs: 0, validate: valueProblem, maxEntryBytes: VALUE_MOST * 2, notifySetConfirmation: true }));
}

export class TeamValue implements Place {
  rows: ValueRow[] = [];
  problem = "";
  private recent: number[] = [];
  private listeners = new Set<() => void>();
  private offs: (() => void)[];

  constructor(private room: CollabRoom<ValueEntry, never>) {
    this.offs = [
      ...(["change", "status", "access", "replaced", "unsent"] as const).map((t) => room.subscribe(t, () => this.read())),
      room.subscribe("refused", (e) => { this.refused(e.writes); this.tell(); }),
    ];
    this.read();
  }

  get me(): string { return this.room.scope.self?.id ?? ""; }
  get status(): CollabStatus { return this.room.status; }
  get canWrite(): boolean { return !!this.me && !this.room.readOnly && this.room.status !== "closed" && this.room.status !== "access-removed"; }
  /** How many things are there, those that are not shown included. */
  get size(): number { return this.ids().length; }

  onChange(f: () => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  dismiss(): void { this.problem = ""; this.tell(); }

  async change(changes: Changes): Promise<void> {
    if (!this.canWrite) throw said({ collabCode: "collab_forbidden" });
    const now = Date.now(), by = cleanLine(this.room.scope.self?.name ?? "", 60).trim();
    const ops: CollabOp<ValueEntry, never>[] = [];
    let more = 0;
    for (const [id, value] of changes) {
      const was = this.room.get(id);
      if (value === null && !was) continue;
      if (value !== null && !was) more++;
      // Made on what is on this device now: a change that somebody made in between is not written over. On top of one's own that
      // is still on its way there is nothing to compare yet.
      const seen = was && !was.pending ? { ifSeq: was.seq } : {};
      ops.push(value === null ? { op: "del", id, ...seen } : { op: "set", id, value: { v: 1, value, by, made: was?.value.made ?? now }, ...seen });
    }
    if (!ops.length) return;
    if (more && (this.rows.length + more > ROWS_MOST || this.rows.filter((r) => r.mine).length + more > MINE_MOST)) throw said({ collabCode: "collab_too_large" });
    this.recent = this.recent.filter((t) => t > now - FAST_MS);
    if (this.recent.length + ops.length > FAST_MOST) throw new Error("That is too many changes at once. Wait a moment, then try again.");
    this.recent.push(...ops.map(() => now));
    try { await this.room.batch(ops); } catch (e) { throw said(e); }
  }

  /** Takes away everything the team put in. Needs a connection: people must not go on with what is said to be gone. */
  async clear(): Promise<void> {
    if (!this.canWrite) throw said({ collabCode: "collab_forbidden" });
    if (this.room.status !== "live") throw new Error("You are offline. Connect first, so that what people put in this view goes for everyone.");
    try { await this.room.batch(this.ids().map((id) => ({ op: "del" as const, id }))); } catch (e) { throw said(e); }
  }

  close(): void { for (const off of this.offs) off(); this.listeners.clear(); this.room.close(); }

  private ids(): string[] { return this.room.entries().filter((e) => readEntry(e.id, e.value)).map((e) => e.id); }
  private refused(writes: readonly { id: string; op: string; value?: unknown }[]): void {
    const last = writes.at(-1);
    if (!last) return;
    // What was typed comes back in the message: there is no other copy of it.
    const words = last.op === "set" && !valueProblem(last.id, last.value) ? firstText((last.value as ValueEntry).value) : "";
    this.problem = `${words ? `“${words}”` : "A change of yours"} did not reach the team: someone changed the same thing first, or it was refused.`;
  }
  private read(): void {
    const unsent = this.room.unsent();
    if (unsent.length) { this.refused(unsent); void this.room.discardUnsent(unsent); }
    this.rows = this.room.status === "access-removed" ? [] : rowsOf(this.room.entries(), this.me);
    this.tell();
  }
  private tell(): void { for (const f of [...this.listeners]) f(); }
}

function firstText(v: unknown): string {
  if (typeof v === "string") return cleanLine(v, 120).trim();
  for (const x of v && typeof v === "object" ? Object.values(v) : []) { const t = firstText(x); if (t) return t; }
  return "";
}
