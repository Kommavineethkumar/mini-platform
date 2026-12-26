// Run the last command again: whether the person's press may run it now, and the words when it may not. Pure; live.ts says how the
// pane stands and lastActions.ts acts on the answer.
import type { PaneNow } from "./callType";
import type { CmdEntry } from "./cmdLog";
import { shortCwd } from "./sessions";

export interface RerunNow extends PaneNow {
  /** The shell reports its commands in this session. */
  heard: boolean;
  /** The setting Shell integration is on. */
  integration: boolean;
}

export type RerunPlan =
  /** Type it and press Enter. `say`: what the person cannot see for themselves. */
  | { do: "run"; command: string; say: string | null }
  /** Put it at the prompt: it has several lines (or a tab, which the shell would complete at), so the person reads it first. */
  | { do: "prompt"; command: string }
  | { do: "no"; say: string };

const no = (say: string): RerunPlan => ({ do: "no", say });

export function rerunPlan(last: CmdEntry | null, p: RerunNow, cwd: string): RerunPlan {
  if (!p.exists) return no("No terminal session is open");
  if (!p.accepting) return no("This shell is not connected. Nothing was run");
  if (p.agent) return no("A coding agent is running in this terminal. Nothing was run");
  if (p.running || p.fullscreen || p.secret || last?.running) return no("A program is still running in this terminal. Nothing was run");
  if (!last) {
    return no(p.heard ? "Run a command first, then you can run it again"
      : p.integration ? "Terminal can't see the commands in this session. Open a new session to use this"
      : "Terminal can't see your commands. Turn on Shell integration in its settings, then open a new session");
  }
  if (last.command === null) return no("Terminal did not keep that command. Press the up arrow in the terminal to bring it back");
  if (p.typed) return no("Something is already typed at the prompt. Clear it, then run the command again");
  if (/[\n\t]/.test(last.command)) return { do: "prompt", command: last.command };
  return { do: "run", command: last.command, say: last.cwd && cwd && last.cwd !== cwd ? `Running it again in ${shortCwd(cwd)}` : null };
}
