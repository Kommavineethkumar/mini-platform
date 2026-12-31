// "Add to a session" (docs/design/cross-app-flow.md, "Into a session"): what another app sent, as small paper cards the person can
// leave out, and one choice of where they go: the session open now, one that is on, a recent one, or a new one. Nothing is added
// until its one button is pressed, whose words say what happens; Cancel leaves Creative as it was.
import type { ComponentChildren } from "preact";
import { cut } from "./cut";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, Segmented } from "@mini/kit";
import { cardsText, fromLine, shortenedText, type CardsArrival, type NewCard } from "./arrivals";
import { sourceIcon, sourceWords } from "./cardSource";
import { whenText } from "./Home";
import { keysMark } from "./keysMark";
import { defaultTitle, KIND_ICON, KIND_LABEL, KINDS, LANES, LIMITS, type Kind } from "./model";
import { CHOICES, firstChoice, type Choice, type Peek } from "./sessionChoices";
import { APP_ICON, Picks } from "./StartOffer";
import "./addToSession.css";

export const ADD_TITLE = "Add to a session";
export const VIEW_ONLY = "You can only look at this session, so cards cannot be added to it. Choose another one.";
export const GONE = "This session cannot be opened now. Choose another one.";
export const ENDED = "This session has ended. Cards can still be added to it.";

export type AddTo = { to: null; title: string; kind: Kind; cards: NewCard[] } | { to: string; lane: string; cards: NewCard[] };
export interface AddToSessionProps {
  arrival: CardsArrival;
  choices: readonly Choice[];
  now: number;
  /** Why nothing can be added here now (the list is view only, or not open yet), or null when it can. */
  blocked: string | null;
  failed?: string;
  /** Why the thing the cards came from could not be opened, in words. */
  returnProblem?: string;
  busy?: boolean;
  /** Looks into a session before anything is added to it. */
  peek: (session: string) => Promise<Peek>;
  onAdd: (o: AddTo) => void;
  onBack?: () => void;
  onCancel: () => void;
}

/** One place the cards can go: a row that is a radio button, so the arrow keys go through them. */
function Where({ name, checked, onChoose, onEnter, icon, title, tag, when }: { name: string; checked: boolean; onChoose: () => void; onEnter: () => void; icon: string; title: string; tag?: ComponentChildren; when: string }) {
  return (
    <label class="add-row">
      <input type="radio" name={name} checked={checked} onChange={onChoose}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !e.repeat) { e.preventDefault(); onEnter(); } }} />
      <span class="add-row-icon" aria-hidden="true"><Icon name={icon} size={16} /></span>
      <span class="add-row-words">
        <span class="add-row-title">{title}{tag && <> <span class="add-row-tag">{tag}</span></>}</span>
        <span class="muted add-row-when">{when}</span>
      </span>
      <span class="add-row-check" aria-hidden="true">{checked && <Icon name="check" size={14} />}</span>
    </label>
  );
}

export function AddToSession({ arrival, choices, now, blocked, failed, returnProblem, busy = false, peek, onAdd, onBack, onCancel }: AddToSessionProps) {
  const name = useId();
  const [picked, setPicked] = useState<readonly boolean[]>(() => arrival.cards.map(() => true));
  // Until the person chooses, the choice follows the list, which can come in after the sheet.
  const [chosen, setChosen] = useState<{ to: string | null } | null>(null);
  const to = chosen && (chosen.to === null || choices.some((c) => c.session === chosen.to)) ? chosen.to : firstChoice(choices);
  const [many, setMany] = useState<number>(CHOICES.first);
  const [title, setTitle] = useState(arrival.title);
  const [kind, setKind] = useState<Kind>(arrival.kind ?? "brainstorm");
  const [lanes, setLanes] = useState<Readonly<Record<string, string>>>({});
  const [peeks, setPeeks] = useState<ReadonlyMap<string, Peek>>(new Map());
  const look = useRef(peek);
  look.current = peek;
  useEffect(() => {
    if (to === null || blocked) return;
    let here = true;
    void look.current(to).then((p) => { if (here) setPeeks((m) => new Map(m).set(to, p)); });
    return () => { here = false; };
  }, [to, blocked]);
  // The keyboard starts on the chosen place. In a short window that is below the cards, which are what the person came to see: they
  // stay in sight until a key moves on.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { const body = top.current?.closest(".db"); if (body) body.scrollTop = 0; }, []);

  const session = to === null ? undefined : choices.find((c) => c.session === to);
  const seen = to === null ? undefined : peeks.get(to);
  const intoKind = seen?.kind ?? session?.kind ?? kind, into = session ? seen?.lanes?.(intoKind) ?? LANES[intoKind] : LANES[kind];
  const lane = into.find((l) => l.id === (to === null ? undefined : lanes[to])) ?? into[0];
  // A picture is one card: it shows as it will on the board, and its words can be put better first.
  const [only] = arrival.cards, picture = arrival.cards.length === 1 ? only?.media : undefined;
  const one = arrival.cards.length === 1;
  const [words, setWords] = useState(only?.text ?? "");
  const cards = picture && only ? [{ ...only, text: words.trim() || "A picture" }] : arrival.cards.filter((_, i) => picked[i]);
  const named = cut(title.trim(), LIMITS.title) || defaultTitle(kind, now);
  const shut = session && (seen?.state === "view" ? VIEW_ONLY : seen?.state === "gone" ? GONE : null);
  const can = !blocked && !busy && !shut && (!session || (cards.length > 0 && !!lane));
  const go = () => { if (can) onAdd(session ? { to: session.session, lane: lane?.id ?? "", cards } : { to: null, title: named, kind, cards }); };

  // The chosen one stays in sight when the list is short, wherever it stands.
  const first = choices.slice(0, many), shown = session && !first.includes(session) ? [...first, session] : first;
  const more = choices.length - first.length;
  const places = new Set(arrival.cards.map((c) => (c.source ? sourceWords(c.source) : "")));
  const shortened = shortenedText(arrival.shortened);
  return (
    <Dialog title={ADD_TITLE} sub={blocked ? <span role="status">{blocked}</span> : undefined} class="creative-offer creative-add" width={560} first=".add-row input:checked" onClose={onCancel}
      footer={<>
        <span class="grow" />
        <Button onClick={onCancel}>Cancel</Button>
        <Button kind="primary" icon={session ? "plus" : APP_ICON.creative} disabled={!can} onClick={go}>{session ? `Add ${cardsText(cards.length)}` : "Start session"}</Button>
      </>}>
      <div ref={top} class="offer">
        <p class="offer-from">
          <Icon name={arrival.icon} size={14} />
          <span class="offer-from-text">{fromLine(arrival)}</span>
          {onBack && <Button kind="ghost" size="sm" onClick={onBack}>Open</Button>}
        </p>
        {returnProblem && <p class="offer-why" role="alert">{returnProblem}</p>}
        {picture ? (
          <div class="add-picture">
            <img src={picture.src} alt="" width={picture.w} height={picture.h} />
            <Field label="Words on the card" value={words} onInput={(v) => setWords(cut(v, LIMITS.text))} onEnter={go} />
          </div>
        ) : <Picks paper legend="Cards" cards={arrival.cards.map((c) => c.text)} picked={picked} left={arrival.left} onPick={(i, v) => setPicked((p) => p.map((x, j) => (j === i ? v : x)))}
          // Said under each card only when they would not all say the same, which the line above says already.
          under={places.size > 1 ? (i) => { const s = arrival.cards[i]?.source; return s && <span class="paper-from"><Icon name={sourceIcon(s)} size={12} />{sourceWords(s)}</span>; } : undefined}
          all={arrival.cards.length > 4 && <button type="button" class="link-quiet" onClick={() => setPicked((p) => p.map(() => !p.some(Boolean)))}>{picked.some(Boolean) ? "Leave all out" : "Take all"}</button>} />}
        {shortened && <p class="muted offer-count" role="note">{shortened}</p>}
        {/* With no session here yet there is nothing to choose between. */}
        {choices.length > 0 && <div role="radiogroup" aria-labelledby={`${name}-where`} class="add-where" {...keysMark}>
          <span id={`${name}-where`} class="offer-label">Where</span>
          {shown.map((c) => (
            <Where key={c.session} name={name} checked={to === c.session} onChoose={() => setChosen({ to: c.session })} onEnter={go} icon={KIND_ICON[c.kind]} title={c.title}
              tag={c.open ? "Open now" : c.now ? "On now" : undefined} when={`${KIND_LABEL[c.kind]} · ${whenText(c, now)}`} />
          ))}
          {more > 0 && <button type="button" class="add-more" onClick={() => setMany((n) => n + CHOICES.more)}><Icon name="down" size={14} />{`Show ${Math.min(more, CHOICES.more)} more`}</button>}
          <Where name={name} checked={to === null} onChoose={() => setChosen({ to: null })} onEnter={go} icon="plus" title="New session" when={one ? "Starts with this card" : "Starts with these cards"} />
        </div>}
        {session ? (
          <div key="lane" class="offer-kind add-into">
            <span class="offer-label" aria-hidden="true">Lane</span>
            <Segmented kind="choice" label={`Lane of ${session.title}`} items={into.map((l) => ({ value: l.id, label: l.title }))} value={lane?.id ?? ""} onChange={(v) => setLanes((m) => ({ ...m, [session.session]: v }))} />
            {shut ? <p class="offer-why" role="status">{shut}</p> : seen?.ended && <p class="muted offer-count" role="status">{ENDED}</p>}
          </div>
        ) : (
          <div key="new" class="offer add-into">
            <Field label="Title" value={title} placeholder={defaultTitle(kind, now)} onInput={setTitle} onEnter={go} />
            <div class="offer-kind">
              <span class="offer-label" aria-hidden="true">Kind of session</span>
              <Segmented kind="choice" label="Kind of session" items={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} value={kind} onChange={setKind} />
              <p class="muted offer-count">{`${one ? "The card goes" : "The cards go"} into ${LANES[kind][0]?.title ?? "the first lane"}.`}</p>
            </div>
          </div>
        )}
        {failed && <p class="offer-why" role="alert">{failed}</p>}
      </div>
    </Dialog>
  );
}
