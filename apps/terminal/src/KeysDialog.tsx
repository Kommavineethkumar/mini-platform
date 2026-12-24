// "Keyboard shortcuts" in More: Terminal's own keys as this computer writes them, coding first. The keys are keys.ts's; what a shell
// or a program in it does with other keys is theirs.
import { Dialog } from "@mini/kit";
import { KeyList, type KeyListGroup } from "@mini/kit/src/keyList";
import { mini } from "@mini/sdk";
import { shortcutLabel, type Shortcut } from "./keys";
import type { OsKind, TermSettings } from "./settings";

type Row = readonly [does: string, key: Shortcut, words?: string, lab?: readonly [on: keyof TermSettings, name: string]];
const GROUPS: readonly (readonly [string, readonly Row[]])[] = [
  ["Coding", [
    ["Run the last command again", "runAgain", "rerun repeat retry tests"],
    ["Ask the Agent about the last command, or what you selected", "askAgent", "failure failed error explain fix"],
    ["Run a script of this project", "scripts", "npm tests lint build make start", ["labsScripts", "Run a project's scripts"]],
    ["Commands in this session", "commands", "list ran output copy", ["labsCommandList", "Commands in this session"]],
    ["Say what you want done", "sayIt", "command from words undo commit", ["labsSayIt", "Say what you want done"]],
    ["Command history", "history", "earlier commands search"],
    ["Snippets", "snippets", "saved commands"],
    ["Go to the command before", "prevPrompt", "scroll up previous prompt"],
    ["Go to the next command", "nextPrompt", "scroll down prompt"],
  ]],
  ["Output", [
    ["Find", "find", "search"],
    ["Clear output", "clear", "empty screen"],
    ["Export output", "export", "save file log"],
    ["Show as chat, or as terminal", "chatView", "coding agent claude code"],
  ]],
  ["Tabs and panes", [
    ["New tab", "newTab"], ["Split right", "splitRight", "pane"], ["Split down", "splitDown", "pane"],
    ["Fill the tab with one pane, or show every pane", "fillPane", "zoom maximise"],
    ["Next pane", "nextPane"], ["Previous pane", "prevPane"], ["Next tab", "nextTab"], ["Previous tab", "prevTab"],
    ["Type in every pane at once, or stop", "broadcast", "broadcast input"],
    ["Close this pane", "closePane"], ["Reopen closed tab", "reopenTab"],
    ["Go to the tabs", "leave", "leave the terminal"],
  ]],
];

export const terminalKeys = (os: OsKind, on: (key: keyof TermSettings) => boolean): KeyListGroup[] => GROUPS.map(([name, rows]) => [name, rows.map(([does, key, words, lab]) => ({
  does, keys: [shortcutLabel(key, os)], words, ...(lab && !on(lab[0]) ? { off: lab[1] } : {}),
}))]);

export function KeysDialog({ os, settings, onClose }: { os: OsKind; settings: TermSettings; onClose(): void }) {
  return (
    <Dialog title="Keyboard shortcuts" width={480} onClose={onClose}>
      <KeyList groups={terminalKeys(os, (k) => settings[k] === true)} onLabs={() => { onClose(); mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: "labs-set-coding" } }); }} />
    </Dialog>
  );
}
