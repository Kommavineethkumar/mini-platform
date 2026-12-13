// Answering the agent's questions and reviewing its requests without leaving the chat. The shell decides, not the Agent:
// only the shell's own session may answer a request (the host refuses apps), so the Agent posts `question.answer` and
// `request.review` to it. The shell answers only questions this app asked, and never approves anything else.
import { inShell, openRequests } from "./common";
export { inShell };
import type { Controller } from "./controller";

export interface QuestionReply {
  choiceId?: string;
  text?: string;
  /** A hand-off question ("sign in, then press Done"). */
  done?: true;
}

export type AnswerOutcome = { ok: true } | { ok: false; error: string; fallback?: boolean; unconfirmed?: true };

/** How long an answer waits for the shell's word before the card offers Requests instead. */
export const ANSWER_TIMEOUT_MS = 15_000;
/** Same limits as the host and the shell (the host checks again). */
export const ANSWER_TEXT_MAX = 2000;

/** The shell's window: our parent, when this view runs in a Mini frame. */
function shell(): Window | null {
  try {
    return inShell() && window.parent ? window.parent : null;
  } catch {
    return null;
  }
}

function post(msg: Record<string, unknown>): boolean {
  const w = shell();
  if (!w) return false;
  try {
    w.postMessage({ ...msg, mini: 1 }, "*");
    return true;
  } catch {
    return false;
  }
}

/** Open the request's review right over this pane (the shell's dialog); outside the shell, the Requests page. */
export function reviewRequest(c: Controller, requestId: string | undefined) {
  if (requestId && post({ type: "request.review", requestId })) return;
  openRequests(c, requestId);
}

let seq = 0;

/** Answer (or cancel) the question `requestId` through the shell and wait for its word on how it went. */
export function answerQuestion(requestId: string, decision: "answer" | "deny", reply: QuestionReply = {}): Promise<AnswerOutcome> {
  const w = shell();
  if (!w) return Promise.resolve({ ok: false, error: "Answer it in Requests.", fallback: true });
  const id = `qa${++seq}_${Date.now().toString(36)}`;
  const body: Record<string, unknown> = { type: "question.answer", id, requestId, decision };
  if (decision === "answer") {
    if (reply.choiceId) body.choiceId = reply.choiceId.slice(0, 200);
    if (reply.text?.trim()) body.text = reply.text.trim().slice(0, ANSWER_TEXT_MAX);
    if (reply.done) body.done = true;
  }
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (o: AnswerOutcome) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(o);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== w) return;
      const d = e.data as { mini?: unknown; type?: unknown; re?: unknown; ok?: unknown; error?: unknown } | null;
      if (!d || typeof d !== "object" || d.mini !== 1 || d.type !== "question.answer.result" || d.re !== id) return;
      finish(d.ok === true ? { ok: true } : { ok: false, error: typeof d.error === "string" && d.error.trim() ? d.error.slice(0, 300) : "Mini could not send that answer." });
    };
    window.addEventListener("message", onMessage);
    // Once posted, silence cannot distinguish an older Shell ignoring the message from a saved answer losing its reply.
    // Keep the existing fallback for other surfaces; the full question card distinguishes this from a failed post.
    timer = setTimeout(() => finish({ ok: false, error: "Mini did not confirm the answer. Answer it in Requests.", fallback: true, unconfirmed: true }), ANSWER_TIMEOUT_MS);
    if (!post(body)) finish({ ok: false, error: "Could not reach Mini. Answer it in Requests.", fallback: true });
  });
}
