// The approval card (TRUST-SPEC.md section 5): one card for every request, four cells in a fixed order (What, Where,
// Cost, Undo), a risk edge with a word, the exact thing in a preview, and only the buttons the matrix allows.
// The card never takes focus by itself; the review dialog does, and puts it on Don't allow at high risk.
import "./approvalCard.css";
import { useEffect, useRef, useState } from "preact/hooks";
import { Fragment, type ComponentChildren } from "preact";
import { Button, textPx } from "@mini/kit";
import {
  CLICK_GUARD_MS, EXPIRY_CHOICES, RISK_CLASS_LABEL, RISK_WORD, UNDO_GLYPH, UNDO_TONE, cardKey, guestBadge, guestWaiting, middleEllipsis, placeChoices,
  sentenceFor, stainNote, stainValueLines, waitLeft,
  type ApprovalCard, type CardCell, type CardFlag, type Offer, type UndoCell,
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
/**
 * Flags whose note is shown in the danger tone: a page that steered the agent, or a call that runs as administrator. A stain
 * is calmer (the warn tone, with the hatch the design gives a stained value): nothing is wrong yet, it is where text came from.
 */
const DANGER_FLAGS = new Set<string>(["injection", "sudo"]);

/**
 * A flag's note. `stained` shows the host's note (`card.note`), or the same words built from the request's stain when the host
 * did not build the card (TRUST-HOST.md Part 2).
 */
function flagNote(card: ApprovalCard, f: CardFlag): string | undefined {
  if (f !== "stained") return FLAG_TEXT[f];
  const note = card.note?.trim() || (card.stain ? stainNote(card.stain) : "Has text from another site that would be sent on");
  return `${note.replace(/\.$/, "")}. Only a one-time yes is possible.`;
}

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

function Cell({ term, c, undo, extra }: { term: string; c: CardCell; undo?: UndoCell; extra?: ComponentChildren }) {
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
        {extra}
      </dd>
    </div>
  );
}

/**
 * "{agent} is waiting" with the time left before the request lapses, and how long its MCP session has run (spec 5.6, "External
 * agent enters a pane"). Ticks once a second while it is shown.
 */
function GuestWaiting({ card }: { card: ApprovalCard }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const line = guestWaiting(card);
  if (!line) return null;
  const started = card.guest?.sessionStartedAt;
  const ran = started !== undefined ? Math.max(0, Math.floor((now - started) / 60_000)) : undefined;
  return (
    <div class="ac-waiting" role="status">
      <span>{line}</span>
      <span class="ac-waiting-left"><time dateTime={new Date(card.expiresAt).toISOString()}>{waitLeft(card.expiresAt, now)}</time></span>
      {ran !== undefined && <span class="ac-waiting-session">MCP session · {ran < 1 ? "under a minute" : `${ran} min`}</span>}
    </div>
  );
}

/**
 * Under a stained note, the values the host matched to a page (`detail.stain.values`, Labs Stain), one plain line each:
 * "Marked: refunds@claims.example in to, from harbourferries.example", at most eight, then "and 3 more". A guest has no card
 * of its own that lists them, so this is where the person sees which value came from the page. Words only: no links, and
 * the choices don't depend on it. Nothing when the request carries no list.
 */
function StainValues({ card }: { card: ApprovalCard }) {
  const lines = stainValueLines(card.stain);
  if (!lines.length) return null;
  return (
    <ul class="ac-stain-values" aria-label="Values from a web page">
      {lines.map((l, i) => <li key={i}>{l}</li>)}
    </ul>
  );
}

/**
 * The card's body: who and risk, the because line, the four cells, the preview, and what the flags mean. `refusal` is the plain
 * words for a decision the host just refused (`decideRefusal`), said on the card above the buttons it left.
 */
export function ApprovalCardBody({ card, extra, refusal }: { card: ApprovalCard; extra?: ComponentChildren; refusal?: string }) {
  const who = guestBadge(card) ?? card.who.name;
  const riskLabel = card.riskClass ? RISK_CLASS_LABEL[card.riskClass] : undefined;
  return (
    // `data-mini-approval`: the remote hand (the paired phone's cursor) never presses anything in here (@mini/types/remoteHand).
    <div class={`approval-card risk-${card.risk}${card.who.kind === "external" ? " guest" : ""}`} role="group" aria-label={card.title} data-mini-approval="">
      <div class="ac-top">
        <span class={`ac-who ${card.who.kind}`}>{who}</span>
        {riskLabel && <span class="ac-class">{riskLabel}</span>}
        <span style={{ flex: 1 }} />
        <span class={`ac-risk ${card.risk}`}>{RISK_WORD[card.risk]}</span>
      </div>
      {card.because && <div class={`ac-because by-${card.because.by}`}>{card.because.text}</div>}
      {card.who.kind === "external" && <GuestWaiting card={card} />}
      <dl class="ac-cells">
        <Cell term="What" c={card.what} />
        <Cell term="Where" c={card.where} extra={card.agentId && (
          // Agent IDs (Labs): who the MCP call signs in as, said quietly. Information only: the buttons don't depend on it.
          <span class={`ac-agent-id${card.agentId.outside ? " outside" : ""}`} title={card.agentId.subject ?? card.agentId.agent}>{card.agentId.text}</span>
        )} />
        <Cell term="Cost" c={card.cost} />
        <Cell term="Undo" c={card.undo} undo={card.undo} />
      </dl>
      {card.blocked && <div class="ac-note danger" role="note">{card.blocked}</div>}
      {card.flags.map((f) => [f, flagNote(card, f)] as const).filter(([, note]) => note).map(([f, note]) => f === "stained"
        ? (
          <Fragment key={f}>
            <div class="ac-note warn ac-stain" role="note"><span class="ac-stain-mark" aria-hidden="true" /><span>{note}</span></div>
            <StainValues card={card} />
          </Fragment>
        )
        : <div key={f} class={`ac-note ${DANGER_FLAGS.has(f) ? "danger" : "warn"}`} role="note">{note}</div>)}
      {refusal && <div class="ac-note warn ac-refused" role="alert">{refusal}</div>}
      {card.preview && (
        <pre class={`ac-preview ${card.preview.kind}`} tabIndex={0} aria-label="Exactly what will happen">
          {card.preview.text}{card.preview.more ? `\n…and ${card.preview.more} more` : ""}
        </pre>
      )}
      {extra}
    </div>
  );
}

/**
 * The buttons, in the card's order (Don't allow first). Grant buttons wait for the click-through guard. Each sits in a box that
 * draws nothing (`.ac-verb`) and says it is an approval verb and which one, so the remote hand (the paired phone's cursor) may
 * press Don't allow and nothing else, wherever the dialog puts the buttons (@mini/types/remoteHand).
 */
export function ApprovalCardButtons({ card, busy, armed, onPick }: { card: ApprovalCard; busy: boolean; armed: boolean; onPick: (o: Offer) => void }) {
  return (
    <>
      {card.offers.map((o) => (
        <span key={o.id} class="ac-verb" data-mini-approval="" data-decision={o.id}>
          <Button kind={o.primary ? "primary" : o.id === "deny" && card.risk === "high" ? "danger" : undefined}
            class={`trust-offer trust-${o.id}${o.primary ? " trust-primary" : ""}`}
            disabled={busy || (o.id !== "deny" && !armed)} onClick={() => onPick(o)}
            title={o.id === "once" ? "Covers exactly what you see." : o.bound ? `Only ${o.bound}, until the task ends.` : undefined}>
            {o.label}
          </Button>
        </span>
      ))}
    </>
  );
}

/**
 * "Always for this…" (spec 5.9): one sentence with the place and an end, and two chips. Where: the request's own place (the
 * default) or a parent folder or domain the host accepts. Until: 1, 7, 30 or 90 days, never longer than the risk allows.
 * `onConfirm` gets the end and, when the person picked a parent, that parent (sent as `whereValue`).
 */
export function ScopeSheet({ card, offer, action, place, isSite, busy, onConfirm, onCancel }: { card: ApprovalCard; offer: Offer; action: string; place: string; isSite: boolean; busy: boolean; onConfirm: (ms: number, parent?: string) => void; onCancel: () => void }) {
  const max = offer.maxExpiryMs ?? 0;
  const choices = EXPIRY_CHOICES.filter((ms) => ms <= max);
  const [ms, setMs] = useState(offer.defaultExpiryMs && choices.includes(offer.defaultExpiryMs) ? offer.defaultExpiryMs : choices[choices.length - 1]);
  // A guest's Always is the pane (TRUST-HOST.md Part 5): "Let {agent} edit in {pane}", with no place to pick.
  const places = card.guest ? [] : placeChoices(place, isSite);
  const [where, setWhere] = useState(places[0] ?? place);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus(); }, []);
  const days = Math.round(ms / 86_400_000);
  const until = new Date(Date.now() + ms).toLocaleDateString([], { day: "numeric", month: "long" });
  // A guest's pane scope is bound to that one agent (constraints.agent), so it names the agent. Any other lasting yes is a
  // rule keyed by the kind of caller, so the sentence names who it really covers, as the ledger will: an external agent's
  // yes lets every external agent (CLI, MCP) do the same.
  const external = card.who.kind === "external";
  const who = card.who.kind === "agent" ? "the agent" : external && !card.guest ? "external agents" : card.who.name;
  const said = card.guest ? { kind: "guest" as const, action: card.guest.pattern, whereLabel: "Anywhere" } : { kind: card.kind, action, whereLabel: where };
  const sentence = `${sentenceFor({ decision: "allow", who, ...said })}, until ${until} (${days} ${days === 1 ? "day" : "days"}).`;
  const parent = places.length && where !== places[0] ? where : undefined;
  return (
    <div class="ac-sheet" ref={ref} role="group" aria-label="Always for this">
      <div class="ac-sentence" aria-live="polite">{sentence}</div>
      {places.length > 1 && (
        <div class="ac-chips" role="radiogroup" aria-label="Where">
          {places.map((p, i) => (
            <button key={p} type="button" role="radio" aria-checked={p === where} class={`ac-chip${p === where ? " on" : ""}`} title={p}
              aria-label={i === 0 ? `${p}, only here` : `${p}, and everything in it`} onClick={() => setWhere(p)}>{middleEllipsis(p, 32)}</button>
          ))}
        </div>
      )}
      <div class="ac-chips" role="radiogroup" aria-label="Until">
        {choices.map((c) => {
          const d = Math.round(c / 86_400_000);
          return <button key={c} type="button" role="radio" aria-checked={c === ms} class={`ac-chip${c === ms ? " on" : ""}`} onClick={() => setMs(c)}>{d} {d === 1 ? "day" : "days"}</button>;
        })}
      </div>
      {external && card.who.name && card.who.name !== "external agents" && (
        <div class="muted ac-who-note" style={{ fontSize: textPx(12) }}>This covers every external agent using the command line or MCP, not only {card.who.name}.</div>
      )}
      <div class="muted" style={{ fontSize: textPx(12) }}>It ends by itself and never renews. You can strike it any time in Settings, Agent and access.</div>
      <div class="ac-sheet-row">
        <Button onClick={onCancel} disabled={busy}>Back</Button>
        <Button kind="primary" disabled={busy} onClick={() => onConfirm(ms, parent)}>Allow always for this</Button>
      </div>
    </div>
  );
}
