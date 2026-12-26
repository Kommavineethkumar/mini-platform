// Standing in the Commons, the flat fallback (Labs, `labs.commons`; state/commons.ts, state/commonsStore.ts). Drawn by Panes in
// place of the columns while the view is up: the panes on screen stand around you as cards on a dial (an Arc, a Ring or a
// Wall), and the card you face is the focused pane, drawn in front of you as the real pane, live. The others are named cards:
// their pages keep running out of sight, as a hidden column does, and come back as they were. A card shows a picture of its
// page only when Zoom out to the desk already took one of that pane (never a new one, never live); otherwise it is the named
// card. A split pair stands as one card, a diptych, and comes in front of you as both its panes, side by side.
//
// Turn with the slider, Left and Right on the dial (Shift for a few degrees, Home and End for the ends), a click on a card, or
// a drag across the dial (it settles on the nearest card when you let go). Escape, or "Back to the panes", leaves. With
// motion reduced the cards do not swing: they are where they are at once.
import { useEffect, useRef } from "preact/hooks";
import { AppIcon, Icon, reducedMotion } from "@mini/kit";
import { api } from "../api/client";
import { CORE, type Mode, type ViewItem } from "../state/layout";
import {
  ARRANGEMENTS, ARRANGEMENT_NAMES, FIELD, bearingWords, cardText, dialPlace, presenceWords, sayLine, sayPair, type CardName,
} from "../state/commons";
import {
  cardIndexOf, closeCommons, commonsAngles, commonsArrangement, commonsCards, commonsFacing, commonsKeptHere, commonsPlace, commonsPresence, commonsYaw,
  dragCommons, faceCard, faceFocused, resetCommons, setArrangement, settleCommons, stepCommons, turnTo, watchPresence, type CommonsCard,
} from "../state/commonsStore";
import { paneFacts } from "../state/deskTapeStore";
import { paneKeyOf } from "../state/rooms";
import { currentRoom } from "../state/roomsStore";
import { dragging, focused, itemTitle, layout, maxPanes, soloPane, titles } from "../state/store";
import { SCREEN_ID } from "../state/zoomDesk";
import { deskPictures, pictureFor, picturesHidden } from "../state/zoomDeskStore";
import { Pane } from "./Panes";
import "./commons.css";

/** What the view says about the cards that are not in front, always on screen while it is up. */
export const COMMONS_LEGEND =
  "The pane in front of you is live. The others are named cards, not pictures: they keep running out of sight and come back as they were.";
/** The same, while some card shows the picture Zoom out to the desk took of its page. */
export const COMMONS_LEGEND_PICTURES =
  "The pane in front of you is live. The others are named cards; a picture on a card is the one Zoom out to the desk last took of that page, not live. They keep running out of sight and come back as they were.";

const nameOf = (item: ViewItem): CardName => {
  const t = itemTitle(item);
  const live = titles.value[item.id]?.title || t.title;
  return { app: t.app, ...(live ? { title: live } : {}) };
};
/** The words of a card: one pane's name, or both halves of a split pair. */
const cardWords = (c: CommonsCard): string => c.items.map((i) => cardText(nameOf(i))).join(" and ");

/**
 * The picture of a pane's page that Zoom out to the desk already took (in memory, of this Room's pane in that place, showing
 * the same app and view), or null: none is taken for the Commons, none of a private pane, none while pictures are hidden
 * (locked, Presenting, someone beside you).
 */
function pictureOfPane(item: ViewItem): string | null {
  const pics = deskPictures.value;
  if (picturesHidden() || !Object.keys(pics).length) return null;
  const l = layout.value;
  const key = paneKeyOf(l, item.id, maxPanes.value as Mode);
  if (!key || key === "side" || paneFacts(item, l).private) return null;
  return pictureFor(pics, currentRoom.value?.id ?? SCREEN_ID, { key, appId: item.appId, viewId: item.viewId })?.src ?? null;
}

/** A field that has its own use for Escape. The view's own Turn slider is not one: Escape goes back from it like from a card. */
const editable = (t: EventTarget | null) => t instanceof HTMLElement && !t.closest(".cm-turn")
  && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function Commons() {
  const cards = commonsCards.value;
  const angles = commonsAngles.value;
  const yaw = commonsYaw.value;
  const arr = commonsArrangement.value;
  const facing = commonsFacing.value;
  const front = focused.value;
  const frontAt = cardIndexOf(cards, front?.id);
  const frontCard = frontAt >= 0 ? cards[frontAt] : undefined;
  const frontItem = frontCard && front ? frontCard.items.find((i) => i.id === front.id) ?? null : null;
  const who = commonsPresence.value;
  const still = reducedMotion();
  const dial = useRef<HTMLFieldSetElement>(null);
  const lastX = useRef(new Map<string, number>());
  const prevX = lastX.current;
  const nextX = new Map<string, number>();
  const drag = useRef<{ x: number; yaw: number; id: number; moved: boolean } | null>(null);
  const swallowClick = useRef(false);

  // Someone else moved the focus (a click into the live pane, the palette, an app): turn to face that pane. Not as the view
  // comes up: a kept turn between cards stays where it was.
  const fid = front?.id ?? null;
  const lastFid = useRef(fid);
  useEffect(() => {
    if (lastFid.current === fid) return;
    lastFid.current = fid;
    faceFocused();
  }, [fid]);

  // Where each card stood last time, so a card that crosses the seam behind you jumps instead of sweeping across the dial.
  useEffect(() => { lastX.current = nextX; });
  // Between cards, the roving tab stop is still the card of the pane in front of you.
  const focusCurrentCard = () => {
    const facing = commonsFacing.peek();
    const front = cardIndexOf(commonsCards.peek(), focused.peek()?.id);
    const i = facing >= 0 ? facing : Math.max(0, front);
    dial.current?.querySelector<HTMLElement>(`.cm-card[data-i="${i}"]`)?.focus({ preventScroll: true });
  };
  // Coming in, the keyboard is on the current card, so the arrow keys turn at once.
  useEffect(() => { focusCurrentCard(); }, []);
  // Who else is here is read again while the view is up.
  useEffect(() => watchPresence(), []);

  // Escape goes back to the panes, unless something else owns the key (a dialog, a menu, a field, a drag).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return;
      if (dragging.value !== null || editable(e.target) || document.querySelector("[role='dialog']:not([inert]), [role='menu']:not([inert]), .mini-menu:not([inert])")) return;
      e.preventDefault();
      closeCommons();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const turnFromKey = (e: KeyboardEvent, turn: () => void) => {
    e.preventDefault();
    const area = dial.current;
    const from = e.currentTarget;
    const ownsFocus = area && from instanceof HTMLElement && area.contains(from) && area.ownerDocument.activeElement === from;
    turn();
    if (!ownsFocus || !area || !(from instanceof HTMLElement)) return;
    requestAnimationFrame(() => {
      if (dial.current !== area || !area.isConnected || !area.ownerDocument.hasFocus()) return;
      const doc = area.ownerDocument;
      const active = doc.activeElement;
      // Retain the dial's handoff only while the original card still owns focus, or disappeared with no new recipient.
      if (active === from || (active === doc.body && !from.isConnected)) focusCurrentCard();
    });
  };
  const onCardKey = (e: KeyboardEvent, i: number) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") { turnFromKey(e, () => stepCommons(-1, e.shiftKey)); return; }
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { turnFromKey(e, () => stepCommons(1, e.shiftKey)); return; }
    if (e.key === "Home") { turnFromKey(e, () => faceCard(0)); return; }
    if (e.key === "End") { turnFromKey(e, () => faceCard(cards.length - 1)); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); faceCard(i); }
  };

  // A drag across the dial pulls the world round; letting go settles on the nearest card.
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !dial.current) return;
    drag.current = { x: e.clientX, yaw: commonsYaw.peek(), id: e.pointerId, moved: false };
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !dial.current) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 4) return;
    if (!d.moved) {
      d.moved = true;
      dial.current.dataset.dragging = "";
      try { dial.current.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    }
    dragCommons(d.yaw, dx, dial.current.getBoundingClientRect().width || 1);
  };
  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (dial.current) delete dial.current.dataset.dragging;
    if (d.moved) { swallowClick.current = true; settleCommons(); setTimeout(() => { swallowClick.current = false; }, 0); }
  };

  const facingCard = facing >= 0 ? cards[facing] : undefined;
  const facingName: CardName | null = facingCard ? (facingCard.items.length > 1 ? { app: cardWords(facingCard) } : nameOf(facingCard.items[0] as ViewItem)) : null;
  const stillName = frontItem ? nameOf(frontItem) : null;
  const facingHalves = facingCard && facingCard.items.length > 1 ? ([nameOf(facingCard.items[0] as ViewItem), nameOf(facingCard.items[1] as ViewItem)] as const) : null;
  const say = !cards.length ? "Nothing is on screen yet. Open an app, then turn to it here."
    : facingHalves && stillName && facingCard === frontCard ? sayPair(facingHalves, stillName)
      : sayLine(facingName, stillName);
  const tabAt = facing >= 0 ? facing : Math.max(0, frontAt);
  const whoLine = presenceWords(who);
  const pics = new Map(cards.flatMap((c) => c.items).map((i) => [i.id, pictureOfPane(i)] as const));
  const anyPic = [...pics.values()].some(Boolean);
  const place = commonsPlace.value;

  return (
    <section class="cm" aria-label="Panes standing around you" data-arr={arr} data-still={still ? "" : undefined}>
      <header class="cm-bar">
        <h2 class="cm-title">Panes around you</h2>
        <span class="cm-place">{place}</span>
        <fieldset class="cm-seg" aria-label="How the cards stand">
          {ARRANGEMENTS.map((a) => (
            <button key={a} type="button" class="cm-seg-btn" aria-pressed={a === arr} onClick={() => setArrangement(a)}>{ARRANGEMENT_NAMES[a]}</button>
          ))}
        </fieldset>
        <span class="cm-grow" />
        {whoLine && (
          <p class="cm-who" title={whoLine}>
            <span class="cm-who-word">Also here:</span>
            {who.map((p) => (
              <span key={p.id} class="cm-chip" data-kind={p.kind} title={`${p.name}: ${p.detail}`}>
                <Icon name={p.kind === "phone" ? "hand" : "window"} size={12} />{p.name}
              </span>
            ))}
          </p>
        )}
        <button type="button" class="cm-btn" onClick={resetCommons} aria-label={`Reset: stand the cards in ${place} as at first`}
          title={commonsKeptHere.value ? `Forget how the cards stand in ${place} and stand them on an Arc, facing the focused pane` : "The cards stand as at first"}>Reset</button>
        <button type="button" class="cm-btn primary" onClick={closeCommons}>Back to the panes</button>
      </header>

      <div class="cm-stage">
        {frontCard && frontItem ? (
          <section class={`panes${frontCard.items.length > 1 ? "" : " single"} cm-panes`} aria-label={`In front of you: ${cardWords(frontCard)}${frontCard.items.length > 1 ? ", a split pair" : ""}`} data-pair={frontCard.items.length > 1 ? "" : undefined}
            style={{ gridTemplateColumns: frontCard.items.map(() => "minmax(0, 1fr)").join(" "), gridTemplateRows: "minmax(0, 1fr)" }}>
            {frontCard.items.length > 1
              ? frontCard.items.map((it, k) => <Pane key={it.id} item={it} focusedPane={it.id === frontItem.id} multi style={{ gridColumn: k + 1, gridRow: 1 }} pos={k === 0 ? "first" : "last"} />)
              : <Pane key={frontItem.id} item={frontItem} focusedPane={false} multi={false} style={{ gridColumn: 1, gridRow: 1 }} bare={soloPane.value?.id === frontItem.id} />}
          </section>
        ) : (
          <div class="cm-empty">{cards.length ? "Turn to a card to bring its pane in front of you." : "Nothing is on screen yet. Open an app, then stand here again."}</div>
        )}
      </div>

      <fieldset ref={dial} class="cm-dial" aria-label="Where you face" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <span class="cm-you" aria-hidden="true" />
        {cards.map((c, i) => {
          const p = dialPlace(angles[i] ?? 0, yaw, FIELD[arr]);
          const was = prevX.get(c.id);
          nextX.set(c.id, p.x);
          const jump = was !== undefined && Math.abs(was - p.x) > 0.5;
          const pair = c.items.length > 1;
          return (
            <button key={c.id} type="button" class={`cm-card${jump ? " jump" : ""}${pair ? " pair" : ""}`} data-i={i} data-front={i === facing ? "" : undefined} data-behind={p.behind ? "" : undefined} data-beyond={p.beyond ? "" : undefined}
              aria-pressed={i === facing} tabIndex={i === tabAt ? 0 : -1} aria-label={`${cardWords(c)}${pair ? ", a split pair" : ""}, ${bearingWords(p.delta)}`}
              style={{ "--cm-x": String(p.x), "--cm-near": String(p.near), "--cm-z": String(i === facing ? 20 : Math.round(p.near * 10)) }}
              onKeyDown={(e) => onCardKey(e, i)}
              onClick={() => { if (swallowClick.current) return; faceCard(i); }}>
              {c.items.map((it) => {
                const n = nameOf(it);
                const pic = pics.get(it.id);
                return (
                  <span key={it.id} class="cm-half" data-pic={pic ? "" : undefined}>
                    {pic ? <img class="cm-card-pic" src={pic} alt="" draggable={false} />
                      : it.appId === CORE ? <Icon name={itemTitle(it).icon} size={14} /> : <AppIcon src={api.iconUrl(it.appId)} size={14} fallback="box" />}
                    <span class="cm-card-text">
                      <span class="cm-card-app">{n.app}</span>
                      {n.title && <span class="cm-card-tab">{n.title}</span>}
                    </span>
                  </span>
                );
              })}
              {p.behind && <span class="cm-card-where">behind you</span>}
            </button>
          );
        })}
      </fieldset>

      <div class="cm-foot">
        <label class="cm-turn">
          <span>Turn</span>
          <input type="range" min={-180} max={180} step={1} value={String(Math.round(yaw))} aria-valuetext={facingName ? `${Math.round(yaw)}°, facing ${cardText(facingName)}` : `${Math.round(yaw)}°, between cards`}
            onInput={(e) => turnTo(Number((e.currentTarget as HTMLInputElement).value) || 0)} />
        </label>
        <p class="cm-say" aria-live="polite">{say}</p>
      </div>
      <p class="cm-legend">{anyPic ? COMMONS_LEGEND_PICTURES : COMMONS_LEGEND}</p>
    </section>
  );
}
