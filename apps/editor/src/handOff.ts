// From a file in the Editor to the other apps about the same file: Files shows it in its folder, Terminal opens in that folder.
// Both go as Mini's intents (CONTRACT § 3.8), so the Editor names no app when it sends; the shell says itself when nobody takes one.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { SelectionSource } from "./ask";
import { WORKSPACE } from "./paths";

export const FILES_APP = "dev.mini.files";
export const TERMINAL_APP = "dev.mini.terminal";
export const NOTES_APP = "dev.mini.notes";
export const CANVAS_APP = "dev.mini.canvas";
const APPS_PATH = "/api/v1/apps?context=current";
/** How long the list of installed apps is taken as read: a menu opened twice does not ask twice. */
const FRESH_MS = 30_000;

/** A path in the workspace folder as an intent carries it. The folder itself is "${workspace}/". */
export const sentPath = (rel: string): string => `${WORKSPACE}/${rel}`;

type Send = (request: { intent: string; data: Record<string, unknown> }) => Promise<unknown>;
/** Send one. A refusal was already said by the shell; only a lost answer is said here. */
async function send(intent: string, data: Record<string, unknown>, lost: string, how: Send): Promise<void> {
  try { await how({ intent, data }); } catch { mini.ui.toastError(lost); }
}
const viaShell: Send = (request) => mini.intents.send(request);
export const showInFiles = (path: string, how: Send = viaShell) => send("show.file", { path: sentPath(path) }, "Could not show the file in Files. Try again.", how);
/** A terminal in `dir`. It opens at its prompt, with `command` typed there when one comes along, and runs nothing. */
export const openTerminalIn = (dir: string, how: Send = viaShell, command?: string) => send("open.terminal", { cwd: sentPath(dir), ...(command ? { command } : {}) }, "Could not open a terminal here. Try again.", how);
/** One of a block's commands at a prompt in `dir`; `steps` keeps the next ones in the same terminal (CONTRACT § 3.8). False when it was not taken, which was said. */
export async function putCommandIn(dir: string, command: string, steps?: string): Promise<boolean> {
  try { return (await mini.intents.send({ intent: "open.terminal", data: { cwd: sentPath(dir), command, ...(steps ? { steps } : {}) } })).ok; }
  catch { mini.ui.toastError("Could not put the command in Terminal. Try again."); return false; }
}
/** `command` at a prompt in Terminal, never run. `folder`: absolute, where it ran before; else the workspace folder. */
export const putAtPrompt = (command: string, folder?: string, how: Send = viaShell) => send("open.terminal", { cwd: folder || sentPath(""), command }, "Could not put the command in Terminal. Try again.", how);

/**
 * "src/a.ts:12", or "src/a.ts:12-18" for a selection: what Quick open, compilers and other editors read. A selection that ends
 * at the very start of a line does not count that line.
 */
export function pathWithLine(path: string, state: SelectionSource): string {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from), last = state.doc.lineAt(to);
  const end = last.from === to && last.number > first.number ? last.number - 1 : last.number;
  return `${path}:${first.number}${end > first.number ? `-${end}` : ""}`;
}

/** Whether app `id` can be opened, by the host's list. A list that could not be read is no reason to hide the way there. */
export function canOpen(apps: unknown, id: string): boolean {
  if (!Array.isArray(apps)) return true;
  const app = apps.find((a) => (a as { id?: unknown } | null)?.id === id) as { enabled?: unknown } | undefined;
  return !!app && app.enabled !== false;
}

export interface Neighbours { files: boolean; terminal: boolean; notes?: boolean; canvas?: boolean }

/** Which of these apps are there to go to, asked when a menu that offers them opens (`look`), not before. */
export function useNeighbours(): Neighbours & { look(): void } {
  const [apps, setApps] = useState<unknown>(null);
  const asked = useRef<{ at: number; workspace?: string }>();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const look = useCallback(() => {
    const workspace = mini.context?.workspace, last = asked.current;
    if (!mini.request || (last?.workspace === workspace && Date.now() - (last?.at ?? 0) < FRESH_MS)) return;
    const mine = { at: Date.now(), workspace };
    asked.current = mine;
    mini.request<unknown>("GET", APPS_PATH).catch(() => null).then((list) => { if (live.current && asked.current === mine) setApps(list); });
  }, []);
  return { files: canOpen(apps, FILES_APP), terminal: canOpen(apps, TERMINAL_APP), notes: canOpen(apps, NOTES_APP), canvas: canOpen(apps, CANVAS_APP), look };
}
