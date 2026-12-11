// Flow AGT-04: a message sent while a run is going either steers the run now or waits for the next turn. With the
// setting on Ask each time (the default) the composer puts that choice in front of the person at the moment they send;
// with Always queue or Always steer it does that one. Alt+Enter is the direct shortcut either way. Nothing here sends:
// the answer is the `how` the composer already passes to `send` (session.ts queues or steers it, as it always has).
import type { FollowUp } from "../core/session";
import type { FollowUpChoice } from "../core/settings";

export type { FollowUpChoice };

/** The two answers, in the order they are offered, each with its one-line help. */
export const STEER_ASK_OPTIONS: readonly { how: FollowUp; label: string; help: string }[] = [
  { how: "steer", label: "Steer now", help: "The agent stops its current reply and takes this in at once." },
  { how: "queue", label: "Queue for next", help: "This run carries on as it is; your message is sent when it is done." },
];

/** The line under the two answers: how to step back, the shortcut, and where the setting lives. */
export const STEER_ASK_FOOTER = "Esc puts it back in the box. Alt+Enter steers without asking. Settings › Agent can always queue or always steer.";

/** Reads whatever the controller hands back (older views and test doubles say only `queue` or `steer`). */
export function followUpChoiceOf(v: unknown): FollowUpChoice {
  return v === "steer" || v === "queue" ? v : "ask";
}

/**
 * What sending does with a message while a run is going: `ask` puts the choice at the composer; otherwise the message
 * goes out that way. `alt` is Alt+Enter: it steers at once when the setting asks, else it does the other of the two.
 */
export function sendWhileRunning(choice: FollowUpChoice, alt: boolean): FollowUp | "ask" {
  if (choice === "ask") return alt ? "steer" : "ask";
  return alt ? (choice === "steer" ? "queue" : "steer") : choice;
}

/**
 * Whether sending `text` while a run is going needs the steer-or-queue answer: a plain message, a template or a skill
 * does; `/plan …` (and `/act`, `/review`) with words after it does; a command that only changes something here (`/model`,
 * `/pin`, `/export` …) does not, so it is never held behind a question that does not apply to it. `taken` says the name is
 * a skill's, which wins over the built-in command of the same name.
 */
export function needsHow(text: string, uiCommands: ReadonlySet<string>, taken: (name: string) => boolean): boolean {
  const m = /^\/([a-z0-9][a-z0-9_-]{0,63})(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return true;
  const name = (m[1] ?? "").toLowerCase();
  const arg = (m[2] ?? "").trim();
  if (name === "schedule") return false; // always a schedule of its own, never a message to this run
  if (taken(name) || !uiCommands.has(name)) return true;
  // Of the composer's own commands only these three pass the answer on (with words to send); the rest change something
  // here or send in a way of their own (`/goal`, `/resume`, `/fork` …).
  return (name === "plan" || name === "act" || name === "review") && !!arg;
}

/** The composer's words while a run is going, for the setting: placeholder, the box's tooltip, and the send button. */
export function runningWords(choice: FollowUpChoice): { placeholder: string; title: string; sendLabel: string; sendTitle: string } {
  if (choice === "steer") {
    return {
      placeholder: "Steer the run: it stops what it is saying and takes this in (Alt+Enter queues instead)",
      title: "Steers the run: it stops what it is saying and takes this in. Alt+Enter queues instead.",
      sendLabel: "Steer the run",
      sendTitle: "Steer the run now (Alt+Enter queues)",
    };
  }
  if (choice === "queue") {
    return {
      placeholder: "Reply, or ask something else (sent when this run is done; Alt+Enter steers instead)",
      title: "Sent when this run is done. Alt+Enter steers the run instead.",
      sendLabel: "Queue message",
      sendTitle: "Queue message (Alt+Enter steers)",
    };
  }
  return {
    placeholder: "Message while it works: you choose to steer now or queue it (Alt+Enter steers)",
    title: "When you send, choose Steer now or Queue for next. Alt+Enter steers without asking.",
    sendLabel: "Send: choose steer or queue",
    sendTitle: "Send: choose Steer now or Queue for next (Alt+Enter steers)",
  };
}

/** How the person's message is quoted on the choice: one line, cut with an ellipsis past `max` characters. */
export function quoteOf(text: string, max = 140): string {
  const one = text.trim().replace(/\s+/g, " ");
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}
