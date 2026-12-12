// Toolbar and ToolbarButton: a row (or column) of commands in one tab stop, the WAI-ARIA toolbar pattern. Replaces the
// hand-rolled `role="toolbar"` strips and their dense buttons (kit-inventory-and-bypasses.md §7.1, ≈140 sites: the top-bar
// action strip and widget chips, the sidebar footer and rails, the layout editor's floating bar, the launcher's arrange bar,
// the dashboard's edit bars, the remote Touch Bar, the reader chrome, the network zoom controls).
//
//   Toolbar        role="toolbar", named by `label` (or `labelledBy`). Exactly one item is in the Tab order (a roving
//                  tabindex): ArrowRight / ArrowLeft move in a horizontal bar (mirrored in a right-to-left one), ArrowDown /
//                  ArrowUp in a vertical one, Home and End jump to the ends; `loop` (default) wraps at the ends. The item
//                  last focused or pressed keeps the tab stop, and loses it when hidden or made inert. Keys a child already
//                  handled (`preventDefault`, e.g. a Segmented inside the bar), keys with ⌘ / Ctrl / Alt, and keys in a text
//                  field or a value control (a range slider, a spin button) are left alone; keys the bar uses stop there.
//                  `surface` draws the bar on the regular material (a floating bar); without it the bar is bare (a strip in
//                  chrome). `roving={false}` keeps the look but every item in its native Tab order, with no arrow keys; `role`
//                  keeps an existing role ("toolbar") on a row that never roved.
//   ToolbarButton  An icon-only button (`icon` or a `glyph` of your own, + `label`, which is required and is its name and
//                  tooltip) or a text one (`children`, with an optional leading icon). `pressed` makes it a toggle
//                  (aria-pressed); `checked` a radio of a radio group; `selected` marks the current one of a set
//                  (aria-current, drawn like IconButton `active`); `expanded` / `haspopup` for a button that opens
//                  something; `badge` is a count (or `true` for a dot) and is added to the accessible name. `disabled` uses
//                  aria-disabled so the item stays focusable in the bar, as the pattern asks, and ignores presses. Other
//                  attributes (`id`, `data-*`, `onContextMenu`, `onKeyDown`, pointer handlers …) pass through to the button.
//   ToolbarGroup   role="group" (or "radiogroup" with `radio`) around related items (a size picker inside a widget's edit
//                  bar); its items stay in the bar's one roving order.
//   ToolbarSeparator  A divider between groups, oriented across the bar.
//   useToolbarItem  The roving props for any other focusable element placed in a bar (a Select, a custom trigger).
//   useToolbarOverflow  How many uniform items fit in the bar's box, leaving room for a "More" button for the rest.
//
// Built on the kit's own button styles (`.ib` for icon-only, `.btn` for text, so hover, press, focus ring, reduced motion and
// forced colours come from tokens.css); toolbar.css adds the bar, the on states, the badge and aria-disabled. The stylesheet
// is imported here, like widgets.tsx imports widgets.css, so any bundle that renders a Toolbar carries it.
import { createContext } from "preact";
import type { ComponentChildren, JSX, Ref, RefObject } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, useFieldId } from "../components";
import type { IconName } from "../icons";
import { listStep } from "../keys";
import "./toolbar.css";

export type ToolbarOrientation = "horizontal" | "vertical";

interface ToolbarContext {
  /** The key of the item that holds the tab stop, or null before one is chosen. */
  cur: string | null;
  orientation: ToolbarOrientation;
  /** An item mounted or unmounted: the bar checks that the tab stop still lands on an item. */
  sync: () => void;
}

const Ctx = createContext<ToolbarContext | null>(null);

const ITEM = "data-tb-item";
/** Controls that own the arrow keys, Home and End: text fields, and value controls (a range slider, a spin button). */
const TEXT_ENTRY = 'input:not([type="button"],[type="checkbox"],[type="radio"],[type="submit"],[type="reset"],[type="image"],[type="file"],[type="color"]), textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="slider"], [role="spinbutton"]';

/** The bar's own items in document order: not those of a toolbar nested inside it, nor hidden or inert ones. */
function itemsOf(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`[${ITEM}]`)].filter((el) => el.closest('[role="toolbar"]') === root && !el.closest("[hidden],[inert]"));
}

/** The key `listStep` reads (it walks a vertical list) for a key pressed in a bar, or "" when the bar ignores it. */
export function toolbarKey(key: string, orientation: ToolbarOrientation, rtl = false): string {
  if (key === "Home" || key === "End") return key;
  if (orientation === "vertical") return key === "ArrowDown" || key === "ArrowUp" ? key : "";
  if (key === "ArrowRight") return rtl ? "ArrowUp" : "ArrowDown";
  if (key === "ArrowLeft") return rtl ? "ArrowDown" : "ArrowUp";
  return "";
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

export interface ToolbarProps extends Omit<JSX.HTMLAttributes<HTMLDivElement>, "role" | "label" | "ref" | "aria-label" | "aria-labelledby" | "aria-orientation" | "onKeyDown"> {
  children?: ComponentChildren;
  /** Accessible name ("Page", "Edit dashboard", "Notes actions"). Give this or `labelledBy`. */
  label?: string;
  /** Id of a visible heading that names the bar, instead of `label`. */
  labelledBy?: string;
  orientation?: ToolbarOrientation;
  /** Arrow keys wrap from the last item to the first and back (default true, as every bar in the shell does). */
  loop?: boolean;
  /** Draw the bar on a raised panel (a floating bar). */
  surface?: boolean;
  /**
   * One Tab stop with arrow keys (default true). `false` keeps every item in the native Tab order, adds no keys and
   * no role of its own: pass `role` to keep one (see PlainToolbar).
   */
  roving?: boolean;
  /** Only with `roving={false}`: the role to give the row. A roving bar is always role="toolbar". */
  role?: "toolbar" | "group";
  /** The bar's element, e.g. for useToolbarOverflow. */
  toolbarRef?: Ref<HTMLDivElement>;
  /** Runs before the bar's own keys; call `preventDefault()` to keep a key from moving the focus. */
  onKeyDown?: (e: KeyboardEvent) => void;
}

export function Toolbar(props: ToolbarProps) {
  return props.roving === false ? <PlainToolbar {...props} /> : <RovingToolbar {...props} />;
}

/**
 * `roving={false}`: the bar's look and spacing only. Every item keeps its native Tab stop and no arrow keys are added; the
 * bar's own `onKeyDown` and any other attribute pass through. For a row that is visually a toolbar but was never one
 * keyboard-wise, or that already moves focus with its own keys. `role` ("toolbar" to keep an existing role, "group" for a
 * named row, none for a bare one) names the row for assistive tech; `label` is only spoken when there is a role.
 */
function PlainToolbar({ children, label, labelledBy, orientation = "horizontal", surface, toolbarRef, role, class: cls, loop: _loop, roving: _roving, ...rest }: ToolbarProps) {
  return (
    <Ctx.Provider value={null}>
      <div {...rest} ref={(node) => assignRef(toolbarRef, node)} role={role} class={["mini-toolbar", cls].filter(Boolean).join(" ")}
        aria-label={role ? label : undefined} aria-labelledby={role ? labelledBy : undefined} aria-orientation={role === "toolbar" ? orientation : undefined}
        data-orientation={orientation} data-surface={surface ? "" : undefined}>
        {children}
      </div>
    </Ctx.Provider>
  );
}

function RovingToolbar({ children, label, labelledBy, orientation = "horizontal", loop = true, surface, toolbarRef, onKeyDown, class: cls, role: _role, roving: _roving, ...rest }: ToolbarProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const [cur, setCur] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const sync = useRef(() => setTick((t) => t + 1)).current;
  const ctx = useMemo<ToolbarContext>(() => ({ cur, orientation, sync }), [cur, orientation, sync]);

  // The tab stop always lands on an item: the first one until another is focused, and again when the current one goes.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = itemsOf(el);
    const first = items[0];
    if (!first || (cur && items.some((it) => it.getAttribute(ITEM) === cur))) return;
    setCur(first.getAttribute(ITEM));
  });

  // Focus or a press on an item gives it the tab stop (a click does not focus a button in WebKit, hence the pointer).
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const track = (e: Event) => {
      const it = (e.target as Element | null)?.closest?.(`[${ITEM}]`);
      if (it && it.closest('[role="toolbar"]') === el) setCur(it.getAttribute(ITEM));
    };
    el.addEventListener("focusin", track);
    el.addEventListener("pointerdown", track);
    return () => { el.removeEventListener("focusin", track); el.removeEventListener("pointerdown", track); };
  }, []);

  // An item can be hidden or made inert by a child's own state, which does not re-render the bar: watch for it, so the
  // tab stop moves off a hidden item instead of leaving the bar with none.
  useEffect(() => {
    const el = root.current;
    if (!el || typeof MutationObserver === "undefined") return;
    const mo = new MutationObserver(sync);
    mo.observe(el, { subtree: true, attributes: true, attributeFilter: ["hidden", "inert"] });
    return () => mo.disconnect();
  }, [sync]);

  const onKey = (e: KeyboardEvent) => {
    onKeyDown?.(e);
    const el = root.current;
    if (!el || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.matches?.(TEXT_ENTRY)) return;
    const items = itemsOf(el);
    const at = items.indexOf(target.closest<HTMLElement>(`[${ITEM}]`) as HTMLElement);
    const rtl = getComputedStyle(el).direction === "rtl";
    const to = listStep(toolbarKey(e.key, orientation, rtl), at, items.length, loop);
    const next = to === null ? undefined : items[to];
    if (!next) return;
    // A composite widget owns the keys it uses: an ancestor's own arrow keys (a launcher grid) must not act on them too.
    e.preventDefault();
    e.stopPropagation();
    setCur(next.getAttribute(ITEM));
    next.focus();
  };

  return (
    <Ctx.Provider value={ctx}>
      <div {...rest} ref={(node) => { root.current = node; assignRef(toolbarRef, node); }} role="toolbar" class={["mini-toolbar", cls].filter(Boolean).join(" ")}
        aria-label={label} aria-labelledby={labelledBy} aria-orientation={orientation} data-surface={surface ? "" : undefined} onKeyDown={onKey as never}>
        {children}
      </div>
    </Ctx.Provider>
  );
}

/**
 * The roving props for an element placed in a Toolbar: spread them on the focusable element itself. Outside a Toolbar
 * `tabIndex` is undefined, so the element keeps its native tab order.
 */
export function useToolbarItem(): { tabIndex: number | undefined; "data-tb-item": string } {
  const ctx = useContext(Ctx);
  const key = useFieldId("tb");
  useLayoutEffect(() => {
    ctx?.sync();
    return () => ctx?.sync();
  }, [ctx?.sync]);
  return { tabIndex: ctx ? (ctx.cur === key ? 0 : -1) : undefined, [ITEM]: key };
}

export type ToolbarButtonKind = "ghost" | "plain" | "primary" | "danger";

interface ToolbarButtonBase extends Omit<JSX.HTMLAttributes<HTMLButtonElement>, "label" | "icon" | "size" | "disabled" | "type" | "tabIndex" | "ref" | "selected" | "checked" | "onClick" | "aria-label" | "aria-pressed" | "aria-checked" | "aria-current" | "aria-expanded" | "aria-haspopup" | "aria-disabled" | "aria-keyshortcuts" | "aria-describedby"> {
  icon?: IconName | string;
  /** A glyph of the caller's own (an app icon, a pinned entry's favicon) drawn in place of `icon`. */
  glyph?: ComponentChildren;
  title?: string;
  /** ghost (default: no fill until hovered) · plain (the kit's filled push button) · primary · danger. */
  kind?: ToolbarButtonKind;
  /** md (default: the density's icon or control height) · sm (the density's small height, smaller text and glyph). */
  size?: "md" | "sm";
  /** Glyph size in px; defaults to 16 (md) or 14 (sm), as IconButton and Button draw them. */
  iconSize?: number;
  /** A toggle: sets aria-pressed (false is announced as "not pressed"). */
  pressed?: boolean;
  /** One choice of a ToolbarGroup `radio`: role="radio" with aria-checked, drawn on when checked. */
  checked?: boolean;
  /** The current one of a set (the app on stage, the open view): aria-current="true", drawn selected. */
  selected?: boolean;
  expanded?: boolean;
  haspopup?: "menu" | "dialog" | "listbox" | true;
  /** aria-disabled: stays focusable in the bar, presses are ignored. */
  disabled?: boolean;
  /** A count (0 hides it; above 99 shows "99+") or `true` for a dot. */
  badge?: number | string | boolean;
  /** What the badge means, added to the accessible name ("3 more", "unread"). Defaults to the count, or "new" for a dot. */
  badgeLabel?: string;
  /** aria-keyshortcuts, e.g. "Meta+Z". */
  keyshortcuts?: string;
  describedBy?: string;
  onClick?: (e: MouseEvent) => void;
  buttonRef?: Ref<HTMLButtonElement>;
}

/**
 * An icon-only button (no children: `icon` or `glyph`) must have `label`, its name and tooltip, as IconButton does; a text
 * button is named by its text, and `label` replaces that name.
 */
export type ToolbarButtonProps = ToolbarButtonBase & ({ children?: undefined; label: string } | { children: ComponentChildren; label?: string });

/** What a bare dot says when the caller gives no `badgeLabel`, so the dot never rests on colour alone. */
const DOT_SPOKEN = "new";

/** The badge's visible text and its spoken meaning, or null when there is no badge. */
export function toolbarBadge(badge: ToolbarButtonProps["badge"], badgeLabel?: string): { text: string; spoken: string } | null {
  if (badge === undefined || badge === null || badge === false || badge === 0 || badge === "") return null;
  if (badge === true) return { text: "", spoken: badgeLabel || DOT_SPOKEN };
  const text = typeof badge === "number" && badge > 99 ? "99+" : String(badge);
  return { text, spoken: badgeLabel ?? String(badge) };
}

export function ToolbarButton({ children, icon, glyph, label, title, kind = "ghost", size = "md", iconSize, pressed, checked, selected, expanded, haspopup, disabled, badge, badgeLabel, keyshortcuts, describedBy, onClick, buttonRef, class: cls, ...rest }: ToolbarButtonProps) {
  const item = useToolbarItem();
  const iconOnly = children === undefined || children === null || children === false;
  const b = toolbarBadge(badge, badgeLabel);
  const spoken = b?.spoken ? `, ${b.spoken}` : "";
  const base = iconOnly ? ["ib"] : ["btn", kind === "plain" ? "" : kind, size === "sm" ? "sm" : ""];
  const radio = checked !== undefined;
  return (
    <button {...rest} {...item} ref={buttonRef} type="button" class={[...base, "mini-tb-btn", cls].filter(Boolean).join(" ")} data-kind={kind} data-size={size}
      role={radio ? "radio" : rest.role} aria-checked={radio ? checked : undefined}
      aria-label={label ? `${label}${spoken}` : undefined} title={title ?? (iconOnly ? label : undefined)}
      aria-pressed={radio ? undefined : pressed} aria-current={selected ? "true" : undefined} data-selected={selected ? "" : undefined}
      aria-expanded={expanded} aria-haspopup={haspopup} aria-disabled={disabled ? "true" : undefined} aria-keyshortcuts={keyshortcuts} aria-describedby={describedBy}
      onClick={(e: MouseEvent) => { if (disabled) { e.preventDefault(); return; } onClick?.(e); }}>
      {glyph ?? (icon && <Icon name={icon} size={iconSize ?? (size === "sm" ? 14 : 16)} />)}
      {!iconOnly && children}
      {b && <span class="mini-tb-badge" data-dot={b.text ? undefined : ""} aria-hidden="true">{b.text}</span>}
      {!label && spoken && <span class="sr-only">{spoken}</span>}
    </button>
  );
}

/**
 * Related items inside a bar; they stay in the bar's one roving order. `radio` makes it a radiogroup of ToolbarButtons
 * with `checked`: as in the WAI-ARIA toolbar pattern, the arrow keys move between them and Space or Enter checks one.
 */
export function ToolbarGroup({ children, label, radio, class: cls, ...rest }: Omit<JSX.HTMLAttributes<HTMLDivElement>, "role" | "label" | "aria-label"> & { children?: ComponentChildren; label: string; radio?: boolean }) {
  const ctx = useContext(Ctx);
  // biome-ignore lint/a11y/useSemanticElements: the toolbar pattern's group is a plain container; a fieldset brings a form's box and disabled semantics
  return <div {...rest} role={radio ? "radiogroup" : "group"} class={["mini-tb-group", cls].filter(Boolean).join(" ")} aria-label={label} data-orientation={ctx?.orientation ?? "horizontal"}>{children}</div>;
}

export function ToolbarSeparator() {
  const ctx = useContext(Ctx);
  // A separator runs across the bar: upright in a row, flat in a column.
  return <hr class="mini-tb-sep" aria-orientation={ctx?.orientation === "vertical" ? "horizontal" : "vertical"} />;
}

/**
 * How many of `count` items of `item` px, `gap` px apart, fit in `space` px. When not all fit, room is left for a "More"
 * button of `more` px (default: one item) after them. Unmeasured space or items (0, a test DOM) means everything fits.
 */
export function toolbarFit(space: number, item: number, gap: number, count: number, more = item): number {
  if (count <= 0) return 0;
  if (!(space > 0) || !(item > 0)) return count;
  if (count * item + (count - 1) * gap <= space) return count;
  return Math.max(0, Math.min(count, Math.floor((space - more) / (item + gap))));
}

/**
 * The overflow hook: how many of `count` uniform items fit in the bar `ref` points at (give the bar `flex: 1; min-width: 0`,
 * or a fixed size, so its box is the room it has). Render that many and put the rest in a menu behind a "More"
 * ToolbarButton (icon "more", haspopup "menu", badge = the number hidden). Item size is the widest item rendered now (the
 * last one measured while none is); `more` overrides the More button's size. Recomputes when the bar or an item is
 * resized, so a density or text-size change that shrinks the items lets more of them back in.
 */
export function useToolbarOverflow(ref: RefObject<HTMLElement>, count: number, options: { orientation?: ToolbarOrientation; more?: number } = {}): number {
  const [fit, setFit] = useState(count);
  const itemSize = useRef(0);
  const vertical = options.orientation === "vertical";
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const run = () => {
      const items = itemsOf(el);
      const now = items.reduce((max, it) => Math.max(max, vertical ? it.offsetHeight : it.offsetWidth), 0);
      if (now > 0) itemSize.current = now;
      const cs = getComputedStyle(el);
      const gap = parseFloat(vertical ? cs.rowGap : cs.columnGap) || 0;
      const pad = vertical ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const space = (vertical ? el.clientHeight : el.clientWidth) - pad;
      setFit(toolbarFit(space, itemSize.current, gap, count, options.more ?? itemSize.current));
    };
    run();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(run);
    ro.observe(el);
    for (const it of itemsOf(el)) ro.observe(it);
    return () => ro.disconnect();
  }, [count, vertical, options.more, fit]);
  return Math.min(fit, count);
}
