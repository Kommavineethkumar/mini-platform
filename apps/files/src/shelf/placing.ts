// Putting a file that was just shared into its group. The share dialogs make one of these from what was picked in them.
import { cleanGroup, type Place } from "./groups";
import type { Groups } from "./useGroups";

/** `put` answers once the file is in the group. `name` is the group's, to say when it did not work. */
export interface Placing { put: (file: string) => Promise<void>; name: string }

/** Nothing for "No group". */
export function placingOf(groups: Groups, place: Place): Placing | undefined {
  if ("none" in place) return undefined;
  const name = "name" in place ? cleanGroup(place.name) : groups.groups.find((g) => g.id === place.group)?.name ?? "";
  return { put: (file) => groups.put(file, place), name };
}
