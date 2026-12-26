// Browse beside a folder field: the system's own folder dialog (crates/mini-desktop/src/picker.rs `pick_folder`). Picking opens
// nothing by itself: the path goes into the field, and the folder is Mini's to use only once the person saves it.
//
//   shell → desktop   {type:"folder.pick", id}
//   desktop → shell   __MINI_SHELL__.folderPicked({id, path})     path is null when the person cancelled
//
// Only on this computer: another computer's folders are not in this one's dialog, and its shell may not ask for ours (ipc.rs).
import { postDesktop } from "./popWindows";

type Shell = Record<string, unknown> & { folderPicked?: (raw: unknown) => boolean };
const win = () => (typeof window !== "undefined" ? window : undefined) as (Window & { __MINI__?: { desktop?: boolean; pickFolder?: boolean }; ipc?: unknown; __MINI_SHELL__?: Shell }) | undefined;

/** True where the desktop can show a folder dialog for this page: not in a web browser, and not for another computer. */
export const canPickFolder = (): boolean => !!win()?.__MINI__?.desktop && win()?.__MINI__?.pickFolder === true && !!win()?.ipc;

let asked = 0;
let waiting: { id: string; done: (path: string | null) => void } | null = null;

/** The folder the person picks, or null when they cancel. A second ask lets go of the first. */
export function pickFolder(): Promise<string | null> {
  const shell = win()?.__MINI_SHELL__;
  if (!canPickFolder() || !shell) return Promise.resolve(null);
  waiting?.done(null);
  shell.folderPicked = receiveFolderPicked;
  const id = `folder_${++asked}`;
  return new Promise((done) => {
    waiting = { id, done };
    postDesktop({ type: "folder.pick", id });
  });
}

/** An answer nobody here waits for (the page was rebuilt meanwhile) is dropped. */
export function receiveFolderPicked(raw: unknown): boolean {
  const m = raw as { id?: unknown; path?: unknown } | null;
  if (!waiting || !m || typeof m !== "object" || m.id !== waiting.id) return false;
  const { done } = waiting;
  waiting = null;
  done(typeof m.path === "string" && m.path ? m.path : null);
  return true;
}
