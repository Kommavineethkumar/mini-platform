// Stickers and stamps (Labs; stickers.ts): the drawn set, the stickers on a card, the picker in a card's menu, and the
// sticker sheet with its stamp in hand.
//
// - The art is Mini's own: a rounded star with a shine, a soft heart, a question in a speech bubble, and two rubber stamps
//   whose ink is a little patchy, as real ink is. Every colour comes from the kit's person colours, so it suits light and dark.
// - A sticker lands the way a sticker is slapped on: it drops in large and tilted, squashes onto the card and settles. A stamp
//   comes down harder, the card dips under it and a ring of ink spreads and fades. Taking one off peels it away by a corner.
// - A sticker someone else put on arrives with the same motion and their name on it for a moment, in their colour.
// - The sheet: pick a sticker up and it follows the pointer; press any card to put it there, as many cards as you like, and
//   Escape (or pressing it again) puts it back. The card's menu offers the same set for the keyboard and for screen readers.
// - Reduced motion (Settings, else the system): stickers simply appear and go. The marks take no keyboard stop of their own.
import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, IconButton, motionLevel, Popover } from "@mini/kit";
import {
  isStamp, mineOn, peerSlot, SHOWN, STAMP_WORDS, stickerFrom, stickersText, STICKER_NAME, STICKERS, type StickerKind, type StickerView,
} from "./stickers";
import "./stickers.css";

const STAR = "M24 6 L29.1 18 L42.1 19.1 L32.2 27.7 L35.2 40.4 L24 33.6 L12.8 40.4 L15.8 27.7 L5.9 19.1 L18.9 18Z";
const HEART = "M24 40.5 C13 33 6 26.5 6.5 18.5 C7 11.5 13 8 18 9 C21 9.6 23 11.6 24 14 C25 11.6 27 9.6 30 9 C35 8 41 11.5 41.5 18.5 C42 26.5 35 33 24 40.5Z";
const BUBBLE = "M24 6 C33.4 6 41 12.6 41 21 C41 29.4 33.4 36 24 36 C22.4 36 20.9 35.8 19.5 35.5 L12 41 L13.4 33 C9.5 30.3 7 25.9 7 21 C7 12.6 14.6 6 24 6Z";
const ASK = "M19 17.5 C19 13.8 21.6 12 24.2 12 C27.1 12 29.4 14 29.4 16.8 C29.4 20.6 24.4 20.9 24.4 25";

/** One sticker or stamp, drawn. `uid` keeps a stamp's ink pattern apart from the other stamps on the page. */
export function StickerArt({ kind, size = 32 }: { kind: StickerKind; size?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  if (isStamp(kind)) {
    const ink = `stk-ink-${uid}`;
    return (
      <svg class="stk-art stk-stamp-art" data-kind={kind} viewBox="0 0 96 40" width={size * 2.4} height={size} aria-hidden="true" focusable="false">
        <defs>
          {/* Patchy ink: fine noise knocks small gaps out of the print, the way a rubber stamp never inks quite evenly. */}
          <filter id={ink} x="-5%" y="-10%" width="110%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves={2} seed={kind === "ship" ? 3 : 7} result="n" />
            <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.4 1.45" result="gaps" />
            <feComposite in="SourceGraphic" in2="gaps" operator="out" />
          </filter>
        </defs>
        <g filter={`url(#${ink})`}>
          <rect class="stk-ink-line" x="3" y="3" width="90" height="34" rx="8" stroke-width="3.2" />
          <rect class={`stk-ink-line${kind === "later" ? " stk-dash" : ""}`} x="8.5" y="8.5" width="79" height="23" rx="4.5" stroke-width="1.3" />
          {kind === "ship"
            ? <path class="stk-ink-line" d="M15 20 h7 m-3 -3.5 l3.5 3.5 -3.5 3.5" stroke-width="2.4" />
            : <><circle class="stk-ink-line" cx="19" cy="20" r="5.2" stroke-width="2" /><path class="stk-ink-line" d="M19 17 v3.2 l2.2 1.4" stroke-width="1.8" /></>}
          <text class="stk-ink-word" x="55" y="25.2" text-anchor="middle">{STAMP_WORDS[kind]}</text>
        </g>
      </svg>
    );
  }
  const shape = kind === "star" ? STAR : kind === "heart" ? HEART : BUBBLE;
  return (
    <svg class="stk-art" data-kind={kind} viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      {/* The die-cut edge first, wide, then the sticker on it: the paper border a real sticker has. */}
      <path class="stk-edge" d={shape} />
      <path class="stk-body" d={shape} />
      {kind === "question"
        ? <><path class="stk-glyph" d={ASK} /><circle class="stk-glyph-dot" cx="24.4" cy="30" r="2.1" /></>
        : <path class="stk-shine" d={kind === "star" ? "M17.5 19.5 Q19.5 17.5 22.5 17.2" : "M12.5 17 Q13.5 13 17.5 12.6"} />}
    </svg>
  );
}

const PEEL_MS = 320;
const WHO_MS = 1600;
type Leaving = StickerView & { leave: true };

/**
 * The stickers on one card, drawn where each was put. `onPeel` takes one of this person's off (a press on it); left out on a
 * board that cannot be written to. Stickers there when the card first draws are simply there; ones that come in later land.
 */
export const CardStickers = memo(function CardStickers({ list, onPeel }: { list: readonly StickerView[]; onPeel?: (s: StickerView) => void }) {
  const layer = useRef<HTMLDivElement>(null);
  const [seen] = useState(() => new Set(list.map((s) => s.id)));
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const [leaving, setLeaving] = useState<readonly Leaving[]>([]);
  const prev = useRef(list);
  const full = motionLevel() === "full";

  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = list;
    if (before === list) return;
    const known = seen;
    const came = list.filter((s) => !known.has(s.id));
    for (const s of list) known.add(s.id);
    const ids = new Set(list.map((s) => s.id));
    const gone = before.filter((s) => !ids.has(s.id));
    for (const s of gone) known.delete(s.id);
    if (!full) return;
    if (came.length > 0) {
      setFresh((f) => new Set([...f, ...came.map((s) => s.id)]));
      // A stamp is pressed down hard: the card dips under it for a moment, then comes back.
      if (came.some((s) => isStamp(s.kind))) {
        layer.current?.closest<HTMLElement>(".card")?.animate?.(
          [{ transform: "none" }, { transform: "translateY(2px) scale(0.985)" }, { transform: "none" }],
          { duration: 260, easing: "cubic-bezier(.2,.9,.3,1.2)", delay: 150 },
        );
      }
    }
    if (gone.length > 0) setLeaving((l) => [...l, ...gone.map((s) => ({ ...s, leave: true as const }))]);
  }, [list, full]);

  // A sticker that has landed is marked, so a move in the page (votes reordering the lane) does not play it again.
  useEffect(() => {
    if (fresh.size === 0) return;
    const t = setTimeout(() => setFresh(new Set()), WHO_MS);
    return () => clearTimeout(t);
  }, [fresh]);
  useEffect(() => {
    if (leaving.length === 0) return;
    const t = setTimeout(() => setLeaving([]), PEEL_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  // The newest few show; the rest are counted. Newer ones sit on top, as on paper.
  const shown = list.length > SHOWN ? list.slice(list.length - SHOWN) : list;
  const more = list.length - shown.length;
  const said = useMemo(() => stickersText(list), [list]);
  if (list.length === 0 && leaving.length === 0) return null;
  return (
    <>
      <div ref={layer} class="stk-layer" aria-hidden="true">
        {[...shown, ...leaving].map((s) => {
          const out = "leave" in s;
          const landing = !out && fresh.has(s.id);
          const style = { "--x": `${s.x * 100}%`, "--y": `${s.y * 100}%`, "--tilt": `${s.tilt}deg` } as JSX.CSSProperties;
          const peel = !out && s.mine && onPeel ? () => onPeel(s) : undefined;
          const cls = `stk${isStamp(s.kind) ? " stamp" : ""}${landing ? " landing" : ""}${out ? " peeling" : ""}${peel ? " mine" : ""}`;
          const art = (
            <>
              <StickerArt kind={s.kind} size={isStamp(s.kind) ? 22 : 26} />
              {landing && isStamp(s.kind) && <span class="stk-bloom" />}
              {landing && !s.mine && <span class="stk-who" data-peer-slot={peerSlot(s.by.id)}>{s.by.name}</span>}
            </>
          );
          // Your own sticker comes off with a press; the card's menu (Add a sticker) does the same from the keyboard, so
          // this button stays out of the Tab order and out of what a screen reader reads (the layer is hidden from it).
          return peel ? (
            <button
              key={s.id} type="button" tabIndex={-1} class={cls} data-kind={s.kind} style={style} title={`${stickerFrom(s)}. Press to take it off`}
              onClick={(e) => { e.stopPropagation(); peel(); }}
            >{art}</button>
          ) : (
            <span key={out ? `${s.id}~` : s.id} class={cls} data-kind={s.kind} style={style} title={stickerFrom(s)}>{art}</span>
          );
        })}
        {more > 0 && <span class="stk-more">+{more}</span>}
      </div>
      {said && <span class="sr-only">{said}</span>}
    </>
  );
});

/** The set as a card's menu offers it: one press puts a sticker on, or takes yours off again. */
export function StickerPick({ x, y, label, list, onPick, onClose }: {
  x: number; y: number; label: string; list: readonly StickerView[] | undefined; onPick: (k: StickerKind) => void; onClose: () => void;
}) {
  const mine = mineOn(list);
  return (
    <Popover x={x} y={y} width={292} label={label} onClose={onClose}>
      <div class="stk-pick">
        {STICKERS.map((k) => (
          <button
            key={k} type="button" role="menuitemcheckbox" class={`stk-choice${isStamp(k) ? " stamp" : ""}`} aria-checked={mine.has(k)} data-kind={k}
            onClick={() => onPick(k)} onKeyDown={pickKeys}
          >
            <StickerArt kind={k} size={isStamp(k) ? 20 : 28} />
            <span class="stk-choice-name">{mine.has(k) ? `Take off ${STICKER_NAME[k]}` : STICKER_NAME[k]}</span>
          </button>
        ))}
      </div>
    </Popover>
  );
}

/** Arrow keys step along the choices, as in any menu. */
function pickKeys(e: JSX.TargetedKeyboardEvent<HTMLButtonElement>) {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  const all = [...(e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
  const i = all.indexOf(e.currentTarget);
  e.preventDefault();
  all[(i + step + all.length) % all.length]?.focus();
}

/** The words the sheet says while a sticker is held: plain, and said once to a screen reader. */
export const holdText = (k: StickerKind): string => `Holding ${STICKER_NAME[k]}. Press a card to put it on. Escape puts it back.`;
/** Where on a card a press landed, as a share of its width and height. */
export function spotIn(card: Element, x: number, y: number): { x: number; y: number } {
  const r = card.getBoundingClientRect();
  if (!r.width || !r.height) return { x: 0.5, y: 0.5 };
  return { x: (x - r.left) / r.width, y: (y - r.top) / r.height };
}
/** What a press while holding a sticker may land on: a card, and not one of its buttons, fields or menus. */
export function stampTarget(t: EventTarget | null): HTMLElement | null {
  if (!(t instanceof Element)) return null;
  if (t.closest("button:not(.stk), a, input, textarea, select, [role='menu'], [role='dialog'], .card-edit")) return null;
  return t.closest<HTMLElement>(".card[data-card]");
}

/**
 * The sticker sheet, docked at the foot of the board while it is open. Pick a sticker up and press any card to put it where
 * you pressed; it stays in hand for the next card. `onStamp` stores it; `onClose` closes the sheet.
 */
export function StickerSheet({ host, onStamp, onClose }: {
  host: { current: HTMLElement | null }; onStamp: (card: string, kind: StickerKind, at: { x: number; y: number }) => void; onClose: () => void;
}) {
  const [held, setHeld] = useState<StickerKind | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const stamp = useRef(onStamp);
  stamp.current = onStamp;
  const sheet = useRef<HTMLDivElement>(null);
  // It opens from a menu, which hands the keyboard back as it closes: after that the sheet takes it, so the arrows pick a
  // sticker and Escape puts the sheet away without a press on it first.
  useEffect(() => {
    const t = setTimeout(() => sheet.current?.querySelector<HTMLButtonElement>("button[data-kind]")?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const root = host.current?.closest<HTMLElement>(".creative-app") ?? host.current;
    if (!held || !root) return undefined;
    root.dataset.stkHand = held;
    const move = (e: PointerEvent) => { if (e.pointerType !== "touch") setAt({ x: e.clientX, y: e.clientY }); };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !host.current?.contains(e.target as Node)) return;
      const card = stampTarget(e.target);
      if (!card) return;
      const id = card.dataset.card;
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      stamp.current(id, held, spotIn(card, e.clientX, e.clientY));
      setAt({ x: e.clientX, y: e.clientY });
      if (motionLevel() === "full") ghost.current?.animate?.(
        [{ transform: "translate(-50%, -50%) scale(1.12)" }, { transform: "translate(-50%, -50%) scale(0.82)" }, { transform: "translate(-50%, -50%) scale(1.12)" }],
        { duration: 220, easing: "cubic-bezier(.3,.7,.3,1.3)" },
      );
    };
    // The press that put a sticker on is not also a click on the card, and a card in hand-mode is not picked up to drag.
    const swallow = (e: Event) => { if (stampTarget(e.target) && host.current?.contains(e.target as Node)) { e.preventDefault(); e.stopPropagation(); } };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      setHeld(null);
      sheet.current?.querySelector<HTMLButtonElement>(`button[data-kind="${held}"]`)?.focus();
    };
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("click", swallow, true);
    document.addEventListener("dragstart", swallow, true);
    document.addEventListener("keydown", key, true);
    return () => {
      delete root.dataset.stkHand;
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("click", swallow, true);
      document.removeEventListener("dragstart", swallow, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [held, host]);

  // Closing the sheet with the Escape key, when nothing is in hand.
  const onKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && !held && !e.defaultPrevented) { e.preventDefault(); onClose(); }
  };
  return (
    <>
      <div ref={sheet} class="stk-sheet" role="toolbar" aria-label="Sticker sheet" onKeyDown={onKeyDown}>
        <span class="stk-sheet-title">Stickers</span>
        <div class="stk-sheet-row">
          {STICKERS.map((k) => (
            <button
              key={k} type="button" class={`stk-sheet-pick${isStamp(k) ? " stamp" : ""}${held === k ? " held" : ""}`} data-kind={k} aria-pressed={held === k}
              title={held === k ? "Put it back" : `Pick up ${STICKER_NAME[k]}`} onClick={() => setHeld(held === k ? null : k)} onKeyDown={pickKeys}
            >
              <StickerArt kind={k} size={isStamp(k) ? 18 : 26} />
              <span class="sr-only">{STICKER_NAME[k]}</span>
            </button>
          ))}
        </div>
        <IconButton icon="x" label="Close the sticker sheet" onClick={() => { setHeld(null); onClose(); }} />
        <span class="sr-only" role="status">{held ? holdText(held) : ""}</span>
      </div>
      {held && (
        <p class="stk-hint" aria-hidden="true"><Icon name="star" size={12} />{holdText(held)}</p>
      )}
      {held && at && (
        <div ref={ghost} class={`stk-ghost${isStamp(held) ? " stamp" : ""}`} aria-hidden="true" style={{ left: `${at.x}px`, top: `${at.y}px` }}>
          <StickerArt kind={held} size={isStamp(held) ? 22 : 30} />
        </div>
      )}
    </>
  );
}
