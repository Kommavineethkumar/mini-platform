import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import { copyText } from "./clipboard";
import { openTerminalIn, showInFiles, type Neighbours } from "./handOff";
import { basename, dirname } from "./paths";

const copy = (text: string, done: string, what: string) => void copyText(text).then((ok) => {
  if (ok) mini.ui.toast(done); else mini.ui.toastError(`Could not copy the ${what}. Your browser did not allow it.`);
});

/** Where to go with a file or folder: Files, and a terminal in its folder. Only the apps that are installed and on. */
export function GoRows({ path, folder, to, run }: { path: string; folder?: boolean; to: Neighbours; run: (fn: () => void) => () => void }) {
  return <>
    {to.files && <MenuItem icon="folder" onClick={run(() => void showInFiles(path))}>Show in Files</MenuItem>}
    {to.terminal && <MenuItem icon="term" onClick={run(() => void openTerminalIn(folder ? path : dirname(path)))}>Open a terminal here</MenuItem>}
  </>;
}

export function CopyPathRow({ path, folder, run }: { path: string; folder?: boolean; run: (fn: () => void) => () => void }) {
  return <MenuItem icon="copy" onClick={run(() => copy(path, `Copied the ${folder ? "folder" : "file"}'s path`, "path"))}>Copy path</MenuItem>;
}

/** The rows about the open file in the More menu. The rarer things to copy, and `rare`, wait behind one row, so the menu stays short. */
export function PathRows({ path, withLine, to, run, rare }: { path: string; /** "src/a.ts:12", asked at the press; left out where no line is shown. */ withLine?: () => string | undefined; to: Neighbours; run: (fn: () => void) => () => void; rare?: ComponentChildren }) {
  const [all, setAll] = useState(!withLine);
  const list = useRef<HTMLDivElement>(null);
  const unfold = () => {
    setAll(true);
    // The row that was pressed is gone: go on from the first one it opened.
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus());
  };
  return <>
    <CopyPathRow path={path} run={run} />
    {all ? <div ref={list} style={{ display: "contents" }}>
      {withLine && <MenuItem icon="copy" onClick={run(() => { const text = withLine(); if (text) copy(text, `Copied ${text}`, "path"); })}>Copy path with line</MenuItem>}
      <MenuItem icon="copy" onClick={run(() => copy(basename(path), "Copied the file's name", "name"))}>Copy file name</MenuItem>
      {rare}
    </div> : <MenuItem icon="more" onClick={unfold}>{rare ? "More…" : "Copy line or name…"}</MenuItem>}
    <GoRows path={path} to={to} run={run} />
  </>;
}
