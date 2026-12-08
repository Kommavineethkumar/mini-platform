// The approval card (TRUST-SPEC.md section 5): one card for every request, four cells in a fixed order (What, Where,
// Cost, Undo), a risk edge with a word, the exact thing in a preview, and only the buttons the matrix allows.
// The card never takes focus by itself; the review dialog does, and puts it on Don't allow at high risk.
import "./approvalCard.css";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, textPx } from "@mini/kit";
import {
  CLICK_GUARD_MS, EXPIRY_CHOICES, RISK_CLASS_LABEL, RISK_WORD, UNDO_GLYPH, UNDO_TONE, cardKey, sentenceFor,
  type ApprovalCard, type CardCell, type Offer, type UndoCell,
} from "../state/trustModel";

const FLAG_TEXT: Record<string, string> = {
  injection: "A page asked the agent to do this. Only a one-time yes is possible during this task.",
  sudo: "Runs as administrator.",
  mixed_script: "This name mixes alphabets. It is shown exactly as written.",
  new_site: "First time on this site in this task.",
  outside_org: "Goes outside your organisation.",
  public: "Anyone can read it.",
  legacy_expired: "Your earlier yes for this has ended.",
};

/** Grant buttons stay disabled for 500 ms after the card mounts or its content changes (spec 5.10, click-through guard). */
export function useClickGuard(card: ApprovalCard): boolean {
  const key = cardKey(card);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    setArmed(false);
    const t = setTimeout(() => setArmed(true), CLICK_GUARD_MS);
    return () => clearTimeout(t);
  }, [key]);
  return armed;
}

function Cell({ term, c, undo }: { term: string; c: CardCell; undo?: UndoCell }) {
  return (
    <div class={`ac-cell${c.unknown ? " unknown" : ""}`}>
      <dt>{term}</dt>
      <dd>
        <span class="ac-head" title={c.text}>
          {undo && <span class={`ac-glyph ${UNDO_TONE[undo.state]}`} aria-hidden="true">{UNDO_GLYPH[undo.state]}</span>}
          {c.text}
        </span>
        {c.sub && <span class="ac-sub">{c.sub}</span>}
        {c.source === "agent" && <span class="ac-from">as the agent says</span>}
      </dd>
    </div>
  );
}

/** The card's body: who and risk, the because line, the four cells, the preview, and what the flags mean. */
export function ApprovalCardBody({ card, extra }: { card: ApprovalCard; extra?: ComponentChildren }) {
  const who = card.who.kind === "external" ? `Guest · ${card.who.name}${card.via === "mcp" ? " · via MCP" : ""}` : card.who.name;
  const riskLabel = card.riskClass ? RISK_CLASS_LABEL[card.riskClass] : undefined;
  return (
    <div class={`approval-card risk-${card.risk}`} role="group" aria-label={card.title}>
      <div class="ac-top">
        <span class={`ac-who ${card.who.kind}`}>{who}</span>
        {riskLabel && <span class="ac-class">{riskLabel}</span>}
        <span style={{ flex: 1 }} />
        <span class={`ac-risk ${card.risk}`}>{RISK_WORD[card.risk]}</span>
      </div>
      {card.because && <div class={`ac-because by-${card.because.by}`}>{card.because.text}</div>}
      <dl class="ac-cells">
        <Cell term="What" c={card.what} />
        <Cell term="Where" c={card.where} />
        <Cell term="Cost" c={card.cost} />
        <Cell term="Undo" c={card.undo} undo={card.undo} />
      </dl>
      {card.blocked && <div class="ac-note danger" role="note">{card.blocked}</div>}
      {card.flags.filter((f) => FLAG_TEXT[f]).map((f) => <div key={f} class={`ac-note ${f === "injection" || f === "sudo" ? "danger" : "warn"}`} role="note">{FLAG_TEXT[f]}</div>)}
      {card.preview && (
        <pre class={`ac-preview ${card.preview.kind}`} tabIndex={0} aria-label="Exactly what will happen">
          {card.preview.text}{card.preview.more ? `\n…and ${card.preview.more} more` : ""}
        </pre>
      )}
      {extra}
    </div>
  );
}

/** The buttons, in the card's order (Don't allow first). Grant buttons wait for the click-through guard. */
export function ApprovalCardButtons({ card, busy, armed, onPick }: { card: ApprovalCard; busy: boolean; armed: boolean; onPick: (o: Offer) => void }) {
  return (
    <>
      {card.offers.map((o) => (
        <Button key={o.id} kind={o.primary ? "primary" : o.id === "deny" && card.risk === "high" ? "danger" : undefined}
          class={`trust-offer trust-${o.id}${o.primary ? " trust-primary" : ""}`}
          disabled={busy || (o.id !== "deny" && !armed)} onClick={() => onPick(o)}
          title={o.id === "once" ? "Covers exactly what you see." : o.bound ? `Only ${o.bound}, until the task ends.` : undefined}>
          {o.label}
        </Button>
      ))}
    </>
  );
}

/**
 * "Always for this…" (spec 5.9): one sentence with the place and an end. The place is the request's own (the host binds the
 * line to it); the end is one of 1, 7, 30 or 90 days, never longer than the risk allows.
 */
export function ScopeSheet({ card, offer, action, place, busy, onConfirm, onCancel }: { card: ApprovalCard; offer: Offer; action: string; place: string; busy: boolean; onConfirm: (ms: number) => void; onCancel: () => void }) {
  const max = offer.maxExpiryMs ?? 0;
  const choices = EXPIRY_CHOICES.filter((ms) => ms <= max);
  const [ms, setMs] = useState(offer.defaultExpiryMs && choices.includes(offer.defaultExpiryMs) ? offer.defaultExpiryMs : choices[choices.length - 1]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus(); }, []);
  const days = Math.round(ms / 86_400_000);
  const until = new Date(Date.now() + ms).toLocaleDateString([], { day: "numeric", month: "long" });
  const sentence = `${sentenceFor({ decision: "allow", who: card.who.kind === "agent" ? "the agent" : card.who.name, kind: card.kind, action, whereLabel: place })}, until ${until} (${days} ${days === 1 ? "day" : "days"}).`;
  return (
    <div class="ac-sheet" ref={ref} role="group" aria-label="Always for this">
      <div class="ac-sentence">{sentence}</div>
      <div class="ac-chips" role="radiogroup" aria-label="Until">
        {choices.map((c) => {
          const d = Math.round(c / 86_400_000);
          return <button key={c} type="button" role="radio" aria-checked={c === ms} class={`ac-chip${c === ms ? " on" : ""}`} onClick={() => setMs(c)}>{d} {d === 1 ? "day" : "days"}</button>;
        })}
      </div>
      <div class="muted" style={{ fontSize: textPx(12) }}>It ends by itself and never renews. You can strike it any time in Settings, Agent and access.</div>
      <div class="ac-sheet-row">
        <Button onClick={onCancel} disabled={busy}>Back</Button>
        <Button kind="primary" disabled={busy} onClick={() => onConfirm(ms)}>Allow always for this</Button>
      </div>
    </div>
  );
}
