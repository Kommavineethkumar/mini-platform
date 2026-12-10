// Standing in the Commons, the flat fallback (Labs, `labs.commons`; state/commons.ts, state/commonsStore.ts). Drawn by Panes in
// place of the columns while the view is up: the panes on screen stand around you as cards on a dial (an Arc, a Ring or a
// Wall), and the card you face is the focused pane, drawn in front of you as the real pane, live. The others are named cards,
// not pictures: their pages keep running out of sight, as a hidden column does, and come back as they were.
//
// Turn with the slider, Left and Right on the dial (Shift for a few degrees, Home and End for the ends), a click on a card, or
// a drag across the dial (it settles on the nearest card when you let go). Escape, or "Back to the panes", leaves. With
// motion reduced the cards do not swing: they are where they are at once.
import { useEffect, useRef } from "preact/hooks";
import { AppIcon, Icon, reducedMotion } from "@mini/kit";
import { api } from "../api/client";
import { CORE, type ViewItem } from "../state/layout";
import {
  ARRANGEMENTS, ARRANGEMENT_NAMES, FIELD, bearingWords, cardText, dialPlace, presenceWords, sayLine, type CardName,
} from "../state/commons";
import {
  closeCommons, commonsAngles, commonsArrangement, commonsCards, commonsFacing, commonsPlace, commonsPresence, commonsYaw, dragCommons,
  faceCard, setArrangement, settleCommons, stepCommons, turnTo, watchPresence,
} from "../state/commonsStore";
import { dragging, focused, itemTitle, soloPane, titles } from "../state/store";
import { Pane } from "./Panes";
import "./commons.css";

/** What the view says about the cards that are not in front, always on screen while it is up. */
export const COMMONS_LEGEND =
  "The pane in front of you is live. The others are named cards, not pictures: they keep running out of sight and come back as they were.";

const nameOf = (item: ViewItem): CardName => {
  const t = itemTitle(item);
  const live = titles.value[item.id]?.title || t.title;
  return { app: t.app, ...(live ? { title: live } : {}) };
};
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
  const frontCard = front && cards.some((c) => c.id === front.id) ? front : null;
  const who = commonsPresence.value;
  const still = reducedMotion();
  const dial = useRef<HTMLFieldSetElement>(null);
  const lastX = useRef(new Map<string, number>());
  const prevX = lastX.current;
  const nextX = new Map<string, number>();
  const drag = useRef<{ x: number; yaw: number; id: number; moved: boolean } | null>(null);
  const swallowClick = useRef(false);

  // Someone else moved the focus (a click into the live pane, the palette, an app): turn to face that pane.
  const fid = front?.id ?? null;
  useEffect(() => {
    const i = fid ? commonsCards.peek().findIndex((c) => c.id === fid) : -1;
    if (i < 0 || commonsFacing.peek() === i) return;
    const a = commonsAngles.peek()[i];
    if (a !== undefined) commonsYaw.value = a;
  }, [fid]);

  // Where each card stood last time, so a card that crosses the seam behind you jumps instead of sweeping across the dial.
  useEffect(() => { lastX.current = nextX; });
  // Coming in, the keyboard is on the card you face, so the arrow keys turn at once.
  useEffect(() => {
    const i = Math.max(commonsFacing.peek(), 0);
    dial.current?.querySelector<HTMLElement>(`.cm-card[data-i="${i}"]`)?.focus({ preventScroll: true });
  }, []);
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

  const focusFacing = () => {
    requestAnimationFrame(() => {
      const i = commonsFacing.peek();
      dial.current?.querySelector<HTMLElement>(`.cm-card[data-i="${Math.max(i, 0)}"]`)?.focus({ preventScroll: true });
    });
  };
  const onCardKey = (e: KeyboardEvent, i: number) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); stepCommons(-1, e.shiftKey); focusFacing(); return; }
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); stepCommons(1, e.shiftKey); focusFacing(); return; }
    if (e.key === "Home") { e.preventDefault(); faceCard(0); focusFacing(); return; }
    if (e.key === "End") { e.preventDefault(); faceCard(cards.length - 1); focusFacing(); return; }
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
  const facingName = facingCard ? nameOf(facingCard) : null;
  const stillName = frontCard ? nameOf(frontCard) : null;
  const say = cards.length ? sayLine(facingName, stillName) : "Nothing is on screen yet. Open an app, then turn to it here.";
  const tabAt = facing >= 0 ? facing : Math.max(0, frontCard ? cards.findIndex((c) => c.id === frontCard.id) : 0);
  const whoLine = presenceWords(who);

  return (
    <section class="cm" aria-label="The Commons" data-arr={arr} data-still={still ? "" : undefined}>
      <header class="cm-bar">
        <h2 class="cm-title">The Commons</h2>
        <span class="cm-place">{commonsPlace.value}</span>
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
        <button type="button" class="cm-btn primary" onClick={closeCommons}>Back to the panes</button>
      </header>

      <div class="cm-stage">
        {frontCard ? (
          <section class="panes single cm-panes" aria-label={`In front of you: ${cardText(nameOf(frontCard))}`} style={{ gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: "minmax(0, 1fr)" }}>
            <Pane key={frontCard.id} item={frontCard} focusedPane={false} multi={false} style={{ gridColumn: 1, gridRow: 1 }} bare={soloPane.value?.id === frontCard.id} />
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
          const n = nameOf(c);
          return (
            <button key={c.id} type="button" class={`cm-card${jump ? " jump" : ""}`} data-i={i} data-front={i === facing ? "" : undefined} data-behind={p.behind ? "" : undefined} data-beyond={p.beyond ? "" : undefined}
              aria-pressed={i === facing} tabIndex={i === tabAt ? 0 : -1} aria-label={`${cardText(n)}, ${bearingWords(p.delta)}`}
              style={{ "--cm-x": String(p.x), "--cm-near": String(p.near), "--cm-z": String(i === facing ? 20 : Math.round(p.near * 10)) }}
              onKeyDown={(e) => onCardKey(e, i)}
              onClick={() => { if (swallowClick.current) return; faceCard(i); }}>
              {c.appId === CORE ? <Icon name={itemTitle(c).icon} size={14} /> : <AppIcon src={api.iconUrl(c.appId)} size={14} fallback="box" />}
              <span class="cm-card-text">
                <span class="cm-card-app">{n.app}</span>
                {n.title && <span class="cm-card-tab">{n.title}</span>}
              </span>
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
      <p class="cm-legend">{COMMONS_LEGEND}</p>
    </section>
  );
}
