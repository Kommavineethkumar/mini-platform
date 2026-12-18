// "Start a session about this" (Canvas) and "Get feedback in a session" (Builder) arrive here (handoff.ts): one sheet that
// says where it came from, with the title, the kind and the starting cards that came, each one ticked so the person can leave
// any out. Nothing is added until they press Start session; Cancel leaves Creative as it was.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Icon, Segmented } from "@mini/kit";
import { KIND_LABEL, KINDS, LANES, LIMITS, type Kind } from "./model";
import { APP_NAME, type SessionArrival } from "./handoff";

export const OFFER_TITLE = "Start a session about this";
/** The icon each app is shown with wherever Canvas, Creative and Builder hand work to each other. */
export const APP_ICON = { canvas: "note", creative: "users", builder: "puzzle" } as const;

export interface StartOfferProps {
  offer: SessionArrival;
  /** Why a session cannot be started here now (the list is view only, or not open yet), or null when it can. */
  blocked: string | null;
  /** A start that failed, in words. */
  failed?: string;
  busy?: boolean;
  onStart: (o: { title: string; kind: Kind; cards: string[] }) => void;
  onBack?: () => void;
  onCancel: () => void;
  /** Trail (Labs, trail.ts): the whole path the work came by, shown in place of "From X: title"; its chips are the ways back. */
  trail?: ComponentChildren;
  /** Review a sketch before it's built (Trail, Labs): the session starts with the screen drawn on the board. */
  sketched?: boolean;
}

export function StartOffer({ offer, blocked, failed, busy = false, onStart, onBack, onCancel, trail, sketched = false }: StartOfferProps) {
  const [title, setTitle] = useState(offer.title);
  const [kind, setKind] = useState<Kind>(offer.kind);
  const [picked, setPicked] = useState<readonly boolean[]>(() => offer.cards.map(() => true));
  const chosen = offer.cards.filter((_, i) => picked[i]);
  const named = title.trim().slice(0, LIMITS.title);
  const lane = LANES[kind][0]?.title ?? "the first lane";
  const start = () => { if (named && !blocked && !busy) onStart({ title: named, kind, cards: chosen }); };
  const from = APP_NAME[offer.from];
  return (
    <Dialog title={OFFER_TITLE} class="creative-offer" width={520} onClose={onCancel}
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
        <Field label="Title" value={title} onInput={setTitle} onEnter={start} autoFocus />
        <div class="offer-kind">
          <span class="offer-label" aria-hidden="true">Kind of session</span>
          <Segmented label="Kind of session" items={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} value={kind} onChange={setKind} />
        </div>
        {offer.cards.length > 0 ? (
          <fieldset class="offer-cards">
            <legend class="offer-label">{`Starting cards, in ${lane}`}</legend>
            <p class="muted offer-count" aria-live="polite">{chosen.length === offer.cards.length ? `All ${offer.cards.length} cards will be added.` : `${chosen.length} of ${offer.cards.length} cards will be added.`}</p>
            <ul class="offer-list">
              {offer.cards.map((c, i) => (
                <li key={`${i}-${c}`}>
                  <Checkbox label={c} checked={picked[i] === true} onChange={(v) => setPicked((p) => p.map((x, j) => (j === i ? v : x)))} />
                </li>
              ))}
            </ul>
          </fieldset>
        ) : <p class="muted offer-count">{sketched ? "The session starts with the sketch from the board and no cards. People add what they think once it is open." : "The session starts with no cards. People add what they think once it is open."}</p>}
        {blocked && <p class="offer-why" role="status">{blocked}</p>}
        {failed && <p class="offer-why" role="alert">{failed}</p>}
      </div>
    </Dialog>
  );
}
