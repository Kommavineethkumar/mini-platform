// The tables the team workspace or project in front keeps together: the list, sharing a copy of one, taking one off and bringing it
// back. What is in a table is in a room of its own, which only its page opens (useTeamRows.ts). A table that is taken off leaves the
// list and keeps its rows there, so that it can come back for as long as the list of deleted ones has it.
import { type Past, PAST_LIMITS, type PastValue, pastProblem, usePast } from "@mini/past";
import type { CollabScope } from "@mini/sdk";
import { useMemo } from "preact/hooks";
import { badRow, badTable, idOf, LIST_ROOM, type Listed, mayTakeOff, nameFor, pastOf, type Ready, roomOf, rowKey, tableKey, TAKEN_ROOM, type TeamRow, type TeamTable } from "./teamTables";
import { inRoom, placeName, roomWords, useTeamRoom } from "./useTeamRoom";

export interface TeamTables {
  /** The workspace's or project's name. */
  place: string;
  me: { id: string; name: string };
  /** Null until the Portal, or what this device kept, has answered. The newest first. */
  tables: readonly Listed[] | null;
  mayWrite: boolean;
  unreachable: boolean;
  mayTakeOff: (t: TeamTable) => boolean;
  share: (ready: Ready) => Promise<void>;
  /** Gives it another name for everyone. */
  rename: (t: Listed, name: string) => Promise<void>;
  /** Takes it off for everyone. What comes back puts it there again, as it was. */
  takeOff: (t: Listed) => Promise<() => Promise<void>>;
  /** The ones that were taken off and can come back; null where nothing is kept. Deleting one for good takes its rows with it. */
  taken: Past<TeamTable> | null;
  /** Puts one that was taken off back on the list, where it still is not. It rejects with words for the person. */
  bringBack: (key: string, t: TeamTable) => Promise<void>;
}

const putRows = (id: string, rows: { id: string; row: TeamRow }[]) => inRoom<TeamRow, void>(roomOf(id), badRow, (room) => room.batch(rows.map((r) => ({ op: "set" as const, id: rowKey(r.id), value: r.row }))));
const clear = (name: string) => inRoom<unknown, void>(name, () => null, async (room) => {
  const all = room.entries();
  if (all.length) await room.batch(all.map((e) => ({ op: "del" as const, id: e.id })));
});
/** Its rows, and what was removed from it. */
const clearTable = async (id: string): Promise<void> => { await clear(roomOf(id)); await clear(pastOf(id)).catch(() => { /* the rows are off, and that is what was asked */ }); };
/** The rows of a table that nobody can bring back any more go too. Looked at before another one is kept: that lets go of the oldest. */
const clearOld = (listed: (key: string) => boolean) => inRoom<PastValue<TeamTable>, void>(TAKEN_ROOM, pastProblem(badTable), async (room) => {
  const over = Date.now() - PAST_LIMITS.keepMs;
  for (const e of room.entries()) if (e.value.at < over && !listed(e.value.of)) { await clearTable(idOf(e.value.of)); await room.remove(e.id); }
}).catch(() => { /* the next one that is taken off looks again */ });

/** Undefined in a personal workspace. */
export function useTeamTables(team: CollabScope | undefined): TeamTables | undefined {
  const { room, rs, unopened } = useTeamRoom<TeamTable>(LIST_ROOM, team?.key, badTable);
  const known = !!room && rs.status !== "loading";
  const tables = useMemo(() => (known ? rs.entries.map((e): Listed => ({ id: idOf(e.id), ...e.value })).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)) : null), [known, rs.entries]);
  const kept = usePast<TeamTable>(room ?? null, { valid: badTable, same: () => false, name: TAKEN_ROOM });
  const there = (key: string): boolean => !!room?.get(key);
  const taken = useMemo(() => kept && Object.create(kept, { forget: { value: async (key: string) => {
    // Somebody may have brought it back a moment ago: then it is their table, with its rows.
    if (!there(key)) await clearTable(idOf(key));
    await kept.forget(key);
  } } }) as Past<TeamTable>, [kept, room]);
  if (!team?.self) return undefined;
  const { self, role } = team;
  const list = async (table: Listed): Promise<void> => {
    if (!room) throw Object.assign(new Error("not reached"), { code: "collab_offline" });
    const { id, ...value } = table;
    await room.update(tableKey(id), value);
  };
  return {
    place: placeName(team), me: { id: self.id, name: self.name.trim() || "Someone" }, tables, unreachable: unopened,
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
    mayTakeOff: (t) => mayTakeOff(t, self.id, role),
    // The rows first: a table that is listed is all there.
    async share({ id, table, rows }) {
      try { await putRows(id, rows); await list({ id, ...table }); } catch (e) { await clear(roomOf(id)).catch(() => { /* nobody sees rows without a name */ }); throw e; }
    },
    async rename({ id }, words) {
      if (!room) throw Object.assign(new Error("not reached"), { code: "collab_offline" });
      const now = room.get(tableKey(id))?.value, name = nameFor(words);
      if (!now) throw new Error("gone");
      // With what it was before: a table somebody takes off meanwhile does not come back by its name.
      if (name && name !== now.name) await room.update(tableKey(id), { ...now, name }, { base: now });
    },
    async takeOff(t) {
      // Now or not at all: a removal that waited here would take it off later, after the person was told that it was not.
      if (room?.status !== "live") throw Object.assign(new Error("not reached"), { code: "collab_offline" });
      const { id, ...value } = t, key = tableKey(id);
      if (kept) { await clearOld(there); await kept.keep(key, value); }
      try { await room.remove(key); } catch (e) { await kept?.back(key); throw e; }
      return async () => { await list(t); await kept?.back(key); };
    },
    taken,
    async bringBack(key, value) {
      if (there(key)) return;
      try { await list({ id: idOf(key), ...value }); } catch (e) { throw new Error(`${roomWords(e)} The table was not brought back.`); }
    },
  };
}
