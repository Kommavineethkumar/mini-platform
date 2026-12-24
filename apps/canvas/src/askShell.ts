// Answering the Agent's question from its chat's board. Mini decides, not Canvas: only the shell may answer a request, so a press here
// posts `question.answer` to it, and the shell takes one from Canvas only for a question the Agent asked (bridgeMsg.ts `mayAnswerFor`).
// Anything that is an approval is only opened (`request.review`), over the pane, for the person to decide there.
export type Answered = { ok: true } | { ok: false; error: string };
export interface AskShell { answer(request: string, reply: { choiceId?: string; text?: string }): Promise<Answered>; review(request: string): void }

export const ANSWER_WAIT_MS = 15_000;
let seq = 0;

export function askShell(win: Window = window): AskShell {
  const shell = (): Window | null => (win.parent && win.parent !== win ? win.parent : null);
  const post = (msg: Record<string, unknown>): boolean => { try { const w = shell(); w?.postMessage({ ...msg, mini: 1 }, "*"); return !!w; } catch { return false; } };
  return {
    review: (requestId) => { post({ type: "request.review", requestId }); },
    answer: (requestId, reply) => new Promise((resolve) => {
      const id = `ca${++seq}_${Date.now().toString(36)}`;
      const finish = (out: Answered) => { clearTimeout(timer); win.removeEventListener("message", heard); resolve(out); };
      const heard = (e: MessageEvent) => {
        if (e.source !== shell()) return;
        const d = e.data as { mini?: unknown; type?: unknown; re?: unknown; ok?: unknown; error?: unknown } | null;
        if (!d || typeof d !== "object" || d.mini !== 1 || d.type !== "question.answer.result" || d.re !== id) return;
        finish(d.ok === true ? { ok: true } : { ok: false, error: typeof d.error === "string" && d.error.trim() ? d.error.slice(0, 300) : "Mini could not send that answer." });
      };
      const timer = setTimeout(() => finish({ ok: false, error: "Mini did not confirm that answer." }), ANSWER_WAIT_MS);
      win.addEventListener("message", heard);
      if (!post({ type: "question.answer", id, requestId, decision: "answer", ...(reply.choiceId ? { choiceId: reply.choiceId } : {}), ...(reply.text?.trim() ? { text: reply.text.trim().slice(0, 2000) } : {}) })) finish({ ok: false, error: "Answer it in the chat: Mini can't be reached from here." });
    }),
  };
}
