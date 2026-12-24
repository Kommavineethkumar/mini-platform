import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import type { Action } from "@mini/kit/src/actions/model";
import { copyText } from "./clipboard";
import { openTerminalIn, showInFiles, type Neighbours } from "./handOff";
import { basename, dirname } from "./paths";

const copy = (text: string, done: string, what: string) => void copyText(text).then((ok) => {
  if (ok) mini.ui.toast(done); else mini.ui.toastError(`Could not copy the ${what}. Your browser did not allow it.`);
});
const copyPath = (path: string, folder?: boolean) => copy(path, `Copied the ${folder ? "folder" : "file"}'s path`, "path");

/** Where to go with a file or folder: Files, and a terminal in its folder. Only the apps that are installed and on. */
export function GoRows({ path, folder, to, run }: { path: string; folder?: boolean; to: Neighbours; run: (fn: () => void) => () => void }) {
  return <>
    {to.files && <MenuItem icon="folder" onClick={run(() => void showInFiles(path))}>Show in Files</MenuItem>}
    {to.terminal && <MenuItem icon="term" onClick={run(() => void openTerminalIn(folder ? path : dirname(path)))}>Open a terminal here</MenuItem>}
  </>;
}

export function CopyPathRow({ path, folder, run }: { path: string; folder?: boolean; run: (fn: () => void) => () => void }) {
  return <MenuItem icon="copy" onClick={run(() => copyPath(path, folder))}>Copy path</MenuItem>;
}

/** The same about the file in front, for the Editor's list of actions. `why`: there is no file of the folder in front. */
export function pathActions(path: string, why: string | false, { withLine, to }: { /** "src/a.ts:12", asked at the press; left out where no line is shown. */ withLine?: () => string | undefined; to: Neighbours }): Action[] {
  const row = (id: string, name: string, words: string, icon: string, run: () => void): Action => ({ id: `file.${id}`, group: "file", menu: true, name, words, icon, why, run });
  return [
    row("copyPath", "Copy path", "clipboard location", "copy", () => copyPath(path)),
    ...(withLine ? [row("copyLine", "Copy path with line", "clipboard reference link", "copy", () => { const text = withLine(); if (text) copy(text, `Copied ${text}`, "path"); })] : []),
    { ...row("copyName", "Copy file name", "clipboard", "copy", () => copy(basename(path), "Copied the file's name", "name")), menu: false }, // in More the path is enough
    ...(to.files ? [row("files", "Show in Files", "reveal finder explorer folder", "folder", () => void showInFiles(path))] : []),
    ...(to.terminal ? [row("terminal", "Open a terminal here", "shell console command line", "term", () => void openTerminalIn(dirname(path)))] : []),
  ];
}
