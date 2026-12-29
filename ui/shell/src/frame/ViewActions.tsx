// A view's own controls: Open in new window and the View options menu. A pane's header carries them among other views; alone on
// the stage (store `soloPane`, the zero-redundancy frame) they move to the top band with the view's name.
// Round two hundred and eleven (docs/dev/SIMPLE_FIRST.md, "A menu shows at most about 10 rows; longer lists open more rows in
// place with a More… row"): with a split pane open and the labs' rows added, the menu ran to 12 or 13 rows. When it would pass
// its budget, the rows that place the view and Close stay, and the less-used rows (Move to another window, Pass this pane…,
// What crossed, Band steps aside…, What Notes can touch, Trust ledger for Notes, Move to workspace… and Make a copy…) wait behind one More…
// row, which shows them in place and puts the keyboard on the first of them. Nothing is removed, and a short menu is as before.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { ArrangeAction } from "../state/arrange";
import { CORE, columns, type ViewItem } from "../state/layout";
import type { ContextsTree } from "@mini/types";
import { appById, closeApp, closeViewGlided, contexts, dockSpan, itemTitle, layout, maxPanes, moveDialogFor, moveItem, openBeside, openView, peerWindows, popOut, slotsOf } from "../state/store";
import { canCustomiseApp, customiseAppInBuilder } from "../state/builderHook";
import { addToSplit, splitAddChoices, splitRoom } from "../state/splitAdd";
import { openDiscussion } from "../state/itemDiscussions";
import { DiscussionButton } from "./DiscussionButton";
import { KeptMenuItems, keptMenuRows } from "./KeptMenuItems";
import { LINKED_ITEMS, LinkedButton } from "./LinkedButton";
import { formsScope, openForms, sharing } from "../state/madeFormsOpen";
import { linkableOf, openLinkedSheet } from "../state/linkedItems";
import { ItemPeople } from "./ItemPeople";
import { discussable, handable, shareable, talkable } from "./discussionCommands";
import { copyItemLink, linkOf } from "../state/itemLinks";
import { keepForTeam, keptEntry, takeOffShelf } from "../state/teamShelf";
import { openWhoSees } from "../state/whoCanSeeStore";
import { keepable } from "./shelfCommands";
import { follow, followable, followed } from "../state/recordFollows";
import { followWords } from "./TellMe";
import { arrange, arrangeOps } from "./Panes";
import { PaperMenuItems, paperMenuRows } from "./PassingPaper";
import { ChromeMenuItems, chromeMenuRows } from "./ChromeMenu";
import { PaneTouchMenuItem, paneTouchMenuRows } from "./PaneTouch";
import { MENU_BUDGET, MORE_LABEL, folds, useMoreRoom } from "./menuFold";
import { canOpenAsApp, openAsApp } from "../state/fledge";
import { chordLabel } from "../state/shortcuts";
import { strip } from "../state/topbarActions";
import { customizing } from "./MoreActions";

export const MENU_W = 252;

// One rule for every shell menu (frame/menuFold.ts); the View options names stay, so their callers and tests do not change.
export { MENU_BUDGET as VIEW_MENU_BUDGET, MORE_LABEL as VIEW_MENU_MORE, folds as viewMenuFolds };
/** Every workspace this person can move a view to or is in: their own, and their teams'. */
const workspaceCount = (t: ContextsTree): number => t.local.length + t.accounts.reduce((n, a) => n + a.orgs.reduce((m, o) => m + o.workspaces.length, 0), 0);


export function PaneMenu({ item, x, y, from, onClose }: { item: ViewItem; x: number; y: number; /** The button that stands for this menu, when a right click elsewhere opened it. */ from?: HTMLElement | null; onClose: () => void }) {
  const slots = slotsOf(item);
  const run = (f: () => void) => () => { onClose(); f(); };
  const isApp = item.appId !== CORE;
  const l = layout.value;
  const cols = columns(l);
  const act = (a: ArrangeAction) => run(() => { arrange(a, item.id); });
  const why = (a: ArrangeAction) => { const c = arrangeOps.can(a, item.id); return c.ok ? undefined : c.reason; };
  const left: ArrangeAction = { kind: "movePane", dir: "left" }, right: ArrangeAction = { kind: "movePane", dir: "right" };
  const toPaneAct = { kind: "moveTo", target: { slot: "pane", index: cols.length } } as const;
  const toDockAct = { kind: "moveTo", target: { slot: "dock" } } as const;
  const toSideAct = { kind: "moveTo", target: { slot: "sidebar-panel" } } as const;
  const peers = peerWindows.value;
  const split = item.slot === "pane" && Math.min(l.mode, maxPanes.value) > 1;
  const toPane = item.slot !== "pane" && slots.includes("pane");
  const toDock = item.slot !== "dock" && slots.includes("dock");
  const span = item.slot === "dock" && cols.length > 1;
  const toSide = item.slot !== "sidebar-panel" && slots.includes("sidebar-panel");
  // With one workspace there is nowhere to move a view to. Before the workspaces have been read, the row stays.
  const elsewhere = !contexts.value || workspaceCount(contexts.value) > 1;
  // An app made in Builder: a copy of it as a starting point, also for another team (frame/CustomiseApp.tsx).
  const made = appById.value.get(item.appId), copyable = made && canCustomiseApp(made) ? made : undefined;
  // Fledge (Labs, desktop app only): Open as an app, right after Open in new window, counted with the rows that always show.
  const asApp = canOpenAsApp(item);
  // Add a web page, a note, a chat: a pane's way to fill the next pane. Only a pane offers them, and not in a window too narrow
  // for two panes. With no room the web page row stays, greyed, with the reason; the note and chat rows are left out then.
  const room = splitRoom();
  const adds = item.slot === "pane" && (room.ok || maxPanes.value > 1) ? splitAddChoices() : [];
  const addPage = adds.find((c) => c.kind === "page");
  const addMore = room.ok ? adds.filter((c) => c.kind !== "page") : [];
  // The rows that place the view, Add a web page, Open in new window and the two ways to close it always show (at most 9, so
  // More… still fits the budget); Add a note, Add a chat, Move left and Move right wait behind More… with the less-used rows.
  const fixed = [slots.includes("full-page"), true, !!addPage, toPane, toDock, span, toSide, true, asApp, true, isApp].filter(Boolean).length;
  // Discuss, Hand to a teammate, Keep for the team and Copy link, for an item the team can open too: they show before the rows that place
  // the view for as long as the menu keeps its budget with More… in it, and what does not fit waits behind More….
  const talk = discussable(item.id);
  const kept = talk && keptEntry(talk);
  const shown = shareable(item.id);
  const copy = shown && linkOf(shown) ? <MenuItem key="link" icon="link" onClick={run(() => { void copyItemLink(shown); })}>Copy link</MenuItem> : null;
  const sees = shown ? <MenuItem key="sees" icon="eye" onClick={run(() => openWhoSees(shown.scope, { item: shown.title }))}>Who can see this…</MenuItem> : null;
  // What it belongs with in other apps, for this person alone: also for something nobody else can open.
  const linkable = linkableOf(item.id);
  const linkRow = linkable ? [<MenuItem key="linked" icon="link" onClick={run(() => openLinkedSheet(linkable))}>{LINKED_ITEMS}</MenuItem>] : [];
  const formRow = sharing.value.has(item.appId) && formsScope()?.self ? [<MenuItem key="forms" icon="hand" onClick={run(() => openForms({ app: item.appId }))}>Request forms…</MenuItem>] : [];
  // Hearing what is new on a record is reading it: also for someone who may only look.
  const seen = shareable(item.id);
  const followRow = seen && followable(seen) ? [<MenuItem key="follow" icon="bell" onClick={run(() => { void follow(seen, !followed(seen)); })}>{followWords(followed(seen))}</MenuItem>] : [];
  const talkRows = [...linkRow, ...formRow, ...(talk ? [
    ...(talkable(item.id) ? [<MenuItem key="discuss" icon="chat" onClick={run(() => openDiscussion(talk))}>Discuss</MenuItem>] : []),
    ...(handable(item.id) ? [<MenuItem key="hand" icon="users" onClick={run(() => openDiscussion(talk, { hand: true }))}>Hand to a teammate…</MenuItem>] : []),
    ...followRow,
    ...(keepable(item.id) ? [<MenuItem key="shelf" icon="bookmark" onClick={run(() => { void (kept ? takeOffShelf(talk.scope, kept.id) : keepForTeam(talk)); })}>{kept ? "Take off the team shelf" : "Keep for the team"}</MenuItem>] : []),
    ...(copy ? [copy] : []),
    ...(sees ? [sees] : []),
  ] : followRow)];
  // Someone who may only look has nothing to discuss yet, but can still pass the item on.
  const lone = talk ? [] : [copy, sees].filter((r) => r !== null);
  const talkShown = Math.min(talkRows.length, Math.max(0, MENU_BUDGET - 1 - fixed));
  const core = fixed + talkShown;
  // The buttons its app has in the top bar: which show, and in what order (the bar's own ⋯ is there only when it holds more).
  const ownActions = strip.value?.appId === item.appId && !strip.value.preview && strip.value.model.all.length > 1;
  const rest = talkRows.length - talkShown + lone.length + addMore.length + (split ? 2 : 0) + peers.length + paperMenuRows(item) + chromeMenuRows() + paneTouchMenuRows(item) + keptMenuRows(item) + (elsewhere ? 1 : 0) + (copyable ? 1 : 0) + (ownActions ? 1 : 0);
  const [more, setMore] = useState(false);
  const folded = !more && folds(core, rest);
  const moreRoom = useMoreRoom(!folded);
  // After More…, the keyboard lands on the first row it showed, never on the page (the More… row itself is gone).
  const mark = useRef<HTMLSpanElement>(null);
  const landed = useRef(false);
  useLayoutEffect(() => {
    if (!more || landed.current) return;
    landed.current = true;
    for (let e = mark.current?.nextElementSibling; e; e = e.nextElementSibling) {
      if (e instanceof HTMLElement && e.getAttribute("role") === "menuitem" && !e.hasAttribute("disabled")) { e.focus({ preventScroll: true }); return; }
    }
  }, [more]);
  return (
    <Popover x={x} y={y} width={MENU_W} from={from} onClose={onClose} label="View options">
      {talkShown > 0 && <>{talkRows.slice(0, talkShown)}<MenuSep /></>}
      {slots.includes("full-page") && <MenuItem icon="window" onClick={run(() => openView({ appId: item.appId, viewId: item.viewId, slot: "full-page", params: item.params }))}>Open as full page</MenuItem>}
      <MenuItem icon="beside" onClick={run(() => openBeside(item.id))}>Open beside</MenuItem>
      {addPage && <MenuItem icon={addPage.icon} disabled={!room.ok} sub={room.ok ? undefined : room.reason} onClick={run(() => { addToSplit("page"); })}>{addPage.label}</MenuItem>}
      {toPane && <MenuItem icon="columns" disabled={!!why(toPaneAct)} sub={why(toPaneAct)} onClick={run(() => moveItem(item.id, toPaneAct.target))}>Move to a pane</MenuItem>}
      {toDock && <MenuItem icon="dock" disabled={!!why(toDockAct)} sub={why(toDockAct)} onClick={run(() => moveItem(item.id, toDockAct.target))}>Dock at the bottom</MenuItem>}
      {span && (
        <MenuItem icon="dock" onClick={run(() => dockSpan(l.dockSpan === "all" ? "first" : "all"))}>{l.dockSpan === "all" ? "Dock under the first column" : "Dock under all columns"}</MenuItem>
      )}
      {toSide && <MenuItem icon="sidepanel" disabled={!!why(toSideAct)} sub={why(toSideAct)} onClick={run(() => moveItem(item.id, toSideAct.target))}>Show in sidebar panel</MenuItem>}
      <MenuItem icon="popout" onClick={run(() => popOut({ appId: item.appId, viewId: item.viewId, params: item.params }))}>Open in new window</MenuItem>
      {asApp && <MenuItem icon="box" onClick={run(() => { void openAsApp(item); })}>Open as an app</MenuItem>}
      <div ref={moreRoom} class="menu-more" role="none">
      {folded ? <MenuItem icon="more" onClick={() => setMore(true)}>{MORE_LABEL}</MenuItem> : (
        <>
          <span ref={mark} hidden />
          {talkRows.slice(talkShown)}
          {lone}
          {addMore.map((c) => <MenuItem key={c.kind} icon={c.icon} onClick={run(() => { addToSplit(c.kind); })}>{c.label}</MenuItem>)}
          {split && (
            <>
              <MenuItem icon="left" disabled={!!why(left)} sub={why(left)} onClick={act(left)}>Move left</MenuItem>
              <MenuItem icon="right" disabled={!!why(right)} sub={why(right)} onClick={act(right)}>Move right</MenuItem>
            </>
          )}
          {peers.map((p) => (
            <MenuItem key={p.windowId} icon="window" onClick={act({ kind: "merge", into: p.windowId })}>Move to {p.title || "window"}{p.hidden ? " (hidden)" : ""}</MenuItem>
          ))}
          <PaperMenuItems item={item} onClose={onClose} />
          <ChromeMenuItems item={item} onClose={onClose} />
          <PaneTouchMenuItem item={item} onClose={onClose} />
          <KeptMenuItems item={item} onClose={onClose} />
          {ownActions && <MenuItem icon="gear" onClick={run(() => { customizing.value = item.appId; })}>Customise actions…</MenuItem>}
          {(elsewhere || copyable) && <MenuSep />}
          {elsewhere && <MenuItem icon="move" onClick={run(() => { moveDialogFor.value = item.id; })}>Move to workspace…</MenuItem>}
          {copyable && <MenuItem icon="copy" onClick={run(() => { customiseAppInBuilder(copyable); })}>Make a copy…</MenuItem>}
        </>
      )}
      </div>
      <MenuSep />
      <MenuItem icon="x" shortcut={chordLabel("closeView")} onClick={run(() => closeViewGlided(item.id))}>Close view</MenuItem>
      {isApp && <MenuItem icon="stop" danger onClick={run(() => closeApp(item.appId))}>Close and stop the app</MenuItem>}
    </Popover>
  );
}

/** Open in new window + View options, wherever the view's name is drawn. The menu opens under its button, kept inside the window.
 *  `popOutButton={false}` leaves out the Open in new window icon where space is tight (the top band); the menu still has it.
 *  `glyph` is the button's icon: ⋯ in a pane header, ▾ beside the band's title (the thing's own menu). */
export function ViewActions({ item, popOutButton = true, glyph = "more" }: { item: ViewItem; popOutButton?: boolean; glyph?: "more" | "down" }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      {popOutButton && <IconButton icon="popout" label="Open in new window" onClick={() => popOut({ appId: item.appId, viewId: item.viewId, params: item.params })} />}
      <IconButton icon={glyph} label="View options" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - MENU_W), y: r.bottom + 4 }); }} />
      {menu && <PaneMenu item={item} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </>
  );
}

/** A lone view's controls in the top band, right after its name on the left (frame/TopBand.tsx): the title ▾ is the view's own
 *  menu, so the right side keeps one ⋯ (More actions). Simple first: only View options shows here; its menu has Open in
 *  new window. */
export function PaneBandActions({ item }: { item: ViewItem }) {
  return <div class="tb-view nodrag" role="group" aria-label={`${itemTitle(item).app} view`}><LinkedButton itemId={item.id} /><DiscussionButton itemId={item.id} /><ViewActions item={item} popOutButton={false} glyph="down" /><ItemPeople key={item.id} itemId={item.id} /></div>;
}
