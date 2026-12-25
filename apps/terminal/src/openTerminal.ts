// "Open in Terminal": another app asks for a new tab in a folder (`open.terminal { cwd?, command?, name?, session?, reply?, steps? }`, CONTRACT
// § 3.8). A command that comes with it is put at the prompt and never run: the person reads it and presses Enter. What an app sends
// is checked here, and nothing it sends reaches the shell but that one line. `session` is the one the command first ran in: while
// it waits at an empty prompt in that folder the command goes there, and no tab is opened. `reply.chat` is the sender's own id of the
// chat the command is for: it is only kept, to be given back to that sender (sameChat.ts). `steps` is the sender's own id for several commands given one after another
// (a README's block): each goes to the terminal the one before it went to while that waits at an empty prompt, else to a new tab in
// the folder that terminal is in now, since the commands before it may have changed it.
import { mini } from "@mini/sdk";
import { pathName } from "@mini/kit/src/nativePath";
import { hostFolder, WORKSPACE } from "@mini/kit/src/workspacePath";
import { checkId } from "@mini/sdk/coding-checks";
import type { LiveSession } from "./live";
import type { Reply } from "./sameChat";
import { MISLEADS, hasControl } from "./setups";
import { putCommand } from "./setupsLab";

export const ASK_COMMAND_MAX = 2000;
const FOLDER_MAX = 4096, NAME_MAX = 80, MAX_BLOCKS = 20;
const SESSION_ID = /^[\x21-\x7e]{1,200}$/;
/** How long a session that is only now coming back on screen gets to show its prompt, and how often it is looked at. */
const BACK_WAIT_MS = 2000, BACK_LOOK_MS = 100;

export interface TerminalAsk {
  /** As host.pty takes it: a full path, `~/…` or `${workspace}/…`. Absent: the folder a new terminal opens in. */
  cwd?: string;
  name?: string;
  command?: string;
  /** The session to put the command in, when it can take it. Never without a command. */
  session?: string;
  /** The chat it is for, of the app the host says it came from. Never without a command. */
  reply?: Reply;
  /** The block it is one command of, told apart by who sent it. Never without a command. */
  steps?: string;
  /** Said once the tab is open: the command that came along can't be put at a prompt. */
  refused?: string;
  /** The folder is not a path at all: no tab opens. */
  noFolder?: string;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
export const folderWords = (cwd: string): string => (cwd.replace(/\/+$/, "") === WORKSPACE ? "Your workspace folder" : pathName(cwd));
const noFolderWords = (what: string): string => `${what} is gone or can't be opened, so no terminal was opened.`;
/** No terminal opened because the folder it was asked for can't be: says so. False when it was something else. */
export function sayNoFolder(cwd: string | undefined, e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  if (!cwd || (code !== "invalid_input" && code !== "not_found" && code !== "forbidden")) return false;
  mini.ui.toastError(noFolderWords(folderWords(cwd)));
  return true;
}

/** `from`: who sent it, as the host stamped it. */
export function readTerminalAsk(data: unknown, from?: string): TerminalAsk {
  const d = (data && typeof data === "object" ? data : {}) as { cwd?: unknown; command?: unknown; name?: unknown; session?: unknown; reply?: { chat?: unknown } | null; steps?: unknown };
  const out: TerminalAsk = {};
  if (typeof d.cwd === "string" && d.cwd) {
    if (d.cwd.length > FOLDER_MAX || hasControl(d.cwd)) out.noFolder = noFolderWords("That folder");
    else out.cwd = hostFolder(d.cwd);
  }
  const name = text(d.name);
  if (name && !hasControl(name)) out.name = name.slice(0, NAME_MAX).trim();
  const command = text(d.command);
  if (!command) return out;
  if (command.length > ASK_COMMAND_MAX) out.refused = "The command was left out: it is too long to put at the prompt.";
  else if (hasControl(command) || MISLEADS.test(command)) out.refused = "The command was left out: it is not one line of plain text.";
  else out.command = command;
  if (out.command && typeof d.session === "string" && SESSION_ID.test(d.session)) out.session = d.session;
  const chat = checkId(d.reply?.chat);
  if (out.command && from && chat) out.reply = { from, chat };
  const steps = checkId(d.steps);
  if (out.command && steps) out.steps = `${from ?? ""}\n${steps}`;
  return out;
}

export interface TerminalAskDeps {
  /** Open a session in a new tab. `failed` says it itself when it returns true. */
  start(o: { cwd?: string; name?: string; failed(e: unknown): boolean }): Promise<string | null>;
  live(id: string): LiveSession | undefined;
  /** That session is running, in a tab; and whether a coding agent runs in it. Null: it is gone. */
  session(id: string): { agent: boolean } | null;
  /** Bring that session's terminal to the front, with the keyboard. */
  show(id: string): void;
  /** The command is at that session's prompt, for a chat. */
  waits(id: string, ask: TerminalAsk & { command: string; reply: Reply }): void;
}

export interface TerminalAsks {
  /** The same from inside Terminal: a planned command. One that is still being looked up holds its place; null opens nothing. */
  add(ask: Promise<TerminalAsk | null>): void;
  /** The tabs are back: open what was asked for meanwhile. True when a tab opened, so no empty one is needed. */
  settled(): Promise<boolean>;
  close(): void;
}

/** Hear every `open.terminal`, the one the view was opened with too. Those that come before the tabs are back wait for `settled`. */
export function terminalAsks(d: TerminalAskDeps): TerminalAsks {
  let ready = false, closed = false;
  const waiting: Promise<TerminalAsk | null>[] = [];
  /** Where the last command of each block went. */
  const wentTo = new Map<string, string>();
  const keep = (steps: string | undefined, id: string) => {
    if (!steps) return;
    wentTo.delete(steps); wentTo.set(steps, id);
    if (wentTo.size > MAX_BLOCKS) wentTo.delete(wentTo.keys().next().value as string);
  };

  const waits = (id: string, ask: TerminalAsk) => { const { command, reply } = ask; if (command && reply) d.waits(id, { ...ask, command, reply }); };

  /** Put the command in the session it names. False when that one is busy, gone, elsewhere or has something typed: a new tab is opened. */
  const sameSession = async (ask: TerminalAsk, back: boolean): Promise<boolean> => {
    const { session: id, command, cwd } = ask;
    if (!id || !command) return false;
    if (!d.session(id)) return false;
    // A tab that was not in front since Terminal opened is not connected yet: it is shown first, and judged once its prompt is there.
    const asleep = !d.live(id);
    if (asleep) d.show(id);
    const until = Date.now() + (back || asleep ? BACK_WAIT_MS : 0);
    for (;;) {
      const s = d.live(id), known = d.session(id);
      if ((!s && !asleep) || s?.ended || !known || closed) return false;
      const now = s?.rerunNow(known.agent);
      if (s && now?.heard && now.accepting && (!cwd || s.cwd === cwd)) {
        if (now.agent || now.running || now.fullscreen || now.secret) return false;
        // Already waiting there: the button was pressed twice.
        if (now.typed ? s.typedNow !== command : !s.seamPaste(command)) return false;
        waits(id, ask);
        d.show(id);
        return true;
      }
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, BACK_LOOK_MS));
    }
  };

  const open = async (asked: TerminalAsk, back = false): Promise<boolean> => {
    if (asked.noFolder) { mini.ui.toastError(asked.noFolder); return false; }
    let ask = asked;
    const last = ask.steps && wentTo.get(ask.steps);
    if (last && d.session(last)) {
      if (await sameSession({ ...ask, session: last, cwd: undefined }, false)) return true;
      ask = { ...ask, cwd: d.live(last)?.cwd || ask.cwd };
    }
    if (await sameSession(ask, back)) return true;
    if (closed) return false;
    const id = await d.start({
      cwd: ask.cwd, name: ask.name,
      failed: (e) => sayNoFolder(ask.cwd, e),
    });
    if (!id) return false;
    if (ask.refused) mini.ui.toast(ask.refused);
    const { command } = ask;
    waits(id, ask);
    keep(ask.steps, id);
    if (command) void putCommand(() => d.live(id), command, () => !closed).then((put) => {
      if (!put && !closed) mini.ui.toast(`This could not be put at the prompt: ${command.length > 120 ? `${command.slice(0, 119)}…` : command}`);
    });
    return true;
  };

  const add = (asked: Promise<TerminalAsk | null>) => { if (ready) void asked.then((ask) => { if (ask && !closed) void open(ask); }); else waiting.push(asked); };
  const off = mini.on("intent", (i) => { if (i.intent === "open.terminal") add(Promise.resolve(readTerminalAsk(i.data, i.from))); });
  return {
    add,
    settled: async () => {
      ready = true;
      let opened = false;
      for (const asked of waiting.splice(0)) {
        const ask = await asked;
        if (ask && !closed) opened = (await open(ask, true)) || opened;
      }
      return opened;
    },
    close: () => { closed = true; off(); },
  };
}
