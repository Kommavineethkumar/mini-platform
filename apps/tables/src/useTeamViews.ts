// The views over several apps that the team keeps together (appsModel.ts): the list, making one, changing what is in it, and taking one
// off. No record of any app is in this room.
import type { CollabScope } from "@mini/sdk";
import { useMemo } from "preact/hooks";
import { type AppsView, badView, type ListedView, viewIdOf, viewKey, VIEWS_ROOM } from "./appsModel";
import { mayTakeOff } from "./teamTables";
import { placeName, useTeamRoom } from "./useTeamRoom";

export interface TeamViews {
  place: string;
  me: { id: string; name: string };
  /** Null until the Portal, or what this device kept, has answered. The newest first. */
  views: readonly ListedView[] | null;
  mayWrite: boolean;
  unreachable: boolean;
  offline: boolean;
  mayTakeOff: (v: AppsView) => boolean;
  make: (v: ListedView) => Promise<void>;
  /** Another name, or other records in it, for everyone. */
  change: (v: ListedView, to: Partial<Pick<AppsView, "name" | "from">>) => Promise<void>;
  /** Takes it off for everyone. What comes back puts it there again. */
  takeOff: (v: ListedView) => Promise<() => Promise<void>>;
}
const notReached = () => Object.assign(new Error("not reached"), { code: "collab_offline" });

/** Undefined in a personal workspace. */
export function useTeamViews(team: CollabScope | undefined): TeamViews | undefined {
  const { room, rs, unopened } = useTeamRoom<AppsView>(VIEWS_ROOM, team?.key, badView);
  const known = !!room && rs.status !== "loading";
  const views = useMemo(() => (known ? rs.entries.map((e): ListedView => ({ id: viewIdOf(e.id), ...e.value })).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)) : null), [known, rs.entries]);
  if (!team?.self) return undefined;
  const { self, role } = team;
  const make = async ({ id, ...value }: ListedView): Promise<void> => { if (!room) throw notReached(); await room.update(viewKey(id), value); };
  return {
    place: placeName(team), me: { id: self.id, name: self.name.trim() || "Someone" }, views, unreachable: unopened, offline: known && rs.status === "offline",
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
    mayTakeOff: (v) => mayTakeOff({ by: v.by }, self.id, role),
    make,
    async change({ id }, to) {
      if (!room) throw notReached();
      const now = room.get(viewKey(id))?.value;
      if (!now) throw new Error("gone");
      // With what it was before: a view somebody takes off meanwhile does not come back by a new name.
      await room.update(viewKey(id), { ...now, ...to }, { base: now });
    },
    async takeOff(v) {
      // Now or not at all, as with a table (useTeamTables.ts).
      if (room?.status !== "live") throw notReached();
      await room.remove(viewKey(v.id));
      return () => make(v);
    },
  };
}
