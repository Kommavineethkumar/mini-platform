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
    ["Everything else for a row", ["Shift+F10"], "menu right click actions copy move"],
  ]],
  ["Anywhere in Files", [
    ["New file", ["Mod+N"], "create add"],
    ["Filter and search", ["/", "Mod+P"], "find"],
    ["Open checkpoints", ["Mod+Shift+Z"], "kept versions history rewind"],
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

export function KeysDialog({ start, onClose }: { start?: boolean; onClose: () => void }) {
  const groups: KeyListGroup[] = (start ? [...GROUPS.slice(0, 2), START, ...GROUPS.slice(2)] : GROUPS).map(([name, rows]) => [name, rows.map(([does, keys, words]) => ({ does, keys: keys.map((k) => formatShortcut(k)), ...(words ? { words } : {}) }))]);
  return <Dialog title="Keyboard shortcuts" width={480} onClose={onClose}><KeyList groups={groups} /></Dialog>;
}
