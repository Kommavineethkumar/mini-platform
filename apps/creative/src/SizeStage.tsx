// Sizing the work on the screen (sizes.ts, useSizes.tsx): the table above the board where a card is sized, the window that picks which
// cards, and a card's size where the board shows it.
//
// The table goes card by card. Everyone chooses from the same row of sizes; the people sit above it with their choice face down, and all
// of them turn over together. Then the row says how many chose each size, and the same press that chose now picks the size to keep.
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Avatar, Button, Checkbox, Dialog, Icon, IconButton, LinkButton, modPressed, RadioGroup, Select } from "@mini/kit";
import { CardWords } from "./CardWords";
import { oneLine, type CardView, type Lane, type LaneView } from "./model";
import {
  pickText, SCALE_HINT, SCALE_NAME, SCALES, sizeSaid, sizeShort, SIZES, SIZING_MAX, sizeText, spreadText, stepFrom, totalOf, UNSURE, withoutText,
  type Scale, type Seat, type Sizes,
} from "./sizes";
import { SizesContext, type SizingHere } from "./useSizes";
import type { Took } from "./useCardDetails";
import "./sizes.css";

export const SIZE_WORK = "Size the work";
export const STOP_SIZING = "Stop sizing";
/** The most people drawn at the table; the rest are counted. */
const SEATS = 14;

// ------------------------------------------------------------------ on the board

/** What a lane's cards come to together, under its name. */
export function LaneTotal({ cards }: { cards: readonly { id: string }[] }) {
  const b = useContext(SizesContext), total = b ? totalOf(cards, b.sizes) : null;
  return total ? <p class="lane-total" title={total.without > 0 ? withoutText(total.without) : undefined}><Icon name="layers" size={12} /><span>{total.text}</span>{total.without > 0 && <span class="muted">{`, ${total.without} not sized`}</span>}</p> : null;
}

/** What the whole session comes to, after its count of cards. */
export function BoardTotal({ lanes }: { lanes: readonly LaneView[] }) {
  const b = useContext(SizesContext), total = b ? totalOf(lanes.flatMap((l) => l.cards), b.sizes) : null;
  return total && <>{` · ${total.text}`}</>;
}

/** The card everyone is sizing now says so. */
export function SizingNow({ id }: { id: string }) {
  return useContext(SizesContext)?.on === id ? <span class="size-now">Being sized</span> : null;
}

/** A card's size in the window of its details: chosen by hand, or taken off. */
export function CardSizePick({ id, took }: { id: string; took: (t: Took) => void }) {
  const b = useContext(SizesContext), has = b?.sizes.get(id), [other, setOther] = useState<Scale | null>(null);
  if (!b) return null;
  const scale = other ?? has?.scale ?? b.scale, now = has?.scale === scale ? has.size : null;
  const give = (size: string | null) => { if (size !== now) took(b.give(id, scale, size)); };
  return (
    <section class="detail-size" aria-label="Size">
      <h3 class="detail-h">Size{has && <span class="muted">{has.people > 1 ? `${sizeText(has.scale, has.size)}, chosen by ${has.people}` : sizeText(has.scale, has.size)}</span>}</h3>
      <RadioGroup label="Size" class="size-chips">
        {/* biome-ignore lint/a11y/useSemanticElements: chips in a roving radio group, as in the report's choices */}
        <button type="button" role="radio" aria-checked={!has} aria-label="No size" title="No size" class="size-chip" onClick={() => { if (has) took(b.give(id, has.scale, null)); }}>None</button>
        {SIZES[scale].map((s) => (
          // biome-ignore lint/a11y/useSemanticElements: chips in a roving radio group, as in the report's choices
          <button key={s} type="button" role="radio" aria-checked={now === s} aria-label={sizeText(scale, s)} class="size-chip" onClick={() => give(s)}>{sizeShort(s)}</button>
        ))}
      </RadioGroup>
      <Select ariaLabel="Measured in" value={scale} options={SCALES.map((s) => ({ value: s, label: SCALE_NAME[s] }))} onChange={(s) => setOther(s)} width="100%" />
    </section>
  );
}

// ------------------------------------------------------------------ the table

/** Somebody at the table: their choice face down, then turned over. `end`: theirs is the smallest or the largest. */
function SeatCard({ seat, i, scale, open, names, end }: { seat: Seat; i: number; scale: Scale; open: boolean; names: boolean; end: "low" | "high" | null }) {
  const name = !names ? (seat.me ? "You" : "Someone") : seat.me ? "You" : seat.person.name, short = name.split(/\s+/)[0] ?? name;
  const says = open ? (seat.pick === null ? "did not choose" : `chose ${pickText(scale, seat.pick).toLowerCase()}`) : seat.chose ? "chosen" : "still choosing";
  return (
    <li class="size-seat" data-chose={seat.chose ? "" : undefined} data-open={open && seat.pick !== null ? "" : undefined} data-end={open ? end ?? undefined : undefined} style={{ "--i": i } as JSX.CSSProperties} title={`${name}: ${says}`}>
      <span class="size-flip" aria-hidden="true">
        <span class="size-back"><Icon name={seat.chose ? "check" : "more"} size={14} /></span>
        <span class="size-face">{open && seat.pick !== null ? sizeShort(seat.pick) : ""}</span>
      </span>
      <span class="size-who" aria-hidden="true">{names && <Avatar name={seat.person.name} size={16} />}<span class="ell">{short}</span></span>
      <span class="sr-only">{`${name}: ${says}`}</span>
    </li>
  );
}

const dots = (n: number): readonly number[] => Array.from({ length: Math.min(n, 5) }, (_, i) => i);

export interface SizeStageProps {
  round: SizingHere; sizes: Sizes;
  /** The cards this person has on the board, and the lane each is in. */
  lanes: readonly LaneView[];
  me: string;
  /** Whether this person may choose (not while they only look), and whether they may show, keep and go on. */
  canChoose: boolean; canRun: boolean;
  /** Names off (namesOff.ts): who chose what is not said. */
  names: boolean;
  onDetails: (card: string) => void;
}

export function SizeStage({ round, sizes, lanes, me, canChoose, canRun, names, onDetails }: SizeStageProps) {
  const t = round.table, [keeping, setKeeping] = useState<string | null>(null), [folded, setFolded] = useState(false);
  const box = useRef<HTMLElement>(null), inside = useRef(false);
  const turn = t?.s.turn ?? 0, open = t?.open === true;
  useEffect(() => { setKeeping(null); }, [turn, open]);
  // The buttons change with each step, so the keyboard goes on to the next thing to press instead of falling off the page.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !inside.current || (document.activeElement !== document.body && document.activeElement !== null)) return;
    (el.querySelector<HTMLElement>(".size-next") ?? el.querySelector<HTMLElement>('.size-deck [tabindex="0"]') ?? el).focus();
  });
  useEffect(() => {
    const seen = (e: FocusEvent) => { inside.current = box.current?.contains(e.target as Node) === true; };
    document.addEventListener("focusin", seen);
    return () => document.removeEventListener("focusin", seen);
  }, []);
  // Whoever has just started goes on by keyboard where the first card is; everyone else keeps the place they are in.
  useEffect(() => {
    if (!t || t.s.by.id !== me || Date.now() - t.s.at > 1500) return;
    const go = setTimeout(() => box.current?.querySelector<HTMLElement>('.size-deck [tabindex="0"]')?.focus({ preventScroll: true }), 260);
    return () => clearTimeout(go);
  }, [t?.s.at]);
  if (!t) return null;
  const { s } = t, views = new Map(lanes.flatMap((l) => l.cards.map((c) => [c.id, { c, lane: l.lane }] as const))), there = (id: string) => views.has(id);
  const list = s.cards.filter(there), at = list.indexOf(s.on), on = views.get(s.on), done = s.on === "";
  const undoKey = (e: KeyboardEvent) => {
    if (!modPressed(e) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z" || !round.kept || !canRun) return;
    e.preventDefault(); e.stopPropagation(); round.undo();
  };
  const kept = round.kept && canRun && <span class="size-kept"><Icon name="check" size={14} /><span class="ell">{`${round.kept.text}: ${oneLine(views.get(round.kept.card)?.c.card.text ?? "", 36)}`}</span><LinkButton size="inline" onClick={round.undo}>Undo</LinkButton></span>;
  const where = done ? "Done" : `Card ${Math.max(at, 0) + 1} of ${list.length || 1}`;
  const head = (
    <div class="size-head">
      <span class="size-title"><Icon name="layers" size={14} /><strong>{SIZE_WORK}</strong></span>
      <span class="muted num">{where}</span>
      <span class="size-way" aria-hidden="true">{list.length <= 24 && list.map((id) => <i key={id} data-now={id === s.on ? "" : undefined} data-sized={(sizes.get(id)?.at ?? 0) > s.at ? "" : undefined} />)}</span>
      <span class="grow" />
      {folded && !done && !open && canChoose && <span class="muted">{t.mine === null ? "Your turn to choose" : "You have chosen"}</span>}
      <IconButton icon={folded ? "down" : "up"} size={14} label={folded ? "Open the table" : "Fold the table away"} expanded={!folded} onClick={() => setFolded(!folded)} />
      {canRun && !done && <IconButton icon="x" size={14} label={STOP_SIZING} onClick={round.finish} />}
    </div>
  );
  const stage = (inner: JSX.Element | null) => (
    <section ref={box} class="size-stage" data-folded={folded ? "" : undefined} data-open={open && !done ? "" : undefined} aria-label={SIZE_WORK} tabIndex={-1} onKeyDown={undoKey}>{head}{!folded && inner}</section>
  );

  if (done) {
    const sized = list.filter((id) => sizes.has(id)), total = totalOf(list.map((id) => ({ id })), sizes);
    return stage(
      <div class="size-end">
        <p class="size-sum"><strong>{total?.text ?? "No sizes yet"}</strong><span class="muted">{list.length === 0 ? "The cards of this round are gone" : sized.length === list.length ? (list.length === 1 ? "The card has a size" : `All ${list.length} cards have a size`) : `${sized.length} of ${list.length} cards have a size`}</span></p>
        <ul class="size-lanes">{lanes.flatMap((l) => { const of = totalOf(l.cards, sizes); return of ? [<li key={l.lane.id}><span class="ell">{l.lane.title}</span><b>{of.text}</b></li>] : []; })}</ul>
        <div class="size-foot">
          {kept}
          <span class="grow" />
          {canRun ? <><Button size="sm" kind="ghost" onClick={() => round.step(-1)}>Back to the last card</Button><Button size="sm" kind="primary" class="size-next" onClick={round.finish}>Done</Button></> : <span class="muted">Whoever runs this will close it</span>}
        </div>
      </div>,
    );
  }

  const x = t.spread, says = x ? spreadText(s.scale, x, me, names) : "", keep = keeping ?? x?.likely ?? null;
  const all = t.waiting === 0, more = t.seats.length - SEATS, last = stepFrom(s, 1, there) === "";
  const endOf = (seat: Seat): "low" | "high" | null => (!x || x.how !== "far" || seat.pick === null ? null : seat.pick === x.low?.size ? "low" : seat.pick === x.high?.size ? "high" : null);
  const status = t.alone ? (open ? "" : canChoose ? "Only you are here, so your choice shows at once." : "Nobody is choosing yet.")
    : `${t.chosen === 0 ? "Nobody has chosen yet" : all ? "Everyone has chosen" : `${t.chosen} of ${t.seats.length} have chosen`}`;
  const deckFor = open ? (canRun ? "keep" : null) : canChoose ? "choose" : null;
  const chosen = deckFor === "keep" ? keep : t.mine;
  const press = (v: string) => { if (deckFor === "keep") { if (v !== UNSURE) setKeeping(v); } else round.choose(v === t.mine ? null : v); };
  const sizesHere = [...SIZES[s.scale], ...(deckFor === "keep" && !x?.unsure.length ? [] : [UNSURE])];
  return stage(
    <div class="size-table" key={s.on}>
      <div class="size-card">
        {on ? (
          <>
            <span class="muted size-lane">{on.lane.title}{sizes.has(s.on) && ` · ${sizeText(sizes.get(s.on)?.scale ?? s.scale, sizes.get(s.on)?.size ?? "")} now`}</span>
            <p class="size-words" dir="auto"><CardWords text={on.c.card.text} /></p>
            <LinkButton size="inline" onClick={() => onDetails(s.on)}>Open its details</LinkButton>
          </>
        ) : <p class="muted">This card is not on your board now.</p>}
      </div>
      <div class="size-play">
        {!(t.alone && !open) && <ul class="size-seats" aria-label="Who has chosen">
          {t.seats.slice(0, SEATS).map((seat, i) => <SeatCard key={seat.person.id} seat={seat} i={i} scale={s.scale} open={open} names={names} end={endOf(seat)} />)}
          {more > 0 && <li class="size-more muted">{`+${more}`}</li>}
        </ul>}
        <p class="size-says" data-how={x?.how} role="status">{open ? says : status}</p>
      </div>
      {deckFor && (
        <div class="size-pick">
          <span class="muted size-label">{deckFor === "keep" ? "Size to keep" : t.mine === null ? "Choose a size" : "Your choice, until everyone's are shown"}</span>
          <RadioGroup label={deckFor === "keep" ? "Size to keep" : "Your size"} class="size-deck">
            {sizesHere.map((v) => {
              const n = open ? x?.counts.get(v) ?? 0 : 0, unsure = v === UNSURE;
              return (
                // biome-ignore lint/a11y/useSemanticElements: cards in a roving radio group, as in the report's choices
                <button key={v} type="button" role="radio" aria-checked={chosen === v} disabled={deckFor === "keep" && unsure} class={`size-tile${unsure ? " unsure" : ""}`} onClick={() => press(v)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat && deckFor === "keep" && v === keep) { e.preventDefault(); round.keep(v); } }}
                  aria-label={`${pickText(s.scale, v)}${n > 0 ? `, ${n === 1 ? "1 person" : `${n} people`} chose this` : ""}`}>
                  <span class="size-tile-n">{sizeShort(v)}</span>
                  <span class="size-dots" aria-hidden="true">{dots(n).map((d) => <i key={d} />)}</span>
                </button>
              );
            })}
          </RadioGroup>
        </div>
      )}
      <div class="size-foot">
        {kept || (canRun && at > 0 && <Button size="sm" kind="ghost" onClick={() => round.step(-1)}>Back</Button>)}
        <span class="grow" />
        {!canChoose && <span class="muted"><Icon name="eye" size={14} /> You can follow along</span>}
        {canChoose && !canRun && open && <span class="muted">Whoever runs this will keep a size</span>}
        {canRun && !(open && x?.how === "agree") && <Button size="sm" kind="ghost" onClick={() => round.step(1)}>Skip</Button>}
        {canRun && open && !t.alone && <Button size="sm" kind={x?.how === "far" || x?.how === "none" ? "" : "ghost"} icon="refresh" onClick={round.again}>Choose again</Button>}
        {canRun && !open && !t.alone && <Button size="sm" kind={all ? "primary" : ""} icon="eye" class={all ? "size-next" : undefined} disabled={t.chosen === 0} title={t.chosen === 0 ? "Somebody has to choose first" : undefined} onClick={round.show}>Show the sizes</Button>}
        {canRun && open && keep && <Button size="sm" kind="primary" class="size-next" onClick={() => round.keep(keep)}>{`Keep ${sizeSaid(s.scale, keep)}${last ? "" : " and go on"}`}</Button>}
      </div>
    </div>,
  );
}

// ------------------------------------------------------------------ which cards

export function SizeSetup({ lanes, sizes, picked, first, free, onStart, onClose }: {
  lanes: readonly LaneView[]; sizes: Sizes;
  /** The cards selected on the board: they are what is sized, when there are any. */
  picked: readonly string[]; first: Scale;
  /** Whether this person may change the cards of a lane. */
  free: (lane: Lane) => boolean;
  onStart: (scale: Scale, cards: readonly string[]) => void; onClose: () => void;
}) {
  const groups = lanes.filter((l) => l.cards.length > 0 && free(l.lane)), all = groups.flatMap((l) => l.cards.map((c) => c.id));
  const bare = all.filter((id) => !sizes.has(id));
  const [scale, setScale] = useState<Scale>(first), [on, setOn] = useState<ReadonlySet<string>>(() => new Set((picked.some((id) => all.includes(id)) ? picked : bare.length > 0 ? bare : all).slice(0, SIZING_MAX)));
  const going = all.filter((id) => on.has(id)), turn = (ids: readonly string[], v: boolean) => { const next = new Set(on); for (const id of ids) if (v) next.add(id); else next.delete(id); setOn(next); };
  const card = (c: CardView) => { const has = sizes.get(c.id); return (
    <li key={c.id}><Checkbox checked={on.has(c.id)} onChange={(v) => turn([c.id], v)} label={<span class="size-row"><span class="size-row-words">{oneLine(c.card.text, 140)}</span>{has && <span class="size-mark">{sizeText(has.scale, has.size)}</span>}</span>} /></li>
  ); };
  return (
    <Dialog title={SIZE_WORK} sub="Everyone chooses a size on their own, then you see them together and agree." class="size-setup" width={620} first=".size-scale[aria-checked=true]" onClose={onClose}
      footer={<><span class="muted size-count" role="status">{going.length === 0 ? "Tick at least one card" : going.length > SIZING_MAX ? `One round takes up to ${SIZING_MAX} cards` : ""}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={going.length === 0 || going.length > SIZING_MAX} onClick={() => { onClose(); onStart(scale, going); }}>{going.length === 1 ? "Size 1 card" : `Size ${going.length} cards`}</Button></>}>
      <div class="size-form">
        <RadioGroup label="Measured in" class="size-scales">
          {SCALES.map((k) => (
            // biome-ignore lint/a11y/useSemanticElements: tiles in a roving radio group, as in the report's choices
            <button key={k} type="button" role="radio" aria-checked={scale === k} class="size-scale" onClick={() => setScale(k)}>
              <span class="size-fan" aria-hidden="true">{SIZES[k].slice(1, 5).map((v, i) => <i key={v} style={{ "--i": i } as JSX.CSSProperties}>{sizeShort(v)}</i>)}</span>
              <strong>{SCALE_NAME[k]}</strong><span class="muted">{SCALE_HINT[k]}</span>
            </button>
          ))}
        </RadioGroup>
        <div class="size-which">
          <span class="offer-label">Cards</span><span class="grow" />
          {bare.length > 0 && bare.length < all.length && <LinkButton size="inline" onClick={() => setOn(new Set(bare))}>Without a size</LinkButton>}
          <LinkButton size="inline" onClick={() => setOn(new Set(going.length === all.length ? [] : all))}>{going.length === all.length ? "None" : "All"}</LinkButton>
        </div>
        {groups.map((l) => { const ids = l.cards.map((c) => c.id), n = ids.filter((id) => on.has(id)).length; return (
          // biome-ignore lint/a11y/useSemanticElements: not a fieldset, for the reason StartOffer.tsx gives
          <div key={l.lane.id} role="group" aria-label={l.lane.title} class="size-group">
            <h3><span>{l.lane.title}</span><span class="muted">{`${n} of ${ids.length}`}</span></h3>
            <ul>{l.cards.map(card)}</ul>
          </div>
        ); })}
      </div>
    </Dialog>
  );
}
