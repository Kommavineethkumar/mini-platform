// Island, the frame of the Pearl pack (ui/mock/designs/pearl.*): no sidebar and no top bar. One glass island floats at the
// bottom: the pearl button, the focused pane's hosted field (its navigation and address in the well) and the tools; above them a
// shelf of pill rows (Tabs, Chats, the focused app's own lists, Apps, then the profile and the search key) folds open upward.
// Grey glass and black ink at rest; colour only where something is alive: the pearl turns and the rim lights while an app works.
// Each pane head is a glass tag with the app and its title. Styles: island.css, all under :root[data-frame="island"].
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), everything it reads is a shared model
// (../model.ts); the shelf's open/close rules are ./shelf.ts.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useReducer, useRef } from "preact/hooks";
import { Icon, longTip } from "@mini/kit";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { focusView, itemTitle } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, MoreActionsButton, openPalette, useAppButton, useSplit, WindowBand } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField } from "../FrameField";
import { rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { appStatusLabel, BROWSER_APP, entryHint, layerOpen, paneKind, RowRun, SplitButton, TabCloseButton, useDismissLayer, useFrameLists, useHostedBand } from "../shared";
import { HOVER_DELAY, SHELF_CLOSED, reduceShelf, shelfShown, type ShelfEvent } from "./shelf";
/** Only a mouse opens the shelf by resting; never touch or a pen. */
const RESTING = "(hover: hover) and (pointer: fine)";

// ───────────── the shelf's pills ─────────────

/** A row's pill: its dot (current, working, new), its title, and for a tab a close control. */
function Pill({ e, current, onPick }: { e: SbEntry; current: boolean; onPick: (e: SbEntry) => void }) {
  const hint = entryHint(e);
  return (
    <li class="is-pl" data-on={current ? "" : undefined} data-st={rowState(e)}>
      <button type="button" class="is-hit" data-pick="" title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <i class="is-pd" aria-hidden="true" />
        <span>{e.title}</span>
        <RowRun e={e} />
      </button>
      <TabCloseButton entry={e} class="is-x" size={12} stroke={2.4} />
    </li>
  );
}

/** An app's pill: press, drag, context menu and attention as in the sidebar; open elsewhere, working and new marks. */
function AppPill({ entry }: { entry: ChromeApp }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = appStatusLabel(entry, needs);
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

  const { f, appId, globalLists: sharedLists, ownLists: appLists, currentKey, activate, adds, apps, name, context, palette } = useFrameLists();
  // Busy means kind "working", as the sidebar's `data-working` does; "done" fades, "needs"/"listening" are not busy.
  const working = apps.some((a) => a.working);
  // The well hosts the pane whose field is hosted (the Browser), focused or not: under "focused" that is the last pane with a bar
  // (at most one), so another pane taking focus leaves the Browser's address in place. With none hosted it shows the focused title.
  const { hosted, loading } = useHostedBand();
  const kind = paneKind(appId);
  const split = useSplit();

  const stopTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stopTimer, []);

  // While showing: a press outside the island closes it; Escape closes it and returns focus to the pearl, unless a menu or
  // dialog opened from the shelf took the key first.
  const focusOut = useDismissLayer(shown, {
    container: isle,
    opener: orb,
    allowLayerClicks: true,
    closeOnIframeBlur: true,
    onStage: () => send({ type: "stage" }),
    onEscape: (handled) => send({ type: "escape", handled }),
    onFocusOut: (inside) => send({ type: "focusout", inside }),
  });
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
          <SplitButton split={split} class="frame-hit is-ib" size={18} />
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
  if (!multi && item.appId === BROWSER_APP) return null;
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
