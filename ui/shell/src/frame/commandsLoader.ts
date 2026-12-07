// The command list (frame/commands.ts) reaches most of the frame, and nothing on the first frame needs it, so nothing
// imports it statically: the entry fetches it once the window is idle (main.tsx), and a shortcut, a native menu command
// or a palette dispatch that comes sooner fetches it at once and runs as soon as it has loaded, in the order it came.
import { handleCentrally } from "./bridge";

type Commands = typeof import("./commands");
let commands: Commands | null = null;
let loading: Promise<Commands> | null = null;

export const loadCommands = (): Promise<Commands> =>
  (loading ??= import("./commands").then((m) => (commands = m), (e) => { loading = null; throw e; }));

/** Run `run` with the command list: now when it has loaded, else once it has. */
export function withCommands(run: (m: Commands) => void): void {
  if (commands) run(commands);
  else loadCommands().then(run, (e) => { console.error("the shell's commands did not load", e); });
}

/** Run a command by name. Before the list has loaded the command is taken (true) and runs once it has. */
export function runCommandSoon(name: string): boolean {
  if (commands) return commands.runCommand(name);
  withCommands((m) => { m.runCommand(name); });
  return true;
}

// Two app messages are answered by the command list. Until it has loaded they wait for it here; once it has, its own
// handlers (frame/commands.ts) replace these.
handleCentrally("request.review", (ctx, msg) => { withCommands((m) => { void m.reviewFromApp(ctx, msg); }); });
handleCentrally("question.answer", (ctx, msg) => { withCommands((m) => { void m.answerFromApp(ctx, msg); }); });
