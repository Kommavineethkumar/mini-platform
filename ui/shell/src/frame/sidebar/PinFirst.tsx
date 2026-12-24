// With nothing pinned there is no strip of pinned tabs to drop one on, so while a tab that can be pinned is dragged a place for it
// shows over the bottom of the sidebar's top part. It lies over what is there: nothing under the pointer moves as the drag starts.
import { Icon } from "@mini/kit";
import { dropOnPinStrip, leave, overPinStrip, PIN_STRIP, pinnableDrag, sbDrop } from "./dnd";

/** Not for the keyboard or a screen reader: a drag is a pointer's, and "Pin tab" is in the row's menu. */
export function PinFirst() {
  if (!pinnableDrag.value) return null;
  return (
    <div class="sb-pinfirst" aria-hidden="true" data-drop={sbDrop.value?.key === PIN_STRIP ? "into" : undefined}
      onDragOver={overPinStrip} onDragLeave={(ev) => leave(PIN_STRIP, ev)} onDrop={dropOnPinStrip}>
      <Icon name="pin" size={13} />Drop here to pin
    </div>
  );
}
