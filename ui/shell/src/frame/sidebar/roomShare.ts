// Share a room (docs/superpowers/specs/2026-11-21-shareable-layouts-design.md): a room is already a saved arrangement, so it
// goes out through the same Share… dialog as a saved layout, to a person, or to a workspace or project the person manages.
// Only the arrangement goes: which apps sit where and how wide. The room's tabs, chats, files and members stay here.
import type { Room } from "../../state/rooms";
import { currentRoomId, roomsState, saveCurrentRoom } from "../../state/roomsStore";
import { bundleFor, manageable, openShare, portalTarget } from "../../state/sharedLayouts";

/** A Portal is connected here, so there is someone to share with. */
export const canShareRoom = (): boolean => !!portalTarget.value;
/** The person manages a workspace or project here. */
export const canMakeTeamRoom = (): boolean => canShareRoom() && manageable.value.length > 0;

/** Open Share… for a room, as it is on screen now when the person is in it. */
export function shareRoom(id: string, mode: "person" | "team" = "person"): boolean {
  if (!portalTarget.peek()) return false;
  if (currentRoomId.peek() === id) saveCurrentRoom();
  const room: Room | undefined = roomsState.peek().rooms.find((r) => r.id === id);
  if (!room) return false;
  // The name on the room is the one the person sees; its layout's own copy may be older. The room is no saved layout, so no
  // `source` goes along: publishing it marks nothing in the layout picker.
  openShare(bundleFor({ ...room.layout, name: room.name }), mode);
  return true;
}
