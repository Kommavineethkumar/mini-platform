// The approval card (TRUST-SPEC.md section 5): one card for every request, four cells in a fixed order (What, Where,
// Cost, Undo), a risk edge with a word, the exact thing in a preview, and only the buttons the matrix allows.
// The card never takes focus by itself; the review dialog does, and puts it on Don't allow at high risk.
import "./approvalCard.css";
import { useEffect, useRef, useState } from "preact/hooks";
import { Fragment, type ComponentChildren } from "preact";
import { Button, textPx } from "@mini/kit";
import {
  CLICK_GUARD_MS, EXPIRY_CHOICES, RISK_CLASS_LABEL, RISK_WORD, UNDO_GLYPH, UNDO_TONE, cardKey, guestBadge, guestWaiting, middleEllipsis, placeChoices,
  sentenceFor, stainNote, stainValueRows, waitLeft,
  type ApprovalCard, type CardCell, type CardFlag, type CardStainSwap, type Offer, type UndoCell,
} from "../state/trustModel";
import { StainKeptCardOpener } from "../pages/settings/StainKept";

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

/**
 * Grant buttons stay disabled for 500 ms after the card mounts or its content changes (spec 5.10, click-through guard), and
 * again whenever `again` changes: the review dialog bumps it as a sheet over the card closes ("See what Stain kept"), so a
 * second press meant for the sheet's own buttons never lands on a grant under it.
 */
export function useClickGuard(card: ApprovalCard, again = 0): boolean {
  const key = cardKey(card);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    setArmed(false);
    const t = setTimeout(() => setArmed(true), CLICK_GUARD_MS);
    return () => clearTimeout(t);
  }, [key, again]);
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
 * "Send to my address instead" on Mini's own card (Labs Stain): what the review dialog passes down. `own` is the person's own
 * signed-in addresses (at most three), `swapped` the swaps the host lists on the send, `canSwap` whether this card swaps on
 * this request at all (`swapsOnMiniCard`: never Mini's own Agent's, which has its own card). `error` is one plain line.
 */
export interface StainSwapControls {
  own: string[];
  swapped: CardStainSwap[];
  canSwap: boolean;
  busy: boolean;
  error?: string;
  onSwap: (from: string, to: string) => void;
  onUndo: () => void;
}

/**
 * "See what Stain kept" on the card (Labs Stain on): the review dialog passes it when the lab is on. It opens the sheet that
 * Settings › Labs › Stain opens (pages/settings/StainKept.tsx); `onClose` runs as that sheet closes. Looking decides nothing.
 */
export interface StainKeptLink {
  onClose?: () => void;
}

/** "Send to my address instead": one button for one own address, or a button that opens a short list of up to three. */
function SwapChoice({ from, swapTo, c }: { from: string; swapTo: string[]; c: StainSwapControls }) {
  const [open, setOpen] = useState(false);
  const [only] = swapTo;
  if (swapTo.length === 1 && only) {
    return (
      <Button size="sm" kind="ghost" class="ac-swap" disabled={c.busy} title={`Send to ${only} instead of ${from}`} label={`Send to my address instead: ${only}, in place of ${from}`}
        onClick={() => c.onSwap(from, only)}>Send to my address instead</Button>
    );
  }
  return (
    <span class="ac-swap-choice">
      <Button size="sm" kind="ghost" class="ac-swap" disabled={c.busy} expanded={open} label={`Send to my address instead, in place of ${from}`}
        onClick={() => setOpen((o) => !o)}>Send to my address instead…</Button>
      {open && (
        <ul class="ac-swap-list" aria-label="Your addresses">
          {swapTo.map((to) => (
            <li key={to}>
              <Button size="sm" class="ac-swap-to" disabled={c.busy} title={`Send to ${to} instead of ${from}`}
                onClick={() => { setOpen(false); c.onSwap(from, to); }}>{to}</Button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

/**
 * Under a stained note, the values the host matched to a page (`detail.stain.values`, Labs Stain), one plain line each:
 * "Marked: refunds@claims.example in to, from harbourferries.example", at most eight, then "and 3 more". A guest has no card
 * of its own that lists them, so this is where the person sees which value came from the page. Words only: no links, and
 * the choices don't depend on it. Nothing when the request carries no list and nothing was swapped.
 *
 * With `swap` (the review dialog), under each marked address a small "Send to my address instead" when the person has own
 * addresses, and for each swap made on the send "Swapped for {address} on this send. Mini still asks you to allow it." with
 * Undo swap (once, after the last: one undo puts the whole send back as it was asked). Allow once and Don't allow stay as they
 * are; a swap only changes the send they decide.
 *
 * With `kept` (the review dialog, Labs Stain on) and at least one "Marked:" line, a quiet "See what Stain kept" under the
 * lines opens the same sheet as Settings › Labs › Stain, over the card. It decides nothing and closes nothing; forgetting
 * there changes none of these lines, which say what was marked when the request was raised.
 */
function StainValues({ card, swap, kept }: { card: ApprovalCard; swap?: StainSwapControls; kept?: StainKeptLink }) {
  const rows = stainValueRows(card.stain, swap?.swapped ?? [], swap?.own ?? [], !!swap?.canSwap);
  if (!rows.length) return null;
  const lastSwap = rows.map((r) => r.kind).lastIndexOf("swapped");
  const swaps = rows.filter((r) => r.kind === "swapped").length;
  return (
    <>
      <ul class="ac-stain-values" aria-label="Values from a web page">
        {rows.map((row, i) => (
          <li key={i} class={row.kind === "swapped" ? "ac-swapped" : undefined}>
            <span>{row.text}</span>
            {swap && row.kind === "marked" && row.value && row.swapTo.length > 0 && <SwapChoice from={row.value} swapTo={row.swapTo} c={swap} />}
            {swap?.canSwap && i === lastSwap && (
              <Button size="sm" kind="ghost" class="ac-unswap" disabled={swap.busy} onClick={swap.onUndo}>{swaps > 1 ? "Undo swaps" : "Undo swap"}</Button>
            )}
          </li>
        ))}
      </ul>
      {kept && rows.some((r) => r.kind === "marked") && <div class="ac-stain-kept"><StainKeptCardOpener onClose={kept.onClose} /></div>}
      {swap?.error && <div class="ac-note warn ac-swap-error" role="alert">{swap.error}</div>}
    </>
  );
}

/**
 * The card's body: who and risk, the because line, the four cells, the preview, and what the flags mean. `refusal` is the plain
 * words for a decision the host just refused (`decideRefusal`), said on the card above the buttons it left. `swap`: "Send to my
 * address instead" under the marked values (`StainValues`). `kept`: "See what Stain kept" under them (Labs Stain on).
 */
export function ApprovalCardBody({ card, extra, refusal, swap, kept }: { card: ApprovalCard; extra?: ComponentChildren; refusal?: string; swap?: StainSwapControls; kept?: StainKeptLink }) {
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
            <StainValues card={card} swap={swap} kept={kept} />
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
