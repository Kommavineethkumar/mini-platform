// "Keyboard shortcuts" in the note's More menu: the keys Notes has of its own, as this computer writes them, with those that write
// and move things in a note first: nothing else on screen tells of them. What a key does is said where it is heard
// (insert/ListKeys.tsx, App.tsx, format/FormatBar.tsx).
import { Dialog, formatShortcut } from "@mini/kit";
import { KeyList, type KeyListGroup } from "@mini/kit/src/keyList";
import { ALOUD_KEY } from "../aloud/key";
import { CALM_KEY } from "../calm/key";
import { PRESENT_KEY } from "../present/key";
import { useLabSwitch } from "../labSwitch";
import { BACK_KEY } from "./useLinkTrail";
import { DELETE_KEY } from "./useRowMenu";

type Row = readonly [does: string, keys: readonly string[], words?: string, lab?: "find" | "format" | "print" | "cards"];
const LABS = { find: "Find and replace in a note", format: "Format the words you choose", print: "Print a note", cards: "See your notes as cards" } as const;
const GROUPS: readonly (readonly [string, readonly Row[]])[] = [
  ["In a note", [
    ["Tick a to-do, or make one of the line", ["Mod+Enter"], "checkbox done check checklist task"],
    ["Link to another note", ["[["], "wiki reference title"],
    ["Go back to the note a link was in", [BACK_KEY()], "return previous history left"],
    ["Move a line, a list item or a heading’s whole part up", ["Alt+Shift+ArrowUp"], "reorder arrange section above"],
    ["Move it down", ["Alt+Shift+ArrowDown"], "reorder arrange section line list item below"],
    ["Set a list item in, or back out", ["Tab", "Shift+Tab"], "indent outdent level nested"],
    ["Go on without the list", ["Shift+Enter"], "new line break"],
    ["Leave the text", ["Escape", "Tab"], "exit focus next button"],
    ["Undo, and redo", ["Mod+Z", "Mod+Shift+Z"], "take back"],
    ["Write with only the text on screen", [CALM_KEY], "writing mode focus typewriter goal calm distraction"],
    ["Present the note as slides", [PRESENT_KEY], "slideshow deck presentation talk"],
    ["Read the note aloud, then pause or go on", [ALOUD_KEY], "speak voice listen text to speech read out loud"],
    ["Bold", ["Mod+B"], "strong", "format"],
    ["Italic", ["Mod+I"], "emphasis", "format"],
    ["Strikethrough", ["Mod+Shift+X"], "cross out", "format"],
    ["Link", ["Mod+U"], "web address", "format"],
    ["Find in this note", ["Mod+F"], "search replace", "find"],
    ["Print or save as PDF", ["Mod+P"], "paper", "print"],
  ]],
  ["Your notes", [
    ["New note", ["Mod+N"], "add create"],
    ["Search notes", ["/", "Mod+F"], "find look for"],
    ["Open the first match, from the search", ["Enter"], "result found"],
    ["Go through the list", ["ArrowUp", "ArrowDown"], "next previous note"],
    ["Go from the list into the open note", ["ArrowRight"], "write text editor focus"],
    ["Move a card on the board to the group beside it", ["Alt+Shift+ArrowLeft", "Alt+Shift+ArrowRight"], "tag column kanban", "cards"],
    ["Move the note of a row to Trash", [DELETE_KEY], "delete remove"],
    ["Pin, copy or delete from a row", ["Shift+F10"], "menu right click actions"],
    ["Change between Write and Preview", ["Mod+E"], "read look markdown"],
    ["Save now", ["Mod+S"], "keep"],
  ]],
];

export function KeysDialog({ onClose }: { onClose: () => void }) {
  const on = { find: useLabSwitch("labsFindInNote"), format: useLabSwitch("labsFormat"), print: useLabSwitch("labsPrint"), cards: useLabSwitch("labsCards") };
  const groups: KeyListGroup[] = GROUPS.map(([name, rows]) => [name, rows.map(([does, keys, words, lab]) => ({
    does, keys: keys.map((k) => formatShortcut(k)), words, ...(lab && !on[lab] ? { off: LABS[lab] } : {}),
  }))]);
  return <Dialog title="Keyboard shortcuts" width={480} onClose={onClose}><KeyList groups={groups} /></Dialog>;
}
