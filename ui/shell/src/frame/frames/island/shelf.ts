// The island's shelf, its pure part: whether it is showing. Nothing here touches the DOM (IslandFrame.tsx wires the events).
//
// The shelf shows when the pearl button opened it, or while a mouse rests on the pearl (and then on the shelf). After a press that
// closes it, or a pill chosen in it, it stays shut until the pointer leaves the island, as in the mock, so a pointer still resting
// on the pearl does not open it again at once.

/** How long a mouse rests on the pearl before the shelf opens, ms (the mock's `.12s`). */
export const HOVER_DELAY = 120;

export interface Shelf {
  /** Opened by a press on the pearl button. */
  open: boolean;
  /** Opened by a mouse resting on the pearl or on the shelf. */
  hover: boolean;
  /** Pressed or picked shut: resting does not open it until the pointer has left the island. */
  shut: boolean;
}

export type ShelfEvent =
  /** The pearl button was pressed. */
  | { type: "toggle" }
  /** A mouse rested on the pearl for HOVER_DELAY. */
  | { type: "rest" }
  /** The pointer left the island; `keep` is true while focus is inside the shelf or a menu opened from it is showing. */
  | { type: "leave"; keep: boolean }
  /** Escape was pressed while showing; `handled` is true when something nearer took it first (a menu opened from the shelf). */
  | { type: "escape"; handled: boolean }
  /** A press landed outside the island. */
  | { type: "stage" }
  /** Focus left the island; `inside` is whether it went to the island or something opened from it. */
  | { type: "focusout"; inside: boolean }
  /** A pill in the shelf was chosen. */
  | { type: "pick" };

export const SHELF_CLOSED: Shelf = { open: false, hover: false, shut: false };

export const shelfShown = (s: Shelf): boolean => s.open || s.hover;

/** The shelf's next state. */
export function reduceShelf(s: Shelf, e: ShelfEvent): Shelf {
  switch (e.type) {
    case "toggle": return shelfShown(s) ? { open: false, hover: false, shut: true } : { open: true, hover: false, shut: false };
    case "rest": return s.shut || s.hover ? s : { ...s, hover: true };
    case "leave": return e.keep ? { ...s, shut: false } : { ...s, hover: false, shut: false };
    case "escape": return e.handled || !shelfShown(s) ? s : SHELF_CLOSED;
    case "focusout": return e.inside ? s : SHELF_CLOSED;
    case "stage": return SHELF_CLOSED;
    case "pick": return { open: false, hover: false, shut: true };
  }
}
