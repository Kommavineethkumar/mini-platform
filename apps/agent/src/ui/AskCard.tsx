// What a run waits on, in the thread: a question the agent asked (answered right here) or a request to allow something
// (reviewed in the shell's dialog over this pane, without losing your place). The shell does the answering: see askBridge.
import { Button, Icon, Spinner } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Step } from "../core/types";
import { ANSWER_TEXT_MAX, answerQuestion, inShell, reviewRequest, type QuestionReply } from "./askBridge";
import { openRequests } from "./common";
import type { Controller } from "./controller";

function expiresIn(at?: number): string {
  if (!at) return "";
  const m = Math.round((at - Date.now()) / 60_000);
  return m <= 0 ? "Expires soon." : `Expires in ${m} min.`;
}

function inputHint(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const v = o.text ?? o.url ?? o.path ?? o.title ?? o.query ?? o.id;
  if (typeof v !== "string") return "";
  const t = v.replace(/\s+/g, " ").trim();
  return t.length > 90 ? `“${t.slice(0, 89)}…”` : `“${t}”`;
}

const Dot = () => <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--agent)", marginTop: 6, flex: "none" }} />;

export function RequestCard({ step, c }: { step: Step; c: Controller }) {
  return (
    <div class="req" role="alert">
      <Dot />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div class="q">Allow {step.title.split(" · ")[0].replace(/^./, (x) => x.toLowerCase())}?</div>
        <div class="sub">{[inputHint(step.input), `Mini asked you in Requests and the island. ${expiresIn(step.requestExpiresAt)}`].filter(Boolean).join(" ")}</div>
      </div>
      <Button kind="primary" size="sm" onClick={() => reviewRequest(c, step.request)}>Review</Button>
    </div>
  );
}

const WAIT_LABEL: Record<string, string> = { "sign-in": "Sign in", mfa: "Finish the second factor", captcha: "Solve the captcha", other: "Do what it asks" };

/**
 * Typed text that looks like a key or other secret: an API key or token (`sk-…`, `ghp_…`, `github_pat_…`, `AKIA…`,
 * `xox…-`, `AIza…`), a private key block, a JWT, or "password: …". The answer goes to the model as plain text.
 */
const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:pass(?:word|code)?|pin|otp|2fa|secret|token|api[ _-]?key)\b\s*[:=]/i;
export const looksLikeSecret = (text: string): boolean => SECRET_RE.test(text);

/** The model asked you something (ask_user): its choices as chips, a short answer box, Cancel. Answered through the shell. */
export function AskCard({ step, c }: { step: Step; c: Controller }) {
  const ask = step.ask;
  const kind = ask?.waitFor?.kind;
  const choices = (ask?.choices ?? []).filter((x) => x && typeof x.id === "string" && typeof x.label === "string").slice(0, 12);
  // A hand-off (sign in, then Done) has nothing to pick or type. Text only when the question takes it: the shell refuses a
  // typed answer to any other (bridgeMsg's `allowText === true`).
  const handoff = !!kind && !choices.length && ask?.allowText !== true;
  const allowText = !handoff && ask?.allowText === true;
  const [text, setText] = useState("");
  const [state, setState] = useState<{ busy?: string; error?: string; done?: string }>({});
  const shellHere = inShell() && !!step.request;
  const send = async (decision: "answer" | "deny", reply: QuestionReply = {}, what: string = decision) => {
    if (!step.request || state.busy || state.done) return;
    if (decision === "answer" && !reply.choiceId && !reply.done && !reply.text?.trim()) {
      setState({ error: choices.length ? "Pick a choice or write an answer." : "Write an answer." });
      return;
    }
    setState({ busy: what });
    const r = await answerQuestion(step.request, decision, reply);
    if (r.ok) setState({ done: decision === "deny" ? "Cancelled. The agent carries on without an answer." : "Answered. The agent carries on…" });
    else {
      setState({ error: r.error });
      if (r.fallback) openRequests(c, step.request);
    }
  };
  const busy = !!state.busy || !!state.done;
  const sub = [kind ? `${WAIT_LABEL[kind] ?? "Needs you"}${handoff ? ", then press Done." : ", then answer to let it carry on."}` : "", shellHere ? expiresIn(step.requestExpiresAt) : `Answer in Requests. ${expiresIn(step.requestExpiresAt)}`].filter(Boolean).join(" ");
  return (
    <div class="req ask-card" role="group" aria-label={`The agent asks: ${ask?.prompt ?? "a question"}`}>
      <Dot />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        <div>
          <div class="q">{ask?.prompt ?? "The agent has a question"}</div>
          {sub.trim() && <div class="sub">{sub}</div>}
        </div>
        {shellHere && !state.done && (
          <>
            {choices.length > 0 && (
              <div class="ask-choices" role="group" aria-label="Choices">
                {choices.map((ch) => (
                  <button type="button" class="ask-choice" disabled={busy} aria-busy={state.busy === `choice:${ch.id}` || undefined}
                    onClick={() => void send("answer", { choiceId: ch.id, ...(allowText && text.trim() ? { text } : {}) }, `choice:${ch.id}`)}>
                    {state.busy === `choice:${ch.id}` && <Spinner size={10} />}{ch.label}
                  </button>
                ))}
              </div>
            )}
            {allowText && (
              <form class="ask-text" onSubmit={(e) => { e.preventDefault(); void send("answer", { text }, "text"); }}>
                <input class="inp" aria-label={choices.length ? "Or write an answer" : "Your answer"} placeholder={choices.length ? "Or write an answer" : "Your answer"} value={text} maxLength={ANSWER_TEXT_MAX} disabled={busy}
                  onInput={(e) => { setText(e.currentTarget.value.slice(0, ANSWER_TEXT_MAX)); if (state.error) setState({}); }} />
                <Button type="submit" size="sm" kind="primary" disabled={busy || !text.trim()}>{state.busy === "text" ? "Sending…" : "Send"}</Button>
              </form>
            )}
            <div class="ask-acts">
              {handoff && <Button size="sm" kind="primary" disabled={busy} onClick={() => void send("answer", { done: true }, "done")}>{state.busy === "done" ? "Sending…" : "Done"}</Button>}
              <Button size="sm" kind="ghost" disabled={busy} onClick={() => void send("deny", {}, "deny")}>{state.busy === "deny" ? "Cancelling…" : "Cancel"}</Button>
              <span style={{ flex: 1 }} />
              <button type="button" class="lnk" onClick={() => openRequests(c, step.request)}>Open in Requests</button>
            </div>
            {allowText && (looksLikeSecret(text)
              ? <div class="ask-note ask-warn" role="status"><Icon name="warn" size={12} /> This looks like a key or password. The agent sees it as plain text: send it only if you mean to.</div>
              : <div class="muted ask-note">Never type passwords here.</div>)}
          </>
        )}
        {state.done && <div class="muted ask-note" role="status"><Icon name="check" size={12} /> {state.done}</div>}
        {state.error && <div class="ask-error" role="alert">{state.error}</div>}
      </div>
      {!shellHere && <Button kind="primary" size="sm" onClick={() => openRequests(c, step.request)}>Answer</Button>}
    </div>
  );
}
