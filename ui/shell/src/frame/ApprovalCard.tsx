// The approval card (TRUST-SPEC.md section 5): one card for every request, four cells in a fixed order (What, Where,
// Cost, Undo), a risk edge with a word, the exact thing in a preview, and only the buttons the matrix allows.
// The card never takes focus by itself; the review dialog does, and puts it on Don't allow at high risk.
import { inWords } from "../state/askedIn";
import "./approvalCard.css";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Fragment, type ComponentChildren } from "preact";
import { Button, LinkButton, listStep, useFocusScope } from "@mini/kit";
import {
  CLICK_GUARD_MS, EXPIRY_CHOICES, RISK_CLASS_LABEL, RISK_WORD, UNDO_GLYPH, UNDO_TONE, cardKey, guestBadge, guestWaiting, middleEllipsis, placeChoices,
  offerLabel, saysCost, sentenceFor, splitOffers, stainNote, stainValueRows, waitLeft,
  type ApprovalCard, type CardCell, type CardFlag, type CardStainSwap, type Offer, type UndoCell,
} from "../state/trustModel";
import { PLACES_LEAD, StainKeptCardOpener } from "../pages/settings/StainKept";
import { PLACES_GONE_LINE } from "../pages/requests/RequestStainPlaces";
import { useOpenFocusKept } from "./useStainPlaces";
import { openStainPlace, placeButton, placeFailedSaid, placeLabel, placeOpenedSaid, placeTitle, placeTrashSaid, type StainPlace } from "../state/stainPlaces";
import { numbersMasked } from "../state/stainNumber";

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
  if (f === "private") return card.private?.trim() || "Has something private that others would see.";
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
          {/* An address breaks before its port and after `://`, never inside a number someone has to read. */}
          {c.text.replace("://", "://\n").replace(/:\d{1,5}$/, "\n$&").split("\n").map((part, i) => (i ? <Fragment key={i}><wbr />{part}</Fragment> : part))}
        </span>
        {c.sub && <span class="ac-sub">{c.sub}</span>}
        {c.source === "agent" && <span class="ac-from">as the agent says</span>}
        {extra}
      </dd>
    </div>
  );
}

/**
 * "{agent} is waiting" with the time left before the request lapses, and how long the agent has been connected (spec 5.6, "External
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
      {ran !== undefined && <span class="ac-waiting-session">{ran < 1 ? "Connected for under a minute" : `Connected for ${ran} min`}</span>}
    </div>
  );
}

/**
 * "Send to my address instead" on Mini's own card (Labs Stain): what the review dialog passes down. `own` is the person's own
 * signed-in addresses (at most three), `swapped` the swaps the host lists on the send, `canSwap` whether this card swaps on
 * this request at all (`swapsOnMiniCard`: never Mini's own Agent's, which has its own card). `error` is one plain line.
 * `onSwap` and `onUndo` settle true once the send is rewritten, false when the host refused it (`error` then says why).
 */
export interface StainSwapControls {
  own: string[];
  swapped: CardStainSwap[];
  canSwap: boolean;
  busy: boolean;
  error?: string;
  onSwap: (from: string, to: string) => Promise<boolean>;
  onUndo: () => Promise<boolean>;
}

/**
 * "See what Stain kept" on the card (Labs Stain on): the review dialog passes it when the lab is on. It opens the sheet that
 * Settings › Labs › Stain opens (pages/settings/StainKept.tsx); `onClose` runs as that sheet closes. Looking decides nothing.
 */
export interface StainKeptLink {
  onClose?: () => void;
}

/**
 * Round eighty-two (Labs Stain): a marked value → the Agent's one line of where else its run put it
 * (state/stainCopies.ts `readStainCopies`). Words only.
 */
export type StainCopyLines = ReadonlyMap<string, string>;

/**
 * Round one hundred and sixteen (Labs Stain): a marked value → the notes and files the Agent had put it in
 * (frame/useStainPlaces.ts, the same read-only ask as What Stain kept), and how an Open opens one (the shell's own `openView`
 * by default; true when a view opened). An Open decides nothing and closes nothing.
 */
export interface StainPlacesOnCard {
  of: ReadonlyMap<string, readonly StainPlace[]>;
  open?: (p: StainPlace) => boolean;
}

/**
 * "Send to my address instead": one button for one own address, or a button that opens a short list of up to three. Pressing
 * an address in the list puts the focus back on the button that opened it before the list goes, so it never falls out of the
 * card; Escape in the open list closes the list only (it is the top Escape layer while open), never the dialog under it.
 */
function SwapChoice({ from, swapTo, c }: { from: string; swapTo: string[]; c: StainSwapControls }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const toggle = () => box.current?.querySelector<HTMLElement>(".ac-swap")?.focus();
  const [only] = swapTo;
  if (swapTo.length === 1 && only) {
    return (
      <Button size="sm" kind="ghost" class="ac-swap" disabled={c.busy} title={`Send to ${only} instead of ${from}`} label={`Send to my address instead: ${only}, in place of ${from}`}
        onClick={() => void c.onSwap(from, only)}>Send to my address instead</Button>
    );
  }
  return (
    <span class="ac-swap-choice" ref={box}>
      <Button size="sm" kind="ghost" class="ac-swap" disabled={c.busy} expanded={open} label={`Send to my address instead, in place of ${from}`}
        onClick={() => setOpen((o) => !o)}>Send to my address instead…</Button>
      {open && (
        <SwapList onEscape={() => { setOpen(false); toggle(); }}>
          {swapTo.map((to) => (
            <li key={to}>
              <Button size="sm" class="ac-swap-to" disabled={c.busy} title={`Send to ${to} instead of ${from}`}
                onClick={() => { toggle(); setOpen(false); void c.onSwap(from, to); }}>{to}</Button>
            </li>
          ))}
        </SwapList>
      )}
    </span>
  );
}

/** The open list of own addresses: an Escape layer over the dialog while it is on screen, and nothing else (no trap, no focus move). */
function SwapList({ onEscape, children }: { onEscape: () => void; children: ComponentChildren }) {
  const list = useRef<HTMLUListElement>(null);
  const esc = useRef(onEscape);
  esc.current = onEscape;
  useFocusScope(list, { onEscape: () => esc.current(), autofocus: false, restore: false });
  return <ul class="ac-swap-list" aria-label="Your addresses" ref={list}>{children}</ul>;
}

/** Where the focus goes once a swap, its undo or a refusal has settled and the card shows the send as it is now. */
type SwapFocus = "undo" | { swapBack: true } | { refused: string };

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
 * The keyboard place is kept: after a swap the focus is on Undo swap, after an undo on the first "Send to my address instead"
 * (or Don't allow when there is none, never a grant), after a refusal back on the button pressed. A polite status line says
 * what changed; a refusal is said by the alert line under the values.
 *
 * With `kept` (the review dialog, Labs Stain on) and at least one "Marked:" line, a quiet "See what Stain kept" under the
 * lines opens the same sheet as Settings › Labs › Stain, over the card. It decides nothing and closes nothing; forgetting
 * there changes none of these lines, which say what was marked when the request was raised.
 *
 * With `copies` (the review dialog, Labs Stain on, a send of one of Mini's own Agent's runs; round eighty-two), under a
 * marked value the Agent's one line of where else the run put it ("Also in this run: Notes (Create note), another send that
 * waits (Send mail)."), muted and read-only: no button, and the choices don't depend on it.
 *
 * With `places` (the review dialog, Labs Stain on; round one hundred and sixteen), under a marked value the Agent had put
 * into Mini, "The Agent put it in" and a quiet Open for each note or file, as What Stain kept shows them. An Open shows the
 * note or file beside what is in front and says so in the line under the values; it never decides or closes the card.
 * Round one hundred and seventy-six (round one hundred and seventy-three's gap): once an answer asked again took the card's
 * last places away, one muted line under the values says so in Requests' words (`PLACES_GONE_LINE`), and the list the
 * keyboard lands on is described by it; it goes once an answer lists a place again. A card that never showed a place says
 * nothing. Words only.
 */
function StainValues({ card, swap, kept, copies, places }: { card: ApprovalCard; swap?: StainSwapControls; kept?: StainKeptLink; copies?: StainCopyLines; places?: StainPlacesOnCard }) {
  const rows = stainValueRows(card.stain, swap?.swapped ?? [], swap?.own ?? [], !!swap?.canSwap);
  // The marked rows come first, one for each listed value, in the host's order.
  const marked = card.stain?.values ?? [];
  const list = useRef<HTMLUListElement>(null);
  const [said, setSaid] = useState("");
  const [placeSaid, setPlaceSaid] = useState("");
  const [focusTo, setFocusTo] = useState<SwapFocus | undefined>();
  const busy = !!swap?.busy;
  // While a swap or its undo runs, the row with the pressed button can go before the focus is placed: the list holds it
  // meanwhile (it takes focus from script only), so it never falls out of the card.
  const pending = useRef(false);
  useLayoutEffect(() => {
    const a = document.activeElement;
    if (pending.current && (!a || a === document.body)) list.current?.focus();
  });
  // A layout effect: the focus is in place before the review dialog's own initial-focus timers look where it is.
  useLayoutEffect(() => {
    if (busy || !focusTo) return;
    const ul = list.current;
    if (focusTo === "undo") ul?.querySelector<HTMLElement>(".ac-unswap")?.focus();
    else if ("swapBack" in focusTo) (ul?.querySelector<HTMLElement>(".ac-swap") ?? ul?.closest(".mini-dialog")?.querySelector<HTMLElement>(".trust-deny"))?.focus();
    else {
      const li = [...(ul?.children ?? [])].find((el) => el instanceof HTMLElement && el.dataset.from === focusTo.refused);
      li?.querySelector<HTMLElement>(".ac-swap")?.focus();
    }
    setFocusTo(undefined);
  }, [rows.length, busy, focusTo]);
  // Round one hundred and forty-three: the places asked again may take away the Open the keyboard was on; it stays in the row.
  useOpenFocusKept(list, ".ac-open-place", places?.of);
  // Round one hundred and seventy-six: whether this card has shown a place (the dialog is keyed by its request, so a new
  // request starts afresh); only then does an answer with none say the places went.
  const shownPlaces = useRef(false);
  const goneId = useId();
  if (!rows.length) return null;
  const [one] = swap?.swapped ?? [];
  const n = swap?.swapped.length ?? 0;
  const c: StainSwapControls | undefined = swap && {
    ...swap,
    onSwap: async (from, to) => {
      pending.current = true;
      const ok = await swap.onSwap(from, to).finally(() => { pending.current = false; });
      setSaid(ok ? `Swapped ${from} for ${to} on this send. Mini still asks you to allow it.` : "");
      setFocusTo(ok ? "undo" : { refused: from });
      return ok;
    },
    onUndo: async () => {
      pending.current = true;
      const ok = await swap.onUndo().finally(() => { pending.current = false; });
      setSaid(!ok ? "" : n > 1 ? `Put ${n} addresses back on this send. Mini still asks you to allow it.` : `Put ${one?.from ?? "the address"} back on this send. Mini still asks you to allow it.`);
      setFocusTo(ok ? { swapBack: true } : "undo");
      return ok;
    },
  };
  const also = rows.map((row, i) => (row.kind === "marked" && copies ? copies.get(marked[i]?.value ?? "") : undefined));
  const went = rows.map((row, i) => (row.kind === "marked" && places ? places.of.get(marked[i]?.value ?? "") : undefined));
  const anyPlace = went.some((w) => !!w?.length);
  if (anyPlace) shownPlaces.current = true;
  const placesGone = !!places && !anyPlace && shownPlaces.current;
  // An Open only shows the note or file beside what is in front: the card stays, nothing is decided, and the keyboard stays
  // on the button (put back there if the opened view took it). A note in Trash is not opened; the line says where it is.
  const openPlace = (p: StainPlace, btn: EventTarget | null) => {
    if (busy) return;
    if (p.app === "notes" && p.trashed) { setPlaceSaid(placeTrashSaid(p)); return; }
    const opened = (places?.open ?? openStainPlace)(p);
    setPlaceSaid(opened ? placeOpenedSaid(p) : placeFailedSaid(p));
    if (btn instanceof HTMLElement) setTimeout(() => { if (btn.isConnected && document.activeElement !== btn) btn.focus(); }, 0);
  };
  const lastSwap = rows.map((r) => r.kind).lastIndexOf("swapped");
  const swaps = rows.filter((r) => r.kind === "swapped").length;
  const undoName = n > 1 ? `Undo all ${n} swaps on this send` : `Undo swap: put ${one?.from ?? "the address"} back on this send`;
  return (
    <>
      <ul class="ac-stain-values" aria-label="Values from a web page" aria-describedby={placesGone ? goneId : undefined} ref={list} tabIndex={-1}>
        {rows.map((row, i) => (
          <li key={i} class={row.kind === "swapped" ? "ac-swapped" : undefined} data-from={row.kind === "marked" ? row.value : undefined}>
            <span>{row.text}</span>
            {also[i] && <span class="ac-stain-copies">{also[i]}</span>}
            {went[i]?.length ? (
              <span class="ac-stain-places" data-stain-places="">
                <span>{PLACES_LEAD}</span>
                {went[i]?.map((p) => (
                  <LinkButton key={p.app === "notes" ? p.note : p.path} tone="muted" size="sm" class="ac-open-place" disabled={busy} label={placeLabel(p)}
                    title={placeTitle(p)} onClick={(e: Event) => openPlace(p, e.currentTarget)}>{placeButton(p)}</LinkButton>
                ))}
              </span>
            ) : null}
            {c && row.kind === "marked" && row.value && row.swapTo.length > 0 && <SwapChoice from={row.value} swapTo={row.swapTo} c={c} />}
            {c?.canSwap && i === lastSwap && (
              <Button size="sm" kind="ghost" class="ac-unswap" disabled={c.busy} label={undoName} onClick={() => void c.onUndo()}>{swaps > 1 ? "Undo swaps" : "Undo swap"}</Button>
            )}
          </li>
        ))}
      </ul>
      {placesGone && <p id={goneId} class="ac-stain-places-gone" data-stain-places-gone="">{PLACES_GONE_LINE}</p>}
      {kept && rows.some((r) => r.kind === "marked") && <div class="ac-stain-kept"><StainKeptCardOpener onClose={kept.onClose} /></div>}
      {swap?.error && <div class="ac-note warn ac-swap-error" role="alert">{swap.error}</div>}
      {swap && <span class="sr-only" role="status">{said}</span>}
      {places && <div class="ac-stain-places-said" role="status" data-stain-places-said="">{placeSaid}</div>}
    </>
  );
}

/**
 * What a call that is asked every time will do (`card.facts`, CONTRACT § 4.2): the lists side by side, each line whole, and the
 * sentences under them. Shared with the Requests page, so the person reads the same thing wherever they answer.
 */
export function CardFacts({ card }: { card: Pick<ApprovalCard, "facts" | "factNotes"> }) {
  if (!card.facts?.length) return null;
  return (
    <div class="ac-facts">
      <div class="ac-lists">
        {card.facts.map((f) => (
          <section key={f.title} aria-label={f.title}>
            <h4>{f.title}</h4>
            <ul>{f.lines.map((l, i) => <li key={i}>{l}</li>)}{f.more ? <li class="ac-more">and {f.more} more</li> : null}</ul>
          </section>
        ))}
      </div>
      {card.factNotes?.map((n) => <p key={n}>{n}</p>)}
    </div>
  );
}

/** What the card warns of, without the values a stained one lists. Shared with the Requests page, so that no warning is left out there. */
export function CardWarnings({ card }: { card: ApprovalCard }) {
  return (
    <>
      {card.blocked && <div class="ac-note danger" role="note">{card.blocked}</div>}
      {card.flags.map((f) => [f, flagNote(card, f)] as const).filter(([, note]) => note).map(([f, note]) => <div key={f} class={`ac-note ${DANGER_FLAGS.has(f) ? "danger" : "warn"}`} role="note">{note}</div>)}
    </>
  );
}

/**
 * The card's body: who and risk, the because line, the four cells, the preview, and what the flags mean. `refusal` is the plain
 * words for a decision the host just refused (`decideRefusal`), said on the card above the buttons it left. `swap`: "Send to my
 * address instead" under the marked values (`StainValues`). `kept`: "See what Stain kept" under them (Labs Stain on).
 * `copies`: where else the run put each marked value, one read-only line each (Labs Stain on, round eighty-two).
 * `places`: the notes and files the Agent had put each marked value into, with an Open for each (Labs Stain on, round one
 * hundred and sixteen).
 */
export function ApprovalCardBody({ card, extra, refusal, swap, kept, copies, places, from }: { card: ApprovalCard; /** The chat or bot that asks (state/askedIn.ts). */ from?: string; extra?: ComponentChildren; refusal?: string; swap?: StainSwapControls; kept?: StainKeptLink; copies?: StainCopyLines; places?: StainPlacesOnCard }) {
  const who = guestBadge(card) ?? card.who.name;
  const riskLabel = card.riskClass ? RISK_CLASS_LABEL[card.riskClass] : undefined;
  return (
    // `data-mini-approval`: the remote hand (the paired phone's cursor) never presses anything in here (@mini/types/remoteHand).
    <div class={`approval-card risk-${card.risk}${card.who.kind === "external" ? " guest" : ""}`} role="group" aria-label={card.title} data-mini-approval="">
      <div class="ac-top">
        <span class={`ac-who ${card.who.kind}`}>{who}</span>
        {from && <span class="ac-from">{inWords(from)}</span>}
        {riskLabel && <span class="ac-class">{riskLabel}</span>}
        <span style={{ flex: 1 }} />
        <span class={`ac-risk ${card.risk}`}>{RISK_WORD[card.risk]}</span>
      </div>
      {card.because && <div class={`ac-because by-${card.because.by}`}>{card.because.text}</div>}
      {card.who.kind === "external" && <GuestWaiting card={card} />}
      <dl class="ac-cells" data-n={saysCost(card) ? undefined : 3}>
        <Cell term="What" c={card.what} />
        <Cell term="Where" c={card.where} extra={card.agentId && (
          // Agent IDs (Labs): who the MCP call signs in as, said quietly. Information only: the buttons don't depend on it.
          <span class={`ac-agent-id${card.agentId.outside ? " outside" : ""}`} title={card.agentId.subject ?? card.agentId.agent}>{card.agentId.text}</span>
        )} />
        {saysCost(card) && <Cell term="Cost" c={card.cost} />}
        <Cell term="Undo" c={card.undo} undo={card.undo} />
      </dl>
      <CardFacts card={card} />
      {card.blocked && <div class="ac-note danger" role="note">{card.blocked}</div>}
      {card.flags.map((f) => [f, flagNote(card, f)] as const).filter(([, note]) => note).map(([f, note]) => f === "stained"
        ? (
          <Fragment key={f}>
            <div class="ac-note warn ac-stain" role="note"><span class="ac-stain-mark" aria-hidden="true" /><span>{note}</span></div>
            <StainValues card={card} swap={swap} kept={kept} copies={copies} places={places} />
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
 * The buttons, in the card's order (Don't allow first): the no, the one-time yes and the card's default, and behind "More ways to
 * allow" the longer ones (`splitOffers`). Grant buttons wait for the click-through guard, and wait it again as the longer ones show. Each sits in a box that
 * draws nothing (`.ac-verb`) and says it is an approval verb and which one, so the remote hand (the paired phone's cursor) may
 * press Don't allow and nothing else, wherever the dialog puts the buttons (@mini/types/remoteHand).
 */
export function ApprovalCardButtons({ card, busy, armed, onPick, more, onMore }: { card: ApprovalCard; busy: boolean; armed: boolean; onPick: (o: Offer) => void; more: boolean; onMore: () => void }) {
  const split = splitOffers(card.offers);
  // The button goes once pressed. The keyboard waits on Don't allow, the one button that is never held, and moves on to the first
  // of the ways that came once they may be pressed.
  const moving = useRef<"" | "pressed" | "held">("");
  const first = split.more[0];
  const at = (id: string) => document.querySelector<HTMLElement>(`.mini-dialog .trust-${id}`);
  useLayoutEffect(() => {
    if (!more || !moving.current) return;
    if (moving.current === "pressed") at("deny")?.focus();
    if (!armed) { moving.current = "held"; return; }
    if (moving.current !== "held") return;
    moving.current = "";
    if (first && document.activeElement === at("deny")) at(first.id)?.focus();
  }, [more, armed]);
  return (
    <>
      {(more ? [...split.main, ...split.more] : split.main).map((o) => (
        <span key={o.id} class="ac-verb" data-mini-approval="" data-decision={o.id}>
          <Button kind={o.primary ? "primary" : o.id === "deny" && card.risk === "high" ? "danger" : undefined}
            class={`trust-offer trust-${o.id}${o.primary ? " trust-primary" : ""}`}
            disabled={busy || (o.id !== "deny" && !armed)} onClick={() => onPick(o)}
            title={o.id === "once" ? "Covers exactly what you see." : o.bound ? `Only ${numbersMasked(o.bound)}, until the task ends.` : undefined}>
            {offerLabel(card.kind, o)}
          </Button>
        </span>
      ))}
      {!more && split.more.length > 0 && (
        <span class="ac-verb" data-mini-approval="" data-decision="more">
          <Button kind="ghost" class="trust-more" expanded={false} disabled={busy || !armed} onClick={() => { moving.current = "pressed"; onMore(); }}>More ways to allow</Button>
        </span>
      )}
    </>
  );
}

/** One choice in a `RadioChoices` group: `face` is what it shows; `label`, when given, is its name for assistive tech. */
export interface RadioChoice<T> { value: T; face: ComponentChildren; label?: string; title?: string }

/**
 * A radio group with one Tab stop (WAI-ARIA radio group): the checked radio takes Tab, or the first one while none is
 * checked; the arrow keys (either axis, wrapping), Home and End move to a choice and choose it. Each radio is a button
 * with `itemClass`, plus `on` while checked. Shared by the scope sheet's chips and a question's choices (the review
 * dialog in frame/Overlays.tsx and the Requests page), so the same control reads and behaves the same everywhere.
 */
export function RadioChoices<T extends string | number>({ label, items, value, onChange, class: cls, itemClass, disabled }: {
  label: string; items: RadioChoice<T>[]; value: T | undefined; onChange: (v: T) => void; class?: string; itemClass: string; disabled?: boolean;
}) {
  const at = items.findIndex((it) => it.value === value);
  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled || e.altKey || e.ctrlKey || e.metaKey) return;
    const radios = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="radio"]')];
    const from = radios.indexOf(e.target as HTMLElement);
    const key = e.key === "ArrowRight" ? "ArrowDown" : e.key === "ArrowLeft" ? "ArrowUp" : e.key;
    const n = listStep(key, from >= 0 ? from : at, items.length, true);
    if (n === null) return;
    e.preventDefault();
    const next = items[n];
    if (next && n !== at) onChange(next.value);
    radios[n]?.focus();
  };
  return (
    <div class={cls} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {items.map((it, i) => (
        <button key={it.value} type="button" role="radio" aria-checked={i === at} class={i === at ? `${itemClass} on` : itemClass}
          tabIndex={i === at || (at < 0 && i === 0) ? 0 : -1} aria-label={it.label} title={it.title} disabled={disabled} onClick={() => onChange(it.value)}>
          {it.face}
        </button>
      ))}
    </div>
  );
}

/**
 * "Allow for a while…" (spec 5.9): one sentence with the place and an end, and two chips. Where: the request's own place (the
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
  // An Escape layer over the review dialog: Escape steps back to the card (as Back does) instead of closing the review.
  // Read through refs, since the scope keeps the options it was mounted with.
  const back = useRef({ onCancel, busy });
  back.current = { onCancel, busy };
  useFocusScope(ref, { onEscape: () => back.current.onCancel(), canEscape: () => !back.current.busy, autofocus: false, restore: false });
  const days = Math.round(ms / 86_400_000);
  const until = new Date(Date.now() + ms).toLocaleDateString([], { day: "numeric", month: "long" });
  // A guest's pane scope is bound to that one agent (constraints.agent), so it names the agent. Any other lasting yes is a
  // rule keyed by the kind of caller, so the sentence names who it really covers, as the ledger will: an external agent's
  // yes lets every external agent (CLI, MCP) do the same.
  const external = card.who.kind === "external";
  const who = card.who.kind === "agent" ? "the agent" : external && !card.guest ? "external agents" : card.who.name;
  // Round two hundred and twenty-one: a place from the call is shown with a card or routing number masked; the place the
  // decision binds to (`onConfirm`) is the place as asked.
  const said = card.guest ? { kind: "guest" as const, action: card.guest.pattern, whereLabel: "Anywhere" } : { kind: card.kind, action, whereLabel: numbersMasked(where) };
  const sentence = `${sentenceFor({ decision: "allow", who, ...said })}, until ${until} (${days} ${days === 1 ? "day" : "days"}).`;
  const parent = places.length && where !== places[0] ? where : undefined;
  return (
    <div class="ac-sheet" ref={ref} role="group" aria-label="Allow for a while">
      <div class="ac-sentence" aria-live="polite">{sentence}</div>
      {places.length > 1 && (
        <RadioChoices label="Where" class="ac-chips" itemClass="ac-chip" value={where} onChange={setWhere}
          items={places.map((p, i) => ({
            value: p, face: middleEllipsis(numbersMasked(p), 32), title: numbersMasked(p),
            label: i === 0 ? `${numbersMasked(p)}, only here` : `${numbersMasked(p)}, and everything in it`,
          }))} />
      )}
      <RadioChoices label="Until" class="ac-chips" itemClass="ac-chip" value={ms} onChange={setMs}
        items={choices.map((c) => { const d = Math.round(c / 86_400_000); return { value: c, face: `${d} ${d === 1 ? "day" : "days"}` }; })} />
      {external && card.who.name && card.who.name !== "external agents" && (
        <div class="muted ac-who-note" style={{ fontSize: "var(--fs-sm)" }}>This covers every connected agent, not only {card.who.name}.</div>
      )}
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>It ends by itself and never renews. You can take it back any time in Settings › Agent › Access.</div>
      <div class="ac-sheet-row">
        <Button onClick={onCancel} disabled={busy}>Back</Button>
        <Button kind="primary" disabled={busy} onClick={() => onConfirm(ms, parent)}>{`Allow for ${days} ${days === 1 ? "day" : "days"}`}</Button>
      </div>
    </div>
  );
}
