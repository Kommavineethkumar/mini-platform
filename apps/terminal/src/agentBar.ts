// The agent bar: one row under the terminal while a coding agent runs in the focused pane. It says what the agent is
// doing, takes a message for it, and offers the one or two answers that fit its state (Stop, or Allow and Deny).
// Everything it does is keystrokes typed into that session, the same ones the person would press. Pure, so it is tested.
import type { AgentId, AgentInfo } from "./agents";
import { ENTER, MAX_INPUT_CHARS } from "./input";

const ESC = "\x1b";
const CTRL_C = "\x03";

/** How an agent is interrupted mid-turn. Most full-screen agents take Esc; line-based ones only know Ctrl+C. */
const INTERRUPT: Partial<Record<AgentId, "esc">> = {
  claude: "esc", codex: "esc", gemini: "esc", opencode: "esc", amp: "esc", copilot: "esc", cursor: "esc", droid: "esc", pi: "esc",
};

/**
 * The keys that answer a permission request, for the agents whose prompt is known: Claude Code numbers its choices
 * ("1" is Yes) and takes Esc as No. Any other agent is answered in the terminal, where its own choices are shown.
 */
const PERMISSION: Partial<Record<AgentId, { allow: string; deny: string }>> = {
  claude: { allow: "1", deny: ESC },
};

export interface BarAction {
  id: "allow" | "deny" | "stop";
  label: string;
  /** What is typed into the session. */
  keys: string;
  /** The tooltip: which key this presses, so nothing about it is hidden. */
  hint: string;
  primary: boolean;
}

/** The state in a few words, without the agent's name (the bar already shows its mark). */
export function barStatus(a: AgentInfo): string {
  const tool = a.tool ? `: ${a.tool}` : "";
  switch (a.status) {
    case "working": return `Working${tool}`;
    case "waiting":
      if (a.reason === "permission") return `Needs permission${tool}`;
      if (a.reason === "question") return "Has a question";
      return "Waiting for you";
    case "done": return "Finished";
    case "failed": return "Failed";
    case "cancelled": return "Stopped";
    default: return "Running";
  }
}

/** The buttons that fit the agent's state now: Allow and Deny on a permission request, Stop while it works. */
export function barActions(a: AgentInfo): BarAction[] {
  if (a.status === "waiting" && a.reason === "permission") {
    const k = a.rich ? PERMISSION[a.id] : undefined;
    if (!k) return [];
    return [
      { id: "allow", label: "Allow", keys: k.allow, hint: `Answers Yes to ${a.label}'s request, once`, primary: true },
      { id: "deny", label: "Deny", keys: k.deny, hint: `Answers No to ${a.label}'s request (presses Esc)`, primary: false },
    ];
  }
  if (a.status === "working") {
    const esc = INTERRUPT[a.id] === "esc";
    return [{ id: "stop", label: "Stop", keys: esc ? ESC : CTRL_C, hint: `Interrupts ${a.label} (presses ${esc ? "Esc" : "Ctrl+C"})`, primary: false }];
  }
  return [];
}

/** A message cannot be typed over a permission request: the agent would read it as an answer. */
export const canMessage = (a: AgentInfo): boolean => !(a.status === "waiting" && a.reason === "permission");

export function barPlaceholder(a: AgentInfo): string {
  if (!canMessage(a)) return barActions(a).length ? "Allow or deny the request first" : "Answer the request in the terminal first";
  if (a.status === "waiting" && a.reason === "question") return `Answer ${a.label}…`;
  if (a.status === "working") return `Message ${a.label} (it reads it when it can)…`;
  return `Message ${a.label}…`;
}

/** Enter follows the text after this pause: an agent that sees them arrive together can take Enter for a pasted new line. */
export const SUBMIT_DELAY_MS = 120;

/**
 * A message as keystrokes, without the Enter that sends it. Control characters are dropped (an escape sequence in a
 * message must not reach the terminal as one). Several lines go in as one bracketed paste when the program asked for
 * that mode; otherwise they are joined with spaces, because each new line would send what came before it.
 */
export function messageKeys(raw: string, bracketed: boolean): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being removed
  const text = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "").replace(/\t/g, " ").trim().slice(0, MAX_INPUT_CHARS);
  if (!text) return null;
  if (!text.includes("\n")) return text;
  return bracketed ? `${ESC}[200~${text}${ESC}[201~` : text.replace(/\s*\n\s*/g, " ");
}

export { ENTER };
