// Compact horizontal tab strip inside the Browser. Shown only when Mini's own sidebar is not showing the tabs (see Main).
import { Fragment } from "preact";
import { memo } from "preact/compat";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useComputed } from "@preact/signals";
import { Icon, IconButton, MenuGroup, MenuItem, MenuSep, formatShortcut, isApplePlatform, useListMotion, useMenuGroups, useScrollEdges, useStripRoom } from "@mini/kit";
import { MiniApiError } from "@mini/sdk";
import { canPlace, type Owners } from "../core/ownership";
import { RENAME_ACTION, RENAME_GROUP_ACTION, RENAME_RESET_ACTION, SNOOZE_CHANGE, SNOOZE_PICK, tabActions, type SidebarAction } from "../core/sidebar";
import { SNOOZE_PRESETS } from "../core/snooze";
import { findTab, findTabIndex, tabSummary } from "../core/tabs";
import { tabMenuKey } from "../core/tabMenuKeys";
import { isWebUrl } from "../core/url";
import { handleSidebarCommand } from "../sidebar";
import { quietToast } from "../live";
import { mini } from "../mini";
import { activeTab, instanceId, tabs } from "../state";
import { allowTabDrop, dropTab, endTabDrag, moveTabBeside, startTabDrag } from "../tabDrag";
import { audible, engineOfTab, owners, pages, preconnectUrl, retryTabMute, setTabMuted, tabMuteStatus } from "../pages";
import { sharing } from "../pageSharing";
import type { Group, Tab } from "../core/types";
import { engines, menuCtx } from "../engines/registry";
import { activate, newTab, newTabInSplit } from "../tabActions";
import { closeTabWithUndo } from "../closeUndo";
import { openLinksOn } from "../groupBack";
import { anchorBelow, Popup, SiteTile, titleOf } from "./common";
import { askingLines } from "../askPulse";
import { stripAsking } from "../core/askPulse";
import { focusFell } from "./focusFell";
import { AskEdgeButton, revealChip, useAskEdges } from "./AskEdge";
import { RenameTabDialog } from "./RenameTabDialog";
import { SLEEP_MARK, SLEEP_TITLE } from "../core/sleepWake";
import { groupTabRows, tabRowIcon } from "../core/tabMenuGroups";

type StripFocusKey = "ArrowLeft" | "ArrowRight" | "Home" | "End";
/** What Chrome and Firefox use to move a tab, and beside Ctrl+Page Up and Ctrl+Page Down, which go to the tab before and after. */
const MOVE_TAB_KEYS = "Control+Shift+PageUp Control+Shift+PageDown";
type StripMenu = { id: string; x: number; y: number; keyboardOpener?: HTMLElement };
/** Option on a Mac, Alt elsewhere: the key that makes the + button open its tab in a split. */
const ALT = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌥" : "Alt";
const TAB_MENU_WIDTH = 220;
/** The widest a tab gets in the strip, with the gap beside it (styles.css, .br-chip). */
const TAB_ROOM = 192;
/** Tab menu rows shown at rest; every other row waits behind "More…", by itself or in a group (core/tabMenuGroups.ts), and Close stays last. */
const DAILY_TAB_IDS = new Set(["pause", "resume", "takeover", "home", "place", "pin", "unpin", "duplicate", "copyLink", "readLater", "unsnooze"]);
/** The Browser's own picker of a time comes right after its short choices, only here: the sidebar's menus open the shell's. */
function withSnoozePick(list: SidebarAction[]): SidebarAction[] {
  const last = list.some((a) => a.id === SNOOZE_CHANGE) ? SNOOZE_CHANGE : `snooze:${SNOOZE_PRESETS.at(-1)?.id}`;
  return list.flatMap((a) => (a.id === last ? [a, { id: SNOOZE_PICK, label: "Pick a time or repeat…" }] : [a]));
}
/** Mute or Unmute is a daily row only when the tab is making sound or already muted. */
const dailyTabRow = (id: string, t: Tab, sounding: boolean) =>
  DAILY_TAB_IDS.has(id) || ((id === "mute" || id === "unmute") && (sounding || !!t.muted));
/** Engage horizontal window virtualization above this count so 500–5,000+ tabs keep DOM nodes tiny (~25–40). */
export const VIRTUAL_TAB_THRESHOLD = 60;
const EST_TAB_WIDTH = 160;
const VIRTUAL_OVERSCAN = 8;
/** scrollLeft is negative away from the inline start of a right-to-left strip. */
const scrollSign = (el: HTMLElement) => getComputedStyle(el).direction === "rtl" ? -1 : 1;

function shownInStrip(tab: Tab, held: Owners, instance: string, current: string | null | undefined, now = Date.now()) {
  return !tab.peek && !tab.snoozedUntil && (tab.id === current || canPlace(held, tab.id, instance, now));
}

function currentStripTab(id: string): Tab | undefined {
  const tab = findTab(tabs.peek().tabs, id);
  const active = activeTab.peek();
  const current = active?.peek ? active.parentId : active?.id;
  return tab && shownInStrip(tab, owners.peek(), instanceId(), current) ? tab : undefined;
}

function activateStripTab(id: string) {
  if (currentStripTab(id)) void activate(id);
}

function closeStripTab(id: string, trigger?: HTMLElement) {
  if (!currentStripTab(id)) return;
  const strip = trigger === document.activeElement ? trigger?.closest(".br-tabs-row") : null;
  void closeTabWithUndo(id).then(() => {
    if (!strip) return;
    setTimeout(() => {
      // Private, agent and blank tabs can close without offering Undo.
      const doc = strip.ownerDocument;
      // An inactive pane can also report BODY after the button disappears. Leave its sibling's focus alone.
      if (findTab(tabs.peek().tabs, id) || !strip.isConnected || trigger?.isConnected ||
        !doc.hasFocus() || doc.activeElement !== doc.body) return;
      (strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?? strip.querySelector<HTMLElement>('[role="tab"]')
        ?? strip.querySelector<HTMLElement>('button[aria-label="New tab"]'))?.focus();
    }, 0);
  });
}

/**
 * The strip takes no props and reads its own signals, so `memo` keeps it out of the shell's re-renders; each chip is
 * memoised too, so a change to one tab re-renders that chip only (perf plan #3). Above `VIRTUAL_TAB_THRESHOLD` (60 tabs),
 * only the visible scroll window + overscan + active/focused tabs are mounted so 500–5,000+ tabs stay sub-millisecond.
 */
export const TabStrip = memo(function TabStrip() {
  const active = activeTab.value;
  const cur = active?.peek ? active.parentId : active?.id;
  const [menu, paintMenu] = useState<StripMenu | null>(null);
  const activeMenu = useRef<StripMenu | null>(null);
  // The tab menu shows its daily rows at rest; "More…" reveals the rest in place and focuses the first revealed row.
  const [menuMore, setMenuMore] = useState(false);
  const menuGroups = useMenuGroups("browser.tab");
  const firstRevealed = useRef<HTMLDivElement>(null);
  const focusRevealed = useRef(false);
  useLayoutEffect(() => {
    if (!menuMore || !focusRevealed.current) return;
    focusRevealed.current = false;
    const first = firstRevealed.current?.querySelector<HTMLElement>('[role="menuitem"]');
    if (!first) return;
    const owner = first.closest<HTMLElement>('[role="menu"]');
    const ignoreHeldEnter = (e: KeyboardEvent) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); };
    owner?.addEventListener("keydown", ignoreHeldEnter);
    first.focus();
    return () => owner?.removeEventListener("keydown", ignoreHeldEnter);
  }, [menu, menuMore]);
  const openMenu = useCallback((next: StripMenu) => {
    activeMenu.current = next;
    setMenuMore(false);
    paintMenu(next);
  }, []);
  const closeMenu = useCallback((expected: StripMenu) => {
    if (activeMenu.current !== expected) return false;
    activeMenu.current = null;
    paintMenu(null);
    return true;
  }, []);
  useLayoutEffect(() => () => { activeMenu.current = null; }, []);
  // "Rename tab…" asks for the name here, then sends it as one sidebar action; the title is only the field's starting text.
  const [renameAsk, setRenameAsk] = useState<{ id: string; current: string; hasName: boolean; returnFocus?: () => void; sameTab?: () => boolean } | null>(null);
  const returnAfterRename = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (renameAsk) return;
    const restore = returnAfterRename.current;
    returnAfterRename.current = undefined;
    restore?.();
  }, [renameAsk]);
  const rawGroups = tabs.value.groups;
  const groups = useMemo(() => new Map(rawGroups.map((g) => [g.id, g])), [rawGroups]);
  const held = owners.value;
  const local = instanceId();
  const rawTabs = tabs.value.tabs;
  const shown = useMemo(() => {
    // O(1) zero-alloc fast-path when no foreign pane owns tabs and no tabs are peek/snoozed (common 5,000-tab path).
    const summary = tabSummary(rawTabs);
    let hasHeld = false;
    for (const _ in held) { hasHeld = true; break; }
    if (!hasHeld && !summary.hasPeek && summary.snoozedCount === 0) return rawTabs;
    const now = Date.now();
    return rawTabs.filter((t) => shownInStrip(t, held, local, cur, now));
  }, [rawTabs, held, local, cur]);
  const stripRef = useRef<HTMLDivElement>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [scrollWindow, setScrollWindow] = useState<{ left: number; width: number }>({ left: 0, width: 1200 });
  const focusedIndex = useMemo(() => (focusedId ? findTabIndex(shown, focusedId) : -1), [shown, focusedId]);
  const visibleFocusId = shown[focusedIndex]?.id;
  const [focusRequest, setFocusRequest] = useState<{ id: string; from: HTMLElement } | null>(null);
  // Only the explored chip and its actions are sequential stops. Re-enter on the selected chip (or first visible).
  const curIndex = useMemo(() => (cur ? findTabIndex(shown, cur) : -1), [shown, cur]);
  const front = shown[curIndex];
  const curName = front ? titleOf(front) : "";
  const entryId = visibleFocusId ?? (curIndex >= 0 ? shown[curIndex] : shown[0])?.id;
  useLayoutEffect(() => {
    if (focusedId === null || visibleFocusId) return;
    setFocusedId(null);
    const strip = stripRef.current;
    if (!strip?.isConnected || strip.ownerDocument.activeElement !== strip.ownerDocument.body) return;
    // A pane move or external close can remove the focused chip without going through its Close button.
    const chip = entryId && strip.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${CSS.escape(entryId)}"]`);
    (chip || strip.closest(".br-tabs-row")?.querySelector<HTMLElement>('button[aria-label="New tab"]'))?.focus();
  }, [focusedId, visibleFocusId, entryId]);
  const mt = menu ? findTab(shown, menu.id) : undefined;
  useLayoutEffect(() => {
    if (menu && !mt) closeMenu(menu);
  }, [menu, mt, closeMenu]);
  // A tab that closed, went away or turned private or agent-owned takes the rename prompt with it.
  const renaming = renameAsk ? findTab(shown, renameAsk.id) : undefined;
  useLayoutEffect(() => {
    if (renameAsk && (!renaming || renaming.private || renaming.agent)) setRenameAsk(null);
  }, [renameAsk, renaming]);
  // Labs, Ask from where it asked: tabs whose permission card waits for the person (empty with the switch off).
  const asking = askingLines.value;
  // Round forty-eight: a pointer at the strip's edge for an asking chip scrolled out of view (only scrolls to it).
  const virtualized = shown.length > VIRTUAL_TAB_THRESHOLD;
  const moveFocus = useCallback((from: HTMLElement, key: StripFocusKey) => {
    const strip = stripRef.current;
    if (!strip?.contains(from)) return false;
    const fromId = from.dataset.tabId ?? "";
    const index = findTabIndex(shown, fromId);
    if (index < 0 || !currentStripTab(fromId)) return false;
    const forward = key === "Home" || (key !== "End" && (key === "ArrowRight") !== (getComputedStyle(strip).direction === "rtl"));
    const advance = (i: number) => (i + (forward ? 1 : -1) + shown.length) % shown.length;
    let next = key === "Home" ? 0 : key === "End" ? shown.length - 1 : advance(index);
    for (let remaining = shown.length; remaining > 0; remaining--, next = advance(next)) {
      const id = shown[next].id;
      if (!currentStripTab(id)) continue;
      const chip = strip.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`);
      if (chip) chip.focus();
      else setFocusRequest({ id, from });
      return true;
    }
    return false;
  }, [shown]);
  useLayoutEffect(() => {
    if (!focusRequest) return;
    setFocusRequest(null);
    if (document.activeElement !== focusRequest.from || !currentStripTab(focusRequest.from.dataset.tabId ?? "") || !currentStripTab(focusRequest.id)) return;
    stripRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(focusRequest.id)}"]`)?.focus();
  }, [focusRequest]);
  // Moving a tab with the keys: what a drag does, one place at a time. The strip says where it went and the keyboard stays on it.
  const [moved, setMoved] = useState("");
  const movedId = useRef<string | null>(null);
  const moveTab = useCallback((id: string, by: -1 | 1) => {
    const t = currentStripTab(id), at = findTabIndex(shown, id), beside = shown[at + by];
    if (!t || at < 0) return;
    const name = t.private ? "Private tab" : titleOf(t);
    if (!beside) { setMoved(`${name} is already ${by < 0 ? "first" : "last"}.`); return; }
    if (!!beside.pinned !== !!t.pinned) { setMoved("Pinned tabs stay before the others."); return; }
    movedId.current = id;
    void moveTabBeside(id, beside.id, by > 0).then((ok) => { if (ok) setMoved(`Moved ${name} to ${at + by + 1} of ${shown.length}.`); else movedId.current = null; },
      () => { movedId.current = null; quietToast("Browser couldn’t move that tab. Try again."); });
  }, [shown]);
  useLayoutEffect(() => {
    // The moved tab can be taken out of the page and put back at its new place, which drops its focus.
    const id = movedId.current;
    if (id && focusFell()) stripRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)?.focus();
  }, [shown, moved]);
  useLayoutEffect(() => { movedId.current = null; }, [moved]); // said, so the move is over
  const onStripScroll = useCallback(() => {
    const el = stripRef.current;
    if (!el || !virtualized) return;
    const nextLeft = Math.max(0, Math.floor(el.scrollLeft * scrollSign(el) / EST_TAB_WIDTH) * EST_TAB_WIDTH);
    const nextWidth = el.clientWidth || 1200;
    setScrollWindow((prev) => (prev.left === nextLeft && prev.width === nextWidth ? prev : { left: nextLeft, width: nextWidth }));
  }, [virtualized]);
  // Asks for a tab's new name (the menu's "Rename tab…", a double-click, or F2). `keyboardOpener` is where focus returns afterwards.
  const askRename = (id: string, keyboardOpener?: HTMLElement) => {
    const t = currentStripTab(id);
    if (t && !t.private && !t.agent) {
      const opener = keyboardOpener;
      const { account, org, workspace, project } = mini.context ?? {};
      // The chip is reused for whatever tab stands there next, and the account or project may have changed under the prompt.
      const sameTab = opener && (() => {
        const now = mini.context;
        const here = currentStripTab(t.id);
        return !!here && !here.private && !here.agent && opener.dataset.tabId === t.id && !!stripRef.current?.contains(opener) &&
          !opener.closest("[hidden], [inert]") && now?.account === account && now?.org === org &&
          now?.workspace === workspace && now?.project === project;
      });
      const returnFocus = opener && (() => { if (sameTab?.() && opener.ownerDocument.activeElement === opener.ownerDocument.body) opener.focus({ preventScroll: true }); });
      setRenameAsk({ id: t.id, current: titleOf(t), hasName: !!t.name, returnFocus, sameTab });
    }
  };
  const runMenuAction = (menu: StripMenu, action: string) => {
    if (!closeMenu(menu) || !currentStripTab(menu.id)) return;
    if (action === RENAME_ACTION) {
      // The name is asked for first; nothing is sent until Save.
      askRename(menu.id, menu.keyboardOpener);
      return;
    }
    const from = stripRef.current;
    const { account, workspace, project } = mini.context ?? {};
    void handleSidebarCommand("sidebar.action", { id: menu.id, action }).catch(() => {
      const current = mini.context;
      if (from?.isConnected && current?.account === account && current?.workspace === workspace && current?.project === project) {
        quietToast("Browser couldn’t confirm that tab action. Check the tab before trying again.");
      }
    });
  };
  /** Sends the typed name (or, with null, takes the name away). Resolves null when done, else the sentence the prompt shows. */
  const sendRename = async (id: string, name: string | null): Promise<string | null> => {
    const from = stripRef.current;
    const { account, workspace, project } = mini.context ?? {};
    try {
      await handleSidebarCommand("sidebar.action", name === null ? { id, action: RENAME_RESET_ACTION } : { id, action: RENAME_ACTION, name });
      return null;
    } catch (err) {
      const current = mini.context;
      if (!from?.isConnected || current?.account !== account || current?.workspace !== workspace || current?.project !== project) {
        return "The account, workspace or project changed. Check the tab before trying again.";
      }
      // Only the Browser's own refusals (made here, so status 0) are worded for the person; host and storage text is never shown.
      if (err instanceof MiniApiError && err.status === 0 && (err.code === "invalid_input" || err.code === "conflict" || err.code === "not_found")) return err.message;
      return "Browser couldn’t rename that tab. Check the tab before trying again.";
    }
  };
  useLayoutEffect(() => {
    // Keep keyboard switches visible without moving focus out of the address field or page.
    const el = stripRef.current;
    if (!el) return;
    if (virtualized && curIndex >= 0) {
      const targetLeft = curIndex * EST_TAB_WIDTH;
      const viewW = el.clientWidth || 1200;
      const sign = scrollSign(el);
      const start = el.scrollLeft * sign;
      if (targetLeft < start || targetLeft + EST_TAB_WIDTH > start + viewW) {
        el.scrollLeft = sign * Math.max(0, targetLeft - Math.floor(viewW / 2));
        onStripScroll();
      }
    }
    el.querySelector<HTMLElement>('[aria-selected="true"]')?.closest(".br-chip")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    // The tab in front grows when its page names itself: its end and close button stay in sight.
  }, [cur, curName, virtualized, curIndex, onStripScroll]);
  // A closed tab fades where it stood and the rest close up; one that was dropped elsewhere travels there. After the strip has
  // scrolled (above), so every tab goes to where it will really be. The plus button comes last and follows them. Not while only a
  // window of the tabs is drawn.
  const rowRef = useRef<HTMLDivElement>(null);
  useStripRoom(stripRef, shown.length, TAB_ROOM);
  useListMotion(rowRef, [...shown.map((t) => t.id), "plus"], { ready: !virtualized, selector: "[data-flip-key], :scope > .ib" });
  // The strip has no scrollbar, so a side with more tabs past it fades out (styles.css, .br-strip[data-more-x]).
  useScrollEdges(stripRef, shown.length, "x");
  const waiting: Record<string, string> = {};
  for (const id in asking) {
    if (!findTab(shown, id)) continue;
    const line = stripAsking(asking, id, id === cur);
    if (line) waiting[id] = line;
  }
  const edges = useAskEdges(stripRef, waiting);
  const reveal = (id: string) => { if (stripRef.current) revealChip(stripRef.current, id); };

  const visibleSlots = Math.max(10, Math.ceil((scrollWindow.width || 1200) / EST_TAB_WIDTH));
  const anchorIdx = Math.max(0, Math.min(shown.length - 1, Math.floor(scrollWindow.left / EST_TAB_WIDTH)));
  const startIdx = virtualized ? Math.max(0, anchorIdx - VIRTUAL_OVERSCAN) : 0;
  const endIdx = virtualized ? Math.min(shown.length, anchorIdx + visibleSlots + VIRTUAL_OVERSCAN) : shown.length;
  const mounted = Array.from({ length: endIdx - startIdx }, (_, i) => startIdx + i);
  if (virtualized) {
    // Keep selected and focused chips mounted without replacing the window the user scrolled to.
    const requested = focusRequest ? findTabIndex(shown, focusRequest.id) : -1;
    for (const index of [curIndex, focusedIndex, requested]) {
      if (index >= 0 && !mounted.includes(index)) mounted.push(index);
    }
    mounted.sort((a, b) => a - b);
  }
  const gap = (count: number) => count > 0 &&
    <div aria-hidden="true" style={{ flex: `0 0 ${count * EST_TAB_WIDTH}px`, width: `${count * EST_TAB_WIDTH}px` }} />;

  return (
    <div ref={rowRef} class="br-tabs-row" data-mini-region="tab-strip" data-mini-region-label="Tab strip">
      <div ref={stripRef} class="br-strip" role="tablist" aria-label="Tabs" onScroll={virtualized ? onStripScroll : undefined} onDragOver={allowTabDrop} onDrop={(e) => void dropTab(e)}
        onFocusIn={(e) => {
          // Close and Mute stand beside their tab: focus on one of them is focus on that tab's chip.
          const id = e.target instanceof Element ? tabOfChip(e.target)?.dataset.tabId : undefined;
          setFocusedId(id && currentStripTab(id) ? id : null);
        }}
        onFocusOut={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setFocusedId(null);
        }}>
        {edges.left && <AskEdgeButton edge={edges.left} onReveal={reveal} />}
        {mounted.map((index, i) => {
          const t = shown[index];
          return <Fragment key={t.id}>
            {gap(index - (mounted[i - 1] ?? -1) - 1)}
            <TabChip tab={t} selected={t.id === cur} inTabOrder={t.id === entryId} group={t.group ? groups.get(t.group) : undefined} asking={waiting[t.id] ?? null} pos={index + 1} size={shown.length} onMenu={openMenu} onMoveFocus={moveFocus} onMove={moveTab} onRename={askRename} />
          </Fragment>;
        })}
        {gap(shown.length - (mounted.at(-1) ?? -1) - 1)}
        {edges.right && <AskEdgeButton edge={edges.right} onReveal={reveal} />}
      </div>
      <span class="sr-only" role="status">{moved}</span>
      <IconButton icon="plus" label="New tab" title={`New tab (${ALT}-click: in a split)`} onClick={(e) => (e.altKey ? newTabInSplit() : void newTab())} />
      {menu && mt && (
        <Popup label="Tab options" x={menu.x} y={menu.y} width={TAB_MENU_WIDTH} onClose={() => closeMenu(menu)}>
          {/* "Reset name" is left out of the menu, as in the sidebar's: the rename prompt offers it for a tab that has a name. "Rename group…" is the sidebar's alone for now: it needs a name. */}
          {(() => {
            const listed = withSnoozePick(tabActions(mt, tabs.value, engines.value.length > 1 ? menuCtx(engineOfTab) : undefined, false, undefined, 0, undefined, false, true, undefined, false, undefined, undefined, false, undefined, openLinksOn.value).filter((a) => a.id !== RENAME_RESET_ACTION && a.id !== RENAME_GROUP_ACTION));
            const close = listed.find((a) => a.id === "close");
            const all = listed.filter((a) => a.id !== "close");
            const sounding = audible.value.has(mt.id);
            const daily = all.filter((a) => dailyTabRow(a.id, mt, sounding));
            const rest = all.filter((a) => !dailyTabRow(a.id, mt, sounding));
            // The keys act on the tab in front, so only its menu shows them.
            const keyOf = (id: string): string | undefined => {
              const chord = mt.id === active?.id ? tabMenuKey(id, isApplePlatform()) : undefined;
              return chord ? formatShortcut(chord) : undefined;
            };
            const row = (a: (typeof all)[number]) => <MenuItem key={a.id} icon={tabRowIcon(a.id)} danger={a.destructive} shortcut={keyOf(a.id)} onClick={() => runMenuAction(menu, a.id)}>{a.label}</MenuItem>;
            const waiting = groupTabRows(rest);
            return <>
              {daily.map(row)}
              {rest.length > 0 && (menuMore
                ? <div ref={firstRevealed}>
                  {waiting.single.map(row)}
                  {waiting.single.length > 0 && waiting.groups.length > 0 && <MenuSep />}
                  {waiting.groups.map(({ rows, ...g }) => <MenuGroup key={g.id} {...g} groups={menuGroups}>{rows.map(row)}</MenuGroup>)}
                </div>
                : <MenuItem icon="more" onClick={() => { focusRevealed.current = true; setMenuMore(true); }}>More…</MenuItem>)}
              {close && <><MenuSep /><MenuItem icon={tabRowIcon(close.id)} danger shortcut={keyOf(close.id)} onClick={() => runMenuAction(menu, close.id)}>{close.label}</MenuItem></>}
            </>;
          })()}
        </Popup>
      )}
      {renameAsk && renaming && (
        <RenameTabDialog current={renameAsk.current} url={renaming.url} hasName={renameAsk.hasName} mayRestore={renameAsk.sameTab} onSave={(name) => sendRename(renameAsk.id, name)}
          onReset={() => sendRename(renameAsk.id, null)} onClose={() => setRenameAsk(null)}
          onDismissWithFocus={renameAsk.returnFocus && (() => {
            returnAfterRename.current = renameAsk.returnFocus;
            setRenameAsk(null);
          })} />
      )}
    </div>
  );
});

/** A tab's tooltip: its whole title, which the strip cuts short, over its address. */
const tabTip = (t: Tab) => {
  if (t.private) return "Private tab";
  const name = titleOf(t);
  const asleep = t.sleeping ? ` · ${SLEEP_MARK.toLowerCase()}` : "";
  // One of Mini's own pages (a new tab, History) has no address worth reading: its name is enough.
  if (!isWebUrl(t.url)) return (name || t.url) + asleep;
  return name && name !== t.url ? `${name}\n${t.url}${asleep}` : t.url + asleep;
};

/** The tab of the chip `el` is in: the chip holds the tab and, beside it, the buttons that act on it. */
const tabOfChip = (el: Element | null | undefined) => el?.closest(".br-chip")?.querySelector<HTMLElement>('[role="tab"][data-tab-id]') ?? null;

/** What a screen reader calls a tab: its title, then what its marks show. Its Close and Mute buttons have their own names. */
function useTabName(t: Tab, group: Group | undefined, asking: string | null | undefined): string {
  const live = useComputed(() => [
    pages.value[t.id]?.loading && "loading",
    t.muted ? "muted" : audible.value.has(t.id) && "playing sound",
    sharing.value.has(t.id) && "sharing your screen",
  ].filter(Boolean).join(", "));
  return [t.private ? "Private tab" : titleOf(t), group && `in ${group.name}`, t.agent && "agent tab", t.sleeping && SLEEP_MARK.toLowerCase(), live.value, asking].filter(Boolean).join(", ");
}

/**
 * One tab with its Mute and Close. A tab may not hold buttons (a screen reader reads it as one thing and drops what is in it),
 * so the chip is only a box: the tab itself is its face, up to the buttons, and the buttons come after it. The box takes the
 * mouse for all of it. `pos` and `size` say where the tab stands ("2 of 5"): each tab is alone in its box, and past
 * `VIRTUAL_TAB_THRESHOLD` most of them are not on the page.
 */
const TabChip = memo(function TabChip({ tab: t, selected, inTabOrder, group: g, asking, pos, size, onMenu, onMoveFocus, onMove, onRename }: { tab: Tab; selected: boolean; inTabOrder: boolean; group?: Group; asking?: string | null; pos: number; size: number; onMenu(m: StripMenu): void; onRename(id: string, opener?: HTMLElement): void; onMoveFocus(from: HTMLElement, key: StripFocusKey): boolean; onMove(id: string, by: -1 | 1): void }) {
  const tabIndex = inTabOrder ? 0 : -1;
  const name = useTabName(t, g, asking);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the box only takes the mouse for the whole chip; the tab and the buttons in it take the keyboard
    <div role="presentation" data-flip-key={t.id} data-selected={selected ? "" : undefined} class={`br-chip ${t.private ? "private" : ""}`} title={tabTip(t)} onClick={() => activateStripTab(t.id)} onMouseEnter={t.sleeping && !t.private ? () => preconnectUrl(t.url) : undefined} draggable={true}
      onDragStart={(e) => startTabDrag(e, t)} onDragEnd={endTabDrag} onDragOver={allowTabDrop} onDrop={(e) => void dropTab(e, t.id)}
      onContextMenu={(e: MouseEvent) => { e.preventDefault(); onMenu({ id: t.id, x: e.clientX, y: e.clientY }); }}
      onDblClick={(e: MouseEvent) => {
        // Double-clicking the tab's own face renames it; the close and sound buttons keep their own meaning.
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || t.private || t.agent || (e.target as HTMLElement).closest("button")) return;
        e.preventDefault();
        onRename(t.id);
      }}
      onMouseDown={(e: MouseEvent) => { if (e.button === 1) e.preventDefault(); /* a wheel press closes; it must not start Windows' autoscroll (kit, tabWheelPress) */ }}
      onAuxClick={(e: MouseEvent) => { if (e.button === 1) closeStripTab(t.id); }}>
      <div role="tab" class="br-chip-tab" data-tab-id={t.id} aria-label={name} aria-selected={selected} aria-haspopup="menu" aria-keyshortcuts={MOVE_TAB_KEYS} aria-posinset={pos} aria-setsize={size} tabIndex={tabIndex}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
            if (!e.defaultPrevented && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && onMoveFocus(e.currentTarget, e.key)) e.preventDefault();
            return;
          }
          if (e.key === "PageUp" || e.key === "PageDown") {
            if (e.defaultPrevented || !e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return;
            e.preventDefault();
            onMove(t.id, e.key === "PageUp" ? -1 : 1);
            return;
          }
          if ((e.key === "ContextMenu" && !e.shiftKey) || (e.shiftKey && e.key === "F10")) {
            if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !currentStripTab(t.id)) return;
            e.preventDefault();
            if (!e.repeat) onMenu({ id: t.id, ...anchorBelow(e.currentTarget.parentElement ?? e.currentTarget, TAB_MENU_WIDTH), keyboardOpener: e.currentTarget });
            return;
          }
          if (e.key === "F2") {
            // F2 renames, as in a file list; a private or agent tab has no name to change.
            if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || t.private || t.agent) return;
            e.preventDefault();
            if (!e.repeat) onRename(t.id, e.currentTarget);
            return;
          }
          if (e.key !== "Enter" && e.key !== " ") return;
          if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          e.preventDefault();
          if (!e.repeat) activateStripTab(t.id);
        }}>
        {g && <span class="br-chip-g" style={{ background: g.color }} title={g.name} />}
        <TabMark tab={t} />
        <span class="t" style={{ opacity: t.sleeping ? "var(--op-strong)" : 1 }}>{t.private ? "Private tab" : titleOf(t)}</span>
        {t.sleeping && <span class="br-chip-zz" role="img" aria-label={SLEEP_MARK} title={SLEEP_TITLE} data-asleep="">ᶻᶻ</span>}
        {asking && <AskMark line={asking} />}
      </div>
      <MuteButton tab={t} tabIndex={tabIndex} />
      {t.agent && <span style={{ color: "var(--agent)", display: "flex" }}><Icon name="agent" size={12} /></span>}
      <button type="button" class="x" tabIndex={tabIndex} aria-label={t.private ? "Close private tab" : `Close ${titleOf(t)}`} title="Close tab" onClick={(e) => { e.stopPropagation(); closeStripTab(t.id, e.currentTarget); }}><Icon name="x" size={10} /></button>
    </div>
  );
});

/**
 * The mark at the start of a tab. While the tab's page shares the screen it is the share glyph in the accent colour, in
 * place of the site icon (or the private eye), so a person who looks away from a call can still tell. It is not a button.
 * Only this mark redraws when sharing starts or stops.
 */
function TabMark({ tab: t }: { tab: Tab }) {
  const shares = useComputed(() => sharing.value.has(t.id));
  if (shares.value) return <span class="br-chip-share" role="img" aria-label="Sharing your screen" title="Sharing your screen" data-sharing=""><Icon name="present" size={14} /></span>;
  return t.private ? <Icon name="eyeoff" size={12} /> : <SiteTile url={t.url} title={t.title} size={14} />;
}

/**
 * Labs, Ask from where it asked, round forty-six: a calm shield mark on a tab that is not in front while its page waits for the
 * person's answer to a permission request, the same mark Mini's sidebar draws (core/askPulse.ts). It names the site and what it
 * asks. It is not a button: pressing the tab brings it to the front with its card, and only the card answers.
 */
function AskMark({ line }: { line: string }) {
  return <span class="br-chip-ask" role="img" aria-label={line} title={line} data-asking=""><Icon name="shield" size={10} /></span>;
}

/**
 * The tab's sound control. While the host has not confirmed a mute it shows the request as pending (the page may still
 * play); when the host refused it, it says so and a click asks again for the same state instead of toggling. Its name says what
 * a press does, so it is no toggle as well ("Unmute, pressed" says the opposite); that the tab is muted is in the tab's name.
 */
const MuteButton = memo(function MuteButton({ tab: t, tabIndex }: { tab: Tab; tabIndex: 0 | -1 }) {
  // Per-tab computed signals isolate sound/mute updates to the single affected tab chip.
  const statusSig = useComputed(() => tabMuteStatus.value[t.id]);
  const audibleSig = useComputed(() => audible.value.has(t.id));
  const status = statusSig.value;
  const control = useRef<HTMLButtonElement | null>(null);
  const soundRef = useCallback((next: HTMLButtonElement | null) => {
    const old = control.current;
    control.current = next;
    if (next || !old || document.activeElement !== old) return;
    const chip = tabOfChip(old);
    // A quiet, unmuted tab loses its speaker button. Keep keyboard focus on that tab, but never pull it back from elsewhere.
    queueMicrotask(() => {
      if (chip?.isConnected && !old.isConnected && document.activeElement === document.body) chip.focus();
    });
  }, []);
  const soundAction = useRef(0);
  const runSoundAction = (trigger: HTMLButtonElement, retry: boolean) => {
    const revision = ++soundAction.current;
    const chip = tabOfChip(trigger);
    const { account, org, workspace, project } = mini.context ?? {};
    void (retry ? retryTabMute(t.id) : setTabMuted(t.id)).catch(() => {
      const now = mini.context;
      if (soundAction.current !== revision || !chip?.isConnected || !currentStripTab(t.id) ||
          now?.account !== account || now?.org !== org || now?.workspace !== workspace || now?.project !== project) return;
      quietToast("Browser couldn’t confirm the tab’s audio setting. Check the tab before trying again.");
    });
  };
  if (!t.muted && !audibleSig.value && !status) return null;
  const verb = (muted: boolean) => (muted ? "mute" : "unmute");
  if (status?.state === "failed") {
    return (
      <button ref={soundRef} type="button" tabIndex={tabIndex} class="x mute-failed" style={{ opacity: 1, width: 22, color: "var(--danger-ink)" }} title={`Couldn't ${verb(status.muted)} this tab${status.error ? `: ${status.error}` : ""}. Click to try again.`}
        aria-label={`Couldn't ${verb(status.muted)} tab. Try again`} onClick={(e) => { e.stopPropagation(); runSoundAction(e.currentTarget, true); }}>
        <Icon name="speaker" size={12} /><span aria-hidden="true">!</span>
      </button>
    );
  }
  const pending = status?.state === "pending";
  return (
    <button ref={soundRef} type="button" tabIndex={tabIndex} class={`x${pending ? " mute-pending" : ""}`} style={{ opacity: pending ? 0.55 : 1, width: 22 }} aria-label={t.muted ? "Unmute Tab" : "Mute Tab"} aria-busy={pending}
      title={pending ? (status.muted ? "Muting…" : "Unmuting…") : undefined} onClick={(e) => { e.stopPropagation(); runSoundAction(e.currentTarget, false); }}>
      <span class={t.muted ? "br-chip-muted" : "br-chip-sound"}><Icon name="speaker" size={12} /></span>
    </button>
  );
});
