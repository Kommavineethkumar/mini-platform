// Needs You: approvals and questions, decided from Remote. On a phone the card is stacked, 2 x 2, and offers Don't allow and
// Allow once only (TRUST-SPEC.md 5.11, safety rule 7); Allow once asks for Face ID or a fingerprint first, Don't allow never.
import { useRef, useState } from "preact/hooks";
import { Badge, Button, Chip, ChipGroup, EmptyPanel, Icon, useGrantReady, useListMotion } from "@mini/kit";
import type { RemoteCommandResult, RemotePendingRequest, RemoteRequestDecision } from "../protocol";
import { AGENT_APP_ID, fmtCountdown } from "../model";
import { OFFER_LABEL, needsPresence, phoneForm, presenceReason, type PhoneForm } from "../approval";
import { FeedbackIcon, riskKind, sentence, useNow } from "./bits";
import { useCame } from "./motion";
import { useKept } from "./kept";
import type { RemoteCtl } from "./state";

const RISK_RANK = { low: 0, medium: 1, high: 2 } as const;

/** Remote on a paired phone, as opposed to Remote inside Mini on the Mac. */
const onPhone = (ctl: RemoteCtl) => ctl.via !== "mini";

/** Requests whose answer is on its way: a second press, or the other button, does not answer one twice. */
const answering = new WeakMap<RemoteCtl["source"], Set<string>>();

export async function decide(ctl: RemoteCtl, req: RemotePendingRequest, decision: RemoteRequestDecision, answer?: { choiceId?: string; text?: string }): Promise<RemoteCommandResult> {
  const now = answering.get(ctl.source) ?? new Set<string>();
  answering.set(ctl.source, now);
  if (now.has(req.id)) return { ok: false, error: { code: "conflict", message: "Your answer is on its way." } };
  now.add(req.id);
  try { return await decideNow(ctl, req, decision, answer); } finally { now.delete(req.id); }
}
async function decideNow(ctl: RemoteCtl, req: RemotePendingRequest, decision: RemoteRequestDecision, answer?: { choiceId?: string; text?: string }): Promise<RemoteCommandResult> {
  ctl.haptic();
  if (needsPresence(decision) && onPhone(ctl) && !(await ctl.confirmPerson(presenceReason(req)))) {
    ctl.say("Nothing was allowed. It still needs you.", "info");
    return { ok: false, error: { code: "cancelled", message: "Face ID or your fingerprint did not confirm it." } };
  }
  const r = await ctl.send({ op: "decide_request", requestId: req.id, decision, ...(answer ? { answer } : {}) }, `req:${req.id}:${decision}${answer?.choiceId ? `:${answer.choiceId}` : ""}`, true);
  const over = r.ok ? null : answeredElsewhere(r.error?.message, req.kind === "question" ? "question" : decision);
  if (r.ok || over) ctl.patchSnapshot((s) => ({ ...s, requests: s.requests.filter((x) => x.id !== req.id) }));
  if (over) ctl.say(over, "info");
  else if (!r.ok) ctl.say(r.error?.message ?? "That did not work.", "err");
  else ctl.say(decision === "deny" ? "Not allowed" : decision === "answer" ? "Answered" : "Allowed once", "ok");
  return r;
}

/** What became of a request that was over before this answer came: given on the computer, on another phone, or here a moment ago. Null for any other trouble. */
export function answeredElsewhere(message: string | undefined, answer: "question" | RemoteRequestDecision): string | null {
  const how = /^this request is already (allowed|denied|expired)\b/i.exec(message ?? "")?.[1]?.toLowerCase();
  if (!how) return null;
  if (how === "expired") return "Its time ran out before your answer came, so nothing was done.";
  if (answer === "question") return how === "allowed" ? "This was answered already." : "This was put away already, without an answer.";
  const said = how === "allowed" ? "This was allowed already." : "This was answered already, with Don't allow.";
  return (answer === "deny") === (how === "denied") ? said : `${said} Your answer changed nothing.`;
}

export function actorName(ctl: RemoteCtl, req: RemotePendingRequest): string {
  const a = req.actor;
  if (a.name) return a.name;
  const app = (a.appId ?? req.appId) ? ctl.snapshot.apps.find((x) => x.id === (a.appId ?? req.appId)) : undefined;
  if (a.kind === "agent") return app && app.id !== AGENT_APP_ID ? `Agent in ${app.name}` : "Agent";
  if (app) return app.name;
  return a.kind === "user" ? "You" : a.kind === "external" ? "External agent" : a.kind;
}

/**
 * The form a request takes here, and Review for the lock form. Details are always shown inside Mini; on a phone with
 * details off, the card says only that something needs you until Review, which asks for Face ID or a fingerprint first.
 */
export function useRequestForm(ctl: RemoteCtl, req: RemotePendingRequest): { form: PhoneForm; review: () => Promise<void> } {
  const [revealed, setRevealed] = useState(false);
  const form = phoneForm(req, { details: revealed || !onPhone(ctl) || ctl.settings.requestDetails });
  const review = async () => {
    ctl.haptic();
    if (await ctl.confirmPerson("Show what this request does")) setRevealed(true);
    else ctl.say("The details stay hidden.", "info");
  };
  return { form, review };
}

/** The requests in the order they were asked, so one that arrives goes last and never takes another's place under a press. */
export const inAskedOrder = (reqs: readonly RemotePendingRequest[]): RemotePendingRequest[] => [...reqs].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

/**
 * The buttons a form offers, the safest first; Don't allow is never the primary button. Allow once waits half a second as it
 * appears, as what it allows changes, and as its card moves to another `place` in the list.
 */
function OfferButtons({ ctl, req, form, review, compact, place = 0 }: { ctl: RemoteCtl; req: RemotePendingRequest; form: PhoneForm; review: () => Promise<void>; compact?: boolean; place?: number }) {
  const ready = useGrantReady(JSON.stringify([req.id, place, form.form, form.title, form.cells.map((c) => c.text)]));
  const fb = (d: string) => ctl.feedback[`req:${req.id}:${d}`];
  const label = (o: string) => (compact ? `${o}: ${form.title}` : undefined);
  return (
    <>
      {form.offers.map((o) => o === "review" ? (
        compact
          ? <button type="button" class="tb-btn sm" aria-label={label(OFFER_LABEL.review)} onClick={() => void review()}><Icon name="eye" size={12} />{OFFER_LABEL.review}</button>
          : <Button kind="primary" size="sm" onClick={() => void review()}>{OFFER_LABEL.review}</Button>
      ) : o === "deny" ? (
        compact
          ? <button type="button" class="tb-btn sm danger" aria-label={label(OFFER_LABEL.deny)} title={label(OFFER_LABEL.deny)} onClick={() => void decide(ctl, req, "deny")}><FeedbackIcon state={fb("deny")} icon="x" size={12} />{OFFER_LABEL.deny}</button>
          : <Button kind="danger" size="sm" onClick={() => void decide(ctl, req, "deny")}><FeedbackIcon state={fb("deny")} />{OFFER_LABEL.deny}</Button>
      ) : (
        compact
          ? <button type="button" class="tb-btn sm ok" aria-label={label(OFFER_LABEL.once)} title={label(OFFER_LABEL.once)} disabled={!ready} onClick={() => void decide(ctl, req, "allow_once")}><FeedbackIcon state={fb("allow_once")} icon="check" size={12} />{OFFER_LABEL.once}</button>
          : <Button kind="primary" size="sm" disabled={!ready} onClick={() => void decide(ctl, req, "allow_once")}><FeedbackIcon state={fb("allow_once")} />{OFFER_LABEL.once}</Button>
      ))}
    </>
  );
}

/** The first request's buttons beside the Needs you pill in the strip: the same offers as its card. */
export function QuickOffers({ ctl, req }: { ctl: RemoteCtl; req: RemotePendingRequest }) {
  const { form, review } = useRequestForm(ctl, req);
  return <OfferButtons ctl={ctl} req={req} form={form} review={review} compact />;
}

/** A pending request. Actions get the stacked card with Don't allow and Allow once. `compact`: one row for the strip. `place`: where it stands in its list. */
export function RequestCard({ ctl, req, compact, place }: { ctl: RemoteCtl; req: RemotePendingRequest; compact?: boolean; place?: number }) {
  const now = useNow(ctl.visible, 1000);
  const [text, setText] = useKept(`answer:${req.id}`, "");
  const { form, review } = useRequestForm(ctl, req);
  const fb = (d: string) => ctl.feedback[`req:${req.id}:${d}`];
  const left = req.expiresAt - now;
  const question = req.kind === "question";
  const prompt = req.prompt || req.summary;
  const lock = !question && form.form === "lock";
  // Not said again under a title that starts with it ("Board wants to add an event (Schedule)").
  const by = actorName(ctl, req);
  const risk = req.card?.risk && RISK_RANK[req.card.risk] > RISK_RANK[req.risk] ? req.card.risk : req.risk;

  if (compact) {
    return (
      <div class="req-row" role="group" aria-label={question ? req.summary : form.stain ? `${form.title}. ${form.stain}` : form.title}>
        <span class="req-sum" title={question ? prompt : form.title}><Icon name={question ? "info" : "shield"} size={12} /><span class="req-words">{question ? prompt : form.title}</span></span>
        {/* Labs Stain: in the strip's one row, a small mark whose name is the hint; the full card says it in words. */}
        {!question && form.stain && <span class="req-stain-mark" role="img" aria-label={form.stain} title={form.stain} data-stain-hint="" />}
        {question && req.choices?.length ? req.choices.slice(0, 3).map((c) => (
          <button type="button" class="tb-btn sm" onClick={() => void decide(ctl, req, "answer", { choiceId: c.id })}><FeedbackIcon state={fb(`answer:${c.id}`)} />{c.label}</button>
        )) : question ? (
          <form class="req-inline" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void decide(ctl, req, "answer", { text: text.trim() }); }}>
            <input type="text" aria-label="Your answer" placeholder="Answer…" value={text} onInput={(e) => setText(e.currentTarget.value)} />
            <button type="submit" class="tb-btn sm ok" disabled={!text.trim()}><FeedbackIcon state={fb("answer")} icon="send" size={12} />Answer</button>
          </form>
        ) : <OfferButtons ctl={ctl} req={req} form={form} review={review} compact place={place} />}
      </div>
    );
  }

  return (
    <article class={`req card${lock ? "" : ` risk-${risk}`}`} aria-label={question ? req.summary : form.title}>
      <header class="req-head">
        <span class="req-kind"><Icon name={question ? "info" : req.kind === "capability" ? "key" : "shield"} size={14} /></span>
        <div class="req-title">
          <strong>{question ? prompt : form.title}</strong>
          {!lock && !form.title.startsWith(`${by} `) && <span class="muted">{by}</span>}
        </div>
        {!question && !lock && <Badge kind={riskKind(risk)}>{sentence(risk)} risk</Badge>}
        <span class={`req-exp${left < 60_000 ? " soon" : ""}`} title="Expires in">{left > 0 ? fmtCountdown(left) : "Expired"}</span>
      </header>
      {question ? (
        <div class="req-answer">
          {req.choices?.length ? (
            <div class="chips">
              {req.choices.map((c) => (
                <Chip title={c.description} lead={<FeedbackIcon state={fb(`answer:${c.id}`)} />} onClick={() => void decide(ctl, req, "answer", { choiceId: c.id })}>{c.label}</Chip>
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
        <>
          {lock ? (
            <p class="muted req-hidden">Details are hidden on this phone. Review asks for Face ID or your fingerprint.</p>
          ) : (
            <dl class="req-cells">
              {form.cells.map((c) => (
                <div key={c.label} class={`req-cell${c.unknown ? " unknown" : ""}`}>
                  <dt>{c.label}</dt>
                  <dd>{c.text}{c.fromAgent && <span class="muted"> (from the agent)</span>}</dd>
                </div>
              ))}
            </dl>
          )}
          {!lock && form.agentId && (
            <p class="req-agent-id" data-outside={form.agentId.outside ? "" : undefined} title={form.agentId.agent}>
              <span class="sr-only">Agent ID: </span>{form.agentId.text}
            </p>
          )}
          {!lock && form.stain && <p class="req-stain" data-stain-hint=""><span class="req-stain-mark" aria-hidden="true" />{form.stain}</p>}
          {form.note && <p class="req-note" role="note">{form.note}</p>}
          <div class="req-btns"><OfferButtons ctl={ctl} req={req} form={form} review={review} place={place} /></div>
        </>
      )}
    </article>
  );
}

export function NeedsList({ ctl, empty = true }: { ctl: RemoteCtl; empty?: boolean }) {
  const [kind, setKind] = useState<"all" | "approvals" | "questions">("all");
  const reqs = ctl.snapshot.requests;
  // A request that was answered leaves, and the ones under it close up. One that arrives by itself does not move anything.
  const list = useRef<HTMLDivElement>(null);
  const focused = ctl.target.app?.id;
  const questions = reqs.filter((r) => r.kind === "question").length;
  const approvals = reqs.length - questions;
  // Chips only help when both kinds are waiting; a filter left on a kind that has since emptied falls back to all.
  const both = questions > 0 && approvals > 0;
  const active = both ? kind : "all";
  const shown = reqs.filter((r) => active === "all" || (active === "questions") === (r.kind === "question"));
  const sorted = inAskedOrder(shown).sort((a, b) => Number(b.appId === focused) - Number(a.appId === focused));
  // The cards take their keys by order, so the keys are those of the cards as drawn.
  const keys = sorted.map((r) => r.id);
  useListMotion(list, keys, { selector: ":scope > article", view: active });
  useCame(list, keys, ":scope > article", active);
  if (!reqs.length) return empty ? <EmptyPanel size="inline" icon="check" title="Nothing needs you right now" /> : null;
  return (
    <>
      {both && (
        <ChipGroup label="Show requests" class="req-filter">
          <Chip size="sm" pressed={active === "all"} count={reqs.length} onClick={() => setKind("all")}>All</Chip>
          <Chip size="sm" pressed={active === "approvals"} count={approvals} onClick={() => setKind("approvals")}>Approvals</Chip>
          <Chip size="sm" pressed={active === "questions"} count={questions} onClick={() => setKind("questions")}>Questions</Chip>
        </ChipGroup>
      )}
      <div ref={list} class="req-list">{sorted.map((r, i) => <RequestCard key={r.id} ctl={ctl} req={r} place={i} />)}</div>
    </>
  );
}
