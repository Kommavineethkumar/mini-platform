// "Start a session about this" (Canvas) and "Get feedback in a session" (Builder) arrive here (handoff.ts): one sheet that
// says where it came from, with the title, the kind and the starting cards that came, each one ticked so the person can leave
// any out. Nothing is added until they press Start session; Cancel leaves Creative as it was.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Icon, Segmented, sentAppIcon, useFieldId } from "@mini/kit";
import { KIND_LABEL, KINDS, LANES, LIMITS, oneLine, type Kind } from "./model";
import { APP_NAME, type AppKey, type SessionArrival } from "./handoff";
import { sentFrom, sourceLabel, type SentPictureCard, type SentSource } from "./sentIn";
import { aboutLane } from "./aboutPart";
import type { SeedCard } from "./talkOver";

export const OFFER_TITLE = "Start a session about this";
export const ADD_TITLE = "Add to this session";
/** The icon each app is shown with wherever Canvas, Creative and Builder hand work to each other. */
export const APP_ICON = { canvas: "note", creative: "users", builder: "puzzle" } as const;

/** What another app asks to start a session about: a hand-off from Canvas or Builder (`from`), or anything sent from any app (`sent`, sentIn.ts). */
export type Offered = Omit<SessionArrival, "from"> & { from?: AppKey; sent?: SentSource; left?: number; picture?: SentPictureCard };
/** The sending app by name, as "From …" says it. */
export const offeredBy = (o: Pick<Offered, "from" | "sent">): string => (o.sent ? sentFrom(o.sent) : o.from ? APP_NAME[o.from] : "another app");

export interface StartOfferProps {
  offer: Offered;
  /** Why a session cannot be started here now (the list is view only, or not open yet), or null when it can. */
  blocked: string | null;
  /** A start that failed, in words. */
  failed?: string;
  /** A source that could not be opened from this offer, in words. */
  returnProblem?: string;
  busy?: boolean;
  onStart: (o: { title: string; kind: Kind; cards: string[]; seeds?: SeedCard[] }) => void;
  onBack?: () => void;
  onCancel: () => void;
  /** The session that is open while the words arrived: they can go there as cards, in a lane the person picks. */
  into?: { title: string; kind: Kind };
  onAdd?: (o: { lane: string; cards: string[] }) => void;
  /** Trail (Labs, trail.ts): the whole path the work came by, shown in place of "From X: title"; its chips are the ways back. */
  trail?: ComponentChildren;
  /** Review a sketch before it's built (Trail, Labs): the session starts with the screen drawn on the board. */
  sketched?: boolean;
  /** Talk over the differences (Trail, Labs; talkOver.ts): cards about the sketch's differences, each ticked like a starting card. */
  seeds?: readonly SeedCard[];
}

const willBeAdded = (n: number, all: number): string => (n !== all ? `${n} of ${all} cards will be added.` : all === 1 ? "1 card will be added." : `All ${all} cards will be added.`);

/** One list of starting cards, each ticked so the person can leave any out. */
export function Picks({ legend, cards, picked, onPick, say = willBeAdded, left = 0 }: {
  legend: string; cards: readonly string[]; picked: readonly boolean[]; onPick: (i: number, v: boolean) => void;
  /** The line over the list, from how many are ticked and how many there are. */
  say?: (n: number, all: number) => string;
  /** How many more came than the list takes. */
  left?: number;
}) {
  const n = picked.filter(Boolean).length, named = useFieldId("offer-cards");
  return (
    // biome-ignore lint/a11y/useSemanticElements: not a fieldset, since WebKit counts a legend's line twice in the height of one laid out as a column, until something in it changes: the button under it moved at the first tick.
    <div role="group" aria-labelledby={named} class="offer-cards">
      <span id={named} class="offer-label">{legend}</span>
      <p class="muted offer-count" aria-live="polite">{say(n, cards.length)}{left > 0 ? ` ${left} more did not fit.` : ""}</p>
      <ul class="offer-list">
        {cards.map((c, i) => (
          <li key={`${i}-${c}`}>
            <Checkbox label={c} checked={picked[i] === true} onChange={(v) => onPick(i, v)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StartOffer({ offer, blocked, failed, returnProblem, busy = false, onStart, onBack, onCancel, trail, sketched = false, seeds = [], into, onAdd }: StartOfferProps) {
  const [title, setTitle] = useState(offer.title);
  const [kind, setKind] = useState<Kind>(offer.kind);
  const [picked, setPicked] = useState<readonly boolean[]>(() => offer.cards.map(() => true));
  // A picture is one card: its words can be put better before it is added.
  const { picture } = offer;
  const [caption, setCaption] = useState(offer.cards[0] ?? "");
  const chosen = picture ? [caption.trim() || "A picture"] : offer.cards.filter((_, i) => picked[i]);
  const named = title.trim().slice(0, LIMITS.title);
  const lane = LANES[kind][0]?.title ?? "the first lane";
  const [seedPicked, setSeedPicked] = useState<readonly boolean[]>(() => seeds.map(() => true));
  const seedLane = LANES[kind].find((l) => l.id === aboutLane(kind))?.title ?? lane;
  const start = () => { if (named && !blocked && !busy) onStart({ title: named, kind, cards: chosen, ...(seeds.length ? { seeds: seeds.filter((_, i) => seedPicked[i]) } : {}) }); };
  // With a session open, what is sent is most often about it, so that is offered first; a new session is one press away.
  const [here, setHere] = useState(!!into);
  const adding = here && !!into && !!onAdd;
  const lanes = into ? LANES[into.kind] : [];
  const [laneId, setLaneId] = useState(lanes[0]?.id ?? "");
  const intoLane = lanes.find((l) => l.id === laneId) ?? lanes[0];
  const addHere = () => { if (adding && intoLane && chosen.length > 0) onAdd({ lane: intoLane.id, cards: chosen }); };
  const from = offeredBy(offer), back = offer.sent ? sourceLabel(offer.sent) : `Open in ${from}`;
  return (
    <Dialog title={adding ? ADD_TITLE : OFFER_TITLE} sub={blocked && !adding ? <span role="status">{blocked}</span> : undefined} class="creative-offer" width={520} onClose={onCancel}
      footer={<>
        <span class="grow" />
        <Button onClick={onCancel}>Cancel</Button>
        {adding
          ? <Button kind="primary" icon="plus" disabled={chosen.length === 0} onClick={addHere}>{chosen.length === 1 ? "Add 1 card" : chosen.length === 0 ? "Add cards" : `Add ${chosen.length} cards`}</Button>
          : <Button kind="primary" icon={APP_ICON.creative} disabled={!named || blocked !== null || busy} onClick={start}>Start session</Button>}
      </>}>
      <div class="offer">
        {trail ? <div class="offer-from offer-trail">{trail}</div> : (
          <p class="offer-from">
            <Icon name={offer.sent ? sentAppIcon(offer.sent.app, offer.sent.url ? "page" : "text") : offer.from ? APP_ICON[offer.from] : "note"} size={14} />
            <span class="offer-from-text">From {from}: {offer.title}</span>
            {onBack && back && <Button kind="ghost" size="sm" onClick={onBack}>{back}</Button>}
          </p>
        )}
        {returnProblem && <p class="offer-why" role="alert">{returnProblem}</p>}
        {into && onAdd && (
          <div class="offer-kind">
            <span class="offer-label" aria-hidden="true">Where it goes</span>
            <Segmented label="Where it goes" items={[{ value: "here", label: oneLine(into.title, 36) }, { value: "new", label: "A new session" }]} value={here ? "here" : "new"} onChange={(v) => setHere(v === "here")} />
          </div>
        )}
        {adding ? (
          <div class="offer-kind">
            <span class="offer-label" aria-hidden="true">Lane</span>
            <Segmented label="Lane" items={lanes.map((l) => ({ value: l.id, label: l.title }))} value={intoLane?.id ?? ""} onChange={setLaneId} />
          </div>
        ) : <>
          <Field label="Title" value={title} onInput={setTitle} onEnter={start} autoFocus={!into} />
          <div class="offer-kind">
            <span class="offer-label" aria-hidden="true">Kind of session</span>
            <Segmented label="Kind of session" items={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} value={kind} onChange={setKind} />
          </div>
        </>}
        {seeds.length > 0 && (
          <Picks legend={`Cards about what differs, in ${seedLane}`} cards={seeds.map((c) => c.text)} picked={seedPicked}
            onPick={(i, v) => setSeedPicked((p) => p.map((x, j) => (j === i ? v : x)))} />
        )}
        {picture ? (
          <div class="offer-picture">
            <img src={picture.media.src} alt="" width={picture.media.w} height={picture.media.h} />
            <Field label="Words on the card" value={caption} onInput={(v) => setCaption(v.slice(0, LIMITS.text))} onEnter={adding ? addHere : start} />
          </div>
        ) : offer.cards.length > 0 ? (
          <Picks legend={adding ? "Cards" : `Starting cards, in ${lane}`} cards={offer.cards} picked={picked} left={offer.left} onPick={(i, v) => setPicked((p) => p.map((x, j) => (j === i ? v : x)))} />
        ) : seeds.length > 0 ? null : <p class="muted offer-count">{sketched ? "The session starts with no cards. Creative tries to add the sketch from Canvas separately." : "The session starts with no cards. People add what they think once it is open."}</p>}
        {failed && <p class="offer-why" role="alert">{failed}</p>}
      </div>
    </Dialog>
  );
}
