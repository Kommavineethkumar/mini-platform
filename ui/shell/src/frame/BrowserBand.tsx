// The Browser's bar in the top band (docs/design/browser-chrome-in-topbar.md): back / forward / reload and a domain pill left of the
// island, the page items, the tab chip and one "more" menu right of it. Everything is drawn from the app's validated state
// (state/toolbar.ts); every press goes back to the app as a `toolbar.*` command. The pill opens a floating address field with
// suggestions; the shell holds a backdrop occlusion while it is open, with a transparent click shield over the page (not the band), so the
// page stays live under the dropdown. The band also draws the page loading line on its bottom edge and keeps Reload / Stop as one button.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { ComponentChildren, RefObject } from "preact";
import { Button, Checkbox, Chip, Dialog, Icon, IconButton, Kbd, ListRow, MenuGroup, MenuItem, MenuSep, Popover, Portal, Segmented, bump, formatShortcut, listStep, useListMotion, useMenuGroups, useTooltip } from "@mini/kit";
import { PILL_ICON_ONLY, TAB_SEARCH_PREFIX, fitBand, parseSuggestions, type Fit, type Placement, type ToolbarItem, type ToolbarMenuEntry, type ToolbarSuggestion } from "@mini/types/toolbar";
import { addressPalette, setAddressPalette, addressRequest, bandView, classicSinglePane, horizontalTabApps, placedFor, hasToolbarItemChoices, moveToolbarItem, multipane, pasteIntoBar, placeToolbarItem, resetToolbarItems, setMultipane, toolbarAppName, toolbarCall, type BandView } from "../state/toolbar";
import { entries } from "../state/sidebar";
import { BROWSER_APP_ID } from "../state/startPage";
import { occlude } from "../state/occlusion";
import { onNativeFocus, onNativePagePress } from "../state/menusCore";
import { frameById } from "./bridge";
import { focusItsFrame } from "./focusReturn";
import { PaneMenu } from "./ViewActions";
import type { ViewItem } from "../state/layout";
import { sidebarCommand } from "./sidebar/commands";
import { sidebarGlidingIn, sidebarGlidingOut, sidebarSliding } from "./sidebarSlide";
import { MENU_BUDGET, MORE_LABEL, folds, useMoreFold, useMoreRoom } from "./menuFold";
import "./browserBand.css";
import { focusFrontView } from "./focusReturn";
import { bandPressed } from "./pageBack";

// ---------------------------------------------------------------- room

/** Pixels free beside the island for the band's Browser controls, measured from the real band (the island grows and shrinks). */
export function useBandRooms(header: RefObject<HTMLElement>, on: boolean): { left: number; right: number } {
  const [room, setRoom] = useState({ left: 420, right: 260 });
  useLayoutEffect(() => {
    const h = header.current;
    if (!on || !h) return;
    const measure = () => {
      if (sidebarSliding.peek() || sidebarGlidingOut.peek() || sidebarGlidingIn.peek() || h.parentElement?.classList.contains("sb-anim")) return;
      const hr = h.getBoundingClientRect();
      if (!hr.width) return; // not laid out (hidden, or no layout engine): keep what we had
      const isl = h.querySelector<HTMLElement>(".tb-center > *");
      const islW = isl ? isl.getBoundingClientRect().width : 160;
      // The address field can shrink with the band even while fit changes are suspended.
      h.style.setProperty("--island-half", `${islW / 2}px`);
      const left = h.querySelector<HTMLElement>(".bb-left");
      const right = h.querySelector<HTMLElement>(".tb-right");
      const mine = h.querySelector<HTMLElement>(".bb-right");
      // 55 px each side of the island (the right side also keeps 10 px below): at least 120 px of the band stay free to drag the window by
      // (docs/design/browser-chrome-in-topbar.md, "Window stays draggable"), whatever else the top bar carries.
      const half = hr.width / 2 - islW / 2 - 55;
      const leftOff = left ? left.getBoundingClientRect().left - hr.left : 120;
      const rightOther = right ? right.getBoundingClientRect().width - (mine ? mine.getBoundingClientRect().width : 0) : 220;
      // Windows: the window buttons end the band (WindowCaption.tsx), one band gap after the group.
      const caption = h.querySelector<HTMLElement>(".win-room");
      const buttons = caption ? caption.getBoundingClientRect().width + 6 : 0;
      const next = { left: Math.floor(half - leftOff), right: Math.floor(half - rightOther - 10 - buttons) };
      setRoom((p) => (Math.abs(p.left - next.left) < 2 && Math.abs(p.right - next.right) < 2 ? p : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    const watch = () => {
      ro.disconnect();
      ro.observe(h);
      const isl = h.querySelector<HTMLElement>(".tb-center > *");
      if (isl) ro.observe(isl);
      const right = h.querySelector<HTMLElement>(".tb-right");
      if (right) ro.observe(right);
    };
    watch();
    window.addEventListener("mini:sidebar-settled", measure);
    let moRaf = 0;
    const mo = typeof MutationObserver !== "undefined" ? new MutationObserver(() => {
      if (moRaf) return;
      moRaf = requestAnimationFrame(() => { moRaf = 0; watch(); measure(); });
    }) : null;
    const center = h.querySelector(".tb-center");
    if (mo && center) mo.observe(center, { childList: true, subtree: true });
    return () => { h.style.removeProperty("--island-half"); window.removeEventListener("mini:sidebar-settled", measure); ro.disconnect(); mo?.disconnect(); if (moRaf) cancelAnimationFrame(moRaf); };
  }, [on]);
  return room;
}

/** The fit for this band: which controls show, from the measured room and the person's placement of the items. */
export function useBandFit(view: BandView | null, room: { left: number; right: number }, itemsTier?: BandView["tier"]): Fit | null {
  const held = useHeldChanges(view);
  const placed = view ? placedFor(view) : null;
  if (!view || !placed) return null;
  // The change chip sits beside the pill, so the pill gives it room, and keeps giving it through a load (the pill must not resize).
  const left = room.left - (held ? CHANGES_W : 0);
  const input = { tier: view.tier, leftRoom: left, rightRoom: room.right, band: placed.band, tabChip: view.tabChip };
  const fit = fitBand(input);
  // `itemsTier`: the page items fit as at that tier (a frame whose field has the room keeps them at a narrow width); the rest stays.
  if (!itemsTier || itemsTier === view.tier) return fit;
  const { shown, overflow } = fitBand({ ...input, tier: itemsTier });
  return { ...fit, shown, overflow };
}

// ---------------------------------------------------------------- Look again's change chip

/** Room the change chip takes beside the pill (icon, a count of up to four digits, padding, gap). */
export const CHANGES_W = 58;

/** What changed since the person last looked, when the band should show it: a web page, not loading, that the app says has changes. */
export const changesOf = (s: BandView["state"]) => (s.web && !s.loading ? s.changes : undefined);

type HeldChanges = { key: string; changes: NonNullable<BandView["state"]["changes"]> };

/**
 * The chip the band keeps room for: the one showing, or, through a load on the same tab, the one that showed as the load began.
 * A reload must not move the band, so the chip stays in place unseen (`.bb-changes.held`) until the page says what it has now.
 */
export function holdChanges(prev: HeldChanges | null, view: BandView): HeldChanges | null {
  const s = view.state;
  const key = `${view.itemId}\n${s.tabId ?? ""}`;
  const now = changesOf(s);
  if (now) return { key, changes: now };
  return prev && prev.key === key && s.web && s.loading ? prev : null;
}

function useHeldChanges(view: BandView | null) {
  const held = useRef<HeldChanges | null>(null);
  held.current = view ? holdChanges(held.current, view) : null;
  return held.current?.changes;
}

/**
 * The Browser's "changed since you looked" chip, drawn by the pill because the bar it sits in stepped aside for the band. The count
 * shows; the app's whole sentence ("Changed since Tue: 2 paragraphs added, 1 removed") is its name and tooltip. A press sends the
 * app's own id: the app opens (or closes) its diff panel, as its own chip does.
 */
function ChangesChip({ view }: { view: BandView }) {
  const c = useHeldChanges(view);
  if (!c) return null;
  return (
    <span class={`bb-it bb-changes${changesOf(view.state) ? "" : " held"}`}>
      <button type="button" class={`ib bb-btn chip${c.open ? " on" : ""}`} aria-label={c.label} title={c.label} aria-expanded={c.open ? "true" : "false"} data-testid="band-changes"
        onClick={(e) => press(view, c.id, e.currentTarget as Element)}>
        <Icon name="eye" size={12} />
        <span class="num">{c.count}</span>
      </button>
    </span>
  );
}

// ---------------------------------------------------------------- presses

/** Where an element sits in the app's own frame, so the app can hang its popup from it. */
function anchorFor(el: Element | null | undefined, itemId: string) {
  if (!el) return undefined;
  const r = el.getBoundingClientRect();
  const win = frameById(itemId)?.win;
  const fr = win ? [...document.querySelectorAll("iframe")].find((f) => f.contentWindow === win)?.getBoundingClientRect() : undefined;
  const ox = fr?.left ?? 0, oy = fr?.top ?? 0;
  return { left: r.left - ox, top: r.top - oy, right: r.right - ox, bottom: r.bottom - oy };
}
/** Presses that put a field in the Browser's own frame to write in: the keyboard goes along, or the first words would be lost here. */
const WRITES_NEXT: ReadonlySet<string> = new Set(["videoNotes", "menu:videoNotes"]);
const press = (view: BandView, id: string, el?: Element | null) => {
  void toolbarCall(view.itemId, "toolbar.item", { id, anchor: anchorFor(el, view.itemId), byKey: bandPressed(el) });
  if (WRITES_NEXT.has(id)) focusFrontView();
};

// ---------------------------------------------------------------- the left: navigation and the address pill

/** The not-secure warning's name, read aloud and shown on hover alike, so hovering never drops the warning. */
const LOCK_NAME = "Connection is not secure. Site information";

function secIcon(s: BandView["state"]): string {
  if (s.private) return "eyeoff";
  return s.security === "secure" ? "lock" : s.security === "insecure" ? "warn" : !s.url || s.url === "mini://newtab" ? "search" : "globe";
}

/** How the address pill is drawn: "filled" (the band's own rounded box) or "bare" (no box: a host such as a theme frame draws the line under it). */
export type BandVariant = "filled" | "bare";

/**
 * Which part of the left group BandLeft draws: "all" (default: navigation and the address in one box), or only "nav" (back, forward,
 * reload) or only "address" (the pill and its panel), so a host can place the two in different spots, both driven by the same view.
 */
export type BandPart = "all" | "nav" | "address";

/** A fit plus `reload`: false when the strip has no room for the reload button (a phone-width pane), so More lists it with Forward. */
export type BandFit = Fit & { reload?: boolean };

/** Which of the navigation buttons a fit takes out of the strip: they appear as items in More, exactly then. */
export function navInMenu(fit: BandFit | null): ("forward" | "reload")[] {
  return [...(fit && !fit.forward ? ["forward" as const] : []), ...(fit && fit.reload === false ? ["reload" as const] : [])];
}

/** The page title joins the host in the address field only when the field is at least this wide. */
const TITLE_MIN_W = 220;

type BandLeftProps = { view: BandView; fit: BandFit | null; hidden: boolean; variant?: BandVariant; part?: BandPart; snug?: boolean };
export function BandLeft({ view, fit, hidden, variant = "filled", part = "all", snug: snugProp = false }: BandLeftProps) {
  const s = view.state;
  const viewTabKey = `${view.itemId}\u0000${s.tabId ?? ""}`;
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === viewTabKey;
  useLayoutEffect(() => {
    if (openFor !== null && !open) setOpenFor(null);
  }, [openFor, open]);
  const setOpen = (on: boolean) => setOpenFor(on ? viewTabKey : null);
  const [selectRequest, setSelectRequest] = useState(0);
  // Right-click on the pill: Paste and go, and Copy link. It belongs to the tab it was opened on.
  const [menu, setMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const seen = useRef(addressRequest.peek());
  const req = addressRequest.value;
  useEffect(() => {
    // The navigation alone has no address panel to open (and would keep `open` set); the address instance answers the request.
    if (part === "nav" || req === seen.current) return;
    seen.current = req;
    if (req.itemId === null || req.itemId === view.itemId) { setOpenFor(viewTabKey); setSelectRequest(req.n); }
  }, [req]);
  const forward = fit?.forward ?? true;
  const pillW = fit?.pill ?? 260;
  const iconOnly = pillW <= PILL_ICON_ONLY + 6;
  // The top band asks for a snug address (`snug`, part "all"): only as wide as what it shows, `pillW` the most it may take, and what is
  // left of the strip is bare and drags the window. A frame's field (any part, no `snug`) keeps a fixed width and its frame's own CSS.
  const snug = part === "all" && snugProp;
  const pillStyle = iconOnly ? undefined : snug ? { maxWidth: pillW, "--bb-pill-max": `${pillW}px` } : { width: pillW };
  const blank = !s.url || s.url === "mini://newtab";
  const label = blank ? "Search or type an address" : s.text || s.url;
  // The lock is a warning, not a badge: it appears only when the connection is not secure, private tab or not. A private tab keeps its
  // eye-off mark beside it; an icon-only pill has room for one glyph, and the warning wins (the pill still says "not secure" to a reader).
  const showLock = !blank && s.security === "insecure";
  const showIndicator = showLock ? s.private && !iconOnly : blank || s.private || iconOnly;
  const title = !iconOnly && !blank && pillW >= TITLE_MIN_W ? s.title : undefined;
  // The pill keeps one mark, the first that applies: not secure (the lock) or private, then an agent at the wheel. The others are said
  // in the pill's tooltip, and so is an engine other than the person's default (the app only names one then): it never takes room here.
  const mark = iconOnly || showLock ? null : s.private ? "private" : s.agent ? "agent" : null;
  const unsaid = [s.private && mark !== "private" && "Private", s.agent && mark !== "agent" && "Agent", s.engine && `Opened in ${s.engine}`].filter(Boolean);
  const indicator = <Icon name={secIcon(s)} size={14} />;
  return (
    <>
      <div class={part === "all" ? "bb-left nodrag" : `bb-left bb-${part} nodrag`} role="group" aria-label={part === "address" ? "Address" : "Navigation"} aria-hidden={hidden ? "true" : undefined} {...({ inert: hidden } as object)}>
        {part !== "address" && (
          <>
            <IconButton icon="left" size={18} label="Back" onClick={() => press(view, "back")} disabled={!s.web || !s.canBack} />
            {/* Forward only when there is somewhere to go: a greyed-out button says nothing. */}
            {forward && s.web && s.canForward && <IconButton icon="right" size={18} label="Forward" onClick={() => press(view, "forward")} />}
            {fit?.reload !== false && <ReloadButton key={viewTabKey} view={view} />}
          </>
        )}
        {part !== "nav" && <div ref={pillRef} class={`bb-pill${s.private ? " private" : ""}${s.agent ? " agent" : ""}${open ? " open" : ""}${variant === "bare" ? " bare" : ""}${snug ? ` snug${blank && !iconOnly ? " blank" : ""}` : ""}`} style={pillStyle} data-testid="band-pill" aria-busy={s.loading}>
          {showLock && (
            <button type="button" class="bb-lock sec-insecure" aria-label={LOCK_NAME} title={LOCK_NAME} onClick={(e) => press(view, "site", e.currentTarget as Element)}>
              <Icon name="warn" size={14} />
            </button>
          )}
          <button type="button" class="bb-text" aria-label={`Address: ${label}${showLock ? ", not secure" : ""}${s.title && !blank ? `, ${s.title}` : ""}. Search or type an address`} aria-expanded={open} title={[s.url, ...unsaid].filter(Boolean).join(" · ") || undefined} onClick={() => setOpen(true)}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ ...menuAt(e), key: viewTabKey }); }}
            onKeyDown={(e) => { if (isMenuKey(e)) { e.preventDefault(); setMenu({ ...menuUnder(e), key: viewTabKey }); } }}>
            {showIndicator && <span class="bb-ic" aria-hidden="true">{indicator}</span>}
            {!iconOnly && <span class={`bb-t${blank ? " ph" : ""}`}>{label}</span>}
            {title && <><span class="bb-rule" aria-hidden="true" /><span class="bb-title">{title}</span></>}
            {mark === "private" && <Chip size="sm" tone="private" class="bb-tag">Private</Chip>}
            {mark === "agent" && <Chip size="sm" tone="agent" icon="agent" class="bb-tag">Agent</Chip>}
          </button>
        </div>}
        {part !== "nav" && <ChangesChip view={view} />}
      </div>
      {/* Keyed on the tab and on `web`: another tab starts a fresh line, and a page that turns into a built-in one mid-load drops its line at once. */}
      {part !== "nav" && <LoadLine key={`${viewTabKey}:${s.web ? "web" : "built-in"}`} on={s.loading && s.web} />}
      {open && part !== "nav" && <AddressPanel view={view} pill={pillRef} openWidth={snug ? pillW : 0} selectRequest={selectRequest} onClose={(focusPage) => { setOpen(false); if (focusPage) void toolbarCall(view.itemId, "toolbar.item", { id: "focusPage" }); }} />}
      {menu?.key === viewTabKey && !open && <AddressMenu view={view} at={menu} copy={s.web && !blank} onClose={() => setMenu(null)} />}
    </>
  );
}

type LoadPhase = "start" | "go" | "done";

/** How long a finished line stays mounted: the fade is `--dur-slow` (240 ms), so this leaves it room before the line is taken out. */
const LOAD_FADE_MS = 400;

/**
 * The page loading line, drawn from the band's `loading` flag on the bottom edge of the strip. Its box is always there and always
 * out of flow (`.bb-load`, absolute), so a load starting or ending adds nothing to the band's layout; only the line inside it comes
 * and goes. The state carries no percent, so it is indeterminate: it eases forward from a short start toward ~88% and holds, then
 * runs to the end and fades. Each load gets its own line (a new key), so one that starts while the last is still fading starts clean.
 */
function LoadLine({ on }: { on: boolean }) {
  const [run, setRun] = useState<{ id: number; phase: LoadPhase } | null>(null);
  const seq = useRef(0);
  const line = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (on) setRun({ id: ++seq.current, phase: "start" });
    else setRun((r) => (r && r.phase !== "done" ? { ...r, phase: "done" } : r));
  }, [on]);
  const id = run?.id, phase = run?.phase;
  useLayoutEffect(() => {
    if (phase !== "start") return;
    line.current?.getBoundingClientRect(); // settle the short start, so the move forward is a transition from it
    setRun((r) => (r && r.id === id && r.phase === "start" ? { ...r, phase: "go" } : r));
  }, [id, phase]);
  useEffect(() => {
    if (phase !== "done") return;
    const t = setTimeout(() => setRun((r) => (r && r.id === id ? null : r)), LOAD_FADE_MS);
    return () => clearTimeout(t);
  }, [id, phase]);
  const active = run !== null && run.phase !== "done";
  return (
    <div class="bb-load" data-testid="band-loadline" {...(active ? { role: "progressbar", "aria-label": "Page loading" } : { "aria-hidden": "true" })}>
      {run && <span key={run.id} ref={line} class="bb-load-line" data-phase={run.phase} />}
    </div>
  );
}

/** A load must run this long before Stop replaces Reload, so a quick load never flashes the Stop glyph. */
export const STOP_DELAY_MS = 150;

/**
 * Reload, Stop while loading, or what the app says Reload is here (`state.reload`, the Browser's Look again): its name, a dot on the
 * icon, and a press that sends the app's own id, exactly as the app's own button would. Option-click only reloads.
 * One button in one box through every state: only its two glyphs (cross-faded in CSS), its name and its press change, so nothing beside
 * it moves and keyboard focus stays on it when a load starts or ends. A button straight in the group (not wrapped), so each frame's
 * `.bb-left > button` rules still apply.
 */
function ReloadButton({ view }: { view: BandView }) {
  const s = view.state;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!s.loading) { setHeld(false); return; }
    const t = setTimeout(() => setHeld(true), STOP_DELAY_MS);
    return () => clearTimeout(t);
  }, [s.loading]);
  const stopping = s.loading && held;
  const r = !stopping && s.web ? s.reload : undefined;
  const label = stopping ? "Stop loading" : r ? r.label : "Reload";
  // The app's own button names itself with a title only, so the kit's tooltip stays off for it (and for a disabled button, which keeps its title).
  const { anchor, tip } = useTooltip({ label, disabled: !s.web || !!r });
  delete anchor["aria-describedby"];
  const tipProps = r ? { ...anchor, title: r.title ?? r.label } : anchor;
  return (
    <>
      <button type="button" class={`ib mini-ib bb-reload${stopping ? " stopping" : ""}`} aria-label={label} {...tipProps} disabled={!s.web}
        data-testid={r ? "band-reload-as" : undefined}
        onClick={(e) => press(view, stopping ? "stop" : r ? (e.altKey ? "reload" : r.id) : "reload")}>
        <span class="bb-rg go" aria-hidden="true"><Icon name="refresh" size={18} /></span>
        <span class="bb-rg stop" aria-hidden="true"><Icon name="x" size={18} /></span>
        {r?.dot && <span class="bb-dot reload" aria-hidden="true" />}
      </button>
      {tip}
    </>
  );
}

const ROW_ICON: Record<string, string> = { search: "search", history: "history", bookmark: "bookmark", tab: "layers", url: "globe", ask: "agent", job: "clock", site: "search", team: "users" };

/** One key hint in the suggestions' footer: the keys as this computer writes them (⌘↵ on a Mac, Ctrl+Enter elsewhere), then what they do. */
const KeyHint = ({ keys, children }: { keys: readonly string[]; children: ComponentChildren }) => (
  <span>{keys.map((k) => <Kbd key={k}>{formatShortcut(k)}</Kbd>)} {children}</span>
);

/** What the footer says Enter does with the row it would take: ask Mini on the Browser's "Ask Mini" row (BRW-02), open at the change, or go. */
export const enterWord = (r: ToolbarSuggestion | undefined) => r?.scope ? `search ${r.scope.name}` : r?.kind === "ask" ? "ask Mini" : r?.kind === "job" ? "start it" : r?.note ? "open at the change" : "go";

/** The panes stage: the area a page lives in, the shield's reach. */
const stageOf = (shell: Element | null) => shell?.querySelector<HTMLElement>(".panes") ?? shell?.querySelector<HTMLElement>(".main") ?? null;

type ShieldBox = { top: number; left: number; width: number; height: number };

/**
 * Where the address click shield sits: the whole panes stage on the page side of the band, so a click on the page (or a wheel over
 * it) closes the dropdown while every band control stays one click away. Never the band itself. A band in the upper half of the stage
 * shields from its bottom edge down; one docked in the lower half (the sheet frame's bottom bar) shields from the stage top down to
 * the band's top edge. `band` is the box that holds the address (the top band, or a pane's field); with none the top band stands in.
 */
function shieldGeometry(band: Element | null, shell: Element | null): ShieldBox {
  const stage = stageOf(shell)?.getBoundingClientRect();
  const box = (band ?? shell?.querySelector(".topband"))?.getBoundingClientRect();
  const left = stage?.left ?? 0;
  const stageTop = stage?.top ?? 0;
  const stageBottom = stage?.bottom ?? innerHeight;
  const dockedAt = box && stage && box.top + box.height / 2 > stageTop + (stageBottom - stageTop) / 2 ? box.top : undefined;
  const top = dockedAt !== undefined ? stageTop : Math.max(stageTop, box?.bottom ?? 0);
  const bottom = dockedAt !== undefined ? Math.min(stageBottom, dockedAt) : stageBottom;
  return { top, left, width: Math.max(0, (stage?.right ?? innerWidth) - left), height: Math.max(0, bottom - top) };
}

/** Center the palette over the active pane, or anchor the inline editor to its pill. */
function addressGeometry(pill: HTMLElement | null, pane?: HTMLElement | null, openWidth = 0) {
  if (pane) {
    const { left, width, top, height } = pane.getBoundingClientRect();
    if (width < 352) return;
    const size = Math.min(640, width - 32, innerWidth - 32);
    return { pane: { left, width, top, height }, field: { left: Math.max(16 + size / 2, Math.min(left + width / 2, innerWidth - 16 - size / 2)), width: size } };
  }
  if (!pill) return;
  const r = pill.getBoundingClientRect();
  const width = Math.min(innerWidth - 24, Math.max(320, r.width, openWidth));
  return { field: { top: Math.max(4, r.top + (r.height - 36) / 2), left: Math.max(12, Math.min(r.left, innerWidth - width - 12)), width } };
}

/** Where a context menu opens: at the pointer, or at the element's bottom-left when it came from the keyboard (the Menu key, Shift+F10). */
function menuAt(e: MouseEvent): { x: number; y: number } {
  return e.clientX !== 0 || e.clientY !== 0 ? { x: e.clientX, y: e.clientY } : menuUnder(e);
}
function menuUnder(e: Event): { x: number; y: number } {
  const r = (e.currentTarget as Element).getBoundingClientRect();
  return { x: r.left, y: r.bottom };
}
/** A Mac sends no contextmenu for Shift+F10 and has no Menu key, so the address menu was out of reach there: the keys are read here. */
const isMenuKey = (e: KeyboardEvent) => (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) && !e.altKey && !e.ctrlKey && !e.metaKey;

/** The address bar's small menu: Paste and go, and Copy link while the bar shows the page's own address on a web page. */
function AddressMenu({ view, at, copy, onClose, onPick }: { view: BandView; at: { x: number; y: number }; copy: boolean; onClose: () => void; onPick?: () => void }) {
  return (
    <Popover x={at.x} y={at.y} width={200} label="Address bar menu" onClose={onClose}>
      <MenuItem onClick={() => { onPick?.(); onClose(); void pasteIntoBar(view.itemId, view.state.tabId); }}>Paste and go</MenuItem>
      {copy && <MenuItem onClick={() => { onPick?.(); onClose(); press(view, "menu:copyLink"); }}>Copy link</MenuItem>}
    </Popover>
  );
}

function AddressPanel({ view, pill, openWidth, selectRequest, onClose }: { view: BandView; pill: RefObject<HTMLElement>; openWidth: number; selectRequest: number; onClose: (focusPage: boolean) => void }) {
  const s = view.state;
  const blank = !s.url || s.url === "mini://newtab";
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(blank ? "" : s.url);
  const [edited, setEdited] = useState(false);
  const [rows, setRows] = useState<ToolbarSuggestion[]>([]);
  const [sel, renderSelection] = useState(0);
  const selection = useRef(0);
  const setSel = (index: number) => { selection.current = index; renderSelection(index); };
  const currentText = useRef(text);
  const composing = useRef(false);
  const [composingText, setComposingText] = useState(false);
  const suggestedFor = useRef<string>();
  const pendingTabEnter = useRef(false);
  /** Tab was pressed before the rows for the text came back: they decide what it does. */
  const pendingTab = useRef(false);
  // The one site being searched (a row's `scope`), and what was typed before it was chosen. The ref is what the next key reads.
  const [scope, paintScope] = useState<{ id: string; name: string; before: string }>();
  const scopeNow = useRef<{ id: string; name: string; before: string }>();
  const startedNarrow = useRef(classicSinglePane.peek() !== null);
  const closed = useRef(false);
  // The field's own menu (right-click): while it is up it holds focus, which is not the person leaving.
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuUp = useRef(false);
  menuUp.current = menu !== null;
  const moved = useRef(false);
  const seq = useRef(0);
  const centered = addressPalette.value;
  const [geo, setGeo] = useState<ReturnType<typeof addressGeometry>>();
  const [shield, setShield] = useState<ShieldBox>();
  useLayoutEffect(() => {
    const anchor = centered ? document.getElementById(`pane-${view.itemId}`) : pill.current;
    const shell = pill.current?.closest(".shell") ?? anchor?.closest(".shell") ?? null;
    // The band is found from the pill (the address field's own box), not from the anchor: a centered palette anchors to the pane, which is no band.
    const bandOf = () => (pill.current ?? anchor)?.closest(".topband, .frame-field") ?? null;
    const update = () => {
      setGeo(centered ? addressGeometry(null, anchor) : addressGeometry(anchor, null, openWidth));
      const next = shieldGeometry(bandOf(), shell);
      setShield((prev) => prev && prev.top === next.top && prev.left === next.left && prev.width === next.width && prev.height === next.height ? prev : next);
    };
    update();
    if (!anchor) return;
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(anchor);
    const band = bandOf() ?? anchor.closest(".panes");
    if (band) observer?.observe(band);
    const stage = stageOf(shell);
    if (stage) observer?.observe(stage);
    window.addEventListener("resize", update);
    return () => { observer?.disconnect(); window.removeEventListener("resize", update); };
  }, [centered, view.itemId, openWidth]);
  const close = (focusPage: boolean) => {
    if (closed.current) return;
    closed.current = true;
    seq.current++;
    onClose(focusPage);
  };
  const change = (value: string) => {
    if (closed.current) return;
    if (blank && s.tabId && !s.private && !s.agent && !edited && !currentText.current && value) {
      void toolbarCall(view.itemId, "toolbar.item", { id: "addressEdited", tabId: s.tabId });
    }
    pendingTabEnter.current = false;
    pendingTab.current = false;
    currentText.current = value;
    if (value !== text) { seq.current++; suggestedFor.current = undefined; moved.current = false; setRows([]); setSel(0); }
    setText(value);
    setEdited(true);
  };
  /** Search one site from here on, or (undefined) the whole web again. `value` is what the field holds then; the caret goes before or after it. */
  const changeScope = (next: { id: string; name: string; before: string } | undefined, value: string, atStart = false) => {
    if (closed.current) return;
    scopeNow.current = next;
    paintScope(next);
    change(value);
    seq.current++; suggestedFor.current = undefined; moved.current = false; setRows([]); setSel(0);
    const el = input.current;
    if (!el) return;
    el.focus();
    el.value = value;
    const at = atStart ? 0 : value.length;
    el.setSelectionRange(at, at);
  };
  const startScope = (s: NonNullable<ToolbarSuggestion["scope"]>) => changeScope({ id: s.id, name: s.name, before: currentText.current }, s.text ?? "");
  /** The words stay; without any, what was typed before the site comes back. */
  const leaveScope = () => {
    const words = currentText.current;
    changeScope(undefined, words.trim() ? words : scopeNow.current?.before ?? "", !!words.trim());
  };
  /** What Tab does with the rows for this text: start the site it names, or finish the address. False: nothing. */
  const takeTab = (list: readonly ToolbarSuggestion[]): boolean => {
    const picked = list[selection.current] ?? list[0];
    const site = scopeNow.current ? undefined : moved.current ? picked?.scope : list.find((r) => r.scope?.tab)?.scope;
    if (site) startScope(site);
    else if (picked?.complete) change(picked.complete);
    else return false;
    return true;
  };
  useLayoutEffect(() => {
    // A backdrop hold: the `.bb-shield` below catches every click on the page, so the desktop keeps the page live under the dropdown.
    const release = occlude("address-backdrop");
    return () => { closed.current = true; release(); };
  }, []);
  useEffect(() => {
    if (closed.current || composing.current) return;
    input.current?.focus(); input.current?.select();
  }, [selectRequest]);
  useEffect(() => {
    if (composingText) { seq.current++; setRows([]); return; }
    const query = edited ? text : "";
    const n = ++seq.current;
    const t = setTimeout(async () => {
      if (closed.current || composing.current || n !== seq.current) return;
      const out = await toolbarCall(view.itemId, "toolbar.suggest", { text: query, ...(scope ? { scope: scope.id } : {}), ...(s.tabId !== undefined ? { tabId: s.tabId } : {}) });
      if (!closed.current && n === seq.current) {
        suggestedFor.current = text;
        const next = parseSuggestions(out);
        if (pendingTabEnter.current) {
          pendingTabEnter.current = false;
          if (next[0]?.kind === "tab") return commit(next[0], {});
        }
        setRows(next);
        setSel(query.trim() ? 0 : -1);
        moved.current = false;
        if (pendingTab.current) { pendingTab.current = false; takeTab(next); }
      }
    }, query ? 50 : 0);
    return () => clearTimeout(t);
  }, [text, edited, composingText, scope]);
  useLayoutEffect(() => {
    const down = (e: PointerEvent) => { if (!menuUp.current && box.current && !box.current.contains(e.target as Node)) close(false); };
    // A click inside an app frame or a native Browser surface is not a pointer event in the shell document.
    const blur = () => { if (!menuUp.current) close(false); };
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("blur", blur);
    const stopNativeFocus = onNativeFocus(blur);
    const stopPagePress = onNativePagePress(blur);
    return () => {
      stopPagePress();
      stopNativeFocus();
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("blur", blur);
    };
  }, []);

  const canSearchTabs = view.appId === BROWSER_APP_ID && !!s.tabStrip && !s.agent;
  const searchingTabs = canSearchTabs && !scope && edited && TAB_SEARCH_PREFIX.test(text);
  const noMatches = searchingTabs && suggestedFor.current === text && !rows.length;
  const commit = (row: ToolbarSuggestion | null, mods: { alt?: boolean; meta?: boolean; shift?: boolean }) => {
    if (closed.current || composing.current || (row && suggestedFor.current !== currentText.current)) return;
    if (row?.scope && !scopeNow.current) { startScope(row.scope); return; }
    if (noMatches) return;
    // A one-pane switch updates ownership before the old input leaves the DOM.
    if (startedNarrow.current || classicSinglePane.peek()) {
      const current = bandView.peek();
      if (current?.itemId !== view.itemId || current.appId !== view.appId || current.state.tabId !== s.tabId) return;
    }
    const text = currentText.current;
    close(false);
    void toolbarCall(view.itemId, "toolbar.commit", {
      text, row, ...(scopeNow.current ? { scope: scopeNow.current.id } : {}), alt: !!mods.alt, meta: !!mods.meta, ...(mods.shift ? { shift: true } : {}), ...(s.tabId !== undefined ? { tabId: s.tabId } : {}),
    });
  };
  const onKey = (e: KeyboardEvent, fromOtherControl = false) => {
    if (closed.current || composing.current || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    // A repeated New Tab in a blank palette should leave the draft and caret intact. Mod+L still selects all.
    if (blank && !s.private && !s.agent && edited && currentText.current && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "t") {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!fromOtherControl && isMenuKey(e)) { e.preventDefault(); setMenu(menuUnder(e)); return; }
    const active = suggestedFor.current === currentText.current ? rows : [];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!active.length || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault(); moved.current = true;
      const from = selection.current < 0 && e.key === "ArrowUp" ? 0 : selection.current;
      setSel((from + (e.key === "ArrowDown" ? 1 : -1) + active.length) % active.length);
    } else if (e.key === "Backspace" && scopeNow.current && !fromOtherControl && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && input.current?.selectionStart === 0 && input.current.selectionEnd === 0) {
      e.preventDefault();
      if (!e.repeat) leaveScope();
    } else if (e.key === "Tab" && !fromOtherControl && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      if (active.length) { if (takeTab(active)) e.preventDefault(); }
      // Typed and tabbed faster than the rows came back: they decide, a moment later. A second Tab then leaves the field as ever.
      else if (edited && !scopeNow.current && !pendingTab.current && currentText.current.trim() && suggestedFor.current !== currentText.current) { e.preventDefault(); pendingTab.current = true; }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.repeat) return;
      if (canSearchTabs && !scopeNow.current && TAB_SEARCH_PREFIX.test(currentText.current)) {
        // Commit the displayed tab ID. A fresh ranking could switch to a different tab.
        const match = active[selection.current];
        if (match?.kind === "tab") commit(match, {});
        else pendingTabEnter.current = suggestedFor.current !== currentText.current;
        return;
      }
      const ask = e.metaKey || e.ctrlKey;
      // Shift+Return searches the text itself: the highlighted row is not looked at.
      commit(moved.current && !(e.shiftKey && !ask) ? active[selection.current] ?? null : null, { alt: e.altKey, meta: ask, shift: e.shiftKey });
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      if (active.length && edited && text.trim()) {
        if (fromOtherControl) input.current?.focus();
        seq.current++; suggestedFor.current = undefined; setRows([]); moved.current = false;
      } else close(true);
    }
  };
  const panel = (
    <>
    {/* Under the panel, over the page, never over the band. A press on it closes through the document's pointer-down handler above. */}
    <div class="bb-shield" aria-hidden="true" data-testid="band-shield" style={shield} onWheel={() => close(false)} />
    {menu && <AddressMenu view={view} at={menu} copy={s.web && !blank && !edited} onPick={() => close(false)} onClose={() => { setMenu(null); if (!closed.current) input.current?.focus(); }} />}
    {centered && s.url === "mini://newtab" && geo?.pane && <div class="bb-start-cover" data-strip={horizontalTabApps.value.has(view.appId) || undefined} aria-hidden="true" style={geo.pane} />}
    <div ref={box} class={`bb-addr nodrag${centered ? " centered" : ""}`} style={geo?.field} data-testid="band-address"
      onFocusOut={(e) => { if (!menuUp.current && !box.current?.contains(e.relatedTarget as Node | null)) close(false); }}>
      <div class={`bb-field${s.private ? " private" : ""}${s.agent ? " agent" : ""}`}>
        <span class="bb-ic" aria-hidden="true"><Icon name={s.private ? "eyeoff" : "search"} size={14} /></span>
        {scope && <button type="button" class="bb-scope" title={`Stop searching ${scope.name}`} aria-label={`Stop searching ${scope.name}`} onMouseDown={(e) => e.preventDefault()}
          onKeyDown={(e) => { if (e.key === "Escape") onKey(e, true); }} onClick={leaveScope}><span>{scope.name}</span><Icon name="x" size={12} /></button>}
        <input ref={input} type="text" role="combobox" aria-label={scope ? `Search ${scope.name}` : "Address and search"} aria-expanded={rows.length > 0} aria-controls={rows.length > 0 ? "bb-list" : undefined} aria-autocomplete="list"
          aria-activedescendant={rows.length && sel >= 0 ? `bb-sug-${sel}` : undefined} spellcheck={false} autocomplete="off" autocapitalize="off"
          placeholder={scope ? `Search ${scope.name}` : s.private ? "Private tab: search or type an address" : "Search or type an address"} value={text}
          onInput={(e) => change(e.currentTarget.value)} onKeyDown={onKey}
          onContextMenu={(e) => { if (closed.current || composing.current) return; e.preventDefault(); setMenu(menuAt(e)); }}
          onCompositionStart={() => {
            composing.current = true;
            pendingTabEnter.current = false;
            pendingTab.current = false;
            seq.current++;
            suggestedFor.current = undefined;
            moved.current = false;
            setRows([]);
            setSel(0);
            setComposingText(true);
          }} onCompositionEnd={(e) => {
            composing.current = false;
            setComposingText(false);
            if (e.currentTarget.value !== currentText.current) change(e.currentTarget.value);
          }} />
        {canSearchTabs && !scope && s.tabs > 1 && <button type="button" class="bb-tab-scope" aria-pressed={searchingTabs} onMouseDown={e => e.preventDefault()}
          onKeyDown={(e) => { if (e.key === "Escape") onKey(e, true); }}
          onClick={() => {
            if (composing.current) return;
            input.current?.focus();
            change(searchingTabs ? text.replace(TAB_SEARCH_PREFIX, "") : `@tabs ${edited ? text : ""}`);
          }}>Search tabs</button>}
      </div>
      {/* One live region, there from the moment the panel opens, so a screen reader hears each change in the results (a region
          mounted already filled is often not announced). The visible no-match line below is just text. */}
      <p class="sr-only" role="status" aria-live="polite">{noMatches ? "No matching tabs" : rows.length ? `${rows.length} ${rows.length === 1 ? "suggestion" : "suggestions"}` : ""}</p>
      <p class="sr-only" role="status">{scope ? `Searching ${scope.name}. Press Backspace to search the web again.` : ""}</p>
      {noMatches && <div class="bb-sug bb-none muted">No matching tabs</div>}
      {rows.length > 0 && (
        <div class="bb-sug" id="bb-list" role="listbox" aria-label="Suggestions" onMouseDown={(e) => e.preventDefault()}
          onKeyDown={(e) => { if (e.key === "Escape") onKey(e, true); }}>
          {rows.map((r, i) => (
            <ListRow key={r.kind + r.url + i} id={`bb-sug-${i}`} role="option" selected={i === sel} onMouseMove={() => setSel(i)} onClick={(e) => commit(r, { alt: e.altKey })}
              lead={<span aria-hidden="true" class="bb-row-ic"><Icon name={ROW_ICON[r.kind] ?? "globe"} size={14} /></span>}
              title={<><span style={{ fontWeight: r.top ? "var(--fw-semibold)" : "var(--fw-regular)" }}>{r.title}</span>{r.sub && r.kind !== "search" && <span class="muted" style={{ marginLeft: "var(--sp-15)" }}>{r.sub}</span>}</>}
              meta={r.label} trail={r.note && <Chip class="bb-note" size="sm" icon="eye" title={r.note.title}>{r.note.text}</Chip>} />
          ))}
          <div class="bb-foot">
            {searchingTabs ? <><KeyHint keys={["Up", "Down"]}>select</KeyHint><KeyHint keys={["Enter"]}>switch tab</KeyHint></> : scope ? <><KeyHint keys={["Enter"]}>{`${text.trim() || sel >= 0 ? "search" : "open"} ${scope.name}`}</KeyHint>{!s.private && <KeyHint keys={["Alt+Enter"]}>open beside</KeyHint>}</> : <>
              {rows.some((r) => r.scope?.tab) ? <KeyHint keys={["Tab"]}>{`search ${rows.find((r) => r.scope?.tab)?.scope?.name}`}</KeyHint> : (rows[sel] ?? rows[0])?.complete && <KeyHint keys={["Tab"]}>complete</KeyHint>}
              <KeyHint keys={["Enter"]}>{enterWord(moved.current ? rows[sel] : rows.find((r) => r.enter))}</KeyHint>
              {!s.private && <KeyHint keys={["Alt+Enter"]}>open beside</KeyHint>}
              <KeyHint keys={["Mod+Enter"]}>ask the agent</KeyHint>
            </>}
          </div>
        </div>
      )}
    </div>
    </>
  );
  const shell = pill.current?.closest(".shell");
  return shell ? createPortal(panel, shell) : panel;
}

// ---------------------------------------------------------------- the right: page items, tabs, more

/** The bookmark star waits at rest (it shows on hover or focus of the page items or the pill, browserBand.css) until the page is
 *  bookmarked: then it stays, lit. */
const BOOKMARK_ITEM = "bookmark";

function ItemButton({ view, it }: { view: BandView; it: ToolbarItem }) {
  const { anchor, tip } = useTooltip({ label: it.title, shortcut: it.shortcut, disabled: it.disabled });
  if (!it.shortcut) delete anchor["aria-describedby"];
  // The star fills once the page a press was for is saved (the Browser asks for a name first), and pops then. A page that was saved
  // before simply has its star.
  const icon = useRef<HTMLSpanElement>(null), asked = useRef<string | null>(null), was = useRef(it.active);
  const { url } = view.state;
  useLayoutEffect(() => {
    if (it.active && !was.current && asked.current === url && icon.current) bump(icon.current);
    was.current = it.active;
    asked.current = null;
  }, [it.active]);
  return (
    <span class="bb-it">
      <button type="button" class={`ib bb-btn${it.text ? " chip" : ""}${it.active ? " on" : ""}${it.hollow ? " hollow" : ""}`} aria-label={it.title} aria-pressed={it.active ? "true" : undefined} {...anchor} disabled={it.disabled} data-item={it.id}
        data-rest={it.id === BOOKMARK_ITEM && !it.active ? "hover" : undefined}
        onClick={(e) => { asked.current = it.id === BOOKMARK_ITEM ? url : null; press(view, it.id, e.currentTarget as Element); }}>
        <span ref={icon} class="bb-ii"><Icon name={it.icon} size={it.text ? 12 : 18} /></span>
        {it.text && <span class="num">{it.text}</span>}
      </button>
      {tip}
      {it.dot && <span class={`bb-dot${it.dot === "busy" ? " busy" : ""}`} aria-hidden="true" />}
    </span>
  );
}

/** After More…, the keyboard lands on the first row it showed, never on the page (the More… row itself is gone). Put the returned
 *  ref on an empty marker just before the rows More… showed. */
function useLandAfterMore(revealed: boolean) {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!revealed) return;
    for (let e = mark.current?.nextElementSibling; e; e = e.nextElementSibling) {
      const row = e.getAttribute("role") === "menuitem" ? e : e.querySelector('[role="menuitem"]');
      if (row instanceof HTMLElement && !row.hasAttribute("disabled")) { row.focus({ preventScroll: true }); return; }
    }
  }, [revealed]);
  return mark;
}

/** How many tabs the Tabs menu lists before More…. */
const TAB_ROWS = 10;

function TabChipMenu({ view, at, onClose }: { view: BandView; at: { x: number; y: number }; onClose: () => void }) {
  const rows = entries.value.filter((e) => e.appId === view.appId && e.kind === "tab");
  const [all, reveal] = useMoreFold();
  const mark = useLandAfterMore(all);
  const folded = !all && folds(TAB_ROWS, rows.length - TAB_ROWS);
  const room = useMoreRoom(!folded);
  const tab = (e: (typeof rows)[number]) => (
    <div key={e.id} class="bb-tab">
      <MenuItem icon={e.state?.agent ? "agent" : "globe"} check={!!e.state?.active} sub={e.subtitle} onClick={() => { onClose(); void sidebarCommand(e, "activate"); }}>{e.title}</MenuItem>
    </div>
  );
  return (
    <Popover x={at.x} y={at.y} width={300} label="Tabs" onClose={onClose}>
      <div class="bb-tabs">
        {rows.slice(0, TAB_ROWS).map(tab)}
        <div ref={room} class="menu-more" role="none">{folded ? <MenuItem icon="more" onClick={reveal}>{MORE_LABEL}</MenuItem> : <><span ref={mark} hidden />{rows.slice(TAB_ROWS).map(tab)}</>}</div>
      </div>
      <MenuSep />
      <MenuItem icon="plus" shortcut={formatShortcut("Mod+T")} onClick={() => { onClose(); press(view, "menu:newTab"); }}>New tab</MenuItem>
    </Popover>
  );
}

function TabChip({ view }: { view: BandView }) {
  const { anchor, tip } = useTooltip({ label: "Tabs" });
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  let n = view.state.tabs;
  if (!n) {
    const list = entries.value;
    for (const e of list) {
      if (e.appId === view.appId && e.kind === "tab") n++;
    }
  }
  return (
    <span class="bb-it">
      <button type="button" class="ib bb-btn chip" aria-label={`${n} tab${n === 1 ? "" : "s"}. Show tabs`} {...anchor} aria-haspopup="menu" aria-expanded={!!at} data-testid="band-tabs"
        onClick={(e) => { if (at) { setAt(null); return; } const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.right - 300, y: r.bottom + 6 }); }}>
        <Icon name="layers" size={13} /><span class="num">{n}</span>
      </button>
      {tip}
      {at && <TabChipMenu view={view} at={at} onClose={() => setAt(null)} />}
    </span>
  );
}

function Entry({ e, view, anchor, close }: { e: ToolbarMenuEntry; view: BandView; anchor: Element | null; close: () => void }) {
  if (e.kind === "sep") return <MenuSep />;
  if (e.kind === "title") return <div class="sec-title bb-sec">{e.label}</div>;
  if (e.kind === "zoom") {
    return (
      <div class="bb-zoom" role="group" aria-label="Zoom">
        <span class="bb-ic" aria-hidden="true"><Icon name="search" size={14} /></span>
        <span class="t">{e.label ?? "Zoom"}</span>
        <IconButton icon="minus" label="Zoom out" onClick={() => press(view, "zoom:out")} />
        <button type="button" class="num bb-zoom-v" aria-label="Reset zoom" onClick={() => press(view, "zoom:reset")}>{e.sub}</button>
        <IconButton icon="plus" label="Zoom in" onClick={() => press(view, "zoom:in")} />
      </div>
    );
  }
  return <MenuItem icon={e.icon} shortcut={e.shortcut ? formatShortcut(e.shortcut) : undefined} sub={e.sub} check={e.check} danger={e.danger} disabled={e.disabled} onClick={() => { close(); press(view, e.id, anchor); if (e.label?.endsWith("…")) focusItsFrame(view.itemId, anchor); }}>{e.label}</MenuItem>;
}

/** How many page items the band shows at rest beside the bookmark: the one that applies most. */
const PAGE_ITEMS_AT_REST = 1;
/** Which page item applies most: something in progress, then something unseen, then something on, then something with a passing
 *  word (Reader ready, a zoom other than 100%), then the rest; ties keep the person's order. */
const urgency = (it: ToolbarItem) => (it.dot === "busy" ? 0 : it.dot ? 1 : it.active ? 2 : it.live !== undefined ? 3 : 4);

/**
 * The page items the band keeps at rest, and the ones it moves to More (under "This page"). The bookmark keeps its own rule
 * (BOOKMARK_ITEM), and an item the person put in the top bar themselves (`chosen`, from Customize toolbar) always stays.
 */
export function capPageItems(shown: readonly ToolbarItem[], chosen: ReadonlySet<string>): { shown: ToolbarItem[]; moved: ToolbarItem[] } {
  const free = (it: ToolbarItem) => it.id === BOOKMARK_ITEM || chosen.has(it.id);
  const keep = new Set([...shown].filter((it) => !free(it)).sort((a, b) => urgency(a) - urgency(b)).slice(0, PAGE_ITEMS_AT_REST));
  return { shown: shown.filter((it) => free(it) || keep.has(it)), moved: shown.filter((it) => !free(it) && !keep.has(it)) };
}

const isRow = (e: ToolbarMenuEntry) => e.kind !== "sep" && e.kind !== "title";

/** A piece of the app's menu as it is drawn: one row, or a group that opens in place with its rows. */
type Piece = { row: ToolbarMenuEntry } | { group: ToolbarMenuEntry; rows: ToolbarMenuEntry[] };

/** The menu cut into pieces: a `fold` heading takes the rows under it, up to the next heading or separator (sdk/types/toolbar.ts). */
export function menuPieces(list: readonly ToolbarMenuEntry[]): Piece[] {
  const out: Piece[] = [];
  let group: { group: ToolbarMenuEntry; rows: ToolbarMenuEntry[] } | null = null;
  for (const e of list) {
    if (e.kind === "title" && e.fold) { group = { group: e, rows: [] }; out.push(group); }
    else if (group && isRow(e)) group.rows.push(e);
    else { group = null; out.push({ row: e }); }
  }
  return out;
}

/** The app's menu as More lists it: no separator at either end or twice in a row, and no heading left without a row under it. */
export function tidyMenu(list: readonly ToolbarMenuEntry[]): ToolbarMenuEntry[] {
  const out: ToolbarMenuEntry[] = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i], next = out[0];
    if (!e) continue;
    if (e.kind === "sep" && (!next || next.kind === "sep")) continue;
    if (e.kind === "title" && (!next || !isRow(next))) continue;
    out.unshift(e);
  }
  while (out[0]?.kind === "sep") out.shift();
  return out;
}

/**
 * Arrow keys inside the page items toolbar: Left and Right step between its enabled buttons (mirrored in a right-to-left layout), Home and
 * End jump to the ends. Tab still stops on each button, so the band's Tab order is unchanged; this only adds the toolbar's arrow movement.
 */
function toolbarArrows(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const bar = e.currentTarget as HTMLElement;
  const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !b.disabled && b.closest('[role="toolbar"]') === bar);
  const at = buttons.indexOf(e.target as HTMLButtonElement);
  if (at < 0) return;
  const rtl = getComputedStyle(bar).direction === "rtl";
  // listStep walks a vertical list, so the row's "next" and "previous" keys are handed to it as Down and Up.
  const key = e.key === "ArrowRight" ? (rtl ? "ArrowUp" : "ArrowDown") : e.key === "ArrowLeft" ? (rtl ? "ArrowDown" : "ArrowUp") : e.key === "Home" || e.key === "End" ? e.key : null;
  const next = key && listStep(key, at, buttons.length);
  if (next === null) return;
  e.preventDefault();
  buttons[next]?.focus();
}

/** `pane`: the view when it is alone on the stage, so its pane has no header and its own controls (pop out, view options) live in More. */
export function BandRight({ view, fit, hidden, pane }: { view: BandView; fit: BandFit | null; hidden: boolean; pane: ViewItem | null }) {
  const s = view.state;
  const placed = placedFor(view);
  const more = useRef<HTMLButtonElement>(null);
  const { anchor, tip } = useTooltip({ label: "More" });
  delete anchor["aria-describedby"];
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [customize, setCustomize] = useState(false);
  const [viewMenu, setViewMenu] = useState<{ x: number; y: number } | null>(null);
  const [all, reveal] = useMoreFold(!!at);
  const mark = useLandAfterMore(all);
  const groups = useMenuGroups(view.appId);
  const moreRoom = useMoreRoom(all);
  if (!placed) return null;
  const chosen = new Set(placed.all.filter((it) => it.placement === "band" && it.default !== "band").map((it) => it.id));
  const { shown, moved } = capPageItems(fit?.shown ?? placed.band, chosen);
  // More, in one order (docs/dev/SIMPLE_FIRST.md): the navigation the strip had no room for, the page items that wait here ("This
  // page"), the items placed in the menu, then the app's own menu up to the budget, then More… for the rest in place: the items the
  // app calls rare, what is left of its menu, and its groups, each a name that opens in place. A row that cannot be pressed now is
  // left out, and a row the menu already lists is not listed twice.
  const page = [...moved, ...(fit?.overflow ?? [])].filter((it) => !it.disabled);
  const waiting = placed.menu.filter((it) => !it.disabled);
  const items = waiting.filter((it) => !it.rare), rare = waiting.filter((it) => it.rare);
  const hiddenNav = navInMenu(fit ?? null);
  const forwardInMenu = hiddenNav.includes("forward") && s.web && s.canForward;
  const reloadInMenu = hiddenNav.includes("reload") && s.web;
  const listed = new Set([...page, ...waiting].map((it) => it.id));
  const menu = tidyMenu(s.menu.filter((e) => {
    if (e.disabled) return false;
    if (e.kind) return true;
    if (listed.has(e.id)) return false;
    listed.add(e.id);
    return true;
  }));
  const lead = Number(forwardInMenu) + Number(reloadInMenu) + page.length + items.length;
  // What stands in sight: a group is one row until it is opened.
  const pieces = menuPieces(menu), inSight = (p: Piece) => "group" in p || isRow(p.row);
  const menuRows = pieces.filter(inSight).length;
  const tail = rare.length + 1 + Number(!!pane); // the rare items, Customize toolbar…, and a lone pane's View options…
  const room = Math.min(menuRows, Math.max(0, MENU_BUDGET - 1 - lead));
  const fits = !folds(lead + room, menuRows - room + tail);
  // Where More… cuts the app's menu: after its first `room` rows (a heading or separator just before the cut goes with the rest).
  let cut = pieces.length;
  if (!fits) for (let i = 0, n = 0; i < pieces.length; i++) { const p = pieces[i]; if (p && inSight(p) && ++n > room) { cut = i; break; } }
  const folded = !fits && !all;
  const part = (from: number, to?: number) => menuPieces(tidyMenu(pieces.slice(from, to).flatMap((p) => ("row" in p ? [p.row] : [p.group, ...p.rows]))));
  const head = part(0, cut), rest = folded ? [] : part(cut);
  const close = () => setAt(null);
  const itemRow = (it: ToolbarItem) => (
    <MenuItem key={it.id} icon={it.icon} check={it.active} sub={it.text && !it.title.includes(it.text) ? it.text : undefined} shortcut={it.shortcut ? formatShortcut(it.shortcut) : undefined} onClick={() => { close(); press(view, it.id, more.current); }}>{it.title}</MenuItem>
  );
  const entry = (e: ToolbarMenuEntry) => <Entry key={e.id} e={e} view={view} anchor={more.current} close={close} />;
  const draw = (list: readonly Piece[]) => list.map((p) => ("row" in p ? entry(p.row) : (
    <MenuGroup key={p.group.id} id={p.group.id} label={p.group.label ?? ""} icon={p.group.icon} groups={groups} flat={p.rows.length < 2}>{p.rows.map(entry)}</MenuGroup>
  )));
  return (
    <>
      <div class="bb-right nodrag" role="toolbar" aria-label="Page" data-testid="band-items" data-rest-scope="" aria-hidden={hidden ? "true" : undefined} {...({ inert: hidden } as object)} onKeyDown={toolbarArrows}>
        {shown.map((it) => <ItemButton key={it.id} view={view} it={it} />)}
        {view.tabChip && <TabChip view={view} />}
        <button {...anchor} ref={(el) => { more.current = el; anchor.ref(el); }} type="button" class="ib bb-btn" aria-label="More" aria-haspopup="menu" aria-expanded={!!at} data-testid="band-more"
          onClick={(e) => { if (at) { close(); return; } const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.right - 260, y: r.bottom + 6 }); }}>
          <Icon name="more" size={18} />
        </button>
        {tip}
      </div>
      {at && (
        <Popover x={at.x} y={at.y} width={284} label="More" onClose={close}>
          {forwardInMenu && <MenuItem icon="right" onClick={() => { close(); press(view, "forward"); }}>Forward</MenuItem>}
          {reloadInMenu && <MenuItem icon={s.loading ? "x" : "refresh"} onClick={() => { close(); press(view, s.loading ? "stop" : "reload"); }}>{s.loading ? "Stop loading" : "Reload"}</MenuItem>}
          {page.length > 0 && <div class="sec-title bb-sec">This page</div>}
          {page.map(itemRow)}
          {page.length > 0 && items.length > 0 && <MenuSep />}
          {items.map(itemRow)}
          {lead > 0 && head.length > 0 && <MenuSep />}
          {draw(head)}
          <div ref={moreRoom} class="menu-more" role="none">
          {!fits && !folded && <span ref={mark} hidden />}
          {!folded && rare.map(itemRow)}
          {rest.length > 0 && rare.length > 0 && <MenuSep />}
          {draw(rest)}
          {folded ? <MenuItem icon="more" onClick={reveal}>{MORE_LABEL}</MenuItem> : (
            <>
              <MenuSep />
              <MenuItem icon="gear" onClick={() => { close(); setCustomize(true); }}>Customise toolbar…</MenuItem>
              {/* Open in new window and Open beside are in that menu: here too, they were two rows for one thing. */}
              {pane && <MenuItem icon="sliders" onClick={() => { const at0 = at; close(); setViewMenu({ x: at0?.x ?? 8, y: at0?.y ?? 52 }); }}>View options…</MenuItem>}
            </>
          )}
          </div>
        </Popover>
      )}
      {viewMenu && pane && <PaneMenu item={pane} x={viewMenu.x} y={viewMenu.y} onClose={() => setViewMenu(null)} />}
      {/* Over the whole window: drawn in the bar, the line between two panes lay across it and took its presses. */}
      {customize && <Portal><Customize view={view} fit={fit} onClose={() => setCustomize(false)} /></Portal>}
    </>
  );
}

// ---------------------------------------------------------------- customize

const PLACE_ITEMS: { value: Placement; label: string }[] = [{ value: "band", label: "Top bar" }, { value: "menu", label: "Menu" }, { value: "hidden", label: "Hidden" }];

function Customize({ view, fit, onClose }: { view: BandView; fit: Fit | null; onClose: () => void }) {
  const appId = view.appId, name = toolbarAppName(appId);
  const placed = placedFor(view);
  const all = placed?.all ?? [];
  const wanted = placed?.band.length ?? 0;
  const fits = fit ? fit.shown.length : wanted;
  // An item moved up or down is seen to change places with the one it passed.
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, all.map((it) => it.id));
  return (
    <Dialog title="Customise toolbar" sub={`Choose where each ${name} item goes: in the top bar, in the More menu, or nowhere. ${wanted > fits ? `${fits} of ${wanted} fit at this width; the rest wait in the menu.` : "Items that don't fit at a narrow width wait in the menu."}`} width={520} onClose={onClose}
      footer={<><Button kind="ghost" disabled={!hasToolbarItemChoices(appId)} onClick={() => void resetToolbarItems(appId)}>Reset to default</Button><span style={{ flex: 1 }} /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <ul ref={list} class="bb-cust" aria-label="Items">
        {all.map((it, i) => (
          <li key={it.id} data-flip-key={it.id} class="bb-cust-row">
            <Icon name={it.icon} size={15} />
            <span class="t">{it.name ?? it.title}{it.live === false && <span class="sub">Shown only when it is in use</span>}</span>
            <Segmented label={`${it.name ?? it.title} placement`} items={PLACE_ITEMS} value={it.placement} onChange={(p) => void placeToolbarItem(appId, it.id, p)} />
            <IconButton icon="up" label={`Move ${it.name ?? it.title} up`} disabled={i === 0} onClick={() => void moveToolbarItem(appId, it.id, i - 1)} />
            <IconButton icon="down" label={`Move ${it.name ?? it.title} down`} disabled={i === all.length - 1} onClick={() => void moveToolbarItem(appId, it.id, i + 1)} />
          </li>
        ))}
      </ul>
      <div class="bb-cust-opt"><Checkbox checked={addressPalette.value} label="Open the address field in the middle of the window" sub="Turn off to type addresses in the top bar." onChange={(on) => void setAddressPalette(on)} /></div>
      <div class="bb-cust-opt"><Checkbox checked={multipane.value} label="Keep the address bar here while several panes are open" sub="It follows the focused Browser. Turn off to give each Browser pane its own bar." onChange={(on) => void setMultipane(on)} /></div>
    </Dialog>
  );
}
