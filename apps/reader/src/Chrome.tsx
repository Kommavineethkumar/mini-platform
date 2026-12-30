// The floating chrome: the Liquid Glass toolbar and its Appearance popover, plus the outline / results sidebar.
// Glass = three stacked layers behind the controls, like the original viewer: `.lg-filter` frosts the live page behind the
// bar (backdrop-filter), `.lg-overlay` tints it, `.lg-specular` draws the lit rim. The controls sit above at z-index 3.
import type { ComponentChildren, Ref } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { EmptyPanel, Icon, SETTLE_SM, Toggle, listStep, personActed, settle, useFocusScope } from "@mini/kit";
import { FONT_MAX, FONT_MIN, FONT_STEP, LINE_STEPS, ZOOM_MAX, ZOOM_MIN, type Fit, type Prefs, type ReadingMode, type ScrollMode, type SpreadMode } from "./core";
import { ariaKeys, shownKeys, type CommandId } from "./keys";
import type { OutlineItem } from "./reading/queries";
import type { DocState } from "./session";
import { useDropsFrom, useSidePanel } from "./motion";
import { ResultRows } from "./view/ResultRows";
import type { FindOptions } from "./view/find";

// `root` reaches the outer element (Preact keeps `ref` itself from a function component); callers without it render as before.
export function Glass({ children, hidden, class: cls = "", root, ...rest }: { children: ComponentChildren; hidden?: boolean; class?: string; root?: Ref<HTMLDivElement>; [k: string]: unknown }) {
  return (
    <div ref={root} class={`lg ${cls}${hidden ? " away" : ""}`} {...(rest as object)}>
      <span class="lg-filter" aria-hidden="true" /><span class="lg-overlay" aria-hidden="true" /><span class="lg-specular" aria-hidden="true" />
      <div class="lg-body">{children}</div>
    </div>
  );
}

// `command` names the shortcut's command in the key table; the tooltip shows that command's first key as the platform
// writes it (⌘F on Apple devices, Ctrl+F elsewhere), while aria-keyshortcuts keeps every chord in ARIA's spelling.
export function Tool({ icon, label, onClick, pressed, disabled, command, text, popup }: { icon?: string; label: string; onClick?: () => void; pressed?: boolean; /** It opens a menu or a panel: `pressed` is then whether that is open. */ popup?: "menu" | "dialog"; disabled?: boolean; command?: CommandId; text?: string }) {
  const keys = command ? ariaKeys(command) : "";
  const hint = command ? shownKeys(command)[0] : undefined;
  return (
    <button type="button" class={`tool${pressed ? " on" : ""}`} aria-label={label} aria-pressed={popup ? undefined : pressed} aria-haspopup={popup} aria-expanded={popup ? !!pressed : undefined} aria-keyshortcuts={keys || undefined} title={hint ? `${label} (${hint})` : label} onClick={onClick} disabled={disabled}>
      {icon && <Icon name={icon} size={16} />}{text && <span class="tool-text">{text}</span>}
    </button>
  );
}

export interface BarProps {
  hidden: boolean;
  onReveal?: () => void;
  page: number;
  pages: number;
  view: "page" | "reflow";
  prefs: Prefs;
  sidebar: boolean;
  findOpen: boolean;
  appearanceOpen: boolean;
  moreOpen: boolean;
  // The page view's zoom controls (zoomOpen, shownZoom, onZoomMenu, onChange) are optional: the existing chrome fixture in
  // test/ui.test.tsx predates them and was outside this change. Absent means closed, no percent yet, and no-op handlers.
  zoomOpen?: boolean;
  /** The current page's size against actual size (`box.scale / CSS_PER_PT`) as the page view lays it out; null before it has. */
  shownZoom?: number | null;
  canReflow: boolean;
  onPage: (n: number) => void;
  /** The page Previous (`-1`) or Next (`1`) goes to from the page now, as the keys go: App's one rule, by the rows on
   *  screen in one-page mode. A button is off when its step would not move. */
  stepTo: (dir: 1 | -1) => number;
  onSidebar: () => void;
  onFind: () => void;
  onAppearance: () => void;
  onMore: () => void;
  onZoomMenu?: () => void;
  onView: () => void;
  onSizeStep: (dir: 1 | -1) => void;
  onChange?: (patch: Partial<Prefs>) => void;
  pageInput: { current: HTMLInputElement | null };
  /** The numbers printed on the pages ("iv", "12"), in order; without them, or where they only count from 1, pages are counted. */
  labels?: readonly string[] | null;
  onLeavePageField?: () => void;
}

const FITS: { fit: Fit; label: string }[] = [{ fit: "width", label: "Fit width" }, { fit: "page", label: "Fit page" }, { fit: "actual", label: "Actual size" }];
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** A checked menu item's mark, the kit's check icon as its `MenuItem` draws one. Decorative: `aria-checked` carries the state. */
function Tick({ on }: { on: boolean }) {
  return on ? <span class="tick" aria-hidden="true"><Icon name="check" size={13} /></span> : null;
}

/** A menu's stops for the arrow keys and for focus on open: every `menuitem`, `menuitemradio` and `menuitemcheckbox` that
 *  is not disabled, in document order (items inside its groups included; labels and separators are never stops). */
const menuItems = (menu: Element | null) =>
  [...(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])].filter((el) => !el.matches(":disabled") && el.getAttribute("aria-disabled") !== "true");

/** Arrow Down / Up to the next / previous item, wrapping; Home / End to the ends. The keys it moves on go no further, so
 *  the window's key handler never turns a page on them; every other key (Enter, Space, Tab, Escape, letters) passes. */
function onMenuKey(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  e.preventDefault();
  e.stopPropagation();
  const items = menuItems(e.currentTarget as Element);
  if (!items.length) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const to = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
    : e.key === "ArrowDown" ? (at + 1) % items.length : (Math.max(at, 0) - 1 + items.length) % items.length;
  items[to].focus();
}

/** The bar button that opens a menu, found in the bar at the moment it is needed: null once the bar is gone (Close PDF)
 *  or when the button is disabled (the reading view), so focus is never sent to either. */
const barButton = (selector: string) => document.querySelector<HTMLButtonElement>(`[role="toolbar"] ${selector}`);
const usable = (el: HTMLButtonElement | null) => (el && !el.disabled ? el : null);

/** Tab goes round in an open menu or panel. Past its end it went on under the page, or out of the Reader, and left it open. */
const TAB_STAYS = { trap: true, autofocus: false, restore: false } as const;

/** A menu that drops from the bar. Opening it moves focus to its checked item, or else its first; with `focusFirst`, always
 *  its first (a menu of actions with settings below them opens on the actions). Closing it while focus is inside (Escape,
 *  or a pick that closes it) hands focus to its own bar button, named by `opener`; focus put elsewhere stays there. The
 *  opener is named rather than taken from whatever had focus at open: a click in WKWebView does not focus the button, so
 *  that would be `<body>` or an unrelated element. It is looked up at close, when the bar's state is the one that counts.
 *  The return runs in the effect's cleanup, which Preact calls on unmount before it removes the menu's DOM, so the picked
 *  item is still in the menu and still focused at that point. */
export function Menu({ name, label, opener, focusFirst = false, children }: { name: string; label: string; opener: string; focusFirst?: boolean; children: ComponentChildren }) {
  const root = useRef<HTMLDivElement>(null);
  useFocusScope(root, TAB_STAYS);
  useDropsFrom(root, opener);
  useEffect(() => {
    const menu = root.current;
    const items = menuItems(menu);
    const checked = focusFirst ? undefined : items.find((el) => el.getAttribute("aria-checked") === "true");
    (checked ?? items[0])?.focus();
    return () => { if (menu?.contains(document.activeElement)) usable(barButton(opener))?.focus(); };
  }, [opener, focusFirst]);
  // The More menu is named `more`, the class every bar menu already carries for its look; no second copy of it.
  return <Glass root={root} class={name === "more" ? "pop more" : `pop more ${name}`} role="menu" aria-label={label} onKeyDown={onMenuKey}>{children}</Glass>;
}

// Arabic-Indic, Extended Arabic-Indic, Devanagari, and fullwidth decimal input from keyboards and IMEs.
const PAGE_ZEROES = [0x660, 0x6f0, 0x966, 0xff10];
function pageDigits(text: string): string {
  return text.replace(/[^0-9]/gu, (digit) => {
    const n = digit.codePointAt(0) ?? 0;
    const zero = PAGE_ZEROES.find((base) => n >= base && n < base + 10);
    return zero === undefined ? digit : String(n - zero);
  });
}

/** The page someone means by what they typed: the one printed with it, else that many pages from the start. Null for neither. */
export function pageTyped(text: string, pages: number, labels?: readonly string[] | null): number | null {
  const typed = pageDigits(text).trim(), printed = labels ? labels.findIndex((l) => l.trim().toLowerCase() === typed.toLowerCase()) : -1;
  if (typed && printed >= 0) return printed + 1;
  const page = Number(typed);
  return /^[0-9]+$/.test(typed) && Number.isSafeInteger(page) && page >= 1 ? Math.min(pages, page) : null;
}
/** The printed numbers, when they say more than counting the pages does. */
export const printedLabels = (labels: readonly string[] | null | undefined, pages: number): readonly string[] | null =>
  labels?.length === pages && labels.some((l, i) => l && l !== String(i + 1)) ? labels : null;

export function Bar(p: BarProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalidPage, setInvalidPage] = useState(false);
  const composingPage = useRef(false);
  const printed = printedLabels(p.labels, p.pages), shownPage = printed?.[p.page - 1] || String(p.page);
  const sizeLabel = p.view === "reflow" ? "text size" : "zoom";
  // Fit, zoom and rotation belong to the page view: their controls are off in the reading view, and their menus closed.
  const pageOnly = p.view === "page";
  const percent = p.shownZoom == null ? "—" : `${Math.round(p.shownZoom * 100)}%`;
  const pickZoom = (patch: Partial<Prefs>) => { p.onChange?.(patch); p.onZoomMenu?.(); };
  // Asked again on click, not taken from this render: the step reads the page as it is when pressed, as the keys do.
  const step = (dir: 1 | -1) => () => p.onPage(p.stepTo(dir));
  return (
    <>
    <Glass hidden={p.hidden} onFocusIn={p.hidden ? p.onReveal : undefined} role="toolbar" aria-label="Reader controls" data-mini-region="toolbar" data-mini-region-label="Toolbar">
      <div class="grp">
        <Tool icon="sidebar" label={SIDEBAR_LABEL} pressed={p.sidebar} onClick={p.onSidebar} command="toggleSidebar" />
        <Tool icon="search" label="Find in PDF" pressed={p.findOpen} onClick={p.onFind} command="find" />
      </div>
      <div class="grp nav">
        {/* One page has no other to turn to. */}
        {p.pages > 1 && <Tool icon="up" label="Previous page" onClick={step(-1)} disabled={p.stepTo(-1) === p.page} command="prev" />}
        <label class="pageno">
          <span class="sr">Page number</span>
          <input ref={p.pageInput} inputMode={printed ? "text" : "numeric"} value={draft ?? shownPage} aria-label={printed ? `Page, ${p.page} of ${p.pages}` : `Page, of ${p.pages}`} aria-invalid={invalidPage || undefined} aria-describedby={invalidPage ? "page-wrong" : undefined}
            style={printed ? { width: `${Math.min(8, Math.max(3.2, (draft ?? shownPage).length + 0.4))}ch` } : undefined}
            onFocus={(e) => e.currentTarget.select()}
            onCompositionStart={() => { composingPage.current = true; }}
            onCompositionEnd={(e) => { composingPage.current = false; setInvalidPage(false); setDraft(pageDigits(e.currentTarget.value)); }}
            onInput={(e) => { setInvalidPage(false); setDraft(composingPage.current ? e.currentTarget.value : pageDigits(e.currentTarget.value)); }}
            onBlur={() => { composingPage.current = false; setInvalidPage(false); setDraft(null); }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (composingPage.current || e.isComposing || e.keyCode === 229 || e.repeat) return;
              if (e.key === "Enter") {
                const page = pageTyped(e.currentTarget.value, p.pages, printed);
                if (page === null) { setInvalidPage(true); e.currentTarget.select(); return; }
                p.onPage(page);
              } else if (e.key !== "Escape") return;
              const field = e.currentTarget;
              if (field.ownerDocument.activeElement === field) {
                p.onLeavePageField?.();
                if (field.ownerDocument.activeElement === field) field.blur();
              }
            }} />
          <span class="of" aria-hidden="true">{printed ? `(${p.page} of ${p.pages})` : `/ ${p.pages}`}</span>
          {invalidPage && <span class="page-wrong" id="page-wrong" role="alert">Type a page number from {printed?.[0] || 1} to {printed?.[p.pages - 1] || p.pages}.</span>}
        </label>
        {p.pages > 1 && <Tool icon="down" label="Next page" onClick={step(1)} disabled={p.stepTo(1) === p.page} command="next" />}
      </div>
      <div class="grp">
        <Tool icon="minus" label={`Smaller ${sizeLabel}`} onClick={() => p.onSizeStep(-1)} command="sizeDown" disabled={p.view === "reflow" ? p.prefs.fontPx <= FONT_MIN : p.prefs.zoom <= ZOOM_MIN} text={p.view === "reflow" ? "A" : undefined} />
        {pageOnly && <Tool label={`Zoom ${percent}`} text={percent} popup="menu" pressed={p.zoomOpen} onClick={p.onZoomMenu} />}
        <Tool icon="plus" label={`Larger ${sizeLabel}`} onClick={() => p.onSizeStep(1)} command="sizeUp" disabled={p.view === "reflow" ? p.prefs.fontPx >= FONT_MAX : p.prefs.zoom >= ZOOM_MAX} text={p.view === "reflow" ? "A" : undefined} />
        {/* A scan has no words to show as text, so the way there is not drawn; its key says why. */}
        {(p.canReflow || p.view === "reflow") && <Tool icon="reader" label="Reading view" pressed={p.view === "reflow"} onClick={p.onView} command="toggleView" />}
        <Tool icon="eye" label="Appearance" popup="dialog" pressed={p.appearanceOpen} onClick={p.onAppearance} />
        <Tool icon="more" label="More" popup="menu" pressed={p.moreOpen} onClick={p.onMore} />
      </div>
    </Glass>
    {pageOnly && p.zoomOpen && <ZoomMenu prefs={p.prefs} pick={pickZoom} />}
    </>
  );
}

/** The zoom menu: the three fits, then the fixed sizes behind "Other sizes…". The sizes show from the start when one of
 *  them is in use (no fit is checked); otherwise "Other sizes…" puts them in its place and moves focus to the first. */
function ZoomMenu({ prefs, pick }: { prefs: Prefs; pick: (patch: Partial<Prefs>) => void }) {
  const [sizes, setSizes] = useState(() => !FITS.some(({ fit }) => prefs.fit === fit && prefs.zoom === 1));
  const asked = useRef(false);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (sizes && asked.current) first.current?.focus(); }, [sizes]);
  return (
    <Menu name="zoom" label="Zoom" opener='button[aria-label^="Zoom "]'>
      {FITS.map(({ fit, label }) => (
        <button type="button" role="menuitemradio" key={fit} aria-checked={prefs.fit === fit && prefs.zoom === 1} onClick={() => pick({ fit, zoom: 1 })}>{label}<Tick on={prefs.fit === fit && prefs.zoom === 1} /></button>
      ))}
      <hr />
      {sizes ? ZOOM_STEPS.map((zoom, i) => (
        // Plain items, not radios: 100% is the same state as "Actual size", and a radio group holds one checked item.
        <button type="button" role="menuitem" key={zoom} ref={i === 0 ? first : undefined} onClick={() => pick({ fit: "actual", zoom })}>{`${zoom * 100}%`}</button>
      )) : <button type="button" role="menuitem" aria-expanded={false} onClick={() => { asked.current = true; setSizes(true); }}>Other sizes…</button>}
    </Menu>
  );
}

const SCROLLS: { scroll: ScrollMode; label: string }[] = [{ scroll: "vertical", label: "Vertical" }, { scroll: "horizontal", label: "Horizontal" }, { scroll: "page", label: "One page" }];
const SPREADS: { spread: SpreadMode; label: string }[] = [{ spread: "none", label: "Off" }, { spread: "two", label: "Two pages" }, { spread: "cover", label: "Cover first" }];
const MODES: { id: ReadingMode; label: string; swatch: string }[] = [
  { id: "auto", label: "Auto", swatch: "auto" }, { id: "light", label: "Light", swatch: "light" }, { id: "dark", label: "Dark", swatch: "dark" }, { id: "sepia", label: "Sepia", swatch: "sepia" },
];

/** Arrow keys, Home and End in a group of radio buttons pick the next one along, as the system's own radios do, and go no
 *  further: the window's own key handler would turn the page behind the popover on them. */
function onRadioKey(e: KeyboardEvent) {
  const radio = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[role="radio"]') : null;
  if (!radio || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const all = [...(radio.closest('[role="radiogroup"]')?.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)') ?? [])];
  const key = e.key === "ArrowRight" ? "ArrowDown" : e.key === "ArrowLeft" ? "ArrowUp" : e.key;
  const to = listStep(key, all.indexOf(radio), all.length, true);
  if (to === null) return;
  e.preventDefault();
  e.stopPropagation();
  all[to]?.focus();
  all[to]?.click();
}

/** The Appearance popover: the colours, then the settings of the view on screen (scroll, side by side and rotation for the
 *  page view; text size and spacing for the reading view), and the rest behind "More options". The fold starts open when
 *  one of its settings is on, and keeps its own open state after that, so turning one off does not shut it under the pointer. */
export function Appearance({ prefs, view, spreadsAllowed, onChange, onRotate, onClose }: {
  prefs: Prefs; view: "page" | "reflow"; spreadsAllowed: boolean;
  onChange: (patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)) => void; onRotate: (dir: 1 | -1) => void; onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useFocusScope(root, TAB_STAYS);
  useDropsFrom(root, 'button[aria-label="Appearance"]');
  // Move focus into the dialog.
  // Closed with the keyboard still in it, it hands it back to its bar button, as the bar's menus do.
  useEffect(() => {
    root.current?.querySelector<HTMLElement>("[aria-checked='true']")?.focus();
    return () => { if (document.activeElement?.closest(".appearance")) usable(barButton('button[aria-label="Appearance"]'))?.focus(); };
  }, []);
  const [moreAtOpen] = useState(() => prefs.hdr || (view === "page" && prefs.tool === "hand"));
  const lineIndex = LINE_STEPS.findIndex((s) => Math.abs(s - prefs.lineHeight) < 0.02);
  return (
    <Glass root={root} class="pop appearance" role="dialog" aria-label="Appearance" onKeyDown={(e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } else onRadioKey(e); }}>
      <div class="pop-sec col">
        <span class="pop-head" aria-hidden="true">Colours</span>
        <div class="pop-sec" role="radiogroup" aria-label="Reading mode">
          {MODES.map((m) => (
            <button type="button" key={m.id} role="radio" aria-checked={prefs.mode === m.id} tabIndex={prefs.mode === m.id ? 0 : -1} class={`mode ${m.swatch}${prefs.mode === m.id ? " on" : ""}`} onClick={() => onChange({ mode: m.id })}>
              <span class="swatch" aria-hidden="true">{m.id === "auto" ? <span class="aa">Aa</span> : "Aa"}</span>{m.label}
            </button>
          ))}
        </div>
      </div>
      {view === "page" ? (
        <div class="pop-sec col">
          <div class="pop-row"><span>Scroll</span>
            <span class="segs" role="radiogroup" aria-label="Scroll">{SCROLLS.map(({ scroll, label }) => <button type="button" role="radio" aria-checked={prefs.scroll === scroll} tabIndex={prefs.scroll === scroll ? 0 : -1} class={prefs.scroll === scroll ? "on" : ""} key={scroll} onClick={() => onChange({ scroll })}>{label}</button>)}</span></div>
          {/* When the window is too narrow the choices are off but the saved one keeps its mark, and the row says why. */}
          <div class="pop-row"><span>Side by side</span>
            <span class={spreadsAllowed ? "segs" : "segs off"} role="radiogroup" aria-label="Side by side">{SPREADS.map(({ spread, label }) => <button type="button" role="radio" aria-checked={prefs.spread === spread} tabIndex={prefs.spread === spread ? 0 : -1} class={prefs.spread === spread ? "on" : ""} key={spread} disabled={!spreadsAllowed} onClick={() => onChange({ spread })}>{label}</button>)}</span></div>
          {!spreadsAllowed && <p class="hint">Needs a wider window</p>}
          {/* The popover stays open, so a page can be turned more than once. */}
          <div class="pop-row"><span>Rotate</span>
            <span class="segs"><button type="button" aria-label="Rotate left" title="Rotate left" onClick={() => onRotate(-1)}><Icon name="rotate-left" size={16} /></button><button type="button" aria-label="Rotate right" title="Rotate right" aria-keyshortcuts={ariaKeys("rotateRight")} onClick={() => onRotate(1)}><Icon name="rotate-right" size={16} /></button></span></div>
        </div>
      ) : (
        <div class="pop-sec col">
          <div class="pop-row"><span>Text size</span>
            <span class="stepper"><button type="button" aria-label="Smaller text" disabled={prefs.fontPx <= FONT_MIN} onClick={() => onChange((p) => ({ fontPx: p.fontPx - FONT_STEP }))}>A−</button><output aria-live="polite">{prefs.fontPx}</output><button type="button" aria-label="Larger text" disabled={prefs.fontPx >= FONT_MAX} onClick={() => onChange((p) => ({ fontPx: p.fontPx + FONT_STEP }))}>A+</button></span></div>
          <div class="pop-row"><span>Line spacing</span>
            <span class="segs" role="radiogroup" aria-label="Line spacing">{LINE_STEPS.map((s, i) => <button type="button" role="radio" aria-checked={i === lineIndex} tabIndex={i === Math.max(0, lineIndex) ? 0 : -1} class={i === lineIndex ? "on" : ""} key={s} onClick={() => onChange({ lineHeight: s })}>{["Tight", "Normal", "Wide"][i]}</button>)}</span></div>
        </div>
      )}
      <details class="more-opts" open={moreAtOpen || undefined}>
        <summary>More options</summary>
        <div class="pop-sec col">
          <label class="pop-row"><span>Extra contrast</span><Toggle on={prefs.hdr} onChange={(v) => onChange({ hdr: v })} label="Extra contrast" /></label>
          {view === "page" && (
            // biome-ignore lint/a11y/noLabelWithoutControl: the control is the kit's Toggle, a button inside the label.
            <label class="pop-row"><span class="pop-two">Hand tool<span class="hint">Drag to move the page</span></span><Toggle on={prefs.tool === "hand"} onChange={(on) => onChange({ tool: on ? "hand" : "select" })} label="Hand tool" /></label>
          )}
          <div class="pop-row"><span>Show as</span>
            <span class="segs" role="radiogroup" aria-label="Show as">{(["auto", "page", "reflow"] as const).map((v) => <button type="button" role="radio" aria-checked={prefs.view === v} tabIndex={prefs.view === v ? 0 : -1} class={prefs.view === v ? "on" : ""} key={v} onClick={() => onChange({ view: v })}>{{ auto: "Auto", page: "Pages", reflow: "Reading view" }[v]}</button>)}</span></div>
        </div>
      </details>
    </Glass>
  );
}

/** A list of row buttons as one Tab stop: the row last on, else `current`, else the first; the arrows, Home and End walk it
 *  (and stop there, or Home would also turn to the first page). `props` go on the list. */
function useRows(count: number, current: number) {
  const [at, setAt] = useState<number | null>(null);
  const stop = at !== null && at < count ? at : current >= 0 && current < count ? current : 0;
  const rows = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>(":scope > li > button")];
  return {
    tabIndex: (i: number): 0 | -1 => (i === stop ? 0 : -1),
    props: {
      onFocusIn: (e: { currentTarget: HTMLElement; target: EventTarget | null }) => { const i = rows(e.currentTarget).indexOf(e.target as HTMLElement); if (i >= 0) setAt(i); },
      onKeyDown: (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const all = rows(e.currentTarget), i = all.indexOf(e.target as HTMLElement), to = i < 0 ? null : listStep(e.key, i, all.length);
        if (to === null) return;
        e.preventDefault();
        e.stopPropagation();
        all[to]?.focus();
      },
    },
  };
}

/** A result row: the page it is on, as the reader names it, and the text around the match. */
export interface ResultHit { label: string; snippet: string }

const ANY_WORDS: FindOptions = { matchCase: false, wholeWord: false };

export type SidebarTab = "outline" | "pages" | "results";

/** `H` is whichever search filled the list: the reading model's or the pages'. */
export interface SidebarProps<H extends ResultHit> {
  tab: SidebarTab;
  onTab: (t: SidebarTab) => void;
  outline: OutlineItem[];
  /** Time left in this chapter (Labs): how long each item of the outline takes to read, "" for one that is not a chapter. */
  times?: readonly string[];
  outlineRead?: DocState["outlineRead"];
  textFailed?: boolean;
  chapter: OutlineItem | null;
  hits: H[];
  totalHits: number;
  /** `totalHits` is a lower bound: the search stopped counting there. */
  atLeast?: boolean;
  query: string;
  textReady: boolean;
  progress: string;
  /** While the search is still going, how far it has got: shown under the hits found so far, or alone. */
  searching?: string;
  /** Once an incomplete page search ends, what could be searched. */
  incompleteSearch?: string;
  onPage: (n: number) => void;
  onHit: (h: H) => void;
  /** The match Find is at, by its place in `hits`: its row is marked and kept in sight. */
  currentHit?: number;
  /** What a match had to keep to, so the words marked in a row are the ones found. */
  findOpts?: FindOptions;
  /** Why this PDF has nothing to search, in place of "No matches": a scan has no words of its own. */
  noWords?: string;
  onClose: () => void;
  /** Opens the find bar: the Results tab's empty line offers it as a button. */
  onFind?: () => void;
  /** The person's own bookmarks, over the Contents. */
  bookmarks?: ComponentChildren;
  /** The Pages tab's panel. The tab is offered only when this is given; without it "pages" shows Contents. */
  pagesPanel?: ComponentChildren;
}

export const SIDEBAR_LABEL = "Contents and search results";

export function Sidebar<H extends ResultHit>(p: SidebarProps<H>) {
  const hasPages = p.pagesPanel !== undefined && p.pagesPanel !== null;
  const tab: SidebarTab = p.tab === "pages" && !hasPages ? "outline" : p.tab;
  // Another tab settles in the panel's place when the person picks it, not when a search they are typing opens Results.
  const panel = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null), shownTab = useRef(tab);
  useSidePanel(panel);
  useLayoutEffect(() => {
    if (shownTab.current === tab) return;
    shownTab.current = tab;
    if (body.current && personActed()) settle(body.current, SETTLE_SM);
  }, [tab]);
  // Contents opens at the chapter that is on the page, and follows it: chapter 26 of a long book is far below the first.
  const here = useRef<HTMLButtonElement>(null), placed = useRef(false), chapter = p.chapter;
  useLayoutEffect(() => {
    const box = body.current, row = here.current;
    if (tab !== "outline") { placed.current = false; return; }
    if (!box || !row) return;
    const at = row.getBoundingClientRect(), view = box.getBoundingClientRect(), above = at.top - view.top, below = at.bottom - view.bottom;
    if (above < 0 || below > 0) box.scrollTop += placed.current ? (above < 0 ? above - 6 : below + 6) : above - (box.clientHeight - at.height) / 2;
    placed.current = true;
  }, [tab, chapter]);
  // Opened with Enter on its button, the keyboard goes to the chapter that is on the page. Escape takes it back (App.tsx).
  useLayoutEffect(() => {
    const from = body.current?.ownerDocument.activeElement;
    if (tab === "outline" && from?.getAttribute("aria-label") === SIDEBAR_LABEL && from.matches(":focus-visible"))
      body.current?.querySelector<HTMLElement>('.outline button[tabindex="0"]')?.focus({ preventScroll: true });
  }, []);
  const contentsMessage = !p.textReady ? p.progress
    : p.outlineRead === "pending" ? "Checking PDF bookmarks…"
    : p.outlineRead === "unavailable" ? "Couldn’t read this PDF’s bookmarks."
    : p.textFailed ? "No usable PDF bookmarks. Reader couldn’t check the text for headings."
    : "This PDF has no contents list.";
  const outlineRows = useRows(p.outline.length, p.chapter ? p.outline.indexOf(p.chapter) : -1);
  const hitRows = useRows(p.hits.length, p.currentHit ?? -1);
  const onTabKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    if (!(e.currentTarget instanceof HTMLElement) || !(e.target instanceof HTMLButtonElement)) return;
    const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const at = tabs.indexOf(e.target);
    if (at < 0) return;
    const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1
      : (at + tabs.length + (e.key === "ArrowRight" ? 1 : -1)) % tabs.length;
    e.preventDefault();
    e.stopPropagation();
    tabs[to]?.focus();
    tabs[to]?.click();
  };
  return (
    <aside ref={panel} class="side" aria-label="Document navigation" data-mini-region="sidebar" data-mini-region-label="Contents sidebar" onKeyDown={(e) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) p.onClose();
    }}>
      <div class="side-head" data-mini-region="sidebar/header" data-mini-region-label="Sidebar header">
        <div role="tablist" aria-label="Sidebar" onKeyDown={onTabKey}>
          <button type="button" role="tab" aria-selected={tab === "outline"} tabIndex={tab === "outline" ? 0 : -1} class={tab === "outline" ? "on" : ""} onClick={() => p.onTab("outline")}>Contents</button>
          {hasPages && <button type="button" role="tab" aria-selected={tab === "pages"} tabIndex={tab === "pages" ? 0 : -1} class={tab === "pages" ? "on" : ""} onClick={() => p.onTab("pages")}>Pages</button>}
          {/* Results is offered once there is a query, or while it is the open tab; its count only above nothing. */}
          {(p.query || tab === "results") && <button type="button" role="tab" aria-selected={tab === "results"} tabIndex={tab === "results" ? 0 : -1} class={tab === "results" ? "on" : ""} onClick={() => p.onTab("results")}>Results{p.query && p.textReady && !p.incompleteSearch && p.totalHits > 0 ? ` (${p.totalHits}${p.atLeast ? "+" : ""})` : ""}</button>}
        </div>
        <button type="button" class="tool plain" aria-label="Close sidebar" title="Close sidebar" onClick={p.onClose}><Icon name="x" size={14} /></button>
      </div>
      <div class="side-body" ref={body} role="tabpanel" data-mini-region="sidebar/body" data-mini-region-label="Sidebar content">
        {tab === "outline" && p.bookmarks}
        {tab === "pages" ? p.pagesPanel : tab === "outline" ? (
          p.outline.length ? (
            <ul class="outline" {...outlineRows.props}>
              {p.outline.map((o, i) => (
                <li key={i} style={{ paddingLeft: `${(o.level - 1) * 12}px` }}>
                  <button type="button" ref={p.chapter === o ? here : undefined} tabIndex={outlineRows.tabIndex(i)} class={p.chapter === o ? "cur" : ""} aria-current={p.chapter === o ? "location" : undefined} onClick={() => p.onPage(o.page)}><span class="t" dir="auto">{o.title}</span>{p.times?.[i] && <span class="n chapter-time" title="Reading time">{p.times[i]}</span>}<span class="n">{o.page}</span></button>
                </li>
              ))}
            </ul>
          ) : <EmptyPanel size="compact" icon={null} title={contentsMessage} />
        ) : !p.query ? <EmptyPanel size="compact" icon={null} title={`Search the PDF with Find in PDF (${shownKeys("find")[0]}).`} action={p.onFind && { label: "Find in PDF", onClick: p.onFind }} />
          : !p.textReady ? <EmptyPanel size="compact" icon={null} title={p.progress} />
          : p.hits.length ? (
            <ul class="results" {...hitRows.props}>
              <ResultRows hits={p.hits} query={p.query} opts={p.findOpts ?? ANY_WORDS} current={p.currentHit ?? -1} tabIndex={hitRows.tabIndex} onHit={p.onHit} />
              {p.searching ? <li class="more">{p.searching}</li>
                : p.atLeast ? <li class="more">Showing the first {p.hits.length}.</li>
                : p.totalHits > p.hits.length && <li class="more">Showing the first {p.hits.length} of {p.totalHits}.</li>}
              {p.incompleteSearch && <li class="more">{p.incompleteSearch}</li>}
            </ul>
          ) : <EmptyPanel size="compact" icon={null} title={p.noWords || p.searching || p.incompleteSearch || `No matches for “${p.query}”.`} />}
      </div>
    </aside>
  );
}
