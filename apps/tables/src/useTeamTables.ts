// The tables the team workspace or project in front keeps together: the list, sharing a copy of one, and taking one off. What is
// in a table is in a room of its own, which only its page opens (useTeamRows.ts).
import type { CollabScope } from "@mini/sdk";
import { useMemo } from "preact/hooks";
import { badRow, badTable, idOf, LIST_ROOM, type Listed, mayTakeOff, nameFor, pastOf, type Ready, roomOf, rowKey, tableKey, type TeamRow, type TeamTable } from "./teamTables";
import { inRoom, placeName, useTeamRoom } from "./useTeamRoom";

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
  /** Takes it off for everyone. What comes back puts all of it there again, as it was. */
  takeOff: (t: Listed) => Promise<() => Promise<void>>;
}

const putRows = (id: string, rows: { id: string; row: TeamRow }[]) => inRoom<TeamRow, void>(roomOf(id), badRow, (room) => room.batch(rows.map((r) => ({ op: "set" as const, id: rowKey(r.id), value: r.row }))));
const clearRows = (id: string) => inRoom<TeamRow, { id: string; row: TeamRow }[]>(roomOf(id), badRow, async (room) => {
  const rows = room.entries().map((e) => ({ id: idOf(e.id), row: e.value }));
  if (rows.length) await room.batch(rows.map((r) => ({ op: "del" as const, id: rowKey(r.id) })));
  return rows;
});
/** What was removed from it goes with it. Nobody can open it any more, so nobody waits for this. */
const clearPast = (id: string) => inRoom<unknown, void>(pastOf(id), () => null, async (room) => {
  const kept = room.entries();
  if (kept.length) await room.batch(kept.map((e) => ({ op: "del" as const, id: e.id })));
}).catch(() => { /* the rows are off, and that is what was asked */ });

/** Undefined in a personal workspace. */
export function useTeamTables(team: CollabScope | undefined): TeamTables | undefined {
  const { room, rs, unopened } = useTeamRoom<TeamTable>(LIST_ROOM, team?.key, badTable);
  const known = !!room && rs.status !== "loading";
  const tables = useMemo(() => (known ? rs.entries.map((e): Listed => ({ id: idOf(e.id), ...e.value })).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)) : null), [known, rs.entries]);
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
      try { await putRows(id, rows); await list({ id, ...table }); } catch (e) { await clearRows(id).catch(() => { /* nobody sees rows without a name */ }); throw e; }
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
      await room.remove(tableKey(t.id));
      // Off the list it is off. Rows that could not be cleared are still there when it comes back.
      const rows = await clearRows(t.id).catch(() => []);
      void clearPast(t.id);
      return async () => { if (rows.length) await putRows(t.id, rows); await list(t); };
    },
  };
}
