// Needs You: approvals and questions, decided from Remote.
import { useState } from "preact/hooks";
import { Badge, Button, Icon } from "@mini/kit";
import type { RemotePendingRequest, RemoteRequestDecision } from "../protocol";
import { fmtCountdown } from "../model";
import { FeedbackIcon, riskKind, useNow } from "./bits";
import type { RemoteCtl } from "./state";

export async function decide(ctl: RemoteCtl, req: RemotePendingRequest, decision: RemoteRequestDecision, answer?: { choiceId?: string; text?: string }) {
  ctl.haptic();
  const r = await ctl.send({ op: "decide_request", requestId: req.id, decision, ...(answer ? { answer } : {}) }, `req:${req.id}:${decision}${answer?.choiceId ? `:${answer.choiceId}` : ""}`);
  if (r.ok) {
    ctl.patchSnapshot((s) => ({ ...s, requests: s.requests.filter((x) => x.id !== req.id) }));
    ctl.say(decision === "deny" ? "Denied" : decision === "answer" ? "Answered" : "Approved", "ok");
  }
  return r;
}

export function actorName(ctl: RemoteCtl, req: RemotePendingRequest): string {
  const a = req.actor;
  if (a.name) return a.name;
  const app = (a.appId ?? req.appId) ? ctl.snapshot.apps.find((x) => x.id === (a.appId ?? req.appId)) : undefined;
  if (a.kind === "agent") return app ? `Agent in ${app.name}` : "Agent";
  if (app) return app.name;
  return a.kind === "user" ? "You" : a.kind === "external" ? "External agent" : a.kind;
}

/** A pending request with every decision. `compact`: one row for the strip. */
export function RequestCard({ ctl, req, compact }: { ctl: RemoteCtl; req: RemotePendingRequest; compact?: boolean }) {
  const now = useNow(ctl.visible, 1000);
  const [text, setText] = useState("");
  const fb = (d: string) => ctl.feedback[`req:${req.id}:${d}`];
  const left = req.expiresAt - now;
  const question = req.kind === "question";
  const prompt = req.prompt || req.summary;

  if (compact) {
    return (
      <div class="req-row" role="group" aria-label={req.summary}>
        <span class="req-sum" title={prompt}>{question ? <Icon name="info" size={12} /> : <Icon name="shield" size={12} />}{question ? prompt : req.summary}</span>
        {question && req.choices?.length ? req.choices.slice(0, 3).map((c) => (
          <button type="button" class="tb-btn sm" onClick={() => void decide(ctl, req, "answer", { choiceId: c.id })}><FeedbackIcon state={fb(`answer:${c.id}`)} />{c.label}</button>
        )) : question ? (
          <form class="req-inline" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void decide(ctl, req, "answer", { text: text.trim() }); }}>
            <input type="text" aria-label="Your answer" placeholder="Answer…" value={text} onInput={(e) => setText(e.currentTarget.value)} />
            <button type="submit" class="tb-btn sm ok" disabled={!text.trim()}><FeedbackIcon state={fb("answer")} icon="send" size={12} />Answer</button>
          </form>
        ) : (
          <>
            <button type="button" class="tb-btn sm ok" onClick={() => void decide(ctl, req, "allow_once")}><FeedbackIcon state={fb("allow_once")} icon="check" size={12} />Approve</button>
            <button type="button" class="tb-btn sm danger" onClick={() => void decide(ctl, req, "deny")}><FeedbackIcon state={fb("deny")} icon="x" size={12} />Deny</button>
          </>
        )}
      </div>
    );
  }

  return (
    <article class={`req card risk-${req.risk}`} aria-label={req.summary}>
      <header class="req-head">
        <span class="req-kind"><Icon name={question ? "info" : req.kind === "capability" ? "key" : "shield"} size={14} /></span>
        <div class="req-title">
          <strong>{question ? prompt : req.summary}</strong>
          <span class="muted">{actorName(ctl, req)}{req.action ? ` · ${req.action}` : ""}</span>
        </div>
        {!question && <Badge kind={riskKind(req.risk)}>{req.risk} risk</Badge>}
        <span class={`req-exp${left < 60_000 ? " soon" : ""}`} title="Expires in">{left > 0 ? fmtCountdown(left) : "Expired"}</span>
      </header>
      {question ? (
        <div class="req-answer">
          {req.choices?.length ? (
            <div class="chips">
              {req.choices.map((c) => (
                <button type="button" class="chip" title={c.description} onClick={() => void decide(ctl, req, "answer", { choiceId: c.id })}>
                  <FeedbackIcon state={fb(`answer:${c.id}`)} />{c.label}
                </button>
              ))}
            </div>
          ) : null}
          {(req.allowText || !req.choices?.length) && (
            <form class="req-text" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void decide(ctl, req, "answer", { text: text.trim() }).then((r) => r.ok && setText("")); }}>
              <input type="text" aria-label="Your answer" placeholder="Type an answer…" value={text} onInput={(e) => setText(e.currentTarget.value)} />
              <Button kind="primary" size="sm" type="submit" disabled={!text.trim()}>Send</Button>
            </form>
          )}
          <div class="req-btns"><Button kind="ghost" size="sm" onClick={() => void decide(ctl, req, "deny")}>Dismiss</Button></div>
        </div>
      ) : (
        <div class="req-btns">
          <Button kind="primary" size="sm" onClick={() => void decide(ctl, req, "allow_once")}><FeedbackIcon state={fb("allow_once")} />Approve Once</Button>
          <Button size="sm" onClick={() => void decide(ctl, req, "allow_task")}><FeedbackIcon state={fb("allow_task")} />Allow Task</Button>
          <Button size="sm" onClick={() => void decide(ctl, req, "allow_always")}><FeedbackIcon state={fb("allow_always")} />Allow Always</Button>
          <Button kind="danger" size="sm" onClick={() => void decide(ctl, req, "deny")}><FeedbackIcon state={fb("deny")} />Deny</Button>
        </div>
      )}
    </article>
  );
}

export function NeedsList({ ctl, empty = true }: { ctl: RemoteCtl; empty?: boolean }) {
  const reqs = ctl.snapshot.requests;
  if (!reqs.length) return empty ? <p class="muted empty-line"><Icon name="check" size={14} /> Nothing needs you right now.</p> : null;
  const focused = ctl.target.app?.id;
  const sorted = [...reqs].sort((a, b) => Number(b.appId === focused) - Number(a.appId === focused) || a.createdAt - b.createdAt);
  return <div class="req-list">{sorted.map((r) => <RequestCard key={r.id} ctl={ctl} req={r} />)}</div>;
}
