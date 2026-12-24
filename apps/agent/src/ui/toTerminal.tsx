// "Put in Terminal": a command from an answer's code block, or one of a run's that failed, put at a new terminal tab's prompt in
// the chat's folder. The person presses Enter there; this never runs anything.
import { createLabSwitch, IconSwapButton } from "@mini/kit";
import { tidyPath } from "@mini/kit/src/nativePath";
import { TERMINAL_APP } from "../core/customs-terminal";
import { fileElsewhere } from "../core/worksIn";
import { toastError } from "./common";
import type { Controller } from "./controller";
import { copyCallOn, isCallLine, useCopyCall } from "./copyCall";
import { chatShown } from "./openPlace";
import { terminalLine } from "./terminalLine";

export const PUT_TIP = "Put in Terminal. It waits at the prompt; nothing runs until you press Enter there.";

type Host = Pick<Controller, "mini" | "state" | "subscribe">;

/** Whether the Terminal is there to take a command: known from the actions the host lists, so nothing more is asked. */
const here = createLabSwitch("terminal.here");
/**
 * Whether it can take a line of this chat: not of one that works in another workspace. A command cannot be handed on with a place, so it
 * would wait at the prompt in this workspace's folder, where its files are not. A chat with its own folder copy names that folder.
 */
const takes = createLabSwitch("terminal.takes");
let host: { c: Host; runId?: string } | undefined;

export const useTerminalHere = (): boolean => here.use();

/** Follow whether the Terminal is installed and on, and send the lines from this view. Returns the function that stops. */
export function installToTerminal(c: Host, runId?: string): () => void {
  let seen: unknown;
  const look = () => {
    const { actions } = c.state;
    if (actions !== seen) { seen = actions; here.set(!!actions?.some((a) => a.appId === TERMINAL_APP)); }
    const chat = chatShown(c, runId);
    takes.set(!!chat?.worktree || !fileElsewhere(undefined, chat, c.mini.context));
  };
  host = { c, ...(runId ? { runId } : {}) };
  look();
  const off = c.subscribe(look);
  return () => { off(); host = undefined; here.set(false); takes.set(false); };
}

/** Hand `line` to the Terminal, for a new tab in the chat's folder, or at `place`: a folder, the session that may take it, and the chat that waits to hear how it goes. False when it did not take it; the shell has then said why, unless it could not be asked. */
export async function putInTerminal(line: string, place?: { cwd?: string; session?: string; chat?: string }): Promise<boolean> {
  if (!host) return false;
  const { c, runId } = host;
  const cwd = place ? place.cwd : chatShown(c, runId)?.worktree?.path;
  try {
    return (await c.mini.intents.send({ intent: "open.terminal", data: { command: line, ...(cwd ? { cwd: tidyPath(cwd) } : {}), ...(place?.session ? { session: place.session } : {}), ...(place?.chat ? { reply: { chat: place.chat } } : {}) } })).ok;
  } catch {
    toastError(c, "Could not open the Terminal.");
    return false;
  }
}

/** The button beside Copy on a shell code block that holds one line. */
export function CodeToTerminal({ code, lang }: { code: string; lang: string }) {
  const there = here.use(), on = takes.use() && there;
  useCopyCall();
  const line = on ? terminalLine(code, lang) : undefined;
  // A `mini call` line has its own button in this place while Copy as call is on.
  if (!line || (copyCallOn() && isCallLine(code))) return null;
  return <IconSwapButton class="md-copy" icon="term" activeIcon="check" size={14} label={PUT_TIP} activeLabel="Put in Terminal" onClick={() => putInTerminal(line)} />;
}

/** The same for a command a run already ran, in words. Nothing when it is not one line, or there is no Terminal. */
export function CommandToTerminal({ command }: { command: string }) {
  const there = here.use(), on = takes.use() && there;
  const line = on ? terminalLine(command, "sh") : undefined;
  if (!line) return null;
  return <IconSwapButton class="sm ag-to-term" kind="ghost" icon="term" activeIcon="check" size={14} label={PUT_TIP} activeLabel="Put in Terminal" onClick={() => putInTerminal(line)}>Put in Terminal</IconSwapButton>;
}
