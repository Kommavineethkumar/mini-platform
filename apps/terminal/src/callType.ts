// Copy as call (Labs, core setting `labs.copycall`; design hub frontier.html#copy-as-call: "click one and its line lands in a
// terminal ... where it runs the same way"). With the lab on, Mini's "Type in Terminal" (on a control's call chip, and on the
// note that a line was copied) sends the line here as `calls.type {line}`, and the Terminal types it at the prompt of the
// session that has the keyboard in this view. It never presses Enter: the person reads the line in their shell, fills in any
// placeholder, and runs it with their own key. The shell is the only sender (ui/shell/src/frame/callTerminal.ts); the command
// is not one of the app's actions, so no agent or other app can reach it.
//
// Pure: what a line must look like, and when a pane may take it. live.ts reads the pane, App.tsx answers the shell.

/** The command the shell sends (the same name as `TYPE_COMMAND` in ui/shell/src/frame/callTerminal.ts). */
export const CALL_TYPE_COMMAND = "calls.type";
/** The same limit as the palette's MAX_CALL_LINE. */
export const MAX_CALL_LINE = 16_384;

/**
 * The line, when it is one plain `mini call` line as Mini writes it: bare words and single-quoted words only (a quote inside
 * one is written `'\''`), on one line, with no control characters. Anything a shell would read as more than one command, a
 * substitution, a redirect or a variable is refused, so typing it can never set up more than the one call. Null otherwise.
 */
export function plainCallLine(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const line = raw.trim();
  if (!line || line.length > MAX_CALL_LINE) return null;
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  if (!/^mini call [\w.:@/+-]/.test(line)) return null;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) return null;
      i = end;
    } else if (c === "\\") {
      // Only the escaped quote that closes and reopens a quoted word: `'\''`.
      if (line[i + 1] !== "'" || line[i - 1] !== "'") return null;
      i++;
    } else if (!/[\w.:@/+=,-]|\s/.test(c)) {
      return null;
    }
  }
  return line;
}

/** Why a pane did not take the line. The shell says each in its own words. */
export type TypeRefusal = "line" | "hidden" | "none" | "closed" | "fullscreen" | "running" | "agent" | "secret" | "typed";

/** What the pane that has the keyboard is doing now, as live.ts reads it. */
export interface PaneNow {
  /** A session is open and has the keyboard in this view. */
  exists: boolean;
  /** It is connected and its shell is running. */
  accepting: boolean;
  /** A full-screen program (an editor, a pager) has the screen. */
  fullscreen: boolean;
  /** Shell integration says a command is running now. */
  running: boolean;
  /** A coding agent (Claude Code, Codex and so on) is running in the session. */
  agent: boolean;
  /** The cursor sits on an echo-off prompt such as "Password:". */
  secret: boolean;
  /** Something is typed at the prompt already, or what is typed cannot be followed. */
  typed: boolean;
}

/** Whether the line may be typed now, and why not. Null: type it. */
export function typeRefusal(visible: boolean, p: PaneNow): TypeRefusal | null {
  if (!visible) return "hidden";
  if (!p.exists) return "none";
  if (!p.accepting) return "closed";
  if (p.agent) return "agent";
  if (p.fullscreen) return "fullscreen";
  if (p.running) return "running";
  if (p.secret) return "secret";
  if (p.typed) return "typed";
  return null;
}
