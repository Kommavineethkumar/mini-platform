// "Start a session about this" (Canvas) and "Get feedback in a session" (Builder) arrive here (handoff.ts): one sheet that
// says where it came from, with the title, the kind and the starting cards that came, each one ticked so the person can leave
// any out. Nothing is added until they press Start session; Cancel leaves Creative as it was.
import type { ComponentChildren } from "preact";
import { cut } from "./cut";
import { useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Icon, Segmented, useFieldId } from "@mini/kit";
import { KIND_LABEL, KINDS, LANES, LIMITS, type Kind } from "./model";
import { APP_NAME, type SessionArrival } from "./handoff";
import { aboutLane } from "./aboutPart";
import type { SeedCard } from "./talkOver";

export const OFFER_TITLE = "Start a session about this";
/** The icon each app is shown with wherever Canvas, Creative and Builder hand work to each other. */
export const APP_ICON = { canvas: "lay1", creative: "users", builder: "puzzle", agent: "agent" } as const;

export interface StartOfferProps {
  offer: SessionArrival;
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
  /** Trail (Labs, trail.ts): the whole path the work came by, shown in place of "From X: title"; its chips are the ways back. */
  trail?: ComponentChildren;
  /** Review a sketch before it's built (Trail, Labs): the session starts with the screen drawn on the board. */
  sketched?: boolean;
  /** Talk over the differences (Trail, Labs; talkOver.ts): cards about the sketch's differences, each ticked like a starting card. */
  seeds?: readonly SeedCard[];
}

const willBeAdded = (n: number, all: number): string => (n !== all ? `${n} of ${all} cards will be added.` : all === 1 ? "1 card will be added." : all === 2 ? "Both cards will be added." : `All ${all} cards will be added.`);

/** One list of starting cards, each ticked so the person can leave any out. `paper`: drawn as small paper cards, for cards on their
 *  way to a board (AddToSession.tsx); `under`: a quiet line under a card's words. */
export function Picks({ legend, cards, picked, onPick, say = willBeAdded, left = 0, paper = false, under, all }: {
  legend: string; cards: readonly string[]; picked: readonly boolean[]; onPick: (i: number, v: boolean) => void;
  /** The line over the list, from how many are ticked and how many there are. */
  say?: (n: number, all: number) => string;
  /** How many more came than the list takes. */
  left?: number;
  paper?: boolean; under?: (i: number) => ComponentChildren; all?: ComponentChildren;
}) {
  const n = picked.filter(Boolean).length, named = useFieldId("offer-cards");
  return (
    // biome-ignore lint/a11y/useSemanticElements: not a fieldset, since WebKit counts a legend's line twice in the height of one laid out as a column, until something in it changes: the button under it moved at the first tick.
    <div role="group" aria-labelledby={named} class={`offer-cards${paper ? " paper" : ""}`}>
      <span id={named} class="offer-label">{legend}</span>
      <p class="muted offer-count"><span aria-live="polite">{say(n, cards.length)}{left > 0 ? ` ${left} more did not fit.` : ""}</span>{all}</p>
      <ul class="offer-list">
        {cards.map((c, i) => (
          <li key={`${i}-${c}`}>
            <Checkbox label={paper ? <span class="paper-words">{c}</span> : c} sub={under?.(i)} checked={picked[i] === true} onChange={(v) => onPick(i, v)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StartOffer({ offer, blocked, failed, returnProblem, busy = false, onStart, onBack, onCancel, trail, sketched = false, seeds = [] }: StartOfferProps) {
  const [title, setTitle] = useState(offer.title);
  const [kind, setKind] = useState<Kind>(offer.kind);
  const [picked, setPicked] = useState<readonly boolean[]>(() => offer.cards.map(() => true));
  const chosen = offer.cards.filter((_, i) => picked[i]);
  const named = cut(title.trim(), LIMITS.title);
  const lane = LANES[kind][0]?.title ?? "the first lane";
  const [seedPicked, setSeedPicked] = useState<readonly boolean[]>(() => seeds.map(() => true));
  const seedLane = LANES[kind].find((l) => l.id === aboutLane(kind))?.title ?? lane;
  const start = () => { if (named && !blocked && !busy) onStart({ title: named, kind, cards: chosen, ...(seeds.length ? { seeds: seeds.filter((_, i) => seedPicked[i]) } : {}) }); };
  const from = APP_NAME[offer.from];
  return (
    <Dialog title={OFFER_TITLE} sub={blocked ? <span role="status">{blocked}</span> : undefined} class="creative-offer" width={520} onClose={onCancel}
      footer={<>
        <span class="grow" />
        <Button onClick={onCancel}>Cancel</Button>
        <Button kind="primary" icon={APP_ICON.creative} disabled={!named || blocked !== null || busy} onClick={start}>Start session</Button>
      </>}>
      <div class="offer">
        {trail ? <div class="offer-from offer-trail">{trail}</div> : (
          <p class="offer-from">
            <Icon name={APP_ICON[offer.from]} size={14} />
            <span class="offer-from-text">From {from}: {offer.title}</span>
            {onBack && <Button kind="ghost" size="sm" onClick={onBack}>{`Open in ${from}`}</Button>}
          </p>
        )}
        {returnProblem && <p class="offer-why" role="alert">{returnProblem}</p>}
        <Field label="Title" value={title} onInput={setTitle} onEnter={start} autoFocus />
        <div class="offer-kind">
          <span class="offer-label" aria-hidden="true">Kind of session</span>
          <Segmented kind="choice" label="Kind of session" items={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} value={kind} onChange={setKind} />
        </div>
        {seeds.length > 0 && (
          <Picks legend={`Cards about what differs, in ${seedLane}`} cards={seeds.map((c) => c.text)} picked={seedPicked}
            onPick={(i, v) => setSeedPicked((p) => p.map((x, j) => (j === i ? v : x)))} />
        )}
        {offer.cards.length > 0 ? (
          <Picks legend={`Starting cards, in ${lane}`} cards={offer.cards} picked={picked} onPick={(i, v) => setPicked((p) => p.map((x, j) => (j === i ? v : x)))} />
        ) : seeds.length > 0 ? null : <p class="muted offer-count">{sketched ? "The session starts with no cards. Creative tries to add the sketch from Canvas separately." : "The session starts with no cards. People add what they think once it is open."}</p>}
        {failed && <p class="offer-why" role="alert">{failed}</p>}
      </div>
    </Dialog>
  );
}
