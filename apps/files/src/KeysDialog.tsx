// "Keyboard shortcuts" in the folder's More menu: the keys Files has of its own, as this computer writes them. What a key does is
// said where it is heard (App.tsx, find/useFindInFile.ts).
import { Dialog, formatShortcut, isApplePlatform } from "@mini/kit";
import { BACK, FORWARD, GO_TO } from "./start/keys";
import { KeyList, type KeyListGroup } from "@mini/kit/src/keyList";

type Row = readonly [does: string, keys: readonly string[], words?: string];
const mac = isApplePlatform();
const GROUPS: readonly (readonly [string, readonly Row[]])[] = [
  ["In the list", [
    ["Go through the files", ["ArrowUp", "ArrowDown"], "next previous move"],
    ["Go to a name: type how it begins", [], "letter jump find"],
    ["Open a file, or go into a folder", ["Enter"], "show"],
    ["Go out to the folder this one is in", ["Backspace", mac ? "Mod+ArrowUp" : "Alt+ArrowUp"], "parent up back leave"],
    ["Rename", ["F2"], "name"],
    ["Move to Trash", [mac ? "Mod+Backspace" : "Delete"], "delete remove"],
    ["Copy, or cut to move", ["Mod+C", "Mod+X"], "duplicate clipboard file move"],
    ["Paste into this folder", ["Mod+V"], "clipboard file move copy add"],
    ["Everything else for a row", ["Shift+F10"], "menu right click actions copy move"],
  ]],
  ["Anywhere in Files", [
    ["New file", ["Mod+N"], "create add"],
    ["Filter and search", ["/", "Mod+P"], "find"],
    ["Open checkpoints", ["Mod+Shift+Z"], "kept versions history rewind"],
  ]],
  ["Two folders side by side", [
    ["Go to the other side", ["ArrowLeft", "ArrowRight"], "switch panes left right"],
    ["Copy to the other side", ["F5", "Mod+Enter"], "send across"],
    ["Move to the other side", ["F6", "Mod+Shift+Enter"], "send across"],
    ["Undo the whole job", ["Mod+Z"], "take back"],
  ]],
  ["In an open file", [
    ["Find in this file", ["Mod+F"], "search"],
    ["Save", ["Mod+S"], "keep"],
  ]],
];

/** While the start page is on in Labs (start/). */
const START: readonly [string, readonly Row[]] = ["From place to place", [
  ["Back", [BACK], "previous folder history mouse button"],
  ["Forward", [FORWARD], "next folder history mouse button"],
  ["Go to folder", [GO_TO], "jump path"],
  ["Start page", ["Alt+Home"], "home overview"],
]];

/** While folder views are on in Labs (views/). */
const VIEWS: readonly [string, readonly Row[]] = ["Views of a folder", [
  ["List", ["Alt+1"], "view rows"],
  ["Icons", ["Alt+2"], "view grid thumbnails tiles"],
  ["Columns", ["Alt+3"], "view miller"],
  ["In columns: into a folder, and back out", ["ArrowRight", "ArrowLeft"], "next previous"],
]];

/** Quick look and details (Labs: look/), and what Space does for picking while that is on. */
const LOOK: readonly Row[] = [["Quick look", ["Space", "Mod+Y"], "preview large see peek"], ["Show or hide details", ["Alt+Enter"], "info size facts properties get info"]];
const PICK: Row = ["Pick a file, or let it go", ["Ctrl+Space"], "select several"];

export function KeysDialog({ onClose, start, views, look, picks }: { onClose: () => void; views?: boolean; start?: boolean; look?: boolean; picks?: boolean }) {
  const all = look ? GROUPS.map(([name, rows], i) => [name, i ? rows : [...rows.slice(0, 3), ...LOOK, ...(picks ? [PICK] : []), ...rows.slice(3)]] as const) : GROUPS;
  const groups: KeyListGroup[] = [...all.slice(0, 2), ...(start ? [START] : []), ...(views ? [VIEWS] : []), ...all.slice(2)].map(([name, rows]) => [name, rows.map(([does, keys, words]) => ({ does, keys: keys.map((k) => formatShortcut(k)), ...(words ? { words } : {}) }))]);
  return <Dialog title="Keyboard shortcuts" width={480} onClose={onClose}><KeyList groups={groups} /></Dialog>;
}
