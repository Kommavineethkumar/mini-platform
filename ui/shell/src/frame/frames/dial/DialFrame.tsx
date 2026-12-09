// Dial, the frame of the Dial pack (ui/mock/designs/dial.*): no sidebar and no top band. A round hub floats over the window's
// bottom-left corner (bottom-right with `corner`) with a ring of ticks around it, one per tab and chat. Pressing it fans the apps
// out on one arc and the actions (New tab, New chat, Search everything, the profile) on a wider one, and opens a card of the
// lists beside them. Each pane head is a slim line: the side button when split, Browser's field in a well, then the tools.
// Neutral greys; the accent only where something is current or working. Styles: dial.css, all under :root[data-frame="dial"].
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), everything it reads is a shared model
// (../model.ts); the ring's ticks, the arcs' angles, the open/close rules and the arc keys are ./dial.ts.
import type { ComponentChildren, RefObject } from "preact";
import { useId, useLayoutEffect, useReducer, useRef } from "preact/hooks";
import { AppIcon, Icon, formatShortcut } from "@mini/kit";
import { api } from "../../../api/client";
import { categoryIcon, openApp } from "../../../state/launcher";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { focused, focusView, itemTitle, setMode } from "../../../state/store";
import { layoutMode } from "../../../state/layoutMode";
import { resumeShown } from "../../ResumeStrip";
import { packById, themePackPref } from "../../../state/themePack";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, MoreActionsButton, openPalette, useAppButton, useNewActionOf, trafficProps, useSplit, WindowBand } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField } from "../FrameField";
import { focusedRows, frameApps, frameContextName, frameLists, frameUserName, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useOptimisticCurrent } from "../useCurrent";
import { ARCS_WIDE, actionSpots, appSpots, arcKey, reduceDial, ringTicks, type ArcSpot, type DialEvent } from "./dial";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
/** The lists shown from every app (Tabs, Chats); they come before the focused app's own lists, as the mock orders them. */
const GLOBAL_KINDS = new Set<SbEntry["kind"]>(["tab", "chat"]);
/** A kit menu, list or dialog layered over the page (found by role: they render through the kit's portal). One opened from the
 *  dial (the profile's menu, an app's context menu) takes Escape and focus before the dial does. */
const LAYERS = ["menu", "listbox", "dialog"].map((r) => `[role="${r}"]`).join(", ");
const layerOpen = (): boolean => document.querySelector(LAYERS) !== null;
/** The pressable items of one arc, in order: the first button of each of its spots (an app's update mark comes after it). */
const ARC_ITEMS = ":scope > .dl-it > button:first-child";

// ───────────── the ring ─────────────

/** The hub's ring: a rim and one tick per tab and chat, the current ones long and in the accent. */
function Ring({ entries }: { entries: readonly SbEntry[] }) {
  const ticks = ringTicks(entries.map((e) => ({ e, on: !!e.selected })));
  const n = ticks.length;
  return (
    <svg class="dl-ring" viewBox="-34 -34 68 68" aria-hidden="true">
      <circle class="dl-rim" r="26.5" />
      {ticks.map(({ e, on }, k) => (
        <line key={keyOf(e)} class="dl-tk" data-on={on ? "" : undefined} transform={`rotate(${((k * 360) / n).toFixed(2)})`}
          y1={on ? -25 : e.kind === "tab" ? -28 : -29} y2={-33} />
      ))}
    </svg>
  );
}

// ───────────── the arcs ─────────────

/** One spot on an arc: its angle, radius and place in the stagger, as the mock's custom properties. */
function Spot({ at, i, children }: { at: ArcSpot; i: number; children: ComponentChildren }) {
  return <span class="dl-it" data-ring={at.ring} style={{ "--a": `${at.angle.toFixed(1)}deg`, "--i": String(i) }}>{children}</span>;
}

/** An app on the inner arc: press, drag, context menu and attention as in the sidebar; open elsewhere, working and new marks. */
function AppItem({ entry, at, i }: { entry: ChromeApp; at: ArcSpot; i: number }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${open ? ", open" : ""}${working ? ", working" : needs ? ", needs attention" : ""}`;
  return (
    <Spot at={at} i={i}>
      <button type="button" class="frame-hit dl-b" data-pick="" aria-label={label} title={label} aria-current={current ? "true" : undefined}
        data-st={working ? "working" : needs ? "new" : open && !current ? "open" : undefined} {...props}>
        <AppIcon src={api.iconUrl(app.id)} size={18} fallback={categoryIcon(app)} />
      </button>
      <UpdateButton appId={app.id} class="dl-upd" />
      {menu}
    </Spot>
  );
}

/**
 * Arrow keys, Home and End move along one arc; Tab leaves it. The arc keeps one tab stop, the item last moved to (a roving
 * tabindex), so Tab goes hub, apps, actions, card. Set on the DOM: the profile's button is the shared AccountMenuButton.
 */
function useRoving(box: RefObject<HTMLElement>) {
  const at = useRef(0);
  const items = (): HTMLElement[] => (box.current ? [...box.current.querySelectorAll<HTMLElement>(ARC_ITEMS)] : []);
  useLayoutEffect(() => {
    const list = items();
    const pick = Math.min(at.current, list.length - 1);
    for (const [k, el] of list.entries()) el.tabIndex = k === pick ? 0 : -1;
  });
  const onKeyDown = (e: KeyboardEvent) => {
    const list = items();
    const from = e.target instanceof HTMLElement ? list.indexOf(e.target) : -1;
    if (from < 0) return;
    const to = arcKey(e.key, from, list.length);
    if (to === null) return;
    e.preventDefault();
    for (const [k, el] of list.entries()) el.tabIndex = k === to ? 0 : -1;
    at.current = to;
    list[to]?.focus();
  };
  const onFocusIn = (e: FocusEvent) => {
    const k = e.target instanceof HTMLElement ? items().indexOf(e.target) : -1;
    if (k >= 0) at.current = k;
  };
  return { onKeyDown, onFocusIn };
}

// ───────────── the card ─────────────

/** A row of the card: its dot (current, working, new), its title and hint, and for a tab a close control. */
function CardRow({ e, current, onPick, onClose }: { e: SbEntry; current: boolean; onPick: (e: SbEntry) => void; onClose: (e: SbEntry) => void }) {
  return (
    <li data-on={current ? "" : undefined} data-st={rowState(e)}>
      <button type="button" class="dl-row" data-pick="" data-key={keyOf(e)} title={e.subtitle ? `${e.title}, ${e.subtitle}` : e.title}
        aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <i class="dl-pd" aria-hidden="true" />
        <span class="dl-rt">{e.title}</span>
        {e.subtitle && <em>{e.subtitle}</em>}
      </button>
      {e.kind === "tab" && (
        <button type="button" class="frame-hit dl-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => onClose(e)}>
          <Icon name="x" size={14} stroke={2} />
        </button>
      )}
    </li>
  );
}

/** One of the card's sections: its heading on the mock's ruler, the owning app's "new" action, and its rows. */
function Section({ title, add, children }: { title: string; add: { label: string; press: () => void } | null; children: ComponentChildren }) {
  return (
    <section class="dl-sec">
      <h3>
        <span>{title}</span>
        {add && (
          <button type="button" class="frame-hit dl-add" data-pick="" aria-label={add.label} title={add.label} onClick={add.press}>
            <Icon name="plus" size={14} />
          </button>
        )}
      </h3>
      <ul aria-label={title}>{children}</ul>
    </section>
  );
}

// ───────────── the dial ─────────────

function Dial() {
  const [open, dispatch] = useReducer(reduceDial, false);
  const send = (e: DialEvent) => dispatch(e);
  const root = useRef<HTMLElement>(null);
  const hub = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLElement>(null);
  const outer = useRef<HTMLElement>(null);
  const fanId = useId();
  const innerKeys = useRoving(inner);
  const outerKeys = useRoving(outer);
  const right = packById(themePackPref.value)?.options.corner === "bottom-right";

  const apps = frameApps.value.filter((a) => a.app.enabled);
  const f = focused.value;
  const appId = f?.appId ?? null;
  const here = apps.find((a) => a.app.id === appId)?.app ?? null;
  const lists = frameLists.value;
  const rows = focusedRows(lists, appId);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  // The mock's order: the lists every app shares (tabs, chats) first, then the focused app's own. The shell has no bookmarks.
  const sharedLists = lists.filter((l) => GLOBAL_KINDS.has(l.kind));
  const appLists = lists.filter((l) => !GLOBAL_KINDS.has(l.kind) && l.entries.some((e) => e.appId === appId));
  // A section's "+" is the "new" action of the app that owns its rows, once per app (its first list), as the island does.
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
  const newTab = newOf(BROWSER);
  const newChat = newOf(AGENT);
  // Busy means kind "working", as the sidebar's `data-working` does; "done" fades, "needs"/"listening" are not busy.
  const working = apps.some((a) => a.working);
  const name = frameUserName.value;
  const context = frameContextName.value;
  const palette = formatShortcut("Mod+K");

  // While open: a press outside the dial closes it; Escape closes it and returns focus to the hub, unless a menu opened from
  // the dial took the key first.
  useLayoutEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (root.current?.contains(e.target as Node)) return;
      if (e.target instanceof Element && e.target.closest(LAYERS)) return;
      send({ type: "stage" });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const handled = e.defaultPrevented || layerOpen();
      send({ type: "escape", handled });
      if (handled) return;
      e.preventDefault();
      hub.current?.focus();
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
  }, [open]);

  const focusOut = (e: FocusEvent) => {
    if (!open) return;
    const to = e.relatedTarget;
    // Focus going nowhere (the window blurring, a press on blank page) is the stage press's business, not this one's.
    if (!(to instanceof Element)) return;
    send({ type: "focusout", inside: !!root.current?.contains(to) || !!to.closest(LAYERS) });
  };
  // Choosing an app, an action or a row folds the dial away; focus goes back to the hub first, so it is never left inside it.
  // Bound as a capture on the dial rather than a handler per item; it only reacts to the items' own buttons.
  const pickCapture = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || !e.target.closest("[data-pick]")) return;
    if (document.activeElement && root.current?.contains(document.activeElement) && document.activeElement !== hub.current) hub.current?.focus();
    send({ type: "pick" });
  };
  // Closing a tab keeps the card open; focus moves to the first row left, never onto the row going away.
  const closeTab = (e: SbEntry) => {
    const gone = keyOf(e);
    const next = [...(card.current?.querySelectorAll<HTMLElement>(".dl-row") ?? [])].find((el) => el.dataset.key !== gone);
    (next ?? hub.current)?.focus();
    send({ type: "close-tab" });
    void closeEntry(e);
  };
  const pick = (e: SbEntry) => void activate(e);
  const section = (l: ChromeList) => (
    <Section key={l.kind} title={l.title} add={adds.get(l.kind) ?? null}>
      {l.entries.map((e) => <CardRow key={keyOf(e)} e={e} current={keyOf(e) === currentKey} onPick={pick} onClose={closeTab} />)}
    </Section>
  );

  // The outer arc's actions: New tab and New chat only where Browser and the Agent declare them, then search and the profile.
  const actions: { key: string; button: ComponentChildren }[] = [];
  if (newTab) {
    actions.push({ key: "tab", button: (
      <button type="button" class="frame-hit dl-b" data-pick="" data-plus="" aria-label={newTab.label} title={newTab.label} onClick={newTab.press}>
        <Icon name="window" size={18} />
      </button>
    ) });
  }
  if (newChat) {
    actions.push({ key: "chat", button: (
      <button type="button" class="frame-hit dl-b" data-pick="" data-plus="" aria-label={newChat.label} title={newChat.label} onClick={newChat.press}>
        <Icon name="agent" size={18} />
      </button>
    ) });
  }
  actions.push({ key: "search", button: (
    <button type="button" class="frame-hit dl-b" data-pick="" aria-label="Search everything" title={`Search everything (${palette})`} onClick={openPalette}>
      <Icon name="search" size={18} />
    </button>
  ) });
  // The profile opens its own menu, which then holds focus and Escape; it does not fold the dial (no data-pick).
  actions.push({ key: "me", button: (
    <AccountMenuButton class="frame-hit dl-b dl-me" label={`${name}${context ? `, ${context}` : ""}. Account and organisation`} title={name}>
      <b aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "?"}</b>
    </AccountMenuButton>
  ) });
  // The workspace menu (Library, Settings, layout) also rests in the dial: a pane head carries it only for the focused pane, so with
  // no pane on the stage (all closed) there would be no way to it. Here it is always one press from the hub.
  actions.push({ key: "menu", button: (
    <DialMenu class="frame-hit dl-b" />
  ) });
  const appAt = appSpots(apps.length, ARCS_WIDE, right);
  const actionAt = actionSpots(actions.length, ARCS_WIDE, right);
  const hubLabel = open ? "Close the dial" : here ? `Open the dial. In ${here.manifest.name}` : "Open the dial";

  return (
    <section ref={root} class="dl" aria-label="Controls" data-mini-region="shell.sidebar" data-mini-region-label="Dial"
      data-open={open ? "" : undefined} data-working={working ? "" : undefined} onFocusOut={focusOut} onClickCapture={pickCapture}>
      <i class="dl-guide" aria-hidden="true" />
      <i class="dl-guide dl-wide" aria-hidden="true" />
      {/* The hub comes first in the DOM so Tab goes hub, apps, actions, card; its z-index keeps it drawn above the ring and the fan. */}
      <button ref={hub} type="button" class="frame-hit dl-hub" aria-expanded={open} aria-controls={fanId} aria-label={hubLabel} title={hubLabel}
        onClick={() => send({ type: "toggle" })}>
        {here ? <AppIcon src={api.iconUrl(here.id)} size={22} fallback={categoryIcon(here)} /> : <Icon name="grid" size={22} />}
      </button>
      <div id={fanId} class="dl-fan" inert={!open}>
        <nav ref={inner} class="dl-arc" aria-label="Apps" onKeyDown={innerKeys.onKeyDown} onFocusIn={innerKeys.onFocusIn}>
          {apps.map((a, k) => {
            const at = appAt[k];
            return at ? <AppItem key={a.app.id} entry={a} at={at} i={Math.min(k, 5)} /> : null;
          })}
        </nav>
        <section ref={outer} class="dl-arc" aria-label="Actions" onKeyDown={outerKeys.onKeyDown} onFocusIn={outerKeys.onFocusIn}>
          {actions.map((a, k) => {
            const at = actionAt[k];
            return at ? <Spot key={a.key} at={at} i={6 + k}>{a.button}</Spot> : null;
          })}
        </section>
        <div ref={card} class="dl-card">
          <nav aria-label="Everything open">
            {sharedLists.map(section)}
            {appLists.map(section)}
          </nav>
        </div>
      </div>
      {/* Liquid Glass: the ring's ticks sit on the bare window, so a disc of glass sits under them (it does not turn with the ring). */}
      <i class="dl-glass" data-glass="" data-glass-id="dial-ring" data-glass-radius="34" aria-hidden="true" />
      <Ring entries={sharedLists.flatMap((l) => l.entries)} />
    </section>
  );
}

/** The workspace menu's button, the same 18px layers glyph in the pane head and in the dial. */
function DialMenu({ class: cls }: { class: string }) {
  return <FrameMenuButton class={cls}><Icon name="layers" size={18} stroke={1.6} /></FrameMenuButton>;
}

export function DialChrome() {
  return <><Dial /><WindowCaption /></>;
}

// ───────────── a pane head: the side button, the field in its well, the tools ─────────────

/**
 * Shows "Agent is working" while the focused pane's app has a working island entry, for any app (the mock shows it only for the
 * Agent because the Agent is the only app there that publishes one, and in the shell any app can), and never inside the Agent's
 * own pane, which shows its own work.
 */
function WorkingStatus({ item }: { item: PaneHeadProps["item"] }) {
  const entry = frameApps.value.find((a) => a.app.id === item.appId);
  if (!entry?.working || item.appId === AGENT) return null;
  const label = `${entry.app.manifest.name} is working`;
  return (
    <button type="button" class="frame-hit dl-status" aria-label={label} title={label} onClick={() => openApp(entry.app)}>
      <i aria-hidden="true" /><span>{label}</span>
    </button>
  );
}

export function DialPaneHead({ item, focusedPane, multi, pos, onPointerDown }: PaneHeadProps) {
  const app = itemTitle(item).app;
  const title = viewTitle(item) || app;
  // The shared toggle reads the mode the window's width allows; panes can still be on screen past it (a window narrowed under a
  // split, or `layoutColumns.2` at 1000px), and then the way back to one pane has to stay on every head.
  const split = useSplit() ?? (multi ? { on: true, label: "One pane", press: () => setMode(1) } : null);
  const entry = frameApps.value.find((a) => a.app.id === item.appId);
  const kind = item.appId === BROWSER ? "browser" : item.appId === AGENT ? "agent" : "app";
  return (
    <div class="dl-head" data-window-drag="" {...(pos === "first" || !pos ? trafficProps() : {})} data-app={kind} data-focused={multi && focusedPane ? "" : undefined} data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
      {multi && (
        <button type="button" class="frame-hit dl-side" aria-current={focusedPane ? "true" : undefined} aria-label={title && title !== app ? `${app}, ${title}` : app}
          title="Drag to move this view" onPointerDown={onPointerDown} onClick={() => focusView(item.id)}>
          {entry ? <AppIcon src={api.iconUrl(entry.app.id)} size={16} fallback={categoryIcon(entry.app)} /> : <Icon name="grid" size={16} />}
        </button>
      )}
      <FrameField item={item} class="dl-well" variant="bare" nav="dl-nav" fallback={<span class="dl-well dl-ttl window-drag-space" title={title}>{title}</span>} />
      <div class="dl-tools">
        {focusedPane && <WorkingStatus item={item} />}
        {split && (
          <button type="button" class="frame-hit dl-ib" aria-label={split.label} title={split.label} aria-pressed={split.on} onClick={split.press}>
            <Icon name="split" size={18} stroke={1.6} />
          </button>
        )}
        {(focusedPane || !multi) && <DialMenu class="frame-hit dl-ib" />}
        <MoreActionsButton class="frame-hit dl-ib">
          <Icon name="more" size={18} stroke={1.6} />
        </MoreActionsButton>
      </div>
    </div>
  );
}

/**
 * No top bar: the window drags from the first pane's head, which keeps clear of the window buttons, so the stage starts at the
 * window's top as the mock's does. Where there is no head to do that (no pane on the stage, a single-surface layout mode) or a
 * strip would sit at the buttons (the restored-layout strip), the window band returns and drops the stage below them.
 */
function DialFrameChrome() {
  const band = !focused.value || layoutMode.value !== "shell" || resumeShown.value;
  return <>{band && <WindowBand />}<DialChrome /></>;
}

export const dial: FrameDef = { id: "dial", Chrome: DialFrameChrome, PaneHead: DialPaneHead, field: "pane" };
