// Decisions and actions (Library.tsx): the few things the list of sessions needs before that screen's own code is read: whose list it
// is, and where the person was in it when they went to a card, so that coming back finds it as it was left. In this view's memory alone.
import type { GroupBy, Look } from "./outcomes";
import type { SessionInfo } from "./model";
import type { Room } from "./rooms";

/** A list of sessions as one person has it. */
export const libraryPlace = (room: Pick<Room<SessionInfo>, "scope"> | null): string => (room ? `${room.scope.key}\n${room.scope.self?.id ?? ""}` : "");

export interface Spot { place: string; session: string; key: string; scroll: number; look: Look; group: GroupBy; opened: ReadonlySet<string>; groups: number; limit: number }
let spot: Spot | null = null;
export const leaveAt = (s: Spot | null): void => { spot = s; };
/** Whether the person comes back from the very session they went to from here. */
export const spotWaits = (place: string, session: string | undefined): boolean => !!spot && session !== undefined && spot.place === place && spot.session === session;
/** The place they left, once. */
export function takeSpot(place: string, session: string | undefined): Spot | null {
  const s = spotWaits(place, session) ? spot : null;
  spot = null;
  return s;
}
