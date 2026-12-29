// Small things a team keeps beside its shared records (docs/design/builder-app-views.md, "For the team"), one room for each kind:
// `<key>.views` for the saved views of an app made in Builder. An entry says what to show, never a record or a number from one, so
// who may see the records decides what anyone reads through it. The Portal holds such a room to the app's levels like every other
// (crates/mini-portal/src/service/collab_roles.rs): who only looks reads it, who may add makes and changes their own.
//
// Opened when it is first asked for, not with the app. Changes go out now or not at all, so that something nobody else can see is
// never taken for a shared one.
import type { CollabRoom } from "./collab";
import { type BesideValue, teamBeside, type TeamBesideHost } from "./teamBeside";

export interface KeptThing { id: string; value: unknown; /** Who made it. */ by: string; mine: boolean; /** Which version of it this is: given back when it is changed. */ rev: number }
export interface TeamKept {
  /** Oldest first. Waits for the Portal's answer the first time; offline, what this device has. */
  list(): Promise<KeptThing[]>;
  /** `rev`: the version it was changed from; 0 for a new one. Rejects, in words for the person, when it did not hold. */
  save(id: string, value: object, rev?: number): Promise<void>;
  remove(id: string, rev?: number): Promise<void>;
  /** Whether this person may make one, or change this one. */
  may(id?: string): boolean;
  onChange(cb: () => void): () => void;
}
export interface TeamKeptHost extends TeamBesideHost {
  /** What one is called, and how many there may be of what size. */
  what: { one: string; many: string; rows: number; bytes: number };
  /** One change straight to the Portal, never through the queue for offline work. The code of the refusal, or nothing. */
  send(op: { op: "set"; id: string; value: BesideValue; ifSeq: number } | { op: "del"; id: string; ifSeq?: number }): Promise<string | undefined>;
}

export function teamKept(host: TeamKeptHost): TeamKept & { reset(): void } {
  const { one, many, rows, bytes } = host.what, readOnly = `You can use this ${one} but not change it.`;
  const limit = { rows, bytes, full: `There is room for ${rows} shared ${many}. Remove one nobody needs.`, large: `This ${one} holds too much to share.` };
  const { may, is, ready, list, owned, onChange, reset } = teamBeside(host, many, readOnly);
  /** Until the room shows it too: what is asked next is about what is there now. */
  const send = async (r: CollabRoom<BesideValue, unknown>, op: Parameters<TeamKeptHost["send"]>[0]) => {
    const seq = r.get(op.id)?.seq ?? 0, code = await host.send(op);
    if (code) throw new Error(code === "conflict" ? `Someone else changed this ${one} first, so yours was not saved. Look at theirs, then change it again.` : code === "forbidden" || code === "not_yours" ? readOnly : "The change was not saved. Try again.");
    for (let i = 0; i < 40 && is(r) && (op.op === "del" ? !!r.get(op.id) : (r.get(op.id)?.seq ?? 0) <= seq); i++) await new Promise((done) => setTimeout(done, 50));
  };
  return {
    may, onChange, reset,
    list: async () => (await list()).map(({ pending: _pending, ...thing }) => thing),
    async save(id, value, rev = 0) {
      const r = await ready(id);
      await send(r, { op: "set", id, value: owned(r, id, value, limit), ifSeq: rev });
    },
    async remove(id, rev) {
      const r = await ready(id);
      if (!r.get(id)) return;
      await send(r, { op: "del", id, ...(rev ? { ifSeq: rev } : {}) });
    },
  };
}
