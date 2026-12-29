// What the app kit (kit.ts) does in a small window and with larger text (docs/design/builder-room.md). Last in the kit of every
// app made since styles, so an app made before this gets it too, and before the app's own styles, so an app can still say otherwise.
//
// The breakpoints are for the usual text size: with larger text they come sooner by as much (textRoom.ts), so "480px" is a window
// that holds as little as one of 480 px does. Nothing here touches a window wider than that at the usual size, but for the first rule.
// Pure: no DOM, no Preact.

/** A window about a phone's width, or a side pane. */
const SMALL = "@media (max-width:480px)";

export const ROOM_CSS: readonly string[] = [
  // A long word in a heading breaks before it runs out of the window.
  ":where(h1,h2,h3){overflow-wrap:break-word}",
  `${SMALL}{${[
    // A row keeps about ten letters for its name. What stands behind it goes under it when both do not fit.
    ".item:where(:has(>.grow,>.two-line)){flex-wrap:wrap;justify-content:flex-end;row-gap:6px}",
    ".item>:where(.grow,.two-line){flex-basis:9em}",
    // The same for a line of a ready-made app (ready/look.txt), and of what was made from one.
    ".row:has(>.open){flex-wrap:wrap;justify-content:flex-end;row-gap:2px}",
    ".row>.open{flex-basis:9em}",
    // So does the head of a page: its name is not broken up to keep the buttons beside it.
    ".toolbar>.grow:has(>:is(h1,h2)){flex-basis:max(160px,9em)}",
    ":where(.item)>:where(.button:not(.grow),.tag){flex-shrink:0}",
    // A button says all it does, on two lines when it has to.
    ".button{max-width:100%;padding-block:4px;white-space:normal;overflow-wrap:break-word}",
    ".tag{max-width:100%;overflow-wrap:anywhere}",
    // Centred with `left:50%` it had only half of the window to be wide in.
    ".toast{width:max-content}",
    ".dialog{padding:18px}",
    ".menu-list{max-width:calc(100vw - 24px)}",
    ".empty{padding-inline:4px}",
    ".data-table :is(th,td){padding-inline:8px}",
  ].join("")}}`,
];
