// "Use as commit message" under the newest answer of a chat the Editor started for one. The press sends the message back to the
// app that asked (`replyTo`), which shows it in its box; nothing is committed, and nothing goes back without the press.
import { IconSwapButton } from "@mini/kit";
import { type AnswerBack, answerBack, COMMIT_MESSAGE } from "../core/commitMessage";
import { toastError } from "./common";
import type { Controller, UiState } from "./controller";

async function use(c: Controller, { to, text }: AnswerBack): Promise<boolean> {
  const send = { intent: COMMIT_MESSAGE, data: { text, ...(to.ref ? { ref: to.ref } : {}) } };
  try {
    const r = await c.mini.intents.send({ ...send, replyTo: to.app });
    // Mini remembers who asked only while its window is open: later it is an ordinary hand-off, by the shell's own rules.
    return r.status === "none" ? (await c.mini.intents.send(send)).ok : r.ok;
  } catch {
    toastError(c, "Could not open the Editor.");
    return false;
  }
}

/** Nothing in a chat that was not started for it, while something runs, or once the app that asked is gone. `runIds`: only under one of these. */
export function UseAnswer({ c, s, runIds }: { c: Controller; s: UiState; runIds: readonly string[] }) {
  const conv = s.conv, back = conv && !s.sessions[conv.id]?.running && !s.session.running ? answerBack(conv, s.runs) : undefined;
  if (!back || !runIds.includes(back.runId) || !s.actions?.some((a) => a.appId === back.to.app)) return null;
  return (
    <div class="ag-check-again">
      <IconSwapButton class="sm" kind="" icon="branch" activeIcon="check" size={13} label="Use as commit message. It goes in the Editor's message box; nothing is committed" activeLabel="Put in the Editor's message box" onClick={() => use(c, back)}>Use as commit message</IconSwapButton>
    </div>
  );
}
