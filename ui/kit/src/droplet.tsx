// Droplet: a row of glass controls that behaves like a liquid. It arrives as one bead that names what it is for (a
// sticky, three shapes), then splits into its drops, the joins between them stretching and letting go. A drop with
// choices swells into a glass sheet when pressed and pours back into its drop when one is picked. When the set of
// drops changes the row pinches back in and splits again; while what it sits on is moving, the drops gather into the
// bead and step aside. One primitive for any app's floating controls: Canvas uses it above a selection (Labs).
//
// The numbers (where each drop is on every frame) are dropletModel.ts; this file draws them on the kit's springs
// (spring.ts), writing styles straight to the elements so a frame never re-renders. Underneath the real buttons a
// "goo" layer draws the same shapes through an SVG filter that blurs and re-thresholds them, which is what makes two
// drops close together melt into one with a neck between them. CSS in droplet.css.
//
// It is a real toolbar (one Tab stop, arrows between drops, Home and End) and each sheet is a real menu (arrows, Escape
// hands focus back to its drop). Reduced motion: no bead, no split, no swelling; the drops and the sheet are simply
// there. Reduced transparency and forced colours: opaque drops, no goo.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./components";
import { frameHidden, reducedMotion } from "./motion";
import { SPRINGS, springAnimator, type SpringAnimator } from "./spring";
import {
  bloomRect, DROP, dropSetKey, guessWidth, iconBlur, moveKey, necks, restRow, sheetRect, splitRow, type DropRect,
} from "./dropletModel";
import "./droplet.css";

export * from "./dropletModel";

/** One choice in a drop's sheet. */
export interface DropOption {
  id: string;
  label: string;
  /** A key or a word shown at the row's end ("⌘D"). */
  hint?: string;
  icon?: string;
  /** A swatch instead of an icon: the value goes to `data-swatch`, for the app's CSS to colour. */
  swatch?: string;
  /** Set on every option of a sheet to make it a choice of one (a radio menu); this one is chosen. */
  checked?: boolean;
  run(): void;
}

/** One drop. Give it an icon (a round drop), words (a pill), or both. */
export interface DropItem {
  id: string;
  /** What it is called, for screen readers and the tooltip. */
  label: string;
  icon?: string;
  /** Words shown on the drop ("Done"). */
  text?: string;
  /** A swatch in the drop: the value goes to `data-swatch`. */
  swatch?: string;
  /** A shortcut, added to the tooltip. */
  hint?: string;
  /** Choices: pressing the drop swells it into a sheet that lists them. */
  options?: readonly DropOption[];
  /** The sheet's name, when it differs from the drop's. */
  optionsLabel?: string;
  run?(): void;
  /** Pressing it gathers the drops back into the bead first, then runs it: for a drop that ends what the row is for. */
  gather?: boolean;
}

export interface DropletProps {
  /** What the row is, for screen readers ("Selection"). */
  label: string;
  /** What the bead says before it splits ("Sticky note", "3 shapes"). */
  title?: string;
  items: readonly DropItem[];
  /** The row's top left, in its offset parent's pixels. It glides there when this changes. */
  at: { x: number; y: number };
  /** The row sits below what it belongs to, so sheets open downwards. */
  below?: boolean;
  /** What it sits on is moving: gather into the bead and step aside until it stops. */
  gathered?: boolean;
  /** Finger-sized drops. */
  touch?: boolean;
  /** The room either side of the row's left edge a sheet may use, so it stays on screen ({ left: -40, right: 600 }). */
  room?: { left: number; right: number };
  /** Escape pressed on a drop with no sheet open: hand focus back to where the row's work is. */
  onEscape?(): void;
  class?: string;
}

const unit = (v: number): number => Math.max(0, Math.min(1, v));

function place(el: HTMLElement | null | undefined, r: DropRect, scale = 1): void {
  if (!el) return;
  el.style.transform = scale === 1 ? `translate(${r.x}px, ${r.y}px)` : `translate(${r.x}px, ${r.y}px) scale(${scale})`;
  el.style.width = `${r.w}px`;
  el.style.height = `${r.h}px`;
}

/** The widest sheet a set of options needs. */
function sheetWidth(options: readonly DropOption[]): number {
  const longest = Math.max(0, ...options.map((o) => o.label.length * 7.2 + (o.hint ? o.hint.length * 7 + 20 : 0)));
  return Math.max(DROP.sheetMin, Math.ceil(longest + 64));
}

export function Droplet(props: DropletProps) {
  const { items, label, title, touch } = props;
  const size: number = touch ? DROP.touch : DROP.size;
  const gooId = `droplet-goo-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const beadRef = useRef<HTMLDivElement>(null);
  const beadBlob = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const drops = useRef<(HTMLButtonElement | null)[]>([]);
  const blobs = useRef<(HTMLDivElement | null)[]>([]);
  const widths = useRef<number[]>([]);
  const beadW = useRef(size);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [focusAt, setFocusAt] = useState(0);
  const live = useRef({ props, menuFor, size });
  live.current = { props, menuFor, size };

  const draw = () => {
    const root = rootRef.current;
    const anim = springs.current;
    if (!root || !anim) return;
    const { props: p, menuFor: bloomed, size: h } = live.current;
    const [split = 1] = anim.split.values, [b = 0] = anim.bloom.values, [x = 0, y = 0] = anim.pos.values;
    const ws = widths.current;
    const rects = splitRow(ws, split, beadW.current, h);
    const rowW = restRow(ws).w;
    root.style.transform = `translate(${x}px, ${y}px)`;
    root.style.width = `${rowW}px`;
    root.style.height = `${h}px`;
    const at = bloomed === null ? -1 : p.items.findIndex((i) => i.id === bloomed);
    const opts = at >= 0 ? p.items[at]?.options ?? [] : [];
    const restRect = at >= 0 ? splitRow(ws, 1, beadW.current, h)[at] : undefined;
    const sheet = restRect ? sheetRect(restRect, opts.length, !!p.below, p.room, sheetWidth(opts)) : null;
    root.style.setProperty("--droplet-necks", String(necks(split, sheet ? b : 0)));
    rects.forEach((r, i) => {
      let scale = 1, fade = unit(split * 1.4);
      if (sheet && i !== at) { scale = 1 - 0.12 * unit(b); fade *= 1 - 0.45 * unit(b); }
      const el = drops.current[i];
      place(el, r, scale);
      if (el) {
        el.style.opacity = String(fade);
        el.style.setProperty("--droplet-blur", String(iconBlur(split)));
      }
      place(blobs.current[i], sheet && i === at ? bloomRect(r, sheet, b) : r, scale);
    });
    const bead: DropRect = { x: rowW / 2 - beadW.current / 2, y: 0, w: beadW.current, h };
    const beadScale = 1 + 0.08 * unit(1 - split);
    place(beadRef.current, bead, beadScale);
    place(beadBlob.current, bead, beadScale);
    if (beadRef.current) beadRef.current.style.opacity = String(unit(1 - split * 1.8));
    const rect = rects[at];
    if (sheet && rect && sheetRef.current) {
      place(sheetRef.current, bloomRect(rect, sheet, b));
      sheetRef.current.style.setProperty("--droplet-bloom", String(unit((b - 0.55) / 0.45)));
    }
  };
  const drawRef = useRef(draw);
  drawRef.current = draw;

  const springs = useRef<{ split: SpringAnimator; bloom: SpringAnimator; pos: SpringAnimator } | null>(null);
  if (!springs.current) {
    const redraw = () => drawRef.current();
    springs.current = {
      split: springAnimator([0], SPRINGS.pop, redraw, { tolerance: [0.002] }),
      bloom: springAnimator([0], SPRINGS.glide, redraw, { tolerance: [0.002] }),
      pos: springAnimator([props.at.x, props.at.y], SPRINGS.follow, redraw, { tolerance: [0.3, 0.3] }),
    };
  }
  const anim = springs.current;

  // Every render: measure the drops (the hidden copy in their real font) and redraw for the new props.
  useLayoutEffect(() => {
    const m = measureRef.current;
    const sizes = m ? [...m.querySelectorAll<HTMLElement>("[data-measure]")].map((el) => el.offsetWidth) : [];
    widths.current = items.map((item, i) => {
      const w = sizes[i] ?? 0;
      return w > 0 ? Math.max(size, w) : guessWidth(item, size);
    });
    const beadMeasured = m?.querySelector<HTMLElement>("[data-measure-bead]")?.offsetWidth ?? 0;
    beadW.current = title ? (beadMeasured > 0 ? Math.max(size, beadMeasured) : guessWidth({ text: title }, size)) : size;
    drawRef.current();
  });

  // Arriving: the bead shows its title for a moment, then splits. Leaving: stop.
  useLayoutEffect(() => {
    anim.pos.jump([props.at.x, props.at.y]);
    let hold: ReturnType<typeof setTimeout> | undefined;
    if (props.gathered) { /* stays a bead until what it sits on stops */ } else if (title && !reducedMotion()) hold = setTimeout(() => anim.split.to([1]), DROP.holdMs);
    else anim.split.to([1]);
    return () => { clearTimeout(hold); anim.split.stop(); anim.bloom.stop(); anim.pos.stop(); };
  }, []);

  const first = useRef(true);
  const closeMenu = (focusDrop = false) => {
    const was = live.current.menuFor;
    setOpen(false);
    anim.bloom.to([0], () => setMenuFor(null));
    if (focusDrop && was) {
      const i = live.current.props.items.findIndex((it) => it.id === was);
      drops.current[i]?.focus();
    }
  };

  // Following: glide to a new place, or jump there while gathered (it is out of sight).
  useLayoutEffect(() => {
    if (first.current) return;
    if (props.gathered) anim.pos.jump([props.at.x, props.at.y]);
    else anim.pos.to([props.at.x, props.at.y]);
  }, [props.at.x, props.at.y]);

  // A new set of drops: pinch back in, then split again.
  const setKey = dropSetKey(items);
  const retiringSheet = open ? sheetRef.current : null;
  const priorOpener = retiringSheet && drops.current.find((drop) => drop?.getAttribute("aria-controls") === retiringSheet.id);
  useLayoutEffect(() => {
    if (first.current) return;
    const { menuFor: id } = live.current;
    if (id) {
      const opener = drops.current[items.findIndex((item) => item.id === id)];
      const doc = retiringSheet?.ownerDocument;
      // Restore only this sheet's still-owned focus to its surviving opener.
      const restore = !props.gathered && retiringSheet?.isConnected && retiringSheet === sheetRef.current
        && opener?.isConnected && opener === priorOpener && !opener.disabled
        && opener.getAttribute("aria-controls") === retiringSheet.id
        && !opener.closest("[inert], [hidden]") && !!doc?.hasFocus() && retiringSheet.contains(doc.activeElement);
      closeMenu(!!restore);
    }
    if (props.gathered) return;
    anim.split.jump([Math.min(anim.split.values[0] ?? 1, 0.45)]);
    anim.split.to([1]);
  }, [setKey]);

  // Gathered: into the bead. Back: split again where it now is.
  useLayoutEffect(() => {
    if (first.current) return;
    if (props.gathered) {
      if (live.current.menuFor) closeMenu();
      anim.split.to([0]);
    } else {
      anim.pos.jump([props.at.x, props.at.y]);
      anim.split.to([1]);
    }
  }, [!!props.gathered]);
  useLayoutEffect(() => { first.current = false; }, []);

  // Out of the way while gathered: nothing in it can be reached or pressed.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (props.gathered) root.setAttribute("inert", ""); else root.removeAttribute("inert");
  }, [!!props.gathered]);

  // A press anywhere else closes the sheet.
  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    const doc = root?.ownerDocument;
    const away = (e: PointerEvent) => { if (root && e.target instanceof Node && !root.contains(e.target)) closeMenu(); };
    doc?.addEventListener("pointerdown", away, true);
    return () => doc?.removeEventListener("pointerdown", away, true);
  }, [open]);

  // An opened sheet takes focus: on its chosen option, else its first.
  useEffect(() => {
    if (!open) return;
    const sheet = sheetRef.current;
    const target = sheet?.querySelector<HTMLElement>('[aria-checked="true"]') ?? sheet?.querySelector<HTMLElement>('[role^="menuitem"]');
    target?.focus({ preventScroll: true });
  }, [open, menuFor]);

  // The roving stop stays on a drop that exists.
  const stop = Math.min(focusAt, Math.max(0, items.length - 1));

  // A changing set can keep the same row while a focused drop disappears or shifts.
  const rowBefore = rowRef.current;
  const dropBefore = rowBefore?.ownerDocument.activeElement;
  const rowButtons = (row: HTMLDivElement) => [...row.querySelectorAll<HTMLButtonElement>(":scope > button.droplet-drop")];
  const oldIndex = rowBefore && dropBefore ? rowButtons(rowBefore).indexOf(dropBefore as HTMLButtonElement) : -1;
  useLayoutEffect(() => {
    if (oldIndex < 0 || !rowBefore?.isConnected || rowBefore !== rowRef.current || !dropBefore || props.gathered) return;
    const doc = rowBefore.ownerDocument;
    const buttons = rowButtons(rowBefore);
    const activeIndex = buttons.indexOf(dropBefore as HTMLButtonElement);
    if (activeIndex >= 0) {
      if (doc.activeElement === dropBefore && activeIndex !== focusAt) setFocusAt(activeIndex);
      return;
    }
    if (dropBefore.isConnected || doc.activeElement !== doc.body || !doc.hasFocus() ||
      frameHidden(doc) || rowBefore.closest("[inert], [hidden]")) return;
    buttons[Math.min(oldIndex, buttons.length - 1)]?.focus({ preventScroll: true });
  });

  const press = (item: DropItem, i: number) => {
    setFocusAt(i);
    if (item.options?.length) {
      if (open && menuFor === item.id) { closeMenu(); return; }
      if (menuFor !== item.id) anim.bloom.jump([0]);
      setMenuFor(item.id);
      setOpen(true);
      anim.bloom.to([1]);
      return;
    }
    if (open) closeMenu();
    if (item.gather) { anim.split.to([0], () => item.run?.()); return; }
    item.run?.();
  };

  const rowKey = (e: KeyboardEvent) => {
    const i = drops.current.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    if (e.key === "Escape") {
      if (open) { e.preventDefault(); e.stopPropagation(); closeMenu(true); return; }
      if (props.onEscape) { e.preventDefault(); props.onEscape(); }
      return;
    }
    const item = items[i];
    if (e.key === (props.below ? "ArrowDown" : "ArrowUp") && item?.options?.length && !open) { e.preventDefault(); press(item, i); return; }
    const next = moveKey(e.key, i, items.length, "row");
    if (next === null) return;
    e.preventDefault();
    setFocusAt(next);
    drops.current[next]?.focus();
  };

  const bloomed = menuFor ? items.find((i) => i.id === menuFor) : undefined;
  const options = bloomed?.options ?? [];
  const radio = options.length > 0 && options.every((o) => o.checked !== undefined);
  const menuId = `${gooId}-menu`;

  // Recover only an option that vanished from the same open sheet, not focus on opening or closing it.
  const committedMenu = useRef<{ id: string | null; open: boolean; setKey: string } | null>(null);
  const previous = committedMenu.current;
  const sheetBefore = sheetRef.current;
  const focusedBefore = sheetBefore?.ownerDocument.activeElement;
  const optionSelector = 'button[role^="menuitem"]';
  const lostAt = open && !props.gathered && options.length && previous?.open && previous.id === menuFor
    && previous.setKey === setKey && sheetBefore?.isConnected && focusedBefore
    ? [...sheetBefore.querySelectorAll(optionSelector)].indexOf(focusedBefore) : -1;
  useLayoutEffect(() => {
    committedMenu.current = { id: menuFor, open, setKey };
    if (lostAt < 0 || !sheetBefore?.isConnected || sheetBefore !== sheetRef.current || focusedBefore?.isConnected) return;
    const doc = sheetBefore.ownerDocument;
    if (doc.activeElement !== doc.body || !doc.hasFocus() || sheetBefore.closest("[inert], [hidden]")) return;
    const rows = [...sheetBefore.querySelectorAll<HTMLButtonElement>(`${optionSelector}:not(:disabled):not([aria-disabled="true"])`)];
    rows[Math.min(lostAt, rows.length - 1)]?.focus({ preventScroll: true });
  });

  const sheetKey = (e: KeyboardEvent) => {
    const rows = [...(sheetRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const i = rows.indexOf(e.target as HTMLElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(true); return; }
    if (e.key === "Tab") { closeMenu(); return; }
    const next = moveKey(e.key, i, rows.length, "column");
    if (next === null) return;
    e.preventDefault();
    rows[next]?.focus();
  };

  if (!items.length) return null;
  const glyph = (o: { icon?: string; swatch?: string }, px: number) => (
    o.swatch ? <span class="droplet-swatch" data-swatch={o.swatch} aria-hidden="true" />
      : o.icon ? <span class="droplet-icon" aria-hidden="true"><Icon name={o.icon} size={px} /></span> : null
  );

  return (
    <div ref={rootRef} class={`droplet${props.class ? ` ${props.class}` : ""}`} data-gathered={props.gathered ? "" : undefined}
      data-open={open ? "" : undefined} data-touch={touch ? "" : undefined}>
      <svg class="droplet-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <filter id={gooId} filterUnits="userSpaceOnUse" x="-480" y="-640" width="1600" height="1400" color-interpolation-filters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="soft" />
          <feColorMatrix in="soft" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10" />
        </filter>
      </svg>
      <div class="droplet-goo" aria-hidden="true" style={{ filter: `url(#${gooId})` }}>
        <div ref={beadBlob} class="droplet-blob" />
        {items.map((item, i) => <div key={item.id} ref={(el) => { blobs.current[i] = el; }} class="droplet-blob" />)}
      </div>
      {title && <div ref={beadRef} class="droplet-bead" aria-hidden="true"><span>{title}</span></div>}
      <div ref={rowRef} class="droplet-row" role="toolbar" aria-label={label} onKeyDown={rowKey}>
        {items.map((item, i) => {
          const hasMenu = !!item.options?.length;
          return (
            <button key={item.id} ref={(el) => { drops.current[i] = el; }} type="button" class="droplet-drop" tabIndex={i === stop ? 0 : -1}
              data-text={item.text ? "" : undefined} aria-label={item.text && item.text === item.label ? undefined : item.label}
              title={item.hint ? `${item.label} (${item.hint})` : item.label}
              aria-haspopup={hasMenu ? "menu" : undefined} aria-expanded={hasMenu ? open && menuFor === item.id : undefined}
              aria-controls={hasMenu && open && menuFor === item.id ? menuId : undefined}
              onClick={() => press(item, i)} onFocus={() => setFocusAt(i)}>
              {glyph(item, size >= DROP.touch ? 18 : 16)}
              {item.text && <span class="droplet-text">{item.text}</span>}
            </button>
          );
        })}
      </div>
      {bloomed && (
        <div ref={sheetRef} id={menuId} class="droplet-sheet" role="menu" aria-label={bloomed.optionsLabel ?? bloomed.label} onKeyDown={sheetKey}
          data-below={props.below ? "" : undefined}>
          {options.map((o) => {
            const pick = () => { o.run(); closeMenu(true); };
            const inside = (
              <>
                {glyph(o, 16)}
                <span class="droplet-option-label">{o.label}</span>
                {o.hint && <span class="droplet-option-hint">{o.hint}</span>}
                {radio && o.checked && <span class="droplet-option-check" aria-hidden="true"><Icon name="check" size={14} /></span>}
              </>
            );
            return radio
              ? <button key={o.id} type="button" class="droplet-option" role="menuitemradio" tabIndex={-1} aria-checked={!!o.checked} onClick={pick}>{inside}</button>
              : <button key={o.id} type="button" class="droplet-option" role="menuitem" tabIndex={-1} onClick={pick}>{inside}</button>;
          })}
        </div>
      )}
      <div ref={measureRef} class="droplet-measure" aria-hidden="true">
        {items.map((item) => (
          <span key={item.id} class="droplet-drop" data-measure="" data-text={item.text ? "" : undefined}>
            {glyph(item, size >= DROP.touch ? 18 : 16)}
            {item.text && <span class="droplet-text">{item.text}</span>}
          </span>
        ))}
        {title && <span class="droplet-bead" data-measure-bead=""><span>{title}</span></span>}
      </div>
    </div>
  );
}
