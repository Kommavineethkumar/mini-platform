// Tint, the frame of the Tint pack (ui/mock/index.html in its default look): three soft colours meet across the window and the
// chrome sits on them with no panel of its own. The sidebar is rows on the tint; each pane is a strip on the tint above a white
// card (the pane's body). At the narrow width, or when the person hides it, the sidebar is a card that slides in from the left.
// Everything it presses is an action the default chrome already offers (../actions.tsx), everything it reads is a shared model
// (../model.ts); when the card is open is ./side.ts. Styles: tint.css, all under :root[data-frame="tint"].
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, formatShortcut } from "@mini/kit";
import { api } from "../../../api/client";
import { categoryIcon, openLauncher } from "../../../state/launcher";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { focused, layout, openCore } from "../../../state/store";
import { AppSurfaceMenu } from "../../AppSurfaceMenu";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, MoreActionsButton, openPalette, trafficProps, useAppButton, useNewActionOf, useSplit } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField, NAV_COLLAPSE_BELOW } from "../FrameField";
import { InboxButton } from "../../Inbox";
import { focusedRows, frameApps, frameContextName, frameLists, frameUserName, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useNarrow } from "../narrow";
import { useOptimisticCurrent } from "../useCurrent";
import { HOVER_DELAY, LEAVE_DELAY, peekStep, reduceSide, type PeekEvent, type SideEvent } from "./side";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
const CARD_ID = "tint-side";
/** Tabs and chats are shown for every app; the focused app's own lists come after them. */
const GLOBAL_KINDS = new Set<SbEntry["kind"]>(["tab", "chat"]);
/** A kit menu, list or dialog layered over the page (found by role: they render through the kit's portal). */
const LAYERS = ["menu", "listbox", "dialog"].map((r) => `[role="${r}"]`).join(",");
const layerOpen = (): boolean => document.querySelector(LAYERS) !== null;
const sideButton = (): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>("[data-tint-side-btn]")].find((b) => !b.closest("[inert]") && b.getClientRects().length > 0) ?? null;
/** The first control of the window's chrome that is drawn and not inert: where focus goes when the sidebar button cannot take it. */
const liveChromeControl = (): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>(".shell .tint-strip button, .shell .pane-switch button")]
    .find((b) => !b.closest("[inert], iframe, .pbody") && !(b as HTMLButtonElement).disabled && b.getClientRects().length > 0) ?? null;

/** Whether the person has hidden the sidebar on a wide window. Kept for the session, so a frame remount keeps it. */
const personHides = signal(false);
/** Whether the sidebar card is open (only meaningful while the sidebar is a card). */
const sideOpen = signal(false);
/** Set by the sidebar button: the next render of the card or of a moved button takes focus. */
const want = { card: false, button: false };

const send = (e: SideEvent) => { sideOpen.value = reduceSide(sideOpen.value, e); };

/** How the sidebar is drawn now: a column ("docked"), a card the person chose ("hidden"), or a card because the window is narrow. */
function useSideMode(): { mode: "docked" | "hidden" | "narrow"; card: boolean } {
  const narrow = useNarrow();
  const mode = narrow ? "narrow" : personHides.value ? "hidden" : "docked";
  return { mode, card: mode !== "docked" };
}

// ───────────── the sidebar button ─────────────

/**
 * One button with one label. Docked it hides the sidebar (`aria-pressed` true); hidden on a wide window it shows it again
 * (`aria-pressed` false); on a narrow window it opens the card (`aria-expanded`). It moves between the sidebar's top row and the
 * first strip, so the one that appears takes focus when the press came from the other.
 */
function SideButton({ mode, cls }: { mode: "docked" | "hidden" | "narrow"; cls: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!want.button) return;
    want.button = false;
    ref.current?.focus();
  }, []);
  const press = () => {
    if (mode === "narrow") {
      want.card = !sideOpen.value;
      send({ type: "toggle" });
      return;
    }
    want.button = true;
    personHides.value = mode === "docked";
    send({ type: "dock" });
  };
  const state = mode === "narrow" ? { "aria-expanded": sideOpen.value, "aria-controls": CARD_ID } : { "aria-pressed": mode === "docked" };
  return (
    <button ref={ref} type="button" class={`frame-hit ${cls}`} aria-label="Sidebar" title={`Sidebar (${formatShortcut("Mod+\\")})`} data-tint-side-btn="" {...state} onClick={press}>
      <Icon name="sidebar" size={18} stroke={1.6} />
    </button>
  );
}

// ───────────── the sidebar: rows on the tint ─────────────

/** A list's row: the app's icon and the title; a tab also has a close button. */
function ListRow({ e, current, onPick }: { e: SbEntry; current: boolean; onPick: (e: SbEntry) => void }) {
  const hint = e.subtitle ? `${e.title}, ${e.subtitle}` : e.title;
  return (
    <li class="tint-row" data-st={rowState(e)}>
      <button type="button" class="tint-hit" aria-label={hint} title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <span class="tint-ic"><AppIcon src={e.iconUrl ?? api.iconUrl(e.appId)} size={16} /></span>
        <span class="tint-lb">{e.title}</span>
        {e.kind === "chat" && e.subtitle && <em class="tint-hint">{e.subtitle}</em>}
      </button>
      {e.kind === "tab" && (
        <button type="button" class="frame-hit tint-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => void closeEntry(e)}>
          <Icon name="x" size={12} stroke={2} />
        </button>
      )}
    </li>
  );
}

/** A list section: its heading, with the owning app's "new" action as "+" on the first list holding that app's rows. */
function ListSection({ list, currentKey, add, onPick }: {
  list: ChromeList; currentKey: string | null; add: { label: string; press: () => void } | null; onPick: (e: SbEntry) => void;
}) {
  return (
    <section class="tint-sec" data-kind={list.kind}>
      <h3 class="tint-h">
        <span>{list.title}</span>
        {add && (
          <button type="button" class="frame-hit tint-add" aria-label={add.label} title={add.label} onClick={add.press}>
            <Icon name="plus" size={16} stroke={2} />
          </button>
        )}
      </h3>
      <ul aria-label={list.title}>
        {list.entries.map((e) => <ListRow key={keyOf(e)} e={e} current={keyOf(e) === currentKey} onPick={onPick} />)}
      </ul>
    </section>
  );
}

/** A pinned app's tile: the sidebar's app button (open, drag to a pane, context menu); the front app's is lit. */
function Tile({ entry }: { entry: ChromeApp }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${open ? ", open" : ""}${working ? ", working" : needs ? ", needs attention" : ""}`;
  return (
    <li class="tint-cell">
      <button type="button" class="frame-hit tint-tile" aria-label={label} title={label} aria-current={current ? "true" : undefined}
        data-open={open ? "" : undefined} data-st={working ? "working" : needs ? "new" : undefined} {...props}>
        <AppIcon src={api.iconUrl(app.id)} size={17} fallback={categoryIcon(app)} />
      </button>
      <UpdateButton appId={app.id} class="tint-upd" />
      {menu}
    </li>
  );
}

function Side() {
  const { mode, card } = useSideMode();
  const open = card && sideOpen.value;
  const nav = useRef<HTMLElement>(null);
  const search = useRef<HTMLButtonElement>(null);
  const timer = useRef(0);
  const inside = useRef(false);
  const wasOpen = useRef(false);

  const f = focused.value;
  const appId = f?.appId ?? null;
  const lists = frameLists.value;
  const rows = focusedRows(lists, appId);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  const globalLists = lists.filter((l) => GLOBAL_KINDS.has(l.kind));
  const ownLists = lists.filter((l) => !GLOBAL_KINDS.has(l.kind));
  // The "+" sits on the first list holding an app's rows (its tabs or its chats), the list that app's "new" action adds to.
  const newOf = useNewActionOf();
  const adds = new Map<ChromeList["kind"], { label: string; press: () => void }>();
  const claimed = new Set<string>();
  for (const l of [...globalLists, ...ownLists]) {
    const owner = l.entries[0]?.appId;
    if (owner === undefined || claimed.has(owner)) continue;
    claimed.add(owner);
    const a = newOf(owner);
    if (a) adds.set(l.kind, a);
  }
  const apps = frameApps.value.filter((a) => a.app.enabled);
  const name = frameUserName.value;
  const context = frameContextName.value;
  const palette = formatShortcut("Mod+K");

  // The root says whether the stage starts at the sidebar's edge or the window's (tint.css reads it); it goes with the frame.
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (card) root.setAttribute("data-tint-side", "hidden");
    else root.removeAttribute("data-tint-side");
    return () => root.removeAttribute("data-tint-side");
  }, [card]);
  // Docking the sidebar again leaves no card to be open.
  useEffect(() => { if (!card) send({ type: "dock" }); }, [card]);
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    sideOpen.value = false;
  }, []);

  // Where focus is, tracked as it moves: a closing card is inert, and the browser may already have blurred it when this runs.
  useEffect(() => {
    const track = (e: FocusEvent) => { inside.current = !!nav.current?.contains(e.target as Node); };
    document.addEventListener("focusin", track);
    return () => document.removeEventListener("focusin", track);
  }, []);
  // The sidebar turns into a card (a narrow window, or the person hid it) with focus inside it: the card is inert now, so focus
  // goes to the button, which has moved to the first strip.
  useEffect(() => {
    if (!card) return;
    const a = document.activeElement;
    if (!(inside.current && (!a || a === document.body || nav.current?.contains(a)))) return;
    // The strip that carries the button is drawn by the pane layer, which may commit a frame or two after this one (on a narrow
    // stage it also swaps to one pane with a switcher), so wait for a live button rather than dropping focus on <body>.
    let tries = 0, raf = 0;
    const hand = () => {
      const now = document.activeElement;
      if (now && now !== document.body && !nav.current?.contains(now)) return; // the person moved on
      const btn = sideButton();
      if (btn && btn.isConnected && !btn.closest("[inert]") && btn.getClientRects().length) { btn.focus(); return; }
      if (++tries < 10) { raf = requestAnimationFrame(hand); return; }
      liveChromeControl()?.focus();
    };
    hand();
    return () => cancelAnimationFrame(raf);
  }, [card]);
  // Opened from the button: focus goes to the card's first control. Closed with focus inside it: focus goes back to the button.
  useEffect(() => {
    if (open && want.card) search.current?.focus();
    want.card = false;
    if (!open && wasOpen.current) {
      const a = document.activeElement;
      if ((a && nav.current?.contains(a)) || ((!a || a === document.body) && inside.current)) sideButton()?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  // While open: Escape closes (unless something nearer took it) and puts focus back on the button; a press released outside the
  // card and its button closes (one the browser cancels, as a scroll or swipe, does not); so does focus leaving for somewhere
  // that is neither. A layout effect, so Escape pressed right after opening already finds its listener.
  useLayoutEffect(() => {
    if (!open) return;
    let armed = false;
    const outside = (e: Event) => {
      const t = e.target as Node;
      return !nav.current?.contains(t) && !sideButton()?.contains(t);
    };
    const down = (e: PointerEvent) => { armed = outside(e); };
    const up = (e: PointerEvent) => {
      const was = armed;
      armed = false;
      if (was && outside(e)) send({ type: "stage" });
    };
    const cancel = () => { armed = false; };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const handled = e.defaultPrevented || layerOpen();
      if (handled) return;
      e.preventDefault();
      sideButton()?.focus();
      send({ type: "escape", handled });
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", cancel, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", cancel, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  const focusOut = (e: FocusEvent) => {
    if (!open) return;
    const to = e.relatedTarget;
    // Focus going nowhere (the window blurring, a press on blank page) is the press's business, not this one's.
    if (!(to instanceof Element)) return;
    send({ type: "focusout", inside: !!nav.current?.contains(to) || !!sideButton()?.contains(to) || !!to.closest(LAYERS) });
  };

  // The hover timer: one at a time, so a new one always starts from a cleared one.
  const clear = () => { window.clearTimeout(timer.current); timer.current = 0; };
  const arm = (type: "peek" | "unpeek", ms: number) => {
    clear();
    timer.current = window.setTimeout(() => { timer.current = 0; send({ type }); }, ms);
  };
  const hover = (ev: PeekEvent) => (e: PointerEvent) => {
    if (!card) return;
    const step = peekStep(ev, e.pointerType, sideOpen.value);
    if (step === "arm-open") arm("peek", HOVER_DELAY);
    else if (step === "arm-close") arm("unpeek", LEAVE_DELAY);
    else if (step === "clear") clear();
  };

  const pick = (e: SbEntry) => { send({ type: "pick" }); void activate(e); };
  const section = (l: ChromeList) => <ListSection key={l.kind} list={l} currentKey={currentKey} add={adds.get(l.kind) ?? null} onPick={pick} />;

  return (
    <>
      {card && <div class="tint-edge" aria-hidden="true" onPointerEnter={hover("edge-enter")} onPointerLeave={hover("edge-leave")} onPointerCancel={hover("cancel")} />}
      <nav ref={nav} id={CARD_ID} class="tint-side" data-window-drag="" {...trafficProps()} aria-label="Apps and lists" data-mini-region="shell.sidebar" data-mini-region-label="Apps"
        data-open={open ? "" : undefined} inert={card && !open} onFocusOut={focusOut}
        onPointerEnter={hover("card-enter")} onPointerLeave={hover("card-leave")} onPointerCancel={hover("cancel")}>
        <div class="tint-top window-drag-space">
          {mode === "docked" && <SideButton mode={mode} cls="tint-ib tint-sbtn" />}
        </div>
        <AccountMenuButton below class="tint-item tint-ws" label={`${context || "Workspace"}. Account and organisation`} title={context || name}>
          <Icon name="layers" size={16} stroke={1.6} />
          <span class="tint-lb">{context || name}</span>
          <span class="tint-chev" aria-hidden="true"><Icon name="down" size={12} stroke={1.6} /></span>
        </AccountMenuButton>
        {/* In the card, the palette takes focus and the card closes behind it, so Escape would find its opener inert: hand the focus the card's own way back, the sidebar button, to the palette first, which restores it. */}
        <button ref={search} type="button" class="tint-item tint-search" aria-label="Search everything" title={`Search everything (${palette})`}
          onClick={() => { if (card) sideButton()?.focus(); openPalette(); }}>
          <Icon name="search" size={16} stroke={1.6} />
          <span class="tint-lb">Search, open or ask</span>
          <kbd>{palette}</kbd>
        </button>
        <div class="tint-run">
          {globalLists.map(section)}
          {ownLists.map(section)}
        </div>
        <ul class="tint-tiles" aria-label="Apps">
          {apps.map((a) => <Tile key={a.app.id} entry={a} />)}
          {/* The mock's grid button under the tiles: every installed app (the "All apps" launcher, also ⌘⇧A). */}
          <li class="tint-cell">
            <button type="button" class="frame-hit tint-tile tint-all" aria-label="All apps" title={`All apps (${formatShortcut("Mod+Shift+A")})`} onClick={() => { send({ type: "pick" }); openLauncher(); }}>
              <Icon name="grid" size={16} stroke={1.6} />
            </button>
          </li>
          {/* Beside it, the workspace and layout menu (Classic's sidebar and top-bar buttons); Settings is in the foot. */}
          <li class="tint-cell">
            <FrameMenuButton class="frame-hit tint-tile tint-all" omit={["settings"]}><Icon name="layers" size={16} stroke={1.6} /></FrameMenuButton>
          </li>
        </ul>
        <div class="tint-foot">
          <AccountMenuButton class="tint-item tint-me" label={`${name}${context ? `, ${context}` : ""}. Account and organisation`} title={name}>
            <span class="tint-av" aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "?"}</span>
            <span class="tint-lb">{name}</span>
          </AccountMenuButton>
          <InboxButton class="frame-hit tint-ib tint-inbox" size={16} />
          <button type="button" class="tint-item tint-set" aria-label="Settings" title="Settings" onClick={() => { send({ type: "pick" }); openCore("settings"); }}>
            <Icon name="gear" size={16} stroke={1.6} />
            <span class="tint-lb">Settings</span>
          </button>
        </div>
      </nav>
    </>
  );
}

export function TintChrome() {
  return <><Side /><WindowCaption /></>;
}

// ───────────── a pane head: the strip on the tint ─────────────

/** The pane's lead: its app's icon on the accent and its name. It opens the app's menu and drags the pane. */
function Lead({ item, title, aside, onPointerDown }: { item: PaneHeadProps["item"]; title: string; aside: boolean; onPointerDown: PaneHeadProps["onPointerDown"] }) {
  const entry = frameApps.value.find((a) => a.app.id === item.appId);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const glyph = <span class="tint-glyph"><Icon name={entry ? categoryIcon(entry.app) : "grid"} size={14} stroke={1.8} /></span>;
  if (!entry) return <span class="tint-lead" data-aside={aside ? "" : undefined}>{glyph}<span class="tint-lb">{title}</span></span>;
  const label = `${entry.app.manifest.name} menu`;
  return (
    <>
      <button type="button" class="tint-lead" aria-label={label} title="Drag to move this view" aria-haspopup="menu" aria-expanded={!!menu}
        data-aside={aside ? "" : undefined} onPointerDown={onPointerDown}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }}>
        {glyph}
        <span class="tint-lb">{title}</span>
      </button>
      {menu && <AppSurfaceMenu a={entry.app} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </>
  );
}

export function TintPaneHead({ item, focusedPane, multi, pos, onPointerDown }: PaneHeadProps) {
  const { mode } = useSideMode();
  const entry = frameApps.value.find((a) => a.app.id === item.appId);
  const app = entry?.app.manifest.name ?? "";
  const title = viewTitle(item);
  const name = app || title;
  const split = useSplit();
  const kind = item.appId === BROWSER ? "browser" : item.appId === AGENT ? "agent" : "app";
  // The sidebar button starts the first strip while the sidebar is not a column. On a narrow window the panes stack in the order
  // the shell draws them in (by id), so the first strip is the first of those, not the left column's.
  const stacked = layout.value.items.filter((i) => i.slot === "pane").map((i) => i.id).sort();
  // When the stage is too narrow for its columns the shell draws only the shown one (with a switcher above it, so `pos` is unset);
  // that pane is the first strip whatever its id, or no strip would carry the button.
  const soleColumn = item.slot === "pane" && pos === undefined;
  const first = mode === "narrow" && stacked.length > 0 ? stacked[0] === item.id || soleColumn : pos === "first" || (pos === undefined && !multi);
  const lead = first && mode !== "docked";
  const aside = multi && !focusedPane;
  // The page items and these two controls are the strip's right group, in this order: the items sit at the start of the group, so the
  // address pill, with nothing else in its box, is what the strip centres.
  const tools = (
    <>
      {split && (
        <button type="button" class="frame-hit tint-ib" aria-label={split.label} title={split.label} aria-pressed={split.on} onClick={split.press}>
          <Icon name="split" size={18} stroke={1.6} />
        </button>
      )}
      {/* The menu is the focused app's. Offered in the other pane it would show that app's actions there, and a press moves the focus
          and takes the button away before the menu opens: only the focused pane's strip carries it. */}
      {!aside && (
        <MoreActionsButton class="frame-hit tint-ib">
          <Icon name="more" size={18} stroke={1.6} />
        </MoreActionsButton>
      )}
    </>
  );
  return (
    <div class="tint-strip" data-window-drag="" data-app={kind} data-lead-btn={lead ? "" : undefined} data-aside={aside ? "" : undefined} data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
      {/* The strip's three boxes fill it edge to edge, so their own ground is the strip's bare ground: it drags the window too. */}
      <div class="tint-start window-drag-space">
        {lead && <SideButton mode={mode} cls="tint-ib tint-sbtn" />}
        <Lead item={item} title={name} aside={aside} onPointerDown={onPointerDown} />
      </div>
      <FrameField item={item} class="tint-field" nav="tint-nav" items="tint-tools window-drag-space" itemsEnd={tools} collapseBelow={NAV_COLLAPSE_BELOW}
        fallback={<>{/* always named: the lead's label only shows on hover, so a view titled like its app (Notes, Settings) would read as a bare glyph */}{title ? <span class="tint-ttl window-drag-space" title={title}>{title}</span> : null}<div class="tint-tools window-drag-space">{tools}</div></>} />
    </div>
  );
}

export const tint: FrameDef = { id: "tint", Chrome: TintChrome, PaneHead: TintPaneHead, field: "pane" };
