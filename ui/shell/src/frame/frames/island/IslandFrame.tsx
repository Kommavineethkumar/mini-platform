// Island, the frame of the Pearl pack (ui/mock/designs/pearl.*): no sidebar and no top bar. One glass island floats at the
// bottom: the pearl button, the focused pane's hosted field (its navigation and address in the well) and the tools; above them a
// shelf of pill rows (Tabs, Chats, the focused app's own lists, Apps, then the profile and the search key) folds open upward.
// Grey glass and black ink at rest; colour only where something is alive: the pearl turns and the rim lights while an app works.
// Each pane head is a glass tag with the app and its title. Styles: island.css, all under :root[data-frame="island"].
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), everything it reads is a shared model
// (../model.ts); the shelf's open/close rules are ./shelf.ts.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useReducer, useRef } from "preact/hooks";
import { Icon, formatShortcut, longTip } from "@mini/kit";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { findItem } from "../../../state/layout";
import { focused, focusView, itemTitle, layout } from "../../../state/store";
import { hostedBands, wireToolbar } from "../../../state/toolbar";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, MoreActionsButton, openPalette, useAppButton, useNewActionOf, useSplit, WindowBand } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField } from "../FrameField";
import { focusedRows, frameApps, frameContextName, frameLists, frameUserName, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useOptimisticCurrent } from "../useCurrent";
import { HOVER_DELAY, SHELF_CLOSED, reduceShelf, shelfShown, type ShelfEvent } from "./shelf";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
/** The lists shown from every app (Tabs, Chats); they come before the focused app's own lists, as the mock orders them. */
const GLOBAL_KINDS = new Set<SbEntry["kind"]>(["tab", "chat"]);
/** A kit menu, list or dialog layered over the page (found by role: they render through the kit's portal). One opened from the
 *  shelf takes Escape and focus before the shelf does. */
const LAYERS = ["menu", "listbox", "dialog"].map((r) => `[role="${r}"]`).join(", ");
const layerOpen = (): boolean => document.querySelector(LAYERS) !== null;
/** Only a mouse opens the shelf by resting; never touch or a pen. */
const RESTING = "(hover: hover) and (pointer: fine)";

// ───────────── the shelf's pills ─────────────

/** A row's pill: its dot (current, working, new), its title, and for a tab a close control. */
function Pill({ e, current, onPick }: { e: SbEntry; current: boolean; onPick: (e: SbEntry) => void }) {
  const hint = e.subtitle ? `${e.title}, ${e.subtitle}` : e.title;
  return (
    <li class="is-pl" data-on={current ? "" : undefined} data-st={rowState(e)}>
      <button type="button" class="is-hit" data-pick="" title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <i class="is-pd" aria-hidden="true" />
        <span>{e.title}</span>
      </button>
      {e.kind === "tab" && (
        <button type="button" class="frame-hit is-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => void closeEntry(e)}>
          <Icon name="x" size={12} stroke={2.4} />
        </button>
      )}
    </li>
  );
}

/** An app's pill: press, drag, context menu and attention as in the sidebar; open elsewhere, working and new marks. */
function AppPill({ entry }: { entry: ChromeApp }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${open ? ", open" : ""}${working ? ", working" : needs ? ", needs attention" : ""}`;
  return (
    <li class="is-pl" data-on={current ? "" : undefined} data-st={working ? "working" : needs ? "new" : open && !current ? "open" : undefined}>
      <button type="button" class="is-hit" data-pick="" aria-label={label} title={label} aria-current={current ? "true" : undefined} {...props}>
        <i class="is-pd" aria-hidden="true" />
        <span>{app.manifest.name}</span>
      </button>
      <UpdateButton appId={app.id} class="is-upd" />
      {menu}
    </li>
  );
}

/** A pill that takes focus (Tab, arrows) is brought fully inside its row, clear of the fade at the row's end: the browser's own scroll leaves a pill half under the fade when the pill grows on focus. */
function keepFocusedPillInView(e: Event) {
  const pill = e.target as HTMLElement;
  requestAnimationFrame(() => pill.scrollIntoView({ block: "nearest", inline: "nearest" }));
}

/** One of the shelf's rows: its label, a sideways run of pills, and the owning app's "new" action at the end. */
function Row({ title, kind, add, children }: { title: string; kind: string; add: { label: string; press: () => void } | null; children: ComponentChildren }) {
  return (
    <section class="is-row" data-kind={kind}>
      <h3 title={title}>{title}</h3>
      <ul aria-label={title} onFocusIn={keepFocusedPillInView}>{children}</ul>
      {add
        ? (
          <button type="button" class="frame-hit is-add" data-pick="" aria-label={add.label} title={add.label} onClick={add.press}>
            <Icon name="plus" size={16} />
          </button>
        )
        : <span />}
    </section>
  );
}

// ───────────── the island ─────────────

function Island() {
  const [shelf, dispatch] = useReducer(reduceShelf, SHELF_CLOSED);
  const send = (e: ShelfEvent) => dispatch(e);
  const shown = shelfShown(shelf);
  const isle = useRef<HTMLElement>(null);
  const shelfEl = useRef<HTMLDivElement>(null);
  const orb = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shelfId = useId();

  const apps = frameApps.value.filter((a) => a.app.enabled);
  const f = focused.value;
  const appId = f?.appId ?? null;
  const lists = frameLists.value;
  const rows = focusedRows(lists, appId);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  // The mock's order: the lists every app shares (tabs, chats) first, then the focused app's own; Apps last.
  const sharedLists = lists.filter((l) => GLOBAL_KINDS.has(l.kind));
  const appLists = lists.filter((l) => !GLOBAL_KINDS.has(l.kind));
  // The "+" ends the first list holding an app's rows (its tabs or its chats), the list that app's "new" action adds to.
  const newOf = useNewActionOf();
  const adds = new Map<ChromeList["kind"], { label: string; press: () => void }>();
  const claimed = new Set<string>();
  for (const l of [...sharedLists, ...appLists]) {
    const owner = l.entries[0]?.appId;
    if (owner === undefined || claimed.has(owner)) continue;
    claimed.add(owner);
    const a = newOf(owner);
    if (a) adds.set(l.kind, a);
  }
  // Busy means kind "working", as the sidebar's `data-working` does; "done" fades, "needs"/"listening" are not busy.
  const working = apps.some((a) => a.working);
  // The well hosts the pane whose field is hosted (the Browser), focused or not: under "focused" that is the last pane with a bar
  // (at most one), so another pane taking focus leaves the Browser's address in place. With none hosted it shows the focused title.
  // The well mounts its field only once a band is hosted, and bands are hosted only after the toolbar's messages are
  // wired, so the island wires them itself (FrameField does the same in the other frames).
  useLayoutEffect(() => { wireToolbar(); }, []);
  const [band] = hostedBands.value.values();
  const hosted = band ? findItem(layout.value, band.itemId) ?? null : null;
  const loading = !!band?.state.loading;
  const kind = appId === BROWSER ? "browser" : appId === AGENT ? "agent" : "app";
  const name = frameUserName.value;
  const context = frameContextName.value;
  const palette = formatShortcut("Mod+K");
  const split = useSplit();

  const stopTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stopTimer, []);

  // While showing: a press outside the island closes it; Escape closes it and returns focus to the pearl, unless a menu or
  // dialog opened from the shelf took the key first.
  useLayoutEffect(() => {
    if (!shown) return;
    const down = (e: PointerEvent) => {
      if (isle.current?.contains(e.target as Node)) return;
      if (e.target instanceof Element && e.target.closest(LAYERS)) return;
      send({ type: "stage" });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const handled = e.defaultPrevented || layerOpen();
      send({ type: "escape", handled });
      if (handled) return;
      e.preventDefault();
      orb.current?.focus();
    };
    // A press on an app's page lands in its iframe, out of this document's sight: the shell only sees the window lose focus
    // with the iframe as its active element. Another OS window taking focus leaves the active element where it was.
    let check = 0;
    const blur = () => {
      cancelAnimationFrame(check);
      check = requestAnimationFrame(() => { if (document.activeElement instanceof HTMLIFrameElement) send({ type: "stage" }); });
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("blur", blur);
      cancelAnimationFrame(check);
    };
  }, [shown]);

  const focusOut = (e: FocusEvent) => {
    if (!shown) return;
    const to = e.relatedTarget;
    // Focus going nowhere (the window blurring, a press on blank page) is the stage press's business, not this one's.
    if (!(to instanceof Element)) return;
    send({ type: "focusout", inside: !!isle.current?.contains(to) || !!to.closest(LAYERS) });
  };
  // A mouse resting on the pearl opens the shelf after the mock's delay; touch and pens never do.
  const rest = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || !window.matchMedia(RESTING).matches) return;
    stopTimer();
    timer.current = setTimeout(() => { timer.current = null; send({ type: "rest" }); }, HOVER_DELAY);
  };
  const leave = () => {
    stopTimer();
    const active = document.activeElement;
    send({ type: "leave", keep: (!!active && !!shelfEl.current?.contains(active)) || layerOpen() });
  };
  // Choosing a pill (or a "+") folds the shelf away; focus goes back to the pearl first, so it is never left inside it.
  const shelfClick = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || !e.target.closest("[data-pick]")) return;
    if (document.activeElement && shelfEl.current?.contains(document.activeElement)) orb.current?.focus();
    send({ type: "pick" });
  };
  // Bound on the shelf rather than as a handler on a static element; it only reacts to the pills' own buttons.
  useEffect(() => {
    const el = shelfEl.current;
    if (!el) return;
    el.addEventListener("click", shelfClick);
    return () => el.removeEventListener("click", shelfClick);
  }, []);
  const toggle = () => { stopTimer(); send({ type: "toggle" }); };

  const pick = (e: SbEntry) => void activate(e);
  const listRow = (l: ChromeList) => (
    <Row key={l.kind} title={l.title} kind={l.kind} add={adds.get(l.kind) ?? null}>
      {l.entries.map((e) => <Pill key={keyOf(e)} e={e} current={keyOf(e) === currentKey} onPick={pick} />)}
    </Row>
  );

  return (
    <section ref={isle} class="is-isle" data-glass="" data-glass-id="island-isle" aria-label="Controls" data-mini-region="shell.sidebar" data-mini-region-label="Island"
      data-open={shown ? "" : undefined} data-working={working ? "" : undefined} data-busy={working || loading ? "" : undefined}
      data-app={kind} onFocusOut={focusOut} onPointerLeave={leave}>
      <div ref={shelfEl} id={shelfId} class="is-shelf" inert={!shown}>
        <div class="is-rows">
          <nav aria-label="Everything open">
            {sharedLists.map(listRow)}
            {appLists.map(listRow)}
            <Row title="Apps" kind="apps" add={null}>
              {apps.map((a) => <AppPill key={a.app.id} entry={a} />)}
            </Row>
          </nav>
          <div class="is-foot">
            <AccountMenuButton class="is-me" label={`${name}${context ? `, ${context}` : ""}. Account and organisation`} title={name}>
              <b class="is-av" aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "?"}</b>
              <span>{name}{context && <small>{context}</small>}</span>
            </AccountMenuButton>
            <button type="button" class="is-key" aria-label="Search everything" title={`Search everything (${palette})`} onClick={openPalette}>
              <Icon name="search" size={16} />
              <span>Search</span>
              <kbd>{palette}</kbd>
            </button>
          </div>
        </div>
      </div>
      {/* The island's bare ground drags the window: off macOS a lone Browser has no pane tag, so it is the one surface always there. */}
      <div class="is-bar" data-window-drag="">
        <button ref={orb} type="button" class="frame-hit is-orb" aria-expanded={shown} aria-controls={shelfId}
          aria-label={shown ? "Close tabs, chats and apps" : "Open tabs, chats and apps"} title="Everything open"
          onClick={toggle} onPointerEnter={rest} onPointerLeave={stopTimer}>
          <i aria-hidden="true" />
        </button>
        {/* The well is `display: contents`: a press on the hosted navigation or address (capture, so its own press still follows) focuses the pane they belong to. */}
        <div class="is-well" data-hosted={hosted ? "" : undefined}
          onPointerDownCapture={hosted && f?.id !== hosted.id ? () => focusView(hosted.id) : undefined}>
          {hosted
            ? <FrameField item={hosted} class="is-field" variant="bare" nav="is-nav" tabChip={false} keepItems />
            : <span class="is-ttl" title={f ? viewTitle(f) || itemTitle(f).app : undefined}>{f ? viewTitle(f) || itemTitle(f).app : ""}</span>}
        </div>
        <div class="is-tools">
          {split && (
            <button type="button" class="frame-hit is-ib" aria-label={split.label} title={split.label} aria-pressed={split.on} onClick={split.press}>
              <Icon name="split" size={18} />
            </button>
          )}
          <FrameMenuButton class="frame-hit is-ib"><Icon name="layers" size={18} /></FrameMenuButton>
          <MoreActionsButton class="frame-hit is-ib">
            <Icon name="more" size={18} />
          </MoreActionsButton>
        </div>
      </div>
    </section>
  );
}

export function IslandChrome() {
  return <><Island /><WindowCaption /></>;
}

// ───────────── a pane head: the tag, a glass pill with the app and its title ─────────────

export function IslandPaneHead({ item, focusedPane, multi, onPointerDown }: PaneHeadProps) {
  const app = itemTitle(item).app;
  const title = viewTitle(item);
  // A Browser on its own needs no tag: the island's field has its address.
  if (!multi && item.appId === BROWSER) return null;
  const body = (
    <>
      <i class="is-dot" aria-hidden="true" />
      <span class="is-app" title={longTip(app)}>{app}</span>
      {title && title !== app && <span class="is-tt" title={longTip(title)}>{title}</span>}
    </>
  );
  // With two sides each tag focuses its side (a press, or the keyboard) and drags it; alone it only names the view.
  return (
    <div class="is-head" data-window-drag="" data-multi={multi ? "" : undefined} data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
      {multi
        ? (
          <button type="button" class="is-tag" aria-current={focusedPane ? "true" : undefined} aria-label={title && title !== app ? `${app}, ${title}` : app}
            title="Drag to move this view" onPointerDown={onPointerDown} onClick={() => focusView(item.id)}>
            {body}
          </button>
        )
        : <h2 class="is-tag" onPointerDown={onPointerDown}>{body}</h2>}
    </div>
  );
}

/** No top bar: the window drags from the band above the stage, which also keeps the stage clear of the window buttons. */
function IslandFrameChrome() {
  return <><WindowBand /><IslandChrome /></>;
}

export const island: FrameDef = { id: "island", Chrome: IslandFrameChrome, PaneHead: IslandPaneHead, field: "focused" };
