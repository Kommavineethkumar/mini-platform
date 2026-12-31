// Mini UI kit — Preact components mirroring the canvas (F3 design system, F4 components and states).
// Styles live in tokens.css; components only compose classes and token variables.
import type { ComponentChildren, JSX, RefObject, VNode } from "preact";
import { h, Fragment, isValidElement, render, toChildArray } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ICONS, type IconName, type IconOf } from "./icons";
import { iconKnown, loadIcon } from "./iconLoad";
import { ICON_STACK_MIN, IconStack } from "./iconStack";
import { useOverlayAtOnce, useOverlayHold, useOverlayReady } from "./overlay";
import { HeatPick } from "./heatPick";
import { useIconChange } from "./iconChange";
import { DateInput } from "./dateBox";
import { emptiesFirst } from "./searchClear";
import { sayMainKey, sendsWithMod } from "./sendKey";
import { lettersLeft, NO_ROOM, useGrowing } from "./growing";
import { useDialogRoom, useFootRoom } from "./dialogRoom";
import { withRound } from "./turn";
import { useExit } from "./exit";
import { useFreeOfArrivals } from "./freeOverlay";
import { useFootClear } from "./keepClear";
import { useQuietTitles } from "./quietTitles";
import { menuState, popups, type FocusableLike, type PopupReason } from "./popup";
import { groundBack, growGround, type MenuBox } from "./menuSize";
import { createTypeahead, listStep, matchTypeahead, typeaheadChar } from "./keys";
import { textPx, textScaleNow } from "./textScale";
import { minTopBelowTraffic } from "./trafficZone";
import { useScrollEdges } from "./scrollEdge";
import { getTooltipMode, useTooltip } from "./tooltip";
import { focusFree, FOCUSABLE, focusFirst, focusPlace, giveBack, isTabStop, keepFocusIn, startOnceRead, tabStops, useKeepFocus } from "./focusPlace";
import { ariaKeyShortcuts, keyNow, platformKind, shortcutTitle, spokenKeys } from "./platform";
import { DEFAULT_CHUNK_INITIAL, useAutoChunk } from "./chunk";
import { RollingTally } from "./roll";
import { stacksMarkThemselves } from "./toastsBehind";
import { useUnsaved } from "./unsaved";

type Kind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral" | "private" | "ink";
const KIND: Record<Kind, [string, string]> = {
  ok: ["var(--ok-wash)", "var(--ok-ink)"],
  agent: ["var(--agent-wash)", "var(--agent-ink)"],
  warn: ["var(--warn-wash)", "var(--warn-ink)"],
  danger: ["var(--danger-wash)", "var(--danger-ink)"],
  progress: ["var(--progress-wash)", "var(--progress-ink)"],
  neutral: ["var(--fill2)", "var(--muted)"],
  private: ["var(--private-wash)", "var(--private)"],
  ink: ["var(--accent-fill)", "var(--on-accent)"],
};

/** Thinnest line the family draws, in rendered pixels, so a 12px glyph stays legible. */
const MIN_STROKE_PX = 1.25;
/** Default `stroke`, in the old 16-unit space: 1.5px at 18px. */
const DEFAULT_STROKE = 4 / 3;

const ICON_NODE_CACHE = new Map<string, ComponentChildren>();
const ICON_TAG_RE = /<([a-z]+)((?:\s+[a-zA-Z-]+="[^"]*")*)\s*(?:\/>|><\/\1>)/g;
const ICON_ATTR_RE = /([a-zA-Z-]+)="([^"]*)"/g;
const ICON_BASE_STYLE: JSX.CSSProperties = { flex: "none" };

function parseIconNodes(markup: string): ComponentChildren | null {
  const nodes: ComponentChildren[] = [];
  let matched = 0;
  for (const [element, tag, attrStr] of markup.matchAll(ICON_TAG_RE)) {
    matched += element.length;
    const props: Record<string, string> = {};
    for (const [, key, value] of attrStr.matchAll(ICON_ATTR_RE)) {
      props[key] = value;
    }
    nodes.push(h(tag, props));
  }
  return matched === markup.trim().length && nodes.length > 0 ? nodes : null;
}

function iconNodes(markup: string): ComponentChildren | null {
  const cached = ICON_NODE_CACHE.get(markup);
  if (cached !== undefined) return cached;
  const parsed = parseIconNodes(markup);
  if (parsed !== null) ICON_NODE_CACHE.set(markup, parsed);
  return parsed;
}

/**
 * One glyph of the icon family (icons.ts: Lucide outlines on a 24-unit grid). `stroke` keeps its meaning from the old
 * 16-unit space (the line is stroke x 1.5 units on the grid, so a given stroke renders as the same pixels as before) and
 * is floored at 1.25 rendered pixels.
 */
export function Icon<N extends string>({ name, size = 16, color = "currentColor", stroke = DEFAULT_STROKE, style, svgRef }: { name: IconOf<N>; size?: number; color?: string; stroke?: number; style?: JSX.CSSProperties; svgRef?: RefObject<SVGSVGElement> }) {
  const d = ICONS[name as IconName] ?? ICONS["box"];
  const width = Math.round(Math.max(stroke * 1.5, (MIN_STROKE_PX * 24) / size) * 100) / 100;
  const nodes = iconNodes(d);
  const svgStyle = style ? { flex: "none", ...style } : ICON_BASE_STYLE;
  if (nodes !== null) {
    return (
      <svg ref={svgRef} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} stroke-width={width} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={svgStyle}>
        {nodes}
      </svg>
    );
  }
  return (
    <svg ref={svgRef} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} stroke-width={width} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={svgStyle} dangerouslySetInnerHTML={{ __html: d }} />
  );
}

/** The icon of a button. One that turns into another with a press ("Copy" into a tick, Play into Pause) comes in, so the change is seen (iconChange.ts). */
function ButtonIcon({ name, size }: { name: string; size: number }) {
  const ref = useRef<SVGSVGElement>(null);
  useIconChange(ref, name);
  return <Icon name={name} size={size} svgRef={ref} />;
}

/** SVG markup written in Mini's own source, put into the page at a size. It is markup here, so never for one that came from elsewhere: `SvgPicture`. */
export function SvgIcon({ svg, size = 16 }: { svg: string; size?: number }) {
  return <span aria-hidden="true" style={{ width: size, height: size, display: "inline-flex", flex: "none" }} dangerouslySetInnerHTML={{ __html: svg.replace("<svg", `<svg width="${size}" height="${size}"`) }} />;
}

/**
 * An SVG that came from elsewhere (an app's icon.svg from a listing), drawn as a picture and never as markup, so nothing in it can run
 * in this page. One drawn in the text colour (`currentColor`) is a mask, since a picture does not know the colour around it.
 */
function SvgPicture({ svg, size }: { svg: string; size: number }) {
  const src = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, flex = "none";
  if (!/currentColor/i.test(svg)) return <img alt="" src={src} width={size} height={size} draggable={false} style={{ flex }} />;
  const mask = `url("${src}") center / contain no-repeat`;
  return <span aria-hidden="true" data-kind="mask" style={{ width: size, height: size, flex, background: "currentColor", mask, WebkitMask: mask }} />;
}

type BtnKind = "" | "primary" | "ghost" | "danger";
/**
 * A push button. `pressed` makes it a toggle (`aria-pressed`); `expanded` / `haspopup` describe a button that opens
 * something; `class` adds classes after the kit's own; `tabIndex` -1 takes it out of the Tab order (a control inside a
 * roving grid's inactive cell, grid.ts). `busy` says its work is running (`aria-busy`) and changes nothing else:
 * `BusyButton` (pending.tsx) adds the look, by how long the work has run.
 */
export function Button<N extends string>(props: { children?: ComponentChildren; kind?: BtnKind; size?: "" | "sm" | "lg"; icon?: IconOf<N>; label?: string; onClick?: (e: MouseEvent) => void; disabled?: boolean; type?: "button" | "submit"; style?: JSX.CSSProperties; title?: string; pressed?: boolean; expanded?: boolean; haspopup?: "menu" | "dialog" | "listbox" | true; describedBy?: string; class?: string; tabIndex?: number; busy?: boolean; /** The key that presses it or brings the keyboard to it ("⇧⌘P", "Ctrl+Shift+P"), told to a screen reader. */ shortcut?: string }) {
  const cls = ["btn", props.kind, props.size, props.class].filter(Boolean).join(" ");
  return (
    <button type={props.type ?? "button"} class={cls} aria-label={props.label} title={props.title} onClick={withRound(props.icon, props.onClick)} disabled={props.disabled} style={props.style} tabIndex={props.tabIndex}
      aria-pressed={props.pressed} aria-expanded={menuState(props.expanded, props.haspopup)} aria-haspopup={props.haspopup} aria-describedby={props.describedBy} aria-busy={props.busy ? "true" : undefined} aria-keyshortcuts={ariaKeyShortcuts(props.shortcut)}>
      {props.icon && <ButtonIcon name={props.icon} size={14} />}
      {props.children}
    </button>
  );
}

type IconButtonProps<N extends string = string> = { icon: IconOf<N>; label: string; onClick?: (e: MouseEvent) => void; active?: boolean; color?: string; size?: number; disabled?: boolean; pressed?: boolean; expanded?: boolean; haspopup?: "menu" | "dialog" | "listbox" | true; title?: string; shortcut?: string; /** -1 for one whose work the keyboard has another way to, in a grid with one Tab stop. */ tabIndex?: number };

function KitIconButton({ icon, label, onClick, active, color, size = 16, disabled, pressed, expanded, haspopup, title, shortcut, tabIndex }: IconButtonProps) {
  const { anchor, tip } = useTooltip({ label: title ?? label, shortcut, disabled });
  // The tooltip is a description only when it says more than the control's name: a shortcut, or a title that differs from the label.
  if (!shortcut && (title === undefined || title === label)) delete anchor["aria-describedby"];
  return (
    <>
      <button type="button" class="ib mini-ib" aria-label={label} {...anchor} onClick={withRound(icon, onClick)} disabled={disabled} tabIndex={tabIndex} aria-pressed={pressed} aria-expanded={menuState(expanded, haspopup)} aria-haspopup={haspopup} data-active={active ? "1" : undefined}
        style={color ? { color } : undefined}>
        <ButtonIcon name={icon} size={size} />
      </button>
      {tip}
    </>
  );
}

/** An icon-only button: `label` is its accessible name and tooltip. `pressed` makes it a toggle; `active` only shows it selected.
 *  `shortcut` ("Mod+K") is shown after the label as keycaps. The tooltip is the kit's (tooltip.tsx) where the page has switched
 *  it on, else the OS `title`; a disabled button always keeps the `title`. */
export function IconButton<N extends string>(props: IconButtonProps<N>) {
  if (getTooltipMode() === "kit") return <KitIconButton {...(props as unknown as IconButtonProps)} />;
  const { icon, label, onClick, active, color, size = 16, disabled, pressed, expanded, haspopup, title, shortcut, tabIndex } = props;
  const tipTitle = shortcut ? shortcutTitle(title ?? label, shortcut) : (title ?? label);
  return (
    <button type="button" class="ib mini-ib" aria-label={label} title={tipTitle} onClick={withRound(icon, onClick)} disabled={disabled} tabIndex={tabIndex} aria-pressed={pressed} aria-expanded={menuState(expanded, haspopup)} aria-haspopup={haspopup} data-active={active ? "1" : undefined}
      style={color ? { color } : undefined}>
      <ButtonIcon name={icon} size={size} />
    </button>
  );
}

/** A pill longer than its place ends in an ellipsis. The padding (taken back by the margin) keeps the tails of g and y, which a line this tight would clip. */
const PILL_WORDS: JSX.CSSProperties = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", paddingBlock: "var(--sp-05)", marginBlock: "calc(-1 * var(--sp-05))" };

export function Pill<N extends string>({ children, kind = "neutral", dot, icon }: { children?: ComponentChildren; kind?: Kind; dot?: boolean; icon?: IconOf<N> }) {
  const [bg, fg] = KIND[kind];
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "var(--fs-meta)", lineHeight: 1, padding: "var(--sp-1) var(--sp-2)", borderRadius: "var(--r-pill)", background: bg, color: fg, boxShadow: kind === "neutral" ? "inset 0 0 0 var(--bw) var(--hair)" : undefined, whiteSpace: "nowrap", flex: "none", maxWidth: "100%", boxSizing: "border-box", fontWeight: "var(--fw-semibold)" }}>
      {dot && <span style={{ width: 6, height: 6, flex: "none", borderRadius: "var(--r-round)", background: fg }} />}
      {icon && <Icon name={icon} size={12} />}
      {typeof children === "string" ? <span style={PILL_WORDS}>{children}</span> : children}
    </span>
  );
}

export function Badge({ children, kind = "neutral" }: { children?: ComponentChildren; kind?: Kind }) {
  const [bg, fg] = KIND[kind];
  // Neutral is the class's own look (and the look's to change); the other kinds paint inline.
  const named = kind !== "neutral";
  return <span class="num mini-badge" data-kind={named ? kind : undefined} style={{ fontSize: "var(--fs-meta)", lineHeight: 1, padding: "3px var(--sp-15)", ...(named ? { background: bg, color: fg } : null), flex: "none" }}>{children}</span>;
}

/** A key cap. Glyphs ("⌘K", "↵") are read as symbols or skipped, so a cap that holds one is named by its words ("Command K").
 *  `silent` hides it: for a cap in a list row, whose name would end in "Return" on every row the person moves to.
 *  "esc" is written as a Mac keyboard prints it; on Windows it is "Esc", beside "Enter" and "Ctrl". */
export function Kbd({ children, silent }: { children?: ComponentChildren; silent?: boolean }) {
  const cap = children === "esc" && platformKind() === "windows" ? "Esc" : children;
  if (silent) return <span class="kbd" aria-hidden="true">{cap}</span>;
  const words = spokenKeys(plainLabel(cap));
  return words ? <span class="kbd" role="img" aria-label={words}>{cap}</span> : <span class="kbd">{cap}</span>;
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange?: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" class="mini-switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange?.(!on)}>
      <span class="thumb" />
    </button>
  );
}

/** The words beside a checkbox or radio: an unbroken name (a file, an address) wraps instead of leaving its row. */
const LABEL_WORDS: JSX.CSSProperties = { minWidth: 0, overflowWrap: "break-word" };

export function Checkbox({ checked, onChange, label, sub, disabled, id, inputRef, size }: { checked: boolean; /** `sm`: words at the size of a small button, for a dense panel. */ size?: "sm"; onChange?: (v: boolean) => void; label: ComponentChildren; sub?: ComponentChildren; disabled?: boolean; id?: string; inputRef?: (el: HTMLInputElement | null) => void }) {
  // The tick pops in only after the person has changed this box (motion.css): a page of ticked boxes does not move when it opens.
  const [touched, setTouched] = useState(false);
  return (
    <label class={`mini-check${touched ? " touched" : ""}${disabled ? " disabled" : ""}`} style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", fontSize: size === "sm" ? "var(--fs-sm)" : "var(--fs-body)", position: "relative" }}>
      <input id={id} ref={inputRef} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => { setTouched(true); onChange?.((e.target as HTMLInputElement).checked); }} style={{ position: "absolute", opacity: 0, width: 1, height: 1 }} />
      <span class="box" aria-hidden="true" data-checked={checked ? "" : undefined} style={{ width: 16, height: 16, flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
        {checked && <Icon name="check" size={11} />}
      </span>
      <span style={LABEL_WORDS}>{label}{sub && <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{sub}</span>}</span>
    </label>
  );
}

/** A native radio, so a group sharing `name` is one Tab stop and arrow keys move within it; a `disabled` radio is skipped by the
 *  arrows, cannot be chosen and dims like a disabled checkbox. */
export function Radio({ checked, onChange, label, sub, name, disabled }: { checked: boolean; onChange?: () => void; label: ComponentChildren; sub?: ComponentChildren; name?: string; disabled?: boolean }) {
  return (
    <label class={`mini-radio${disabled ? " disabled" : ""}`} style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", fontSize: "var(--fs-body)", position: "relative" }}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={() => onChange?.()} style={{ position: "absolute", opacity: 0, width: 1, height: 1 }} />
      <span class="box" aria-hidden="true" data-checked={checked ? "" : undefined} style={{ width: 16, height: 16, flex: "none" }} />
      <span style={LABEL_WORDS}>{label}{sub && <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{sub}</span>}</span>
    </label>
  );
}

/** Positions an indicator under the selected child of `ref` (transform + width only), once laid out. */
function useIndicator(ref: RefObject<HTMLElement>, sel: string, dep: unknown, count: number, onSize?: () => void) {
  const [box, setBox] = useState<{ x: number; w: number } | null>(null);
  const [ready, setReady] = useState(false);
  const measure = () => {
    const el = ref.current?.querySelector<HTMLElement>(sel);
    const next = el ? { x: el.offsetLeft, w: el.offsetWidth } : null;
    setBox((b) => (next?.x === b?.x && next?.w === b?.w ? b : next));
  };
  useLayoutEffect(measure, [sel, dep]);
  // Text size, font and density resize the items without changing the selection, and a count that arrives on one item ("Catalog 3")
  // moves those after it: measure again when any of them does. The indicator is absolutely placed, so moving it resizes nothing observed.
  useEffect(() => {
    const root = ref.current;
    if (!root || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => { measure(); onSize?.(); });
    ro.observe(root);
    for (const el of root.querySelectorAll<HTMLElement>(":scope > button")) ro.observe(el);
    return () => ro.disconnect();
  }, [sel, dep, count]);
  useEffect(() => { if (box && !ready) { const r = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(r); } }, [box, ready]);
  return { box, ready };
}

/** Arrow keys (and Home / End) move the selection of a tab list; returns the item to select, or undefined. `rtl` swaps the arrows. */
export function rovingNext<T>(items: readonly { value: T }[], value: T, key: string, rtl = false): { value: T } | undefined {
  const i = items.findIndex((it) => it.value === value);
  if (!items.length) return undefined;
  if (key === "Home") return items[0];
  if (key === "End") return items[items.length - 1];
  if (key !== "ArrowRight" && key !== "ArrowLeft") return undefined;
  return items[(Math.max(0, i) + (key === (rtl ? "ArrowLeft" : "ArrowRight") ? 1 : items.length - 1)) % items.length];
}

/** The item a key press in a tab list selects. Right to left, the arrows follow the eye; a chord (Alt+Left goes back) is not the list's. */
const rovingKey = <T,>(items: readonly { value: T }[], value: T, e: KeyboardEvent): { value: T } | undefined =>
  e.altKey || e.ctrlKey || e.metaKey || e.isComposing ? undefined
    : rovingNext(items, value, e.key, getComputedStyle(e.currentTarget as Element).direction === "rtl");

/** What a chosen segment looks like when it is a radio: the kit's rule for it (tokens.css) names `aria-selected`, which a radio has not got. */
const CHOSEN_RADIO: JSX.CSSProperties = { color: "var(--ink)", transition: "color var(--dur-fast) var(--ease)", backgroundColor: "transparent" };

/**
 * A few choices side by side. `kind="tabs"` (the default) is for a switch between views: a tab list. `kind="choice"` is for
 * picking a value (a theme, a text size): a radio group, so a screen reader says "Dark, radio button, checked, 2 of 3" and
 * does not promise a panel. Both look the same and are one Tab stop; a choice also takes ArrowUp and ArrowDown.
 */
export function Segmented<T extends string>({ items, value, onChange, label, kind = "tabs" }: { items: { value: T; label: ComponentChildren }[]; value: T; onChange: (v: T) => void; label?: string; kind?: "tabs" | "choice" }) {
  const ref = useRef<HTMLDivElement>(null);
  const choice = kind === "choice";
  const chosen = choice ? 'button[aria-checked="true"]' : 'button[aria-selected="true"]';
  const showChosen = () => {
    const row = ref.current;
    const on = row?.querySelector<HTMLElement>(chosen);
    if (row && on && row.scrollWidth > row.clientWidth) row.scrollLeft = tabScrollLeft(row.scrollLeft, row.clientWidth, on.offsetLeft, on.offsetWidth);
  };
  const { box, ready } = useIndicator(ref, chosen, value, items.length, showChosen);
  // More choices than the row is wide (a narrow pane, large text): the row scrolls sideways by itself, its cut edge fades and the
  // chosen one is kept in view. It used to push the whole dialog or page wider.
  useScrollEdges(ref, items.length, "x");
  useLayoutEffect(showChosen, [value, items.length]);
  const move = (e: KeyboardEvent) => {
    // A radio group also moves with Up and Down.
    const upDown = choice && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing ? ({ ArrowDown: "ArrowRight", ArrowUp: "ArrowLeft" } as Record<string, string>)[e.key] : undefined;
    const n = upDown ? rovingNext(items, value, upDown) : rovingKey(items, value, e);
    if (n) { e.preventDefault(); onChange(n.value); requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(chosen)?.focus()); }
  };
  const anySelected = items.some((it) => it.value === value);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the role is "radiogroup" or "tablist"; the check cannot read a role held in an expression
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: both of those roles take a label
    <div ref={ref} role={choice ? "radiogroup" : "tablist"} aria-label={label} class={`mini-seg${ready ? " ready" : ""}`} onKeyDown={move}>
      {box && <span class="thumb" aria-hidden="true" style={{ width: box.w, transform: `translateX(${box.x}px)` }} />}
      {items.map((it, i) => {
        const on = it.value === value;
        const stop = on || (!anySelected && i === 0) ? 0 : -1;
        return choice ? (
          // biome-ignore lint/a11y/useSemanticElements: a segment is drawn as a button and keeps the kit's rules for one; a native radio would look different
          <button type="button" role="radio" aria-checked={on} tabIndex={stop} onClick={() => onChange(it.value)}
            data-fallback={!box && on ? "" : undefined} style={!on ? undefined : box ? CHOSEN_RADIO : { ...CHOSEN_RADIO, backgroundColor: undefined }}>
            {it.label}
          </button>
        ) : (
          <button type="button" role="tab" aria-selected={on} tabIndex={stop} onClick={() => onChange(it.value)}
            data-fallback={!box && on ? "" : undefined}>
            {it.label}
          </button>
        );
      })}
    </div>
  );
}

/** Where a tab strip `width` wide, scrolled to `scrollLeft`, must scroll to so the tab at `left`..`left + w` shows
 *  whole with `pad` px of its neighbour; unchanged when it already does. */
export function tabScrollLeft(scrollLeft: number, width: number, left: number, w: number, pad = 32): number {
  if (left - pad < scrollLeft) return Math.max(0, left - pad);
  if (left + w + pad > scrollLeft + width) return left + w + pad - width;
  return scrollLeft;
}

export function Tabs<T extends string>({ items, value, onChange, label }: { items: { value: T; label: ComponentChildren }[]; value: T; onChange: (v: T) => void; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const showChosen = () => {
    const list = ref.current;
    const on = list?.querySelector<HTMLElement>('button[aria-selected="true"]');
    if (list && on) list.scrollLeft = tabScrollLeft(list.scrollLeft, list.clientWidth, on.offsetLeft, on.offsetWidth);
  };
  const { box, ready } = useIndicator(ref, 'button[aria-selected="true"]', value, items.length, showChosen);
  // One tab stop for the list; arrow keys, Home and End move between tabs (WAI-ARIA tabs pattern).
  const move = (e: KeyboardEvent) => {
    const n = rovingKey(items, value, e);
    if (n) { e.preventDefault(); onChange(n.value); requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('button[aria-selected="true"]')?.focus()); }
  };
  const anySelected = items.some((it) => it.value === value);
  // More tabs than fit: the strip scrolls sideways (its cut edge fades) and the selected tab is kept in view.
  useScrollEdges(ref, items.length, "x");
  useLayoutEffect(showChosen, [value, items.length]);
  return (
    <div ref={ref} role="tablist" aria-label={label} class={`mini-tabs${ready ? " ready" : ""}`} onKeyDown={move}>
      {items.map((it, i) => (
        <button type="button" role="tab" aria-selected={it.value === value} tabIndex={it.value === value || (!anySelected && i === 0) ? 0 : -1} title={longTip(plainLabel(it.label))} onClick={() => onChange(it.value)}>{it.label}</button>
      ))}
      {box && <span class="bar" aria-hidden="true" style={{ width: box.w, transform: `translateX(${box.x}px)` }} />}
    </div>
  );
}

/** What a heading takes from the page's own heading rules (tokens.css), given back, for one that must look like the text it was. */
const HEADING_RESET: JSX.CSSProperties = { fontFamily: "inherit", textWrap: "inherit" };

let fieldSeq = 0;
/** An id that stays the same for the life of the component (labels, hints and descriptions point at it). */
export function useFieldId(prefix = "f"): string {
  const [id] = useState(() => `${prefix}${++fieldSeq}`);
  return id;
}

/** Input types whose value is not prose: no red underlines in a password, an address, a number or a search box. */
const NON_PROSE_TYPES = new Set(["password", "url", "email", "tel", "number", "search"]);
/** Whether a text field checks spelling: free text does (explicitly, so the engine's default never decides), code and
 *  values that are not words (`mono`, the types above) do not. The same rule as the per-field `spellcheck={false}`
 *  the shell puts on its search, command and address inputs. */
export function fieldSpellcheck(type?: string, mono?: boolean): boolean {
  return !mono && !NON_PROSE_TYPES.has((type ?? "text").toLowerCase());
}

/**
 * Keeps a field's words clear of what sits at its end (a clear button, "Save" and "Cancel"): the input's end padding is at least that wide.
 * An app that already set more room keeps its own.
 */
function useTrailingRoom(end: RefObject<HTMLElement>, on: boolean) {
  useLayoutEffect(() => {
    const el = end.current;
    const input = el?.parentElement?.querySelector<HTMLInputElement>(":scope > .inp");
    if (!on || !el || !input || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      input.style.paddingInlineEnd = "";
      const room = el.offsetWidth + 12;
      if (room > 12 && room > (parseFloat(getComputedStyle(input).paddingInlineEnd) || 0)) input.style.paddingInlineEnd = `${room}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => { ro.disconnect(); input.style.paddingInlineEnd = ""; };
  }, [on]);
}

/** The width of a field that asks to fit what it holds. A date or time box says nothing about its own width in WebKit, so it is given here
 *  (the same sums as controls.css); without it the box shrinks to a stub that shows no time. */
const FIT_WIDTH: Record<string, string> = Object.fromEntries(([["date", 10], ["month", 10], ["week", 10], ["time", 9], ["datetime-local", 18]] as const)
  .map(([type, ch]) => [type, `calc(var(--picker-room) + var(--sp-25) + ${ch}ch)`]));

export function Field<N extends string>(props: { label?: string; ariaLabel?: string; value: string; onInput?: (v: string) => void; onCompositionStart?: () => void; onCompositionEnd?: (v: string) => void; placeholder?: string; icon?: IconOf<N>; hint?: ComponentChildren; error?: string; type?: string; mono?: boolean; disabled?: boolean; trailing?: ComponentChildren; width?: number | string; autoFocus?: boolean; onEnter?: () => void; name?: string; invalid?: boolean; describedBy?: string; /** Said as "required"; the form's own check still decides. */ required?: boolean; /** The most letters it takes: typing stops there, so what the box shows is what is kept. */ maxLength?: number; /** A search box whose Escape empties it before the page hears the key; in a dialog, a sheet or a menu every one does. */ emptiesFirst?: boolean }) {
  const id = useFieldId();
  const end = useRef<HTMLSpanElement>(null);
  useTrailingRoom(end, !!props.trailing);
  // A box with the search glyph is a search box: it has the cross that empties it, and Escape empties it before it closes what it is in.
  const type = props.type ?? (props.icon === "search" ? "search" : "text");
  const search = type === "search";
  useEffect(() => { if (search) emptiesFirst(); }, [search]);
  const said = {
    "aria-label": props.label ? undefined : props.ariaLabel ?? props.placeholder, "aria-required": props.required || undefined, "aria-invalid": props.error || props.invalid ? true : undefined,
    "aria-describedby": [props.error || props.hint ? `${id}-d` : "", props.invalid ? props.describedBy ?? "" : ""].filter(Boolean).join(" ") || undefined,
  };
  const onKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !props.onEnter || e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
    // Answered here: left to go on, the same press would also press the button that gets the keyboard when `onEnter` closes a dialog.
    e.preventDefault();
    if (!e.repeat) props.onEnter();
  };
  const fit = props.width === "fit-content" ? { width: FIT_WIDTH.date } : undefined;
  return (
    <div style={{ width: props.width, maxWidth: "100%" }}>
      {props.label && <label class="lbl" for={id}>{props.label}</label>}
      <div style={{ position: "relative" }}>
        {props.icon && <span style={{ position: "absolute", insetInlineStart: 9, top: 0, bottom: 0, display: "flex", alignItems: "center", color: "var(--faint)", pointerEvents: "none" }}><Icon name={props.icon} size={15} /></span>}
        {type === "date" ? <DateInput id={id} name={props.name} class="inp" value={props.value} disabled={props.disabled} autoFocus={props.autoFocus} {...said} onInput={props.onInput} onKeyDown={onKeyDown}
          boxStyle={fit} style={{ ...fit, opacity: props.disabled ? "var(--op-disabled)" : 1 }} /> :
        <input id={id} name={props.name} class="inp" type={type} data-empties={search ? props.emptiesFirst ? "first" : "" : undefined} data-own-end={search && props.trailing ? "" : undefined} spellcheck={fieldSpellcheck(type, props.mono)} value={props.value} maxLength={props.maxLength} placeholder={props.placeholder} disabled={props.disabled} autoFocus={props.autoFocus}
          {...said}
          onInput={(e) => props.onInput?.((e.target as HTMLInputElement).value)}
          onCompositionStart={props.onCompositionStart} onCompositionEnd={(e) => props.onCompositionEnd?.(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          style={{ width: props.width === "fit-content" ? FIT_WIDTH[props.type ?? "text"] ?? "auto" : undefined, paddingInlineStart: props.icon ? 30 : undefined, fontFamily: props.mono ? "var(--mono)" : undefined, fontSize: props.mono ? "var(--field-mono-fs, var(--fs-sm))" : undefined, opacity: props.disabled ? "var(--op-disabled)" : 1 }} />}
        {props.trailing && <span ref={end} style={{ position: "absolute", insetInlineEnd: 6, top: 0, bottom: 0, display: "flex", gap: "var(--sp-15)", alignItems: "center" }}>{props.trailing}</span>}
      </div>
      {props.error ? <div key="error" id={`${id}-d`} class="hint mini-field-error" role="alert" style={{ color: "var(--danger-ink)" }}>{props.error}</div> : props.hint && <div key="hint" id={`${id}-d`} class="hint">{props.hint}</div>}
    </div>
  );
}

/** A group of fields under one name: a `<fieldset>` with its `<legend>` and no box. In a flex column WebKit counts a plain legend's height twice
 *  and leaves that much empty room under the group; `.mini-fieldset` (controls.css) takes the legend out of that sum. */
export function Fieldset({ legend, children, disabled, class: extra }: { legend: ComponentChildren; children?: ComponentChildren; disabled?: boolean; class?: string }) {
  return <fieldset class={extra ? `mini-fieldset ${extra}` : "mini-fieldset"} disabled={disabled}><legend class="lbl">{legend}</legend><div class="mini-fieldset-in">{children}</div></fieldset>;
}

export function TextArea(props: { label?: string; ariaLabel?: string; value: string; onInput?: (v: string) => void; placeholder?: string; rows?: number; mono?: boolean; hint?: ComponentChildren; maxLength?: number; disabled?: boolean; invalid?: boolean; resizable?: boolean; error?: string; describedBy?: string; required?: boolean }) {
  const id = useFieldId();
  const box = useRef<HTMLTextAreaElement>(null);
  const rows = props.rows ?? 4;
  useGrowing(box, props.value, !props.resizable);
  // Typing used to stop at the limit with nothing said. Near it the box says how much room is left, level with its label.
  const left = lettersLeft(props.value, props.maxLength);
  const room = left && <span class={props.label ? "mini-left num" : "hint num"} aria-hidden="true">{left}</span>;
  return (
    <div style={room && props.label ? { position: "relative" } : undefined}>
      {props.label && <label class="lbl" for={id}>{props.label}</label>}
      {props.label && room}
      <textarea ref={box} data-grows="" spellcheck={fieldSpellcheck("textarea", props.mono)} data-resizable={props.resizable ? "" : undefined} aria-required={props.required || undefined} aria-invalid={props.error || props.invalid ? true : undefined} id={id} class="inp" rows={rows} value={props.value} placeholder={props.placeholder} aria-label={props.label ? undefined : props.ariaLabel ?? props.placeholder} maxLength={props.maxLength} disabled={props.disabled}
        aria-describedby={[props.error || props.hint ? `${id}-d` : "", props.invalid ? props.describedBy ?? "" : ""].filter(Boolean).join(" ") || undefined}
        // `mono` is text a program reads (a diagram, JSON, a list of domains), so it is kept as typed: with spell
        // checking on, the desktop webview on macOS turns `--` into a dash and `"` into curly quotes as the person types.
        // `fieldSpellcheck` above turns the checking off; these two stop the capitalising and the correcting.
        autocapitalize={props.mono ? "off" : undefined} autocorrect={props.mono ? "off" : undefined}
        onInput={(e) => props.onInput?.((e.target as HTMLTextAreaElement).value)}
        style={{ height: "auto", "--rows": rows, padding: "var(--sp-2) var(--sp-25)", fontFamily: props.mono ? "var(--mono)" : undefined } as JSX.CSSProperties} />
      {!props.label && room}
      {/* On the page before it has anything to say, or a screen reader misses it. */}
      {left && <span class="sr-only" role="status">{left === NO_ROOM ? left : ""}</span>}
      {props.error ? <div key="error" id={`${id}-d`} class="hint mini-field-error" role="alert" style={{ color: "var(--danger-ink)" }}>{props.error}</div> : props.hint && <div key="hint" id={`${id}-d`} class="hint">{props.hint}</div>}
    </div>
  );
}

export function Select<T extends string>(props: { label?: string; ariaLabel?: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; hint?: ComponentChildren; width?: number | string; disabled?: boolean; invalid?: boolean; popup?: boolean; placeholder?: string }) {
  const id = useFieldId();
  // `popup`: the open list is the themed Listbox, not the operating system's popup (see Listbox for the trade-offs).
  if (props.popup) return <Listbox label={props.label} ariaLabel={props.ariaLabel} value={props.value} options={props.options} onChange={props.onChange} hint={props.hint} width={props.width} disabled={props.disabled} invalid={props.invalid} placeholder={props.placeholder} />;
  return (
    <div style={{ width: props.width, maxWidth: "100%" }}>
      {props.label && <label class="lbl" for={id}>{props.label}</label>}
      {/* The chevron is the kit rule for `select.inp` (controls.css): the same one a raw select gets, drawn once. */}
      <select id={id} class="inp" value={props.value} disabled={props.disabled} aria-label={props.label ? undefined : props.ariaLabel} aria-invalid={props.invalid || undefined} aria-describedby={props.hint ? `${id}-d` : undefined} onChange={(e) => props.onChange((e.target as HTMLSelectElement).value as T)}>
        {props.options.map((o) => <option value={o.value} selected={o.value === props.value}>{o.label}</option>)}
      </select>
      {props.hint && <div id={`${id}-d`} class="hint">{props.hint}</div>}
    </div>
  );
}

/** One row of a `Listbox`. `lead` is decoration drawn before the label (a face, an icon): the label names the row. `sub` is a second, quieter line. */
export interface ListboxOption<T extends string = string> { value: T; label: string; sub?: string; lead?: ComponentChildren; disabled?: boolean }

/** The list is never narrower than this, however narrow its field: a name and a second line need the room. */
const LISTBOX_MIN_WIDTH = 220;

/**
 * A select whose rows can carry a face and a second line, which a native `<select>` cannot draw. Closed, it is one
 * field showing the chosen row. Open, it is a list in the overlay root: the same `Popover` every menu uses, so it
 * ends the same ways and focus comes back to the field. Focus moves into the list: the arrow keys, Home, End and
 * typing a name move between rows, Enter or Space chooses, Escape leaves the value as it was.
 * Use `Select` when the rows are plain text: a native select is better on a phone.
 */
export function Listbox<T extends string>(props: { label?: string; ariaLabel?: string; value: T; options: ListboxOption<T>[]; onChange: (v: T) => void; hint?: ComponentChildren; width?: number | string; /** The least width of the open list, when its second lines say more than the field is wide. */ menuWidth?: number; disabled?: boolean; invalid?: boolean; placeholder?: string }) {
  const id = useFieldId();
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; width: number } | null>(null);
  const chosen = props.options.find((o) => o.value === props.value);
  const shown = chosen?.label ?? props.placeholder ?? "";
  const open = () => {
    const r = ref.current?.getBoundingClientRect();
    if (r && !props.disabled) setAt({ x: r.left, y: r.bottom + 4, width: Math.max(r.width, props.menuWidth ?? 0, LISTBOX_MIN_WIDTH) });
  };
  const choose = (v: T) => { setAt(null); if (v !== props.value) props.onChange(v); };
  return (
    <div style={{ width: props.width, maxWidth: "100%" }}>
      {props.label && <label class="lbl" id={`${id}-l`} for={id}>{props.label}</label>}
      <button ref={ref} id={id} type="button" class="inp mini-listbox" disabled={props.disabled} aria-haspopup="listbox" aria-expanded={at ? "true" : "false"}
        aria-labelledby={props.label ? `${id}-l ${id}-v` : undefined} aria-label={!props.label && props.ariaLabel ? `${props.ariaLabel}: ${shown}` : undefined}
        aria-invalid={props.invalid || undefined} aria-describedby={props.hint ? `${id}-d` : undefined}
        onClick={() => (at ? setAt(null) : open())}
        onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open(); } }}>
        {chosen?.lead && <span class="mini-opt-lead" aria-hidden="true">{chosen.lead}</span>}
        <span id={`${id}-v`} class="t" data-placeholder={chosen ? undefined : ""}>{shown}</span>
        <span class="mini-listbox-caret" aria-hidden="true"><Icon name="down" size={13} /></span>
      </button>
      {at && (
        <Popover role="listbox" x={at.x} y={at.y} width={at.width} label={props.label ?? props.ariaLabel ?? "Options"} from={ref.current} onClose={() => setAt(null)}>
          {props.options.map((o) => (
            <button key={o.value} type="button" role="option" aria-selected={o.value === props.value ? "true" : "false"} class={`mi mini-opt${o.value === props.value ? " sel" : ""}`} disabled={o.disabled} onClick={() => choose(o.value)}>
              {o.lead && <span class="mini-opt-lead" aria-hidden="true">{o.lead}</span>}
              <span class="mini-opt-text"><span class="t">{o.label}</span>{o.sub && <span class="mini-opt-sub">{o.sub}</span>}</span>
            </button>
          ))}
        </Popover>
      )}
      {props.hint && <div id={`${id}-d`} class="hint">{props.hint}</div>}
    </div>
  );
}

/** Every fill keeps the white initials at 4.5:1 or better (the old set sat at 2.9 to 4.7). */
export const AVATAR_COLORS = ["#4a58d6", "#a85f10", "#1f7a50", "#b03a6c", "#1f719a", "#7646c4", "#586470"];
const AVATAR_LIGHT_INK = "#ffffff";
const AVATAR_DARK_INK = "#111216"; /* style-ok: ink on a fixed avatar fill, the same in every theme */
function avatarLuminance(hex: string): number | undefined {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return undefined;
  const digits = m[1] ?? "";
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = Number.parseInt(digits.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** The ink for initials on a fill: the one of white and near-black with the higher contrast. White when the fill isn't a #rrggbb colour. */
const AVATAR_DARK_LUMA = avatarLuminance(AVATAR_DARK_INK) ?? 0;
export function avatarInk(fill: string): string {
  const l = avatarLuminance(fill);
  if (l === undefined) return AVATAR_LIGHT_INK;
  const onLight = 1.05 / (l + 0.05);
  const onDark = (l + 0.05) / (AVATAR_DARK_LUMA + 0.05);
  return onLight >= onDark ? AVATAR_LIGHT_INK : AVATAR_DARK_INK;
}
export function Avatar({ name, size = 24, color }: { name: string; size?: number; color?: string }) {
  // Whole characters, and letters or digits only: half of an emoji ("Zoë 🎨") drew as an empty box beside the letter.
  const initials = name.split(/\s+|@/).map((p) => [...p].find((ch) => /[\p{L}\p{N}]/u.test(ch))).filter(Boolean).slice(0, 2).join("").toUpperCase() || "?";
  const c = color ?? AVATAR_COLORS[[...name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % AVATAR_COLORS.length];
  return <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-round)", background: c, color: avatarInk(c), fontSize: Math.round(size * 0.42), fontWeight: "var(--fw-semibold)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{initials}</span>;
}

export function Who({ name, sub, size = 24 }: { name: string; sub?: ComponentChildren; size?: number }) {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-2)" }}><Avatar name={name} size={size} /><span style={{ lineHeight: 1.25, minWidth: 0, overflowWrap: "break-word" }}>{name}{sub && <span class="muted" style={{ fontSize: textPx(11.5), display: "block", lineHeight: 1.2 }}>{sub}</span>}</span></span>;
}

export function Tile<N extends string>({ icon, size = 28, color, bg, radius, svg, tone }: { icon?: IconOf<N>; size?: number; color?: string; bg?: string; radius?: number; svg?: string; tone?: "accent" }) {
  // color, bg and radius are the caller's choice and inline only when given; otherwise the class (and the look) draws the tile.
  return (
    <span class="mini-tile" data-tone={tone} style={{ width: size, height: size, flex: "none", borderRadius: radius, background: bg, color }}>
      {svg ? <SvgPicture svg={svg} size={Math.round(size * 0.52)} /> : <Icon name={(icon ?? "box") as string} size={Math.round(size * 0.52)} />}
    </span>
  );
}

/** A quiet grouping surface: a filled, rounded block that holds related rows. Its fill, radius and elevation are the look's to set. */
export function Group({ children, style }: { children?: ComponentChildren; style?: JSX.CSSProperties }) {
  return <div class="mini-group" style={style}>{children}</div>;
}

/** `label=""` hides it from a screen reader: for a spinner beside words that already say what is going on. */
export function Spinner({ size = 11, color = "var(--agent)", label = "Working" }: { size?: number; color?: string; label?: string }) {
  const style: JSX.CSSProperties = { width: size, height: size, flex: "none", borderRadius: "var(--r-round)", border: `1.6px solid var(--hair2)`, borderTopColor: color, boxSizing: "border-box", display: "inline-block" };
  return label ? <span class="mini-spin" role="progressbar" aria-label={label} style={style} /> : <span class="mini-spin" aria-hidden="true" style={style} />;
}

export const Dot = ({ color = "var(--agent)", size = 7 }: { color?: string; size?: number }) => <span style={{ width: size, height: size, flex: "none", borderRadius: "var(--r-round)", background: color, display: "inline-block" }} />;

export function Stat({ n, unit, label, size = 30 }: { n: ComponentChildren; unit?: string; label?: ComponentChildren; size?: number }) {
  return (
    <div>
      <div class="num" style={{ fontSize: textPx(size), fontWeight: "var(--fw-semibold)", lineHeight: 1.05 }}>{n}{unit && <span style={{ fontSize: textPx(Math.round(size * 0.45)), color: "var(--muted)", fontWeight: "var(--fw-medium)" }}> {unit}</span>}</div>
      {label && <div style={{ fontSize: "var(--fs-sm)", color: "var(--muted)", marginTop: "var(--sp-1)" }}>{label}</div>}
    </div>
  );
}

export function StepsBar({ done, total, current, height = 6, label = "Steps" }: { done: number; total: number; current?: number; height?: number; label?: string }) {
  return (
    <div style={{ display: "flex", gap: "var(--sp-1)" }} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={`${done} of ${total}`}>
      {Array.from({ length: total }, (_, i) => <span style={{ flex: 1, height, borderRadius: height / 2, background: i < done ? "var(--ink)" : i === current ? "var(--agent)" : "var(--hair2)", transition: "background-color var(--dur-layout) var(--ease)" }} />)}
    </div>
  );
}

export function SegBar({ parts, height = 8 }: { parts: [number, string][]; height?: number }) {
  return <div style={{ display: "flex", gap: 3 }}>{parts.filter(([f]) => f > 0).map(([f, c]) => <span style={{ flex: f, height, borderRadius: height / 2, background: c }} />)}</div>;
}

const RAMP = ["var(--fill2)", "rgba(219,102,15,.22)", "rgba(219,102,15,.42)", "rgba(219,102,15,.66)", "rgba(219,102,15,.92)"];
/**
 * Heat cells: columns are weeks (7 rows each), value 0..4 or raw counts (auto-bucketed). `titles` says each cell in words (its
 * date) when pointed at. Where there is no room for every week the oldest are left out, whole weeks at a time, so the newest
 * always shows: the weeks run from the end and wrap, and only the first line of them has height.
 * `label` is what a screen reader hears for the picture; say what it shows ("Activity per day: 40 actions, most on 3 May").
 * With `onPick` each titled cell is a button named by its title, and the grid is one Tab stop (heatPick.tsx); `picked` is the chosen one.
 */
export function HeatGrid({ days, titles, cell = 11, gap = 3, label = "Activity per day", picked, onPick }: { days: number[]; titles?: readonly string[]; cell?: number; gap?: number; label?: string; picked?: number; onPick?: (i: number) => void }) {
  const max = Math.max(1, ...days);
  const bucket = (v: number) => (v <= 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  const cols: number[] = [];
  for (let i = 0; i < days.length; i += 7) cols.unshift(i);
  if (onPick) return <HeatPick days={days} titles={titles} cell={cell} gap={gap} label={label} picked={picked} onPick={onPick} fill={(v) => RAMP[bucket(v)] ?? "var(--fill2)"} />;
  return (
    <div style={{ display: "flex", flexFlow: "row-reverse wrap", justifyContent: "flex-end", gap, height: 7 * cell + 6 * gap, overflow: "hidden" }} role="img" aria-label={label}>
      {cols.map((at) => <div key={at} style={{ display: "flex", flexDirection: "column", gap, height: "100%" }}>{days.slice(at, at + 7).map((v, i) => <span title={titles ? titles[at + i] || undefined : String(v)} style={{ width: cell, height: cell, borderRadius: 3, background: RAMP[bucket(v)] }} />)}</div>)}
    </div>
  );
}

/** Small bars side by side. `label` is what a screen reader hears for the picture; say what it shows ("Checks per hour, most at 14:00"). */
export function Bars({ values, width = 200, height = 60, highlight, label = "Bar chart" }: { values: number[]; width?: number; height?: number; highlight?: number; label?: string }) {
  const max = Math.max(1, ...values);
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: "var(--sp-05)", height, width }} role="img" aria-label={label}>
      {values.map((v, i) => <span style={{ flex: 1, height: Math.max(2, Math.round((v / max) * height)), borderRadius: "var(--r-2xs) var(--r-2xs) 1px 1px", background: highlight === i ? "var(--agent)" : "var(--ink)", opacity: highlight === undefined || highlight === i ? 1 : 0.55 }} />)}
    </div>
  );
}

/** A selected card wears the accent ring over its usual shadow (both card paths share it). */
const SELECTED_CARD_SHADOW = "0 0 0 var(--bw-md) var(--sys-accent), var(--card-shadow)";

function ClickableCard({ children, style, onClick, selected }: { children?: ComponentChildren; style?: JSX.CSSProperties; onClick: () => void; selected?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [inner, setInner] = useState(false);
  useLayoutEffect(() => {
    const hasInner = [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].some(isTabStop);
    if (hasInner !== inner) setInner(hasInner);
  });
  const button = !inner;
  const press = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.defaultPrevented || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    onClick();
  };
  return (
    <div ref={ref} class="card" role={button ? "button" : undefined} tabIndex={button ? 0 : undefined} aria-current={button && selected ? "true" : undefined}
      onClick={onClick} onKeyDown={button ? press : undefined}
      style={{ padding: "var(--sp-35)", boxShadow: selected ? SELECTED_CARD_SHADOW : undefined, ...style }}>{children}</div>
  );
}

/**
 * A card. With `onClick` and nothing focusable inside it is a button (NU7): one Tab stop, Enter or Space presses it, and
 * `selected` is announced as the current one. A card that holds controls of its own stays a plain surface, since a button
 * cannot contain buttons: give it an inner button for its main action instead (the Library's cards do, in a roving grid).
 */
const CARD_BASE_STYLE: JSX.CSSProperties = { padding: "var(--sp-35)" };
export function Card({ children, style, onClick, selected }: { children?: ComponentChildren; style?: JSX.CSSProperties; onClick?: () => void; selected?: boolean }) {
  if (onClick) return <ClickableCard onClick={onClick} style={style} selected={selected}>{children}</ClickableCard>;
  const cardStyle = selected || style
    ? { padding: "var(--sp-35)", boxShadow: selected ? SELECTED_CARD_SHADOW : undefined, ...style }
    : CARD_BASE_STYLE;
  return <div class="card" style={cardStyle}>{children}</div>;
}

export function Section({ title, sub, right, children, gap = 10 }: { title: ComponentChildren; sub?: ComponentChildren; right?: ComponentChildren; children?: ComponentChildren; gap?: number }) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        {/* In a narrow pane the line under the title drops below it, instead of the two sharing the row a word at a time. */}
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0 var(--sp-2)", overflowWrap: "break-word" }}>
          <h3 style={{ margin: 0, minWidth: 0, fontSize: "var(--fs-title)", fontWeight: "var(--fw-semibold)", lineHeight: 1.3 }}>{title}</h3>
          {sub && <span class="muted" style={{ fontSize: "var(--fs-sm)", minWidth: 0 }}>{sub}</span>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function SettingRow({ title, sub, control, first }: { title: ComponentChildren; sub?: ComponentChildren; control?: ComponentChildren; first?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-4)", padding: "var(--sp-3) 0", borderTop: first ? "none" : "1px solid var(--hair)" }}>
      <div style={{ flex: 1, minWidth: 0, overflowWrap: "break-word" }}>
        <div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-medium)" }}>{title}</div>
        {sub && <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{sub}</div>}
      </div>
      {control}
    </div>
  );
}

/** A page's title row. In a narrow pane `right` (its buttons) wraps under the title instead of squeezing the title and
 *  subtitle to a word per line: the title block asks for at least about 16 characters' room before it shares the row. */
export function PageHead<N extends string>({ title, sub, right, icon, count }: { title: ComponentChildren; sub?: ComponentChildren; right?: ComponentChildren; icon?: IconOf<N>; count?: ComponentChildren }) {
  return (
    <div class="mini-pagehead" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-3)" }}>
      {icon && <Tile icon={icon} size={34} radius={10} />}
      <div class="mini-pagehead-title" style={{ flex: "1 1 16em", minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <h1 class="t-head" style={{ margin: 0 }}>{title}</h1>
          {count !== undefined && <Badge>{typeof count === "number" || typeof count === "string" ? <RollingTally value={count} /> : count}</Badge>}
        </div>
        {sub && <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{sub}</div>}
      </div>
      {right}
    </div>
  );
}

type SubNavItem<T extends string> = { group: string } | { value: T; label: string; icon: IconName | string; right?: ComponentChildren };

/**
 * A side list of sections (a settings-style page). The selected row is `aria-current="page"`; its look is the
 * `.mini-subnav-items > .row` rules in tokens.css (selection fill, inactive-window dimming, forced-colours outline).
 * `tail` sits right after the last row (a "More settings" toggle), where `footer` sits at the bottom of the nav.
 * `roving` makes the rows one Tab stop (the selected row, else the first) that ArrowUp / ArrowDown / Home / End move
 * focus through; group headers are skipped. The arrows only move focus: Enter, Space or a click chooses the row, so an
 * `onChange` that navigates (a drill-down on a narrow window) never runs mid-list. Off by default, so every row stays
 * its own Tab stop for callers that have not opted in.
 */
export function SubNav<T extends string>({ title, items, value, onChange, header, footer, tail, width = 224, roving = false }: { title?: string; items: SubNavItem<T>[]; value: T; onChange: (v: T) => void; header?: ComponentChildren; footer?: ComponentChildren; tail?: ComponentChildren; width?: number; roving?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const rows = items.filter((it): it is Exclude<SubNavItem<T>, { group: string }> => !("group" in it));
  const stop = rows.some((r) => r.value === value) ? value : rows[0]?.value;
  // The row of the open page is in sight, also when a search or a link opened it and the window is short.
  useLayoutEffect(() => {
    const nav = list.current?.parentElement, row = nav?.querySelector<HTMLElement>('.mini-subnav-items [aria-current="page"]');
    if (!nav || !row) return;
    const n = nav.getBoundingClientRect(), r = row.getBoundingClientRect();
    if (r.bottom > n.bottom) nav.scrollTop += r.bottom - n.bottom + r.height;
    else if (r.top < n.top) nav.scrollTop -= n.top - r.top + r.height;
  }, [value]);
  // On the nav (a landmark, not a bare div), and it only acts on a row of the list: keys from the header or footer pass.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!roving || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    const key = e.key === "ArrowDown" ? "ArrowRight" : e.key === "ArrowUp" ? "ArrowLeft" : e.key === "Home" || e.key === "End" ? e.key : "";
    const from = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>(".mini-subnav-items > .row[data-value]") : null;
    if (!key || !from) return;
    const n = rovingNext(rows, from.dataset.value as T, key);
    if (!n) return;
    e.preventDefault();
    [...(list.current?.querySelectorAll<HTMLElement>(":scope > .row[data-value]") ?? [])].find((b) => b.dataset.value === n.value)?.focus();
  };
  return (
    <nav aria-label={title ?? "Sections"} style={{ width, flex: "none", borderRight: "var(--bw) solid var(--hair)", background: "var(--wash)", display: "flex", flexDirection: "column", paddingBottom: "var(--sp-2)", overflow: "auto" }}
      onKeyDown={roving ? onKeyDown : undefined}>
      {header}
      {title && <div style={{ padding: "25px var(--sp-35) var(--sp-2)", fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-title)", letterSpacing: "var(--track-title)" }}>{title}</div>}
      <div ref={list} class="mini-subnav-items" style={{ flex: 1 }}>
        {items.map((it) =>
          "group" in it ? (
            <h3 class="sec" style={{ ...HEADING_RESET, margin: 0, padding: "var(--sp-3) var(--sp-3) var(--sp-1)" }}>{it.group}</h3>
          ) : (
            <button type="button" class="row" data-value={it.value} onClick={() => onChange(it.value)} aria-current={it.value === value ? "page" : undefined}
              tabIndex={roving ? (it.value === stop ? 0 : -1) : undefined}>
              <span class="mini-subnav-ic"><Icon name={it.icon} size={14} /></span>
              <span class="t">{it.label}</span>
              {it.right !== undefined && <span class="num mini-subnav-n">{it.right}</span>}
            </button>
          ),
        )}
        {tail}
      </div>
      {footer}
    </nav>
  );
}

/**
 * A table. With `onRowClick` its rows also work from the keyboard, like a native list view: the table is one Tab stop
 * (the row used last, else the selected row, else the first), ArrowUp / ArrowDown / Home / End move between rows, and
 * Enter or Space opens the focused row. Keys pressed on a control inside a cell stay with that control.
 */
export function Table<T>({ columns, rows, rowKey, onRowClick, selected, compact, empty, label, chunkSize = DEFAULT_CHUNK_INITIAL, hasMore, onEndReached, resetKey }: {
  columns: { key: string; title: ComponentChildren; width?: number; render: (row: T) => ComponentChildren; align?: "left" | "right" | "center" }[];
  rows: T[];
  rowKey?: (row: T, index: number) => string | number;
  onRowClick?: (row: T) => void;
  selected?: (row: T) => boolean;
  compact?: boolean;
  empty?: ComponentChildren;
  label?: string;
  /** Rows mounted per automatic scroll-ahead chunk (default 60; pass 0 to disable chunking). */
  chunkSize?: number;
  /** True when more remote/cursor pages exist beyond `rows` (triggers `onEndReached` ahead of scroll). */
  hasMore?: boolean;
  /** Called automatically as the user approaches the end of the table so cursor-paginated data streams seamlessly. */
  onEndReached?: () => unknown;
  /**
   * When this changes (a search or filter), the rows mounted go back to the first chunk and load ahead of scroll again, as on the
   * first paint, instead of mounting every row the table had grown to at once (round two hundred and ninety-two).
   */
  resetKey?: unknown;
}) {
  const body = useRef<HTMLTableSectionElement>(null);
  const [cursor, setCursor] = useState(-1);
  // A table wider than its place (five columns in a 390 px pane) scrolls sideways inside its own box, instead of dragging
  // the whole page sideways with it. The box exists only while it is needed: a table that fits keeps its sticky header.
  const fit = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const shown = rows.length > 0 || !empty;
  const keyed = onRowClick !== undefined;
  const selectedIdx = keyed && selected ? rows.findIndex((r) => selected(r)) : -1;
  const chunk = useAutoChunk(rows.length, {
    initial: chunkSize,
    step: chunkSize > 0 ? chunkSize : DEFAULT_CHUNK_INITIAL,
    minShown: Math.max(selectedIdx >= 0 ? selectedIdx + 1 : 0, cursor >= 0 ? cursor + 1 : 0),
    hasMoreRemote: hasMore,
    onEndReached,
    resetKey,
  });
  useLayoutEffect(() => {
    const box = fit.current, host = box?.parentElement, table = box?.firstElementChild as HTMLElement | null | undefined;
    if (!box || !host || !table) return;
    const check = () => {
      const cs = getComputedStyle(host);
      const room = host.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      setWide(room > 0 && table.offsetWidth > room + 1);
    };
    check();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(check);
    ro.observe(host); ro.observe(table);
    return () => ro.disconnect();
  }, [shown, columns.length]);
  // Its cut edge fades (tokens.css, .tbl-fit[data-more-x]), so the column that continues past the pane does not look like the last.
  useScrollEdges(fit, `${wide}:${rows.length}:${columns.length}`, "x");
  if (!shown) return <>{empty}</>;
  const visibleRows = chunk.shown < rows.length ? rows.slice(0, chunk.shown) : rows;
  const stop = cursor >= 0 && cursor < rows.length ? cursor : Math.max(0, selectedIdx);
  const onKey = (e: KeyboardEvent, row: T, i: number) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onRowClick?.(row); return; }
    const next = listStep(e.key, i, rows.length);
    if (next === null) return;
    e.preventDefault();
    if (next >= chunk.shown) {
      chunk.ensureShown(next + 1);
      setCursor(next);
      queueMicrotask(() => (body.current?.children[next] as HTMLElement | undefined)?.focus());
      return;
    }
    setCursor(next);
    (body.current?.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: the role is "group" in the same condition that sets aria-label, so the label is only ever on a group
    <div
      ref={fit}
      class="tbl-fit"
      data-wide={wide ? "" : undefined}
      tabIndex={wide && !keyed ? 0 : undefined}
      role={wide && !keyed ? "group" : undefined}
      aria-label={wide && !keyed ? label : undefined}
    >
    <table class="tbl" aria-label={label}>
      <thead><tr>{columns.map((c) => <th key={c.key} scope="col" style={{ width: c.width, textAlign: c.align }}>{c.title}</th>)}</tr></thead>
      <tbody ref={body}>
        {visibleRows.map((r, i) => (
          <tr key={rowKey ? rowKey(r, i) : i} class={selected?.(r) ? "sel" : ""} aria-current={keyed && selected?.(r) ? "true" : undefined} data-clickable={keyed ? "" : undefined} onClick={() => onRowClick?.(r)} style={{ cursor: onRowClick ? "default" : undefined }}
            tabIndex={keyed ? (i === stop ? 0 : -1) : undefined} onKeyDown={keyed ? (e) => onKey(e, r, i) : undefined} onFocus={keyed ? () => setCursor(i) : undefined}>
            {columns.map((c) => <td key={c.key} style={{ height: compact ? 34 : undefined, textAlign: c.align }}>{c.render(r)}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
    {chunk.hasMore && (
      <div
        ref={chunk.sentinelRef}
        aria-hidden="true"
        data-auto-chunk-sentinel=""
        style={{ height: 1, width: "100%", pointerEvents: "none" }}
      />
    )}
    </div>
  );
}

/** `level` makes the title a heading that looks the same: for an empty state that is the whole page, so there is a heading to jump to. */
export function Empty<N extends string>({ icon, title, sub, action, level }: { icon: IconOf<N>; title: ComponentChildren; sub?: ComponentChildren; action?: ComponentChildren; level?: 1 | 2 | 3 }) {
  const Title = level ? (`h${level}` as "h1" | "h2" | "h3") : "div";
  return (
    <div class="mini-empty">
      <Tile icon={icon} size={48} color="var(--ink2)" bg="var(--raised)" radius={14} />
      <Title class="et" style={level ? { ...HEADING_RESET, marginBottom: 0 } : undefined}>{title}</Title>
      {sub && <div class="es">{sub}</div>}
      {action && <div class="ea">{action}</div>}
    </div>
  );
}
/** Same as Empty (the name the canvas uses). */
export const EmptyState = Empty;

/** A shimmering placeholder block while content loads. */
export const Skeleton = ({ width = "100%", height = 10, radius = 5 }: { width?: number | string; height?: number; radius?: number }) => (
  <span aria-hidden="true" class="mini-skel" style={{ width, height, borderRadius: radius }} />
);

/** An alert: read out as it appears. `quiet` leaves that out, for an error that is history (a past run) and not news. */
export function ErrorNote({ error, id, quiet }: { error: { message?: string; code?: string } | string | null | undefined; id?: string; quiet?: boolean }) {
  if (!error) return null;
  const msg = typeof error === "string" ? error : error.message ?? String(error.code);
  return <div id={id} role={quiet ? undefined : "alert"} class="mini-error-note" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", padding: "9px var(--sp-3)", borderRadius: "var(--r-lg)", background: "var(--danger-wash)", color: "var(--danger-ink)", fontSize: textPx(12.5) }}><span style={{ display: "flex", flex: "none", height: "1lh", alignItems: "center" }}><Icon name="warn" size={14} /></span><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{msg}</span></div>;
}

// ---------------------------------------------------------------- overlays

// ---------------------------------------------------------------- focus handling (a11y for overlays)


/** What a menu item is called, for typeahead: its aria-label, else its title text (shortcut hints come after it). */
const menuItemLabel = (item: HTMLElement): string => item.getAttribute("aria-label") || item.querySelector(".t")?.textContent || item.textContent || "";
/** Keys a field in a menu answers itself: Home and End go to the ends of its words; Up and Down move a line in a box of several,
 *  pick in a select and step a number, a day or a slider. From a filter of one line they go to the rows. */
function fieldKeeps(t: EventTarget | null, key: string): boolean {
  if (!isEditable(t)) return false;
  if (key === "Home" || key === "End") return true;
  return !(t instanceof HTMLInputElement) || /^(?:number|range|date|time|datetime-local|month|week|radio)$/.test(t.type);
}
/** A menu's own keys stay with the menu the keyboard is in: one opened from a row of another hears them alone. */
const inAnotherLayer = (el: HTMLElement): boolean => {
  const layer = document.activeElement?.closest('.mini-menu,[role="dialog"],[role="alertdialog"]');
  return !!layer && !layer.contains(el) && !el.contains(layer);
};
const isEditable = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Elements a heading must not hold: a title that is a field or a button is a control, not a heading. */
const CONTROLS = /^(?:a|button|input|select|textarea|summary)$/;
/** The kit's own marks, which are never controls. What another component draws cannot be known here, so it counts as one. */
const MARKS: readonly unknown[] = [Icon, SvgIcon, Avatar, Pill, Badge, Kbd];
function holdsControl(children: ComponentChildren): boolean {
  return toChildArray(children).some((c) => {
    if (!isValidElement(c)) return false;
    const node = c as VNode<{ children?: ComponentChildren }>;
    if (typeof node.type === "string" ? CONTROLS.test(node.type) : node.type !== Fragment && !MARKS.includes(node.type)) return true;
    return holdsControl(node.props.children);
  });
}

/** The title of a dialog or sheet: a level 2 heading that looks as `.tt` always has, or a plain box when it holds a control. */
function OverlayTitle({ id, children }: { id: string; children: ComponentChildren }) {
  if (holdsControl(children)) return <div class="tt" id={id}>{children}</div>;
  return <h2 class="tt" id={id} style={{ margin: 0, textWrap: "inherit" }}>{children}</h2>;
}

// ---------------------------------------------------------------- overlays

// ---------------------------------------------------------------- focus handling (a11y for overlays)

/** What names a dialog: the caller's label, else its title: its words when it is plain text, the title's element when it is richer. */
function overlayName(label: string | undefined, title: ComponentChildren, titleId: string, fallback: string) {
  if (label !== undefined || !title) return { "aria-label": label ?? fallback };
  return typeof title === "string" ? { "aria-label": title } : { "aria-labelledby": titleId };
}

/**
 * Focus management for overlays: moves focus inside on mount, restores it on unmount, closes on Escape and
 * (when `trap`) keeps Tab inside. With `menu`, Arrow keys / Home / End move between its items (`menuitem`, `menuitemradio`, `menuitemcheckbox`; one with
 * `aria-disabled="true"` is skipped), and
 * typing moves to the item whose title starts with the typed letters (typeahead, as native menus do). `items` names
 * another role for those rows (`option`, for a list of choices). `first` picks what gets focus on mount; a list is
 * tried in order, the first selector that matches anything wins. When several scopes are open, Escape goes to the one opened last,
 * and so does Tab among those that trap it: a layer opened over a trapping one (a confirm over a sheet over a dialog, drawn in
 * the overlay root or inside the one under it) keeps Tab inside itself, and the one under it waits until it is gone.
 * A layer the keyboard was moved into, or is trapped in, also keeps it when the control it is on goes with its own press ("Show 5
 * more", "Try again"): it goes on to the nearest one left. `keep: false` for a layer that looks after that itself.
 */
/**
 * The open scopes, oldest first: the one on top answers Escape. Each listens on the document, so without this one Escape would
 * close them all. `answers` is asked at the key, not as the scope opens: one drawn first while its work was still running has no
 * way out yet, gets one later, and must not leave Escape to the layer under it meanwhile.
 */
const escapeScopes: { el: HTMLElement | null; answers: () => boolean }[] = [];
// A pre-mounted sidebar can become inert without unmounting its document listener.
function topEscapeScope() {
  for (const scope of [...escapeScopes].reverse()) {
    if (scope.el && !scope.el.closest("[inert]") && scope.answers()) return scope;
  }
}
/** The open scopes that trap Tab, oldest first. Without this one each would pull the focus back inside itself in turn. */
const trapScopes: { el: HTMLElement | null }[] = [];

/** The keyboard is on a notification drawn over the layer (`focusToast` put it there): it answers its own keys. */
const onToast = (el: HTMLElement): HTMLElement | null => (el.contains(document.activeElement) ? null : document.activeElement?.closest<HTMLElement>(".mini-toasts .mini-toast") ?? null);

/** What had focus when an overlay opened. From a menu's row (gone by the time the overlay closes) it is what opened the menu. */
function openedFrom(a: Element | null) {
  const el = a?.closest(".mini-menu") ? popups()?.triggerOf(a) : null;
  return focusPlace(el instanceof Element ? el : a);
}

export function useFocusScope(ref: RefObject<HTMLElement>, o: { onEscape?: () => void; canEscape?: () => boolean; trap?: boolean; menu?: boolean; items?: "menuitem" | "option"; autofocus?: boolean; first?: string | readonly string[]; restore?: boolean; mayRestore?: () => boolean; keep?: boolean } = {}) {
  // A menu's rows are every `menuitem`, `menuitemradio` and `menuitemcheckbox` (a zoom menu of radios, a View menu with a
  // checkbox); a list's rows are its `option`s. A row turned off with `aria-disabled` is still read out but is no stop.
  const row = `${o.items === "option" ? '[role="option"]' : '[role^="menuitem"]'}:not(:disabled)`;
  const stop = `${row}:not([aria-disabled="true"])`;
  // A field with `autofocus` takes focus as soon as it is on the page, before the effect below looks: what had it then is this.
  const [before] = useState(() => document.activeElement);
  // Asked as the overlay goes: whether what it was opened from is still the place to go back to.
  const mayRestore = useRef(o.mayRestore);
  mayRestore.current = o.mayRestore;
  // Escape is answered by what the overlay was last drawn with: its first `onClose` knows nothing of what was typed since.
  const latest = useRef(o);
  latest.current = o;
  // Once it had a way out Escape is its own, also while it has none.
  const wayOut = useRef(false);
  wayOut.current ||= !!o.onEscape;
  // Focus moves in and, at the end, back to where it was, after paint (a passive effect), as it always has.
  useEffect(() => {
    const el = ref.current;
    const from = o.restore !== false ? openedFrom(el?.contains(document.activeElement) ? before : document.activeElement) : null;
    const moveIn = () => {
      if (!el || o.autofocus === false || el.contains(document.activeElement)) return;
      const wanted = typeof o.first === "string" ? [o.first] : o.first ?? [];
      // The first that takes it: a disabled or hidden field that comes first must not leave focus on the page behind. What
      // Tab would stop on goes before what it would pass over (the chosen tab of a strip, not its first).
      const asked: HTMLElement[] = [];
      const took = [...wanted, o.menu ? stop : `[autofocus],${FOCUSABLE}`].some((sel) => {
        const hits = [...el.querySelectorAll<HTMLElement>(sel)], stops = hits.filter(isTabStop);
        asked.push(...stops);
        return focusFirst(stops) || focusFirst(hits);
      });
      if (!took) el.focus({ preventScroll: true });
      // Refused everywhere: this frame may not move its focus yet (below). The runtime sends the first key to whatever asked
      // last (`firstFocus.ts` in the SDK), and that must be the place to start, not the panel around it.
      if (!took && focusFree()) (asked.find((x) => x.getClientRects().length > 0) ?? asked[0])?.focus({ preventScroll: true });
    };
    moveIn();
    // WebKit lets an app's frame move its own focus only once a key or the pointer was pressed in it, so an overlay a hand-off
    // opens starts with none. The first key moves it in, and goes to what has it then.
    const onFirstKey = (e: KeyboardEvent) => { if (e.repeat) return; heard(); if (focusFree()) moveIn(); };
    const heard = () => document.removeEventListener("keydown", onFirstKey, true);
    if (el && o.autofocus !== false && !el.contains(document.activeElement)) document.addEventListener("keydown", onFirstKey, true);
    // A body that is still being read (its grey lines show) is no place to start yet: a form would open on Cancel and stay there.
    // One with nothing in it to press ("No polls yet") starts on the footer's main button, which may have come with it.
    const body = Array.isArray(o.first) && !document.activeElement?.closest(".db") ? (o.first as readonly string[]).filter((sel) => !sel.startsWith(".df")) : [];
    const read = el && o.trap && body.length
      ? startOnceRead(el, () => !!el.querySelector(".db .mini-skel"), () => { [...body, ".df .btn.primary"].some((sel) => focusFirst([...el.querySelectorAll<HTMLElement>(sel)].filter(isTabStop))); })
      : undefined;
    const letGo = el && !o.menu && o.keep !== false && (o.trap || o.autofocus !== false) ? keepFocusIn(el, { wait: true }) : undefined;
    return () => { read?.(); letGo?.(); heard(); if (mayRestore.current?.() !== false) giveBack(from, el); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Keys are heard from the commit that puts the scope on screen (a layout effect). Listening only after the next frame
  // dropped an Escape pressed as soon as the overlay showed: nobody answered it and the overlay stayed open.
  useLayoutEffect(() => {
    const el = ref.current;
    const me = { el, answers: () => wayOut.current || (!!latest.current.trap && "onEscape" in latest.current) };
    escapeScopes.push(me);
    if (o.trap) trapScopes.push(me);
    const typeahead = o.menu ? createTypeahead() : null;
    const onKey = (e: KeyboardEvent) => {
      if (!el) return;
      if (e.key === "Escape") {
        if (!wayOut.current || e.isComposing || e.keyCode === 229 || onToast(el)) return;
        // Only the layer on top, the one opened last, closes: the one under it stays for the next Escape.
        if (topEscapeScope() !== me || latest.current.canEscape?.() === false) return;
        e.stopPropagation(); e.preventDefault(); latest.current.onEscape?.(); return;
      }
      if (o.menu && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End")) {
        // While a word is being written the arrows choose among its candidates.
        if (e.isComposing || fieldKeeps(e.target, e.key) || inAnotherLayer(el)) return;
        const items = [...el.querySelectorAll<HTMLElement>(stop)];
        if (!items.length) return;
        typeahead?.reset();
        const i = items.indexOf(document.activeElement as HTMLElement);
        const n = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
        items[n]?.focus();
        e.preventDefault();
      } else if (typeahead && typeaheadChar(e) !== null) {
        if (isEditable(e.target) || inAnotherLayer(el)) return; // a filter field inside the menu keeps its letters
        const items = [...el.querySelectorAll<HTMLElement>(stop)];
        const at = matchTypeahead(items.map(menuItemLabel), typeahead.push(typeaheadChar(e)!), items.indexOf(document.activeElement as HTMLElement));
        if (at >= 0) { items[at]?.focus(); e.preventDefault(); }
      } else if (o.trap && e.key === "Tab") {
        // Only the trapping layer on top keeps Tab: the one under it would otherwise take the focus back out of it.
        if (trapScopes[trapScopes.length - 1] !== me) return;
        // A menu opened from inside the layer is drawn outside it and answers Tab itself (PopoverBody).
        if (!el.contains(document.activeElement) && document.activeElement?.closest(".mini-menu")) return;
        // On a notification over the layer Tab goes through its buttons, then back into the layer.
        const card = onToast(el);
        const its = card ? tabStops(card) : [];
        if (its.length > 1 && document.activeElement !== its[e.shiftKey ? 0 : its.length - 1]) return;
        const f = tabStops(el);
        if (!f.length) { e.preventDefault(); return; }
        const first = f[0], last = f[f.length - 1];
        // Focus that is not inside the panel at all (still on the page behind it) comes in at the near end, never on to
        // the next control of the page.
        if (!el.contains(document.activeElement)) { (e.shiftKey ? last : first).focus(); e.preventDefault(); }
        else {
          // Wrap at the ends, also from a scroller the browser made focusable by itself (a list that overflows): it is in
          // no selector, so "is it the last one" is asked of the order of the page, not of identity.
          const a = document.activeElement as HTMLElement;
          const after = f.some((x) => x !== a && !!(a.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING));
          const before = f.some((x) => x !== a && !!(a.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING));
          if (e.shiftKey && !before) { last.focus(); e.preventDefault(); }
          else if (!e.shiftKey && !after) { first.focus(); e.preventDefault(); }
        }
      }
    };
    // An embedded page inside the layer hears its own Tab, so Tab past its end lands on the page behind the layer with nothing
    // asked here. Focus that comes out of one that way goes on inside the layer instead.
    let inFrame = false;
    const onBlur = () => { const a = document.activeElement; inFrame = a?.tagName === "IFRAME" && !!el?.contains(a); };
    const onIn = (e: FocusEvent) => {
      const was = inFrame, t = e.target;
      inFrame = false;
      if (!was || !el || !(t instanceof Element) || el.contains(t) || t.closest(".mini-menu") || trapScopes[trapScopes.length - 1] !== me) return;
      const f = tabStops(el);
      (el.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING ? f[0] : f[f.length - 1])?.focus();
    };
    document.addEventListener("keydown", onKey, true);
    if (o.trap) { window.addEventListener("blur", onBlur); document.addEventListener("focusin", onIn, true); }
    return () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("focusin", onIn, true);
      const at = escapeScopes.indexOf(me);
      if (at >= 0) escapeScopes.splice(at, 1);
      const trapAt = trapScopes.indexOf(me);
      if (trapAt >= 0) trapScopes.splice(trapAt, 1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** The host serves an app's icon as the sidebar draws it. A person who chose Classic icons (`data-icon-pack`, set by the SDK) sees each app's own. */
function inPack(src: string): string {
  const classic = typeof document !== "undefined" && document.documentElement.getAttribute("data-icon-pack") === "classic";
  return classic && /\/api\/v1\/apps\/[^/?#]+\/icon$/.test(src) ? `${src}?pack=classic` : src;
}

/**
 * Icon from a package's icon.svg, drawn as an <img> so rich fills/gradients render faithfully while scripts can never run.
 * From 28 px up the icon answers hover, focus and press, and `layers` (image URLs, back first) lets it come apart
 * while it does (iconStack.tsx); `play="open"` springs it once. Smaller icons are one still image.
 */
export function AppIcon({ src: asked, size = 16, fallback = "box", layers, play }: { src: string; size?: number; fallback?: IconName | string; layers?: readonly string[]; play?: "open" }) {
  const src = inPack(asked);
  const [ok, setOk] = useState<boolean | null>(() => iconKnown(src) ?? null);
  useEffect(() => {
    const hit = iconKnown(src);
    if (hit !== undefined) {
      if (ok !== hit) setOk(hit);
      return;
    }
    let live = true;
    void loadIcon(src).then((loaded) => { if (live) setOk(loaded); });
    return () => { live = false; };
  }, [src]);
  if (ok !== true) return <Icon name={fallback} size={size} />;
  if (size >= ICON_STACK_MIN) return <IconStack flat={src} layers={layers} size={size} play={play} />;
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      width={size}
      height={size}
      class="mini-app-icon"
      style={{ width: size, height: size, flex: "none", display: "block", objectFit: "contain", userSelect: "none", "--mini-icon-size": `${size}px` } as JSX.CSSProperties}
    />
  );
}

/** Segmented progress ticks (the island and run card). `frac` 0..1 or explicit done/total. */
export function Ticks({ done, total, current, w = 12, h = 3, gap = 2 }: { done: number; total: number; current?: number; w?: number; h?: number; gap?: number }) {
  return (
    <span aria-hidden="true" style={{ display: "inline-flex", gap, flex: "none" }}>
      {Array.from({ length: total }, (_, i) => <span style={{ width: w, height: h, borderRadius: h, background: i < done ? "var(--ink)" : i === (current ?? done) ? "var(--agent)" : "var(--hair2)" }} />)}
    </span>
  );
}

/** The dimmed backdrop behind a dialog. A press on it closes; keyboard users close with Escape, so screen readers skip it. */
export function Scrim({ dark, onClick }: { dark?: boolean; onClick?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFreeOfArrivals(ref);
  useExit(ref);
  return <div ref={ref} class="mini-scrim" aria-hidden="true" onClick={onClick} style={dark ? undefined : { background: "var(--scrim)" }} />;
}

/**
 * Where an overlay puts focus when it opens, in this order: the field in its body that asks for it (`autoFocus`), the first
 * control there, else the footer's main button, else any footer button; never the close button first. Separate selectors
 * because one list would match in page order: a switch above the field that asks, or a footer's secondary button ("Back",
 * "Cancel") before its main one.
 */
const OVERLAY_FIRST = [".db [autofocus]", '.db input:not([disabled]), .db textarea, .db select, .db button:not([disabled]), .db [tabindex="0"]', ".df .btn.primary:not([disabled])", ".df button:not([disabled])"] as const;
/** The same for a sheet that is read rather than filled in: its footer first, so opening it does not start far down the body. */
const FOOTER_FIRST = [OVERLAY_FIRST[2], OVERLAY_FIRST[3], OVERLAY_FIRST[0], OVERLAY_FIRST[1]] as const;

/**
 * A long body with nothing in it to stop on (terms, a log, a list to read) becomes a Tab stop itself while it overflows, so the
 * arrow keys, Page Down and Space can scroll it. With a control inside, focus there scrolls it already.
 */
function useScrollStop(ref: RefObject<HTMLElement>, label: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => {
      const on = el.scrollHeight > el.clientHeight + 1 && ![...el.querySelectorAll<HTMLElement>(FOCUSABLE)].some(isTabStop);
      if (on === el.hasAttribute("tabindex")) return;
      if (on) { el.setAttribute("tabindex", "0"); el.setAttribute("role", "group"); el.setAttribute("aria-label", label); return; }
      // Never take the stop from under the person: it goes once focus has moved on.
      if (document.activeElement === el) { el.addEventListener("blur", mark, { once: true }); return; }
      for (const a of ["tabindex", "role", "aria-label"]) el.removeAttribute(a);
    };
    mark();
    let frame = 0; // at most once a frame, however fast the body fills
    const soon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; mark(); }); };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(soon);
    ro?.observe(el);
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(soon);
    mo?.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { cancelAnimationFrame(frame); ro?.disconnect(); mo?.disconnect(); };
  }, [label]);
}

/**
 * The ways out of a form that come by accident ask before what was typed is lost. An overlay keeps the first way out it is given,
 * so `leave` looks at how things are when it is called.
 */
function useLeave(typed: unknown, onClose?: () => void): { leave?: () => void; question: ComponentChildren } {
  // `false` is "nothing changed", the same as saying nothing: one dialog can show a list first (no form, nothing said) and then a form.
  const now = typed === undefined || typed === null || typed === false ? "" : JSON.stringify(typed);
  const [opened] = useState(now), [asking, setAsking] = useState(false), live = useRef({ now, onClose });
  live.current = { now, onClose };
  useUnsaved(!!onClose && now !== opened);
  if (!onClose) return { question: null };
  return {
    leave: () => { if (live.current.now === opened) live.current.onClose?.(); else setAsking(true); },
    question: asking && <Dialog title="Leave without saving?" sub="What you typed here will be lost." width={380} onClose={() => setAsking(false)}
      // One dialog after the other, so that the keyboard goes back to where the form was opened.
      footer={<><Button onClick={() => setAsking(false)}>Keep editing</Button><Button kind="danger" onClick={() => { setAsking(false); requestAnimationFrame(() => live.current.onClose?.()); }}>Discard</Button></>} />,
  };
}

/**
 * Words in the body that matter before anything is typed or pressed: who will see it, what goes along. The keyboard starts below
 * them, so somebody who listens would never come across them. Mark them with `data-tells` and they are read out with the title.
 */
function useTells(ref: RefObject<HTMLElement>, id: string, sub: boolean): string | undefined {
  // After every render: they can come later than the title, once it is known who is here.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const says = [...box.querySelectorAll<HTMLElement>("[data-tells]")].map((el, i) => (el.id ||= `${id}-says${i || ""}`));
    const ids = [sub ? id : "", ...says].filter(Boolean).join(" ");
    if (ids) box.setAttribute("aria-describedby", ids); else box.removeAttribute("aria-describedby");
  });
  return sub ? id : undefined;
}

/** `alert` is for a question asked before something that cannot be undone: screen readers announce it as an alert. */
export function Dialog({ title, sub, children, footer, width = 560, onClose, typed, canEscape, mayRestore, label, alert, first, still, class: extra }: { /** What a form holds now (its fields, in a list). Once that is not what it opened with, Escape, a press beside the dialog and the ✕ ask before it is lost. Cancel is meant, so it does not. */ typed?: unknown; /** What has the keyboard when it opens (a selector), for one whose first field is not where to start. */ first?: string; title?: ComponentChildren; sub?: ComponentChildren; children?: ComponentChildren; footer?: ComponentChildren; width?: number; onClose?: () => void; /** Leave Escape available to an active text input. */ canEscape?: () => boolean; /** Asked as it closes: false when the control it was opened from no longer stands for the same thing, so the keyboard does not go back to it. */ mayRestore?: () => boolean; label?: string; alert?: boolean; /** It takes another size without being seen to: for buttons that must be pressed where they are drawn. */ still?: boolean; /** Another class beside `mini-dialog`, for a caller that places the dialog its own way (a sheet at phone widths). */ class?: string }) {
  stacksMarkThemselves();
  const ref = useRef<HTMLDivElement>(null);
  const subId = useFieldId("dlg");
  const titleId = `${subId}-t`;
  const { leave, question } = useLeave(typed, onClose);
  useFocusScope(ref, { onEscape: leave, canEscape, mayRestore, trap: true, first: first ? [first, ...OVERLAY_FIRST] : OVERLAY_FIRST });
  useOverlayHold("dialog-backdrop");
  useFootClear(() => ref.current?.querySelector<HTMLElement>(":scope > .df") ?? null);
  // A body taller than the dialog scrolls; its cut edge fades so the last visible row does not read as the last row.
  const body = useRef<HTMLDivElement>(null);
  // Before the exit: a dialog that closes on its way to another size leaves with its own ground.
  useDialogRoom(ref, body, typeof title === "string" ? title : undefined, still, still || alert);
  useFootRoom(ref, typeof title === "string" ? title : undefined);
  useExit(ref);
  useScrollEdges(body);
  const name = label ?? (typeof title === "string" ? title : "Dialog");
  useScrollStop(body, name);
  const described = useTells(ref, subId, Boolean(title && sub));
  // The role is written out in each branch, so what each one supports can be checked where it is set.
  const frame = { ref, tabIndex: -1, "aria-modal": "true" as const, ...overlayName(label, title, titleId, "Dialog"), "aria-describedby": described, class: extra ? `mini-dialog ${extra}` : "mini-dialog", style: { width }, onKeyDown: sendsWithMod, onFocusIn: sayMainKey };
  const inner = (
    <>
      {title && (
        <div class="dh">
          <div style={{ flex: 1, minWidth: 0, paddingTop: 1 }}><OverlayTitle id={titleId}>{title}</OverlayTitle>{sub && <div class="st" id={subId}>{sub}</div>}</div>
          {leave && <IconButton icon="x" label="Close" onClick={leave} />}
        </div>
      )}
      <div ref={body} class="db mini-scroll-fade">{children}</div>
      {footer && <div class="df">{footer}</div>}
    </>
  );
  return (
    <>
      <Scrim dark onClick={leave} />
      {alert ? <div role="alertdialog" {...frame}>{inner}</div> : <div role="dialog" {...frame}>{inner}</div>}
      {question}
    </>
  );
}

/** Marks a scrolling body `data-more-top` / `data-more-bottom` while content is hidden past that edge, so the CSS can fade it (a scroll cue). */
function useScrollCue(ref: RefObject<HTMLElement>) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let padTop = 0;
    let padBottom = 0;
    let lastStyle: string | null = null;
    const measurePad = () => {
      lastStyle = el.getAttribute("style");
      const cs = getComputedStyle(el);
      padTop = parseFloat(cs.paddingTop) || 0;
      padBottom = parseFloat(cs.paddingBottom) || 0;
    };
    // Only content that is hidden counts: an edge that has scrolled past nothing but the body's own padding hides no text, so no fade.
    const mark = () => {
      if (el.getAttribute("style") !== lastStyle) measurePad();
      el.toggleAttribute("data-more-top", el.scrollTop > padTop + 1);
      el.toggleAttribute("data-more-bottom", el.scrollHeight - el.clientHeight - el.scrollTop > padBottom + 1);
    };
    const onResize = () => { measurePad(); mark(); };
    measurePad();
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
    ro?.observe(el);
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(mark);
    mo?.observe(el, { childList: true, subtree: true });
    return () => { el.removeEventListener("scroll", mark); ro?.disconnect(); mo?.disconnect(); };
  }, []);
}

/**
 * A side sheet (a bottom sheet on a phone). Modal by default: `role="dialog"` with `aria-modal`, Tab stays inside,
 * Escape calls `onClose` and focus goes back to what had it before. `modal={false}` makes it a panel the person can
 * leave with Tab (still closed by Escape). `scrim` dims what is behind it and closes it on a click there.
 */
export function Sheet({ title, sub, children, footer, width = 440, onClose, label, modal = true, scrim = false, start = "body" }: { title?: ComponentChildren; sub?: ComponentChildren; children?: ComponentChildren; footer?: ComponentChildren; width?: number; onClose?: () => void; label?: string; modal?: boolean; scrim?: boolean; /** Where the keyboard starts: `footer` for a page to read, whose first control may be far down. */ start?: "body" | "footer" }) {
  const ref = useRef<HTMLElement>(null);
  const subId = useFieldId("sheet");
  const titleId = `${subId}-t`;
  const body = useRef<HTMLDivElement>(null);
  useScrollCue(body);
  const name = label ?? (typeof title === "string" ? title : "Details");
  useScrollStop(body, name);
  const described = useTells(ref, subId, Boolean(title && sub));
  const scrimRef = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { onEscape: onClose, trap: modal, first: start === "footer" ? FOOTER_FIRST : OVERLAY_FIRST });
  useOverlayHold("sheet");
  useFootClear(() => ref.current?.querySelector<HTMLElement>(":scope > .df") ?? null);
  useFreeOfArrivals(ref);
  // A sheet is as tall as its place, so only its steps are followed.
  useDialogRoom(ref, body, typeof title === "string" ? title : undefined, true);
  useExit(ref);
  useExit(scrimRef);
  return (
    <>
      {scrim && <div ref={scrimRef} class="mini-sheet-scrim" aria-hidden="true" onClick={onClose} />}
      <aside ref={ref} tabIndex={-1} role="dialog" aria-modal={modal ? "true" : undefined} {...overlayName(label, title, titleId, "Details")} aria-describedby={described} class="mini-sheet" style={{ width }} onKeyDown={sendsWithMod} onFocusIn={sayMainKey}>
        {title && (
          <div class="dh">
            <div style={{ flex: 1, minWidth: 0, paddingTop: 1 }}><OverlayTitle id={titleId}>{title}</OverlayTitle>{sub && <div class="st" id={subId}>{sub}</div>}</div>
            {onClose && <IconButton icon="x" label="Close" onClick={onClose} />}
          </div>
        )}
        <div class="db" ref={body}>{children}</div>
        {footer && <div class="df">{footer}</div>}
      </aside>
    </>
  );
}

// ---------------------------------------------------------------- portal + popover

let overlayRoot: HTMLElement | null = null;
/**
 * The element every menu and popover is drawn into: the last child of <body>, outside the shell's own stacking contexts.
 * A menu rendered where it was opened sits inside whatever stacking context that place has (the sidebar is z-index 6, the
 * top band 5), so it lost to app frames (7, 46) and to the pictures that stand in for native pages (20): "the menu is
 * behind the app". Here its z-index is compared with the page's, which is what the numbers in tokens.css assume.
 */
export function overlayHost(): HTMLElement {
  if (!overlayRoot || !overlayRoot.isConnected || overlayRoot.ownerDocument !== document) {
    overlayRoot = document.createElement("div");
    overlayRoot.id = "mini-overlay-root";
    document.body.appendChild(overlayRoot);
    // A press on a backdrop must not move focus to <body> (it would undo the focus returned to the opener). The browser retargets
    // the press to the root when the backdrop it landed on was already removed by the menu closing.
    const root = overlayRoot;
    root.addEventListener("mousedown", (e) => { const t = e.target as HTMLElement; if (t === root || t.classList?.contains("mini-menu-backdrop")) e.preventDefault(); });
  }
  return overlayRoot;
}

/** Renders its children into the overlay root. Context and signals work as usual; DOM events bubble from the root, not the opener. */
export function Portal({ children }: { children?: ComponentChildren }) {
  const [host] = useState(() => { const d = document.createElement("div"); d.className = "mini-portal"; return d; });
  useLayoutEffect(() => { overlayHost().appendChild(host); return () => { render(null, host); host.remove(); }; }, []);
  // biome-ignore lint/complexity/noUselessFragments: render() takes a vnode; the fragment wraps children that may be a string, number or array
  useLayoutEffect(() => { render(<>{children}</>, host); });
  return null;
}

/**
 * A press that closes a menu must not also act on what is under the pointer. The backdrop is gone by the time the press's
 * mouse events are dispatched, and an app iframe or a native page under it would get the mouse-down. So a closing press
 * leaves a transparent shield behind until it is released (and a moment longer, for the click).
 */
function shieldPress() {
  const d = document.createElement("div");
  d.className = "mini-menu-backdrop";
  d.setAttribute("aria-hidden", "true");
  overlayHost().appendChild(d);
  let t = 0;
  const off = () => { window.clearTimeout(t); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", up, true); d.remove(); };
  const up = () => { window.clearTimeout(t); t = window.setTimeout(off, 160); };
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  t = window.setTimeout(off, 1500); // never stay if the release was lost
}

/**
 * A menu: an `x, y` anchored list of `MenuItem`s. The primitive every menu, context menu and dropdown of the shell and
 * the apps goes through, so they all behave the same:
 *  - drawn in the overlay root, above frames and native-page pictures (`Portal`);
 *  - holds occlusion while open and stays invisible until the native pages are out of the way (`useOverlayHold/Ready`);
 *  - a backdrop catches presses meant for what is below, including app iframes the shell gets no events from;
 *  - closes (calls `onClose`) on Escape, an outside press, focus leaving, the window blurring, a resize, navigation, a
 *    click on a native page, or another menu opening (`popup.ts`);
 *  - focus goes in on open and back to the opener on close; arrow keys, Home and End move between items.
 * `up`: `y` is the anchor's top edge and the menu opens above it (footer menus).
 */
/** `role`: a menu of actions (the default), a `listbox` of choices whose rows are `[role=option]` and whose chosen row takes
 *  focus first, or a small `dialog` of fields (a picker): its first field takes focus and arrow keys stay with the fields. */
export interface PopoverProps { children?: ComponentChildren; x: number; y: number; width?: number; onClose?: () => void; label?: string; up?: boolean; role?: "menu" | "listbox" | "dialog";
  /** A dialog-like panel (the Inbox): Tab and Shift+Tab stay inside it until it is closed. Without it, a menu closes on Tab and focus moves on from its opener. */
  modal?: boolean;
  /** The control that opened it, for one opened from inside another pop-up: that one then stays open under it (popup.ts, `from`). */
  from?: HTMLElement | null;
  /** What is in it says itself where the focus goes when a row leaves. Without it, the kit takes the same button of the next row, which is no place to land where that button removes things. */
  ownPlace?: boolean }
const NOWHERE = { current: null };
export function Popover(props: PopoverProps) {
  return <Portal><PopoverBody {...props} /></Portal>;
}

function PopoverBody({ children, x, y, width: asked = 260, onClose, label = "Menu", up, role = "menu", modal, from, ownPlace }: PopoverProps) {
  // A menu of rows is as much wider as its words are with larger text, so a row that fits at the usual size still does. A list or a
  // panel keeps the width of the field it belongs to.
  const width = role === "menu" ? Math.round(asked * Math.max(1, textScaleNow())) : asked;
  const ref = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  useScrollEdges(rows);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const byPress = useRef(false);
  const [pos, setPos] = useState({ left: x, top: y });
  useOverlayHold(onClose ? "menu-backdrop" : "menu");
  // Before useExit: the picture a closing menu leaves is drawn with the menu's own ground.
  useLayoutEffect(() => { const el = ref.current; return () => { if (el) groundBack(el); }; }, []);
  useExit(ref);
  useQuietTitles();
  useOverlayAtOnce(ref);
  const ready = useOverlayReady();
  useFocusScope(ref, role === "listbox" ? { menu: true, items: "option", first: '[role="option"][aria-selected="true"]:not(:disabled)', restore: false, trap: modal }
    : role === "dialog" ? { first: ["[autofocus]", "input,select,textarea"], restore: false, trap: modal, keep: !ownPlace }
    : { menu: true, restore: false, trap: modal });
  // A menu that shows other rows in place ("Move to another day…" and then the days) keeps the keyboard.
  useKeepFocus(ownPlace || role === "dialog" ? NOWHERE : ref);
  // A menu is left with Tab: it closes, focus goes back to its opener, and the keypress carries on from there (never to a
  // control hidden behind the menu, never to nothing). A modal panel traps Tab instead (above).
  useEffect(() => {
    if (modal) return;
    const onTab = (e: KeyboardEvent) => {
      const el = ref.current;
      if (e.key !== "Tab" || !el || !el.contains(document.activeElement) || e.defaultPrevented) return;
      const back = e.shiftKey;
      // A form inside the menu (a field to name something new) is filled in with Tab: it steps between that form's own
      // controls, and only Tab past its first or last control leaves the menu as above. A small dialog is all one such form:
      // arrow keys do not move in it, so Tab is the only way to a button or a choice that stands beside its form.
      const at = document.activeElement as HTMLElement | null;
      const form = at?.closest("form, fieldset");
      const scope = role === "dialog" ? el : form && el.contains(form) ? form : isEditable(at) ? el : null;
      if (scope && at) {
        const inside = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(isTabStop);
        const next = inside[inside.indexOf(at) + (back ? -1 : 1)];
        if (inside.includes(at) && next) {
          e.preventDefault();
          next.focus();
          return;
        }
      }
      e.preventDefault();
      closeRef.current?.();
      // After the close has put focus back on the opener, step on from it.
      setTimeout(() => {
        const at = document.activeElement as HTMLElement | null;
        // A menu opened from a dialog steps on inside that dialog, never out to the page behind it.
        const layer = trapScopes[trapScopes.length - 1]?.el;
        const all = tabStops(layer && at && layer.contains(at) ? layer : document);
        const i = at ? all.indexOf(at) : -1;
        const next = i < 0 ? all[back ? all.length - 1 : 0] : all[(i + (back ? -1 : 1) + all.length) % all.length];
        next?.focus();
      }, 0);
    };
    document.addEventListener("keydown", onTab, true);
    return () => document.removeEventListener("keydown", onTab, true);
  }, [modal, role]);
  // Register with the window's manager: it owns every way a menu can end (popup.ts) and returns focus to the opener.
  useLayoutEffect(() => {
    const m = popups();
    const el = ref.current;
    if (!m || !el || !closeRef.current) return;
    // Registered only with an `onClose`, which is also what draws the backdrop below, so the manager may keep it open
    // when an app frame focuses itself (popup.ts, `backdrop`).
    const done = m.open({ el, label, backdrop: true, from: from as unknown as FocusableLike | null | undefined, comeBack: (t) => { const place = focusPlace(t as unknown as Element); return () => giveBack(place, el); }, close: (r: PopupReason) => { byPress.current = r === "outside"; closeRef.current?.(); } });
    const opener = m.triggerOf(el), was = opener instanceof HTMLElement && opener.hasAttribute("aria-haspopup") ? opener.getAttribute("aria-expanded") : "true";
    if (was !== "true") (opener as HTMLElement).setAttribute("aria-expanded", "true");
    return () => {
      if (was === null) (opener as HTMLElement).removeAttribute("aria-expanded"); else if (was !== "true") (opener as HTMLElement).setAttribute("aria-expanded", was);
      done();
    };
  }, []);
  useLayoutEffect(() => () => { if (byPress.current) shieldPress(); }, []);
  // Keep the menu inside the window: measure after layout and nudge it back.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vv = window.visualViewport;
    let box: MenuBox | null = null;
    const align = () => {
      // Layout dimensions are unaffected by the menu's entrance animation.
      el.style.maxHeight = "";
      const w = el.offsetWidth, h = el.offsetHeight;
      // The visible bottom: above an on-screen keyboard, which shrinks only the visual viewport on phones and tablets.
      const bottom = vv && vv.height > 0 ? Math.min(window.innerHeight, vv.offsetTop + vv.height) : window.innerHeight;
      // One that ended at its button's own end still does: what it grew goes the other way.
      const by = width > asked ? popups()?.triggerOf(el) : null, end = by instanceof HTMLElement ? by.getBoundingClientRect() : null;
      const x0 = end && end.width > 0 && Math.abs(x + asked - end.right) <= 16 && Math.abs(x - end.left) > 16 ? x - (w - asked) : x;
      const left = Math.max(8, Math.min(x0, window.innerWidth - w - 8));
      const y0 = up ? y - h : y;
      // A menu whose box reaches into the corner under macOS's window buttons starts below it and scrolls its rows in the
      // height that is left (tokens.css .mini-menu-rows); the cap is dropped again when the menu is clear of the corner.
      const minTop = minTopBelowTraffic(left, w);
      const top = Math.max(minTop, Math.min(y0, bottom - h - 8));
      if (minTop > 8 && top + h > bottom - 8) el.style.maxHeight = `${Math.max(0, bottom - 8 - top)}px`;
      setPos((p) => (p.left === left && p.top === top ? p : { left, top }));
      box = { left, top, w, h: Math.min(h, Number.parseFloat(el.style.maxHeight) || h) };
    };
    align();
    window.addEventListener("resize", align);
    vv?.addEventListener("resize", align);
    // What it holds changed its size: the ground follows (menuSize.ts).
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { const was = box; align(); if (was && box) growGround(el, was, box); });
    observer?.observe(el);
    return () => { window.removeEventListener("resize", align); vv?.removeEventListener("resize", align); observer?.disconnect(); };
  }, [x, y, width, up]);
  // Not shown yet (waiting for the host, at most OVERLAY_READY_CAP_MS): the menu and its backdrop let clicks through, and
  // a press anywhere else means the person has moved on, so the menu closes without eating that press.
  useEffect(() => {
    if (ready) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) closeRef.current?.(); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [ready]);
  // One row is lit at a time (tokens.css, `.mi:hover`). A key press hands the lead to the keyboard: the row under a resting
  // pointer stops being lit. The pointer takes it back only by moving (a menu that opens under a still pointer, or scrolls under
  // it, has not been pointed at), and the row it moves over takes focus, so the next arrow key goes on from there. A filter field
  // inside the menu keeps focus: the person is typing in it.
  const at = useRef<{ x: number; y: number } | null>(null);
  const keysLead = (e: KeyboardEvent) => { if (!/^(Shift|Control|Alt|Meta)$/.test(e.key)) ref.current?.setAttribute("data-keys", ""); };
  const pointerLeads = (e: PointerEvent) => {
    const was = at.current;
    at.current = { x: e.clientX, y: e.clientY };
    if (!was || (was.x === e.clientX && was.y === e.clientY)) return;
    ref.current?.removeAttribute("data-keys");
    const row = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(`${role === "listbox" ? '[role="option"]' : '[role^="menuitem"]'}:not(:disabled)`);
    if (row && row !== document.activeElement && ref.current?.contains(row) && !isEditable(document.activeElement)) row.focus({ preventScroll: true });
  };
  return (
    <>
      {onClose && <div class="mini-menu-backdrop" data-mini-backdrop="" data-ready={ready ? "1" : "0"} aria-hidden="true" onContextMenu={(e) => e.preventDefault()} />}
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the role is "menu", "listbox" or "dialog" and each takes a label; the check cannot read a role held in a variable */}
      <div ref={ref} role={role} tabIndex={role === "dialog" ? -1 : undefined} aria-label={label} class={`mini-menu${up ? " up" : ""}`} data-ready={ready ? "1" : "0"} style={{ left: pos.left, top: pos.top, width, transformOrigin: `${Math.round(x - pos.left)}px ${Math.round(y - pos.top)}px` }}
        onKeyDown={keysLead} onPointerMove={pointerLeads}>
        {/* The rows scroll in a box of their own, so the fade that says "more below" masks the rows and not the menu's shadow. */}
        <div ref={rows} class="mini-menu-rows mini-scroll-fade">{children}</div>
      </div>
    </>
  );
}

/** The words of a label when it is plain text (a string, a number or a list of them); undefined for anything richer. */
export function plainLabel(children: ComponentChildren): string | undefined {
  const parts = Array.isArray(children) ? children : [children];
  if (!parts.length || !parts.every((p) => typeof p === "string" || typeof p === "number")) return undefined;
  return parts.join("");
}
/** A row that cuts a long name with an ellipsis also carries the whole name as a tooltip: the text itself from this
 *  length on, nothing for a name short enough to be read in full. */
export function longTip(text: string | undefined | null, from = 24): string | undefined {
  return text && text.length >= from ? text : undefined;
}

/**
 * One row of a menu. Its accessible name is its words, then its muted `sub` words after a comma only a screen reader hears
 * ("Open the chat that found it, Queues chat"; on screen only a margin parts them). A `shortcut` that is a key chord ("⌘K",
 * "Ctrl+Shift+P", "K") is drawn at the end as before and told to assistive technology as `aria-keyshortcuts` ("Meta+K"),
 * not read into the name; a hint that is not a key (a time, a count, "50%") stays words, after a comma, as `sub` does.
 */
export function MenuItem<N extends string>({ icon, children, shortcut: given, onClick, danger, agent, selected, sub, check, indent, disabled }: { icon?: IconOf<N>; children?: ComponentChildren; shortcut?: string; onClick?: () => void; danger?: boolean; agent?: boolean; selected?: boolean; sub?: ComponentChildren; check?: boolean; indent?: number; disabled?: boolean }) {
  const c = danger ? "var(--danger-ink)" : agent ? "var(--agent-ink)" : "var(--ink)";
  // A bare key was written by hand, so it is the one place left to say where the person moved it (`formatShortcut` did the others).
  const shortcut = given && /^(.|F\d+)$/u.test(given) ? keyNow(given) : given;
  // Two names that differ only at the end ("… 2026 Q1 v1" / "… v2") read the same once cut: the tooltip tells them apart. Only
  // then (cutTip.ts): the system draws it over the row below, and on Linux that row took no press while it was there.
  const tip = longTip(plainLabel(children)) ? "" : undefined;
  const keys = shortcut ? ariaKeyShortcuts(shortcut) : undefined;
  // A sub that is a sentence goes under the title (tokens.css, .mi-stack); a short one (a count, a host) stays beside it. So does
  // a few words that would not fit beside a long title: they broke in the middle.
  const stack = typeof sub === "string" && (sub.length > 24 || (sub.length > 12 && (plainLabel(children) ?? "").length + sub.length > 36));
  return (
    <button type="button" role="menuitem" class={`mi${stack ? " mi-stack" : ""}${danger ? " danger" : ""}${agent ? " agent" : ""}${selected ? " sel" : ""}`} onClick={onClick} disabled={disabled} aria-current={check ? "true" : undefined}
      aria-keyshortcuts={keys} style={{ paddingLeft: indent ? 8 + indent : undefined, color: c }}>
      <span class="mi-ic" style={{ color: danger ? c : agent ? "var(--agent)" : undefined }}>{icon && <Icon name={icon} size={14} />}</span>
      <span class="t" data-cut-tip={tip}>{children}{sub && <span class="mi-sub"><span class="sr-only">, </span>{sub}</span>}</span>
      {check && <span class="mi-ic"><Icon name="check" size={14} /></span>}
      {shortcut && (keys ? <span class="mi-k" aria-hidden="true">{shortcut}</span> : <span class="mi-k"><span class="sr-only">, </span>{shortcut}</span>)}
    </button>
  );
}

export const MenuSep = () => <div role="separator" class="mi-sep" />;

/** One toast (the stack lives in toasts.tsx). */
export function Toast<N extends string>({ text, action, onAction, icon, sub, onDismiss }: { text: ComponentChildren; action?: string; onAction?: () => void; icon?: IconOf<N>; sub?: ComponentChildren; onDismiss?: () => void }) {
  return (
    <div role="status" class="mini-toast" style={{ minWidth: "min(300px, 100vw - 32px)", maxWidth: 480 }}>
      <span class="ti"><Icon name={(icon ?? "check") as string} size={15} /></span>
      <span class="tt">{sub ? <><span class="tl">{text}</span><span class="ts">{sub}</span></> : text}</span>
      {action && <span class="ta"><Button size="sm" onClick={onAction}>{action}</Button></span>}
      {onDismiss && <button type="button" class="ib tx" aria-label="Dismiss" onClick={onDismiss}><Icon name="x" size={13} /></button>}
    </div>
  );
}

export function Locked({ text = "Managed by your organisation" }: { text?: string }) {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: textPx(11.5), color: "var(--muted)" }}><Icon name="lock" size={12} />{text}</span>;
}

export function KV({ rows, keyWidth = 140 }: { rows: [ComponentChildren, ComponentChildren][]; keyWidth?: number }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: `${keyWidth}px 1fr`, rowGap: 9, columnGap: "var(--sp-3)", fontSize: textPx(12.5) }}>
      {rows.map(([k, v]) => <><span class="muted">{k}</span><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{v}</span></>)}
    </div>
  );
}

/** "Dec 3", with its year once the day by itself could be taken for a newer one. */
export const pastDay = (ms: number, now: number): string => {
  const far = now - ms > 300 * 86_400_000 && new Date(ms).getFullYear() !== new Date(now).getFullYear();
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(far ? { year: "numeric" } : {}) });
};
/** Relative time like "2 min ago", "Yesterday", "Dec 3", "Dec 28, 2025". */
export function ago(ms: number, now = Date.now()): string {
  const s = Math.round((now - ms) / 1000);
  if (s < 45) return "Just now";
  const min = Math.round(s / 60), h = Math.round(s / 3600), n = new Date(now);
  if (min < 60) return `${min} min ago`;
  if (h < 24) return `${h} h ago`;
  // The calendar day before today, as `wgAgo` has it: Monday evening is no yesterday on Wednesday morning.
  return new Date(ms).toDateString() === new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).toDateString() ? "Yesterday" : pastDay(ms, now);
}
/** `ago` in the middle of a sentence ("Saved just now", "edited Dec 3"): only the words that open a sentence lose their capital, a month never does. */
export function agoInline(ms: number, now = Date.now()): string {
  const s = ago(ms, now);
  return s === "Just now" || s === "Yesterday" ? s.toLowerCase() : s;
}
