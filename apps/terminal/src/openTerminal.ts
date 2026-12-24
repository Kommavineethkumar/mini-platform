// "Open in Terminal": another app asks for a new tab in a folder (`open.terminal { cwd?, command?, name? }`, CONTRACT § 3.8). A
// command that comes with it is put at the prompt and never run: the person reads it and presses Enter. What an app sends is
// checked here, and nothing it sends reaches the shell but that one line.
import { mini } from "@mini/sdk";
import { isWindowsPath, pathName } from "@mini/kit/src/nativePath";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { LiveSession } from "./live";
import { MISLEADS, hasControl } from "./setups";
import { putCommand } from "./setupsLab";

export const ASK_COMMAND_MAX = 2000;
const FOLDER_MAX = 4096, NAME_MAX = 80;

export interface TerminalAsk {
  /** As host.pty takes it: a full path, `~/…` or `${workspace}/…`. Absent: the folder a new terminal opens in. */
  cwd?: string;
  name?: string;
  command?: string;
  /** Said once the tab is open: the command that came along can't be put at a prompt. */
  refused?: string;
  /** The folder is not a path at all: no tab opens. */
  noFolder?: string;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const folderWords = (cwd: string): string => (cwd.replace(/\/+$/, "") === WORKSPACE ? "Your workspace folder" : pathName(cwd));
const noFolderWords = (what: string): string => `${what} is gone or can't be opened, so no terminal was opened.`;

export function readTerminalAsk(data: unknown): TerminalAsk {
  const d = (data && typeof data === "object" ? data : {}) as { cwd?: unknown; command?: unknown; name?: unknown };
  const out: TerminalAsk = {};
  if (typeof d.cwd === "string" && d.cwd) {
    if (d.cwd.length > FOLDER_MAX || hasControl(d.cwd)) out.noFolder = noFolderWords("That folder");
    else out.cwd = d.cwd.startsWith("/") || d.cwd.startsWith("${") || /^~(?:[\\/]|$)/.test(d.cwd) || isWindowsPath(d.cwd) ? d.cwd : `${WORKSPACE}/${d.cwd}`;
  }
  const name = text(d.name);
  if (name && !hasControl(name)) out.name = name.slice(0, NAME_MAX).trim();
  const command = text(d.command);
  if (!command) return out;
  if (command.length > ASK_COMMAND_MAX) out.refused = "The command was left out: it is too long to put at the prompt.";
  else if (hasControl(command) || MISLEADS.test(command)) out.refused = "The command was left out: it is not one line of plain text.";
  else out.command = command;
  return out;
}

export interface TerminalAskDeps {
  /** Open a session in a new tab. `failed` says it itself when it returns true. */
  start(o: { cwd?: string; name?: string; failed(e: unknown): boolean }): Promise<string | null>;
  live(id: string): LiveSession | undefined;
}

export interface TerminalAsks {
  /** The tabs are back: open what was asked for meanwhile. True when a tab opened, so no empty one is needed. */
  settled(): Promise<boolean>;
  close(): void;
}

/** Hear every `open.terminal`, the one the view was opened with too. Those that come before the tabs are back wait for `settled`. */
export function terminalAsks(d: TerminalAskDeps): TerminalAsks {
  let ready = false, closed = false;
  const waiting: TerminalAsk[] = [];

  const open = async (ask: TerminalAsk): Promise<boolean> => {
    if (ask.noFolder) { mini.ui.toastError(ask.noFolder); return false; }
    const id = await d.start({
      cwd: ask.cwd, name: ask.name,
      failed: (e) => {
        const code = (e as { code?: unknown } | null)?.code;
        if (!ask.cwd || (code !== "invalid_input" && code !== "not_found" && code !== "forbidden")) return false;
        mini.ui.toastError(noFolderWords(folderWords(ask.cwd)));
        return true;
      },
    });
    if (!id) return false;
    if (ask.refused) mini.ui.toast(ask.refused);
    const { command } = ask;
    if (command) void putCommand(() => d.live(id), command, () => !closed).then((put) => {
      if (!put && !closed) mini.ui.toast(`This could not be put at the prompt: ${command.length > 120 ? `${command.slice(0, 119)}…` : command}`);
    });
    return true;
  };

  const off = mini.on("intent", (i) => {
    if (i.intent !== "open.terminal") return;
    const ask = readTerminalAsk(i.data);
    if (ready) void open(ask); else waiting.push(ask);
  });
  return {
    settled: async () => {
      ready = true;
      let opened = false;
      for (const ask of waiting.splice(0)) opened = (await open(ask)) || opened;
      return opened;
    },
    close: () => { closed = true; off(); },
  };
}
