// Shared pieces of the core sidebar: entry icons, entry rows (with lineage), section headers and menus.
import type { ComponentChildren } from "preact";
import { memo } from "preact/compat";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { computed } from "@preact/signals";
import { AppIcon, Icon, MenuItem, MenuSep, Popover, RollingTally, bump, listStep, useHoverCard } from "@mini/kit";
import { glanceAudience } from "../../state/glanceSafeStore";
import { TabCardBody, tabCardOf } from "./tabCard";
import { SiteCardBody, editLiveCard, hasLiveCard } from "./siteCard";
import { liveCardsShown } from "./liveCardsShown";
import { floatCard, isFloated, mayFloat, stopFloating } from "./floatCard";
import { followCard, isFollowed, stopFollowing } from "./followCard";
import { ARROW_LISTS, focusStop, LISTS, stopAt, stopsOf } from "./listStops";
import { CLOSE_KEY_SHOWN, closeAtKey, stepTree, typeToRow } from "./listKeys";
import { api, hostUrl } from "../../api/client";
import { chatRuns, enginesMixed, entries, folded, now, rowShow, sidebarLayoutEntries, toggleFold } from "../../state/sidebar";
import { keyOf, snoozeChoices, type Node, type SbEntry } from "../../state/sidebarModel";
import { tabPlaces } from "../../state/twinTabs";
import { engineLine, otherMarks, primaryMark, rowFacts, rowLabel, rowView, type RowShow, type RowView } from "../../state/rowFacts";
import type { PaneName } from "../../state/threadModel";
import { sidebarCommand } from "./commands";
import { useNearRow } from "./nearRows";
import { runRowAction } from "./placeUndo";
import { canCloseRow, closeRow } from "./closeUndo";
import { latestAhead, repeatSaid } from "@mini/types/snoozeRepeat";
import { actOnRows, closeRows, compareRows, mayRepeat, mayWait, pickedWith, sharedActs, SNOOZE_STOP, snoozeRows, snoozeRowsUntilChange } from "./pickedActs";
import { Spark } from "./Spark";
import { carriedBy, handOver, takersFor, takesCarried } from "../../state/pageTakers";
import { askAgentAbout, askSource, askWords, canOpenBeside, openRowBeside } from "./tabActions";
import { cancelKeyLift, dropOnRow, endDrag, keyLift, keyLiftBlur, keyLiftUp, keyMove, leave, liftDrop, overRow, pairMenuTabs, pairTabs, restoreRowFocus, sbDrag, sbDragAll, sbDrop, sbKeyLift, startDrag } from "./dnd";
import { mayHaveLiveCard } from "../../state/siteCard";
import { labPair, labSiteCards, labTabCards } from "../../state/labSignals";
import { tapPairTab } from "../../state/pair";
import { BROWSER_APP, labKin } from "../../state/labs";
import { windowOfTab } from "../../state/tabWindow";
import { askingOf } from "../../state/askPulse";
import { liveLineOf, liveRunOf, type RunPhase } from "../../state/agentRow";
import { PHASE_WORDS, RunMark } from "./RunMark";
import { askFor, canStack, clearPicked, dropPicksOutside, makeStackAsk, pickedRows, stackKeyShown, stackMenuLabel, togglePicked } from "../../state/makeStack";
import { chordLabel } from "../../state/shortcuts";
import { GROUP_MENU_HEADER_ONLY, comparable } from "../../state/groupMenu";
import { copyLinksLabel, copyPickedLinks } from "./copyRowLinks";
import { GROUP_RENAME_ACTION, TAB_RENAME_ACTION, TAB_RENAME_RESET_ACTION, askToRename, askToRenameGroup, canRenameGroup, canRenameTab, wantsRenameGesture } from "../../state/renameTab";
import { checkFoundFiles, foundFileGone, foundFileMenu, KIN_OPEN_FILE } from "./kinFoundFile";
import { foundNoteMenu, KIN_OPEN_NOTE } from "./kinFoundNote";
import { foundChatOf, openFoundChat } from "./kinFoundChat";
import { foundPageMenu } from "./kinFoundPage";
import { actIcon } from "./actIcon";
import { AcrossMenuItem, acrossMenuFor, useAcross } from "./AcrossMenu";
import { projectMenuFor, shareRowMenu } from "./projectMenu";
import { homeMenuFor } from "../../state/homeKeptStore";
import { folds, lateRows, MENU_BUDGET, MORE_LABEL, useMoreFold } from "../menuFold";
import { useRevealFocus } from "./revealFocus";
import { MenuRoom } from "./MenuRoom";

/** The moon, for snoozing: the kit's own drawing at the sidebar's size. */
export function Moon({ size = 13 }: { size?: number }) {
  return <Icon name="moon" size={size} />;
}

/** What a row under Later says on its right: when it comes back, with a mark when it does so again and again. */
export const laterMeta = ({ entry, label }: { entry: SbEntry; label: string }): { metaLabel: string; meta: ComponentChildren } => ({
  metaLabel: entry.snoozeChange ? `Snoozed until it changes${entry.snoozeChange.latest ? `, or ${label} at the latest` : ""}` : `Snoozed until ${label}${entry.snoozeRepeat ? `, comes back ${repeatSaid(entry.snoozeRepeat)}` : ""}`,
  meta: entry.snoozeChange ? <span class="sb-meta hx" title={entry.snoozeChange.latest ? `Or ${label} at the latest` : undefined}>When it changes</span> : <span class="sb-meta hx" title={entry.snoozeRepeat ? `Comes back ${repeatSaid(entry.snoozeRepeat)}` : undefined}>{entry.snoozeRepeat && <><Icon name="refresh" size={10} />{" "}</>}{label}</span>,
});

/** What the glyph on a row that is on screen says, for assistive technology and the row's own label. */
export const PANE_LABEL: Record<PaneName, string> = { left: "In left pane", middle: "In middle pane", right: "In right pane", dock: "In dock" };
const GLYPH: Record<PaneName, [number, number, number, number]> = { left: [1.5, 1.5, 3.4, 8], middle: [5.3, 1.5, 3.4, 8], right: [9.1, 1.5, 3.4, 8], dock: [1.5, 6.4, 11, 3.1] };
/** A tiny picture of the split (three columns) with the pane that holds the row filled in. Drawn only when two or more panes are open. */
export function PaneGlyph({ pane }: { pane: PaneName }) {
  const [x, y, w, h] = GLYPH[pane];
  return (
    <span class="th-pane" role="img" aria-label={PANE_LABEL[pane]} title={PANE_LABEL[pane]}>
      <svg width={14} height={11} viewBox="0 0 14 11" fill="none" aria-hidden="true">
        <rect x={0.6} y={0.6} width={12.8} height={9.8} rx={2} stroke="currentColor" stroke-width={1} opacity={0.7} />
        <rect x={x} y={y} width={w} height={h} rx={1} fill="currentColor" />
      </svg>
    </span>
  );
}

/** The same place on a row says when its tab is in a window of its own (state/tabWindow.ts): a press brings that window forward. */
const WINDOW_LABEL = "In another window";
function WindowGlyph() {
  return <span class="th-pane" role="img" aria-label={WINDOW_LABEL} title={WINDOW_LABEL}><Icon name="popout" size={12} /></span>;
}

const KIND_ICON: Record<string, string> = { tab: "globe", task: "check", session: "term", chat: "agent", run: "zap", item: "note" };

/**
 * An entry's icon: its own (data: or package path), else the app's icon for app things, else a kind glyph. The Agent mark follows
 * the entry unless the caller decides it (`agentMark`: rows and the rail, which honour the person's Row details). A page that
 * shares the screen shows the share glyph here, in the accent colour, in place of the picture (never hidden by a toggle).
 * The selected row plays its site's moving icon, if it has one. The still one stays beside it: it shows until the other is decoded,
 * and in its place with motion reduced (sidebar.css), so that setting needs no redraw.
 */
export function EntryIcon({ e, size = 16, agentMark = !!e.state?.agent, sharing = !!e.state?.sharing }: { e: SbEntry; size?: number; agentMark?: boolean; sharing?: boolean }) {
  const src = e.icon?.startsWith("data:") ? e.icon : e.iconUrl ? `${hostUrl().replace(/\/$/, "")}${e.iconUrl}` : undefined;
  const [failedSrc, setFailedSrc] = useState<string>();
  const [readyMotion, setReadyMotion] = useState<string>();
  const motion = e.selected && src && src !== failedSrc && e.iconMotion?.startsWith("data:image/") ? e.iconMotion : undefined;
  const plays = !!motion && motion === readyMotion;
  const glyph = KIND_ICON[e.kind] ?? "box";
  return (
    <span class="sb-fw" style={{ width: size, height: size }}>
      {sharing ? <span class="sb-share" role="img" aria-label="Sharing your screen"><Icon name="present" size={size} /></span>
        : src && src !== failedSrc ? <>
          <img class={plays ? "sb-still" : undefined} src={src} alt="" width={size} height={size} draggable={false} onError={() => setFailedSrc(src)} />
          {motion && <img class="sb-moves" hidden={!plays} src={motion} alt="" width={size} height={size} draggable={false} onLoad={() => setReadyMotion(motion)} />}
        </>
        : e.kind === "tab" ? <Icon name="globe" size={size} color="var(--sb-label2)" />
        : <AppIcon src={api.iconUrl(e.appId)} size={size} fallback={glyph} />}
      {agentMark && <i class="sb-fb" aria-hidden="true"><Icon name="zap" size={7} color="var(--on-fb, var(--on-badge))" stroke={2} /></i>}
    </span>
  );
}

/**
 * Labs, Ask from where it asked: the calm mark of a permission card waiting in a tab that is not in front (state/askPulse.ts). It
 * pulses slowly, or stays still under reduced motion; its words name the site. A mark, not a button: the card answers.
 */
export function AskMark({ line, size = 11 }: { line: string; size?: number }) {
  return <span class="sb-ask" role="img" aria-label={line} title={line}><Icon name="shield" size={size} /></span>;
}

/** A row the person pinned in its app. The row's name says so too, so the mark itself is not read out. */
export const PinMark = () => <span class="sb-gly sb-pinned" title="Pinned" aria-hidden="true"><Icon name="pin" size={12} /></span>;

/**
 * Right-hand state of a row, as its view says (state/rowFacts.ts): the chart when the person turned it on, then one mark at rest,
 * the most important of the Ask mark, spinner, unread dot, speaker, badge, engine dot and pin. The others are in the row's tooltip.
 */
function Meta({ v, run }: { v: RowView; /** How the row's run stands; one that waits or stopped is the mark, whatever else there is. */ run?: RunPhase }) {
  const held = run && run !== "working" && !v.ask ? run : null;
  const mark = held ? null : primaryMark(v);
  // News on a row is easy to miss: its dot, its count or a run that waits pops once as it comes (kit bump.ts), never the ring of work
  // under way, which comes and goes with every page that loads.
  const news = held ?? (mark === "unread" || mark === "needs" ? mark : mark === "badge" ? `${mark}${v.badge}` : "");
  const box = useRef<HTMLSpanElement>(null);
  const last = useRef(news);
  useLayoutEffect(() => {
    if (last.current === news) return;
    last.current = news;
    if (news && box.current) bump(box.current);
  }, [news]);
  return (
    <>
      {v.spark && <Spark s={v.spark} />}
      {held && <span ref={box} class="sb-news"><RunMark phase={held} /></span>}
      {mark === "activity" && <RunMark phase="working" agent={v.spinnerAgent} />}
      {mark === "audio" && <span class="sb-gly acc" title="Playing audio"><Icon name="speaker" size={13} /></span>}
      {mark === "needs" && v.ask && <span ref={box} class="sb-news"><AskMark line={v.ask} /></span>}
      {mark === "badge" && <span ref={box} class="sb-meta num">{v.badge}</span>}
      {mark === "unread" && <span ref={box} class="sb-dot" role="img" aria-label="Unread" />}
      {mark === "engine" && v.engine && <span class="sb-eng" data-engine={v.engine.toLowerCase()} role="img" aria-label={`Opened in ${v.engine}`} />}
      {mark === "pin" && <PinMark />}
    </>
  );
}

export interface MenuAt {
  e: SbEntry; x: number; y: number; snooze?: boolean;
  /** On a project's Contents page: the project the row is of, when that need not be the one the sidebar shows. */
  project?: string;
  /** With `snooze`: the "Pick a time…" panel (SnoozePicker.tsx) in place of the four choices. */
  pick?: boolean;
  /** Rooms with the Kin lab on, for a row that has kin: the menu offers "Show related" (or "Hide related" when it is shown). */
  kin?: { run: () => void; shown?: boolean };
  /** TAB-22: the live run the row carries as its live line (not drawn as a row of its own); the menu offers its actions too. */
  run?: SbEntry;
  /** Opened from a row whose list has the Delete key (listKeys.ts), so Close can say it. */
  closeKey?: boolean;
  /** Several picked tabs: with `snooze`, the time goes to all of them, not to `e` alone. */
  many?: readonly SbEntry[];
}

type EntryRowProps = { node: Node; level?: number; onMenu: (m: MenuAt) => void; snooze?: boolean; meta?: ComponentChildren; metaLabel?: string; dim?: boolean; /** Thread: the row's app is not open or on screen, so it steps back (`data-back`: lower contrast, never hidden). */ back?: boolean; /** Thread: the pane that holds this row, when two or more panes are open. */ pane?: PaneName | null; /** The list this row reorders within (Alt+↑ / Alt+↓, or lifted with Space). */ sibs?: string; /** Kin (lab on, the row has relatives): K pulls its thread, so assistive technology is told the key too. */ kinKey?: boolean };

/** Where the keyboard's placeholder stands, worked out once for every row; whether a row is on the move; whether any is picked. */
const liftLine = computed(() => (sbKeyLift.value ? liftDrop(sbKeyLift.value) : null));
const moving = computed(() => sbDrag.value !== null || sbKeyLift.value !== null);
const picking = computed(() => pickedRows.value.size > 0);

/**
 * What a drag, a keyboard move and the picks say about one row. The row hears of its own answer alone: reading the signals
 * themselves, every row of a list of hundreds was drawn again each time the drop line moved past one of them.
 */
function useRowMarks(key: string) {
  const m = useMemo(() => ({
    drop: computed(() => (sbDrop.value?.key === key ? sbDrop.value.pos : liftLine.value?.key === key ? liftLine.value.pos : undefined)),
    lifting: computed(() => sbDragAll.value.some((x) => keyOf(x) === key)),
    lifted: computed(() => sbKeyLift.value?.key === key),
    picked: computed(() => pickedRows.value.has(key)),
  }), [key]);
  return { drop: m.drop.value, lifting: m.lifting.value, lifted: m.lifted.value, picked: m.picked.value };
}

/** The icon's room in a row that is out of sight (nearRows.ts). */
const FAR_ICON = { width: 16, height: 16 };

/** News an app says of something that is not open (the Browser's watched pages that changed) goes once it is looked at: there is nothing to put away. */
const maySnooze = (e: SbEntry): boolean => !(e.kind === "item" && e.state?.unread) && !(e.appId === BROWSER_APP && e.private);
/** A row that waits under Later: its moon and its menu change when it comes back, with the time it has filled in, and it goes on waiting. */
export const waits = (e: SbEntry): boolean => !!e.snoozedUntil && e.snoozedUntil > now.value;
export const CHANGE_TIME = "Change when it comes back";

/** An entry row: a button (activate), hover buttons (snooze, close) and its children (lineage). */
function EntryRowImpl({ node, level = 0, onMenu, snooze: lists, meta, metaLabel, dim, back, pane, sibs = "root", kinKey }: EntryRowProps) {
  const snooze = lists && maySnooze(node.entry);
  const e = node.entry;
  const key = keyOf(e);
  const [open, setOpen] = useState(true);
  // Agent presence (TAB-22, state/agentRow.ts): a run of this row is a mark at its end, not a row of its own nor a second line. A
  // list that does not nest looks the run up by its chat.
  const child = liveRunOf(node);
  const carried = useMemo(() => computed(() => chatRuns.value.get(key)), [key]).value;
  const run = child?.entry ?? (e.redacted ? undefined : carried);
  // Another tab has the same name: the address tells them apart.
  const place = useMemo(() => computed(() => tabPlaces.value.get(key)), [key]).value;
  const live = liveLineOf(node, run);
  const kids = child ? node.children.filter((k) => k !== child) : node.children;
  const menuAt = (x: number, y: number): MenuAt => (run ? { e, x, y, run } : { e, x, y });
  // Every way to open this row's menu (right-click, Menu key, "More") lets go of picks the row is not part of.
  const openMenu = (x: number, y: number) => { dropPicksOutside(e); onMenu({ ...menuAt(x, y), closeKey: !!btn.current?.closest(ARROW_LISTS) }); };
  const closable = canCloseRow(e);
  // The row is a view over its facts and the person's Row details (state/rowFacts.ts); reading the signal here subscribes the row.
  const facts = rowFacts(e, { asking: askingOf(e), children: kids.length, enginesMixed: enginesMixed.value, clock: now });
  // A run that waits or stopped is what is new on the row: its own mark says so, and no dot beside it.
  const f = live && live.phase !== "working" ? { ...facts, unread: false } : facts;
  const show = rowShow.value;
  // A run of the row that is going is work under way, the same ring as the row's own, in the Agent's colour. The mark at the end says
  // whose row it is, so the icon does not wear the Agent's badge as well.
  const view = rowView(f, show, pane);
  const away = !pane && show.pane && windowOfTab(e) !== null;
  const v = live ? { ...view, agentMark: false, spinner: live.phase === "working" && show.activity, spinnerAgent: true } : view;
  const sub = f.detail;
  const marks = otherMarks(v);
  const extra = [place, metaLabel, run ? live?.line : "", live && live.phase !== "working" ? PHASE_WORDS[live.phase] : ""].filter(Boolean).join(", ");
  const label = rowLabel(f, show, { pane: pane ? PANE_LABEL[pane].toLowerCase() : away ? WINDOW_LABEL.toLowerCase() : undefined, meta: extra || undefined });
  const btn = useRef<HTMLButtonElement>(null);
  // Preview card (Labs: Preview cards for tabs): a tab at rest shows its title, site and picture; none while the row is hidden
  // from other eyes or the shell is dragging, lifting or picking. Live cards for websites (siteCard.tsx) opens the same card for a
  // web tab, with what its page says; the picture stays Preview cards' own.
  const siteCard = hasLiveCard(e);
  const card = labTabCards.value || siteCard ? tabCardOf(e, { audience: glanceAudience.value, dragging: moving.value, picking: picking.value }) : null;
  const hc = useHoverCard({ id: key, disabled: !card });
  // `drop`: the line beside this row, a drag's or a keyboard move's (TAB-31). `picked`: "Make a stack…" (flow TAB-05), Cmd- or
  // Ctrl-click picks a tab a stack may take, instead of opening it.
  const { drop, lifting, lifted, picked } = useRowMarks(key);
  const whole = useNearRow(btn, !!(e.selected || live || kids.length || lifted || picked));
  // A keyboard move keeps focus on the row, even when the app's reorder moved its node.
  useLayoutEffect(() => restoreRowFocus(key, btn.current));
  // Follow keyboard tab switches without taking focus or scrolling away from a filter being edited.
  useLayoutEffect(() => {
    if (e.kind !== "tab" || !e.selected || document.activeElement?.closest(".sb-filter")) return;
    btn.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [key, e.kind, e.selected]);
  // A lifted row that goes away is put back (its list changed under it).
  useEffect(() => () => { if (sbKeyLift.peek()?.key === key) cancelKeyLift(); }, [key]);
  return (
    <>
      <div class={`sb-item${e.selected ? " sel" : ""}${dim ? " dim" : ""}${e.redacted ? " redacted" : ""}${lifting ? " lifting" : ""}${lifted ? " kb-lifted" : ""}${picked ? " picked" : ""}`} style={{ "--l": level }} data-rest-scope="" data-entry={key} data-sibs={sibs} data-redacted={e.redacted ? "true" : undefined} data-back={back ? "" : undefined} data-flip-key={key}
        data-kind={e.kind} data-far={whole ? undefined : ""} data-drop={drop} draggable={!e.redacted}
        onDragStart={(ev) => { ev.stopPropagation(); startDrag(e, ev); }} onDragEnd={endDrag}
        onDragOver={(ev) => overRow(e, ev, ev.currentTarget as HTMLElement)} onDragLeave={(ev) => leave(key, ev)} onDrop={(ev) => dropOnRow(e, ev, ev.currentTarget as HTMLElement)}
        onContextMenu={(ev) => { ev.preventDefault(); openMenu(ev.clientX, ev.clientY); }}>
        {card && (siteCard ? <SiteCardBody hc={hc} card={labTabCards.value ? card : { ...card, thumbnail: null }} e={e} /> : <TabCardBody hc={hc} card={card} />)}
        {kids.length > 0 && (
          <button type="button" class="sb-disc" aria-label={open ? `Fold ${e.title}` : `Unfold ${e.title}`} title={open ? "Fold" : "Unfold"} aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name="right" size={10} style={{ transform: open ? "rotate(90deg)" : undefined }} />
          </button>
        )}
        <button ref={btn} type="button" class="sb-r" aria-current={e.selected ? "true" : undefined} aria-label={picked ? `${label}, picked` : label} aria-describedby={hc.describedBy} title={card ? undefined : [live ? live.head : e.title, live ? live.line : place ?? sub, engineLine(e), marks.join(", ")].filter(Boolean).join("\n")} {...(card ? hc.props : {})}
          aria-keyshortcuts={kinKey ? "Alt+ArrowUp Alt+ArrowDown Space K" : "Alt+ArrowUp Alt+ArrowDown Space"}
          onKeyDown={(ev) => { if (keyLift(e, ev) || keyMove(e, ev)) return; if (ev.key === "Escape" && pickedRows.peek().size) { ev.preventDefault(); ev.stopPropagation(); clearPicked(); return; } if (ev.key === "F2" && canRenameTab(e) && wantsRenameGesture(ev, labPair.value)) { ev.preventDefault(); ev.stopPropagation(); askToRename(e); return; } if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) { ev.preventDefault(); const r = ev.currentTarget.getBoundingClientRect(); openMenu(r.left, r.bottom); } }}
          onAuxClick={(ev) => {
            if (ev.button !== 1 || !(e.kind === "tab" || (e.kind === "item" && closable))) return;
            ev.preventDefault();
            void closeRow(e);
          }}
          onKeyUp={keyLiftUp} onBlur={() => keyLiftBlur(e)}
          onDblClick={(ev) => { if (canRenameTab(e) && wantsRenameGesture(ev, labPair.value)) { ev.preventDefault(); askToRename(e); } }}
          onClick={(ev) => {
            if ((ev.metaKey || ev.ctrlKey) && canStack(e)) { togglePicked(e); return; }
            // The key means "more of these": a tab that cannot be picked (pinned, in a group) opens, and the picks stay.
            if (!ev.metaKey && !ev.ctrlKey) clearPicked();
            if (!labPair.value || tapPairTab(e) !== "handled") void sidebarCommand(e, "activate");
          }}>
          {whole ? <EntryIcon e={e} agentMark={v.agentMark} sharing={v.sharing} /> : <span class="sb-fw" style={FAR_ICON} />}
          <span class="t" dir="auto">{live ? live.head : e.title}</span>
          {whole && v.detail !== "" && !(live && !run) && <span class="sb-sub" dir="auto">{v.detail}</span>}
          {whole && <span class="sb-right">{meta}{v.pane && <PaneGlyph pane={v.pane} />}{away && <WindowGlyph />}<Meta v={v} run={live?.phase} /></span>}
        </button>
        {whole && <span class="sb-hov">
          {snooze && <button type="button" class="sb-x" data-rest="hover" aria-label={waits(e) ? `Change when ${e.title} comes back` : `Snooze ${e.title}`} title={waits(e) ? CHANGE_TIME : "Snooze"} onClick={(ev) => { const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(); onMenu({ e, x: r.left, y: r.bottom + 4, snooze: true, pick: waits(e) }); }}><Moon size={12} /></button>}
          {closable && <button type="button" class="sb-x" data-rest="hover" aria-label={`Close ${e.title}`} title="Close" onClick={() => void closeRow(e)}><Icon name="x" size={12} /></button>}
          {!closable && !snooze && (e.actions?.length ?? 0) > 0 && <button type="button" class="sb-x" aria-label={`More for ${e.title}`} title="More" onClick={(ev) => { const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(); openMenu(r.left, r.bottom + 4); }}><Icon name="more" size={12} /></button>}
        </span>}
      </div>
      {open && kids.map((k) => <EntryRow key={keyOf(k.entry)} node={k} level={level + 1} onMenu={onMenu} snooze={lists} dim={dim} sibs={`kids:${key}`} />)}
    </>
  );
}

function sameEntryRowProps(a: EntryRowProps, b: EntryRowProps): boolean {
  return (
    a.node.entry === b.node.entry &&
    a.node.children.length === b.node.children.length &&
    (a.node.children.length === 0 || a.node === b.node) &&
    a.level === b.level &&
    a.snooze === b.snooze &&
    a.meta === b.meta &&
    a.metaLabel === b.metaLabel &&
    a.dim === b.dim &&
    a.back === b.back &&
    a.pane === b.pane &&
    a.sibs === b.sibs &&
    a.kinKey === b.kinKey
  );
}

export const EntryRow = memo(EntryRowImpl, sameEntryRowProps);

/** A collapsible section header ("Chats and runs  4"). */
export function SectionHead({ id, title, count, icon, children, defaultOpen = true }: { id: string; title: string; count?: number; icon?: string; children?: ComponentChildren; defaultOpen?: boolean }) {
  const isOpen = defaultOpen ? !folded.value.has(id) : folded.value.has(`open:${id}`);
  return (
    <div class="sb-secrow">
      <button type="button" class="sb-sechead" aria-expanded={isOpen} onClick={() => toggleFold(defaultOpen ? id : `open:${id}`)}>
        {icon && <Icon name={icon} size={13} />}
        <span class="grow">{title}</span>
        <Icon name="right" size={10} style={{ transform: isOpen ? "rotate(90deg)" : undefined }} />
        {count !== undefined && <RollingTally class="sb-meta num" value={count} />}
      </button>
      {children}
    </div>
  );
}

export function useOpen(id: string, defaultOpen = true) {
  return defaultOpen ? !folded.value.has(id) : folded.value.has(`open:${id}`);
}

/**
 * The one row older rows fold into ("Earlier today", "Earlier"), opening in place: the tab fold and the chat, task and session
 * folds are this same row. `noun` is the singular ("chat"), heard with the count; `preview` shows the first three icons while
 * it is closed, `children` (the folded rows) render while it is open.
 */
export function EarlierFold({ label, count, noun, open, onToggle, preview, children }: { label: string; count: number; noun: string; open: boolean; onToggle: () => void; preview?: readonly SbEntry[]; children?: ComponentChildren }) {
  return (
    <>
      <div class="sb-item">
        <button type="button" class="sb-r dim" aria-expanded={open} onClick={onToggle} aria-label={`${label}, ${count} ${count === 1 ? noun : `${noun}s`}`}>
          <span class="sb-disc in"><Icon name="right" size={10} style={{ transform: open ? "rotate(90deg)" : undefined }} /></span>
          <span style={{ display: "flex", color: "var(--sb-label3)" }}><Icon name="history" size={15} /></span>
          <span class="t">{label}</span>
          <span class="sb-right">
            {!open && preview && <span class="sb-fstack">{preview.slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>}
            <RollingTally class="sb-meta num" value={count} />
          </span>
        </button>
      </div>
      {open && children}
    </>
  );
}

/** The key of an open group's fold: an app's items by app, chats, tasks and sessions by kind, as the Browser layout's sections are. */
export const foldKey = (p: { id: string }, noun: string): string => `earlier:${p.id.startsWith("i:") ? p.id : noun}`;

/** The items past the newest few of each app, for the layouts that go by time (state/sidebarModel.ts `splitMixed`). */
export function MoreItems({ count, children }: { count: number; children: () => ComponentChildren }) {
  const open = useOpen("more:items", false);
  return count > 0 ? <EarlierFold label="More" count={count} noun="item" open={open} onToggle={() => toggleFold("open:more:items")}>{open && children()}</EarlierFold> : null;
}

/** The way to the rest of an app's list ("All notes"), last under its rows: a press opens it, and there is nothing else to do with it. */
export function AllRow({ e }: { e: SbEntry }) {
  return (
    <div class="sb-item sb-allrow" data-kind={e.kind}>
      <button type="button" class="sb-r dim" title={e.title} onClick={() => void sidebarCommand(e, "activate")}>
        <span style={{ display: "flex", color: "var(--sb-label3)" }}><Icon name="list" size={15} /></span>
        <span class="t">{e.title}</span>
      </button>
    </div>
  );
}

/**
 * The name of an icon-only button for an entry (a favourite tile, a rail tab): its title, as its tooltip shows it, then the
 * state its row would say (state/rowFacts.ts `rowLabel`), so a badge or an unread mark drawn on the icon is heard too.
 */
export function tileLabel(e: SbEntry, show: RowShow, o: { asking?: string | null; meta?: string } = {}): string {
  return rowLabel({ ...rowFacts(e, { asking: o.asking }), detail: "" }, show, { meta: o.meta });
}

/** Every stop the arrows walk in the sidebar `at` is in, in screen order. */
const walk = (at: HTMLElement): HTMLElement[] => stopsOf(at.closest(".sidebar") ?? document, ARROW_LISTS);

/**
 * The arrow keys over a sidebar's lists (every layout but Rooms, Journal and Tape, which walk their own), as a source list does: Up
 * and Down move between the rows, from the open apps into the list below them too, Home and End go to the ends of the list they are in, Left folds an open
 * row and Right unfolds a folded one; with nothing to fold, Left goes out to the heading and Right in to its first row. Letters go to a
 * name, and Delete closes the row (listKeys.ts). From a row's own small button (Close, Snooze, its triangle) they leave from that row. A key a
 * row has already used (a lifted row moving, a site heading folding) and every chord (Alt with the arrows reorders) are left alone.
 */
export function onListKey(ev: KeyboardEvent): void {
  if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.isComposing) return;
  const t = ev.target instanceof HTMLElement ? ev.target : null;
  const at = t && stopAt(t);
  if (!at) return;
  if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
    // A row folds itself (a folder, "Earlier today", a section) or through the triangle beside it (a row with children).
    const fold = at.hasAttribute("aria-expanded") ? at : at.closest(".sb-item")?.querySelector<HTMLElement>("button.sb-disc[aria-expanded]");
    if (!fold || (fold.getAttribute("aria-expanded") === "true") === (ev.key === "ArrowRight")) { stepTree(ev, walk(at), at); return; }
    ev.preventDefault();
    fold.click();
    return;
  }
  if (closeAtKey(ev, at)) return;
  if (ev.target === at && typeToRow(ev, walk(at), at)) return;
  const ends = ev.key === "Home" || ev.key === "End";
  const rows = walk(at).filter((el) => !ends || el.closest(LISTS) === at.closest(LISTS));
  const from = rows.indexOf(at);
  const to = from < 0 ? null : listStep(ev.key, from, rows.length);
  if (to === null) return;
  ev.preventDefault(); // the list must not scroll by itself as well
  focusStop(rows[to]);
}

/** The snooze menu (direction 06), and "Pick a time…" (flow TAB-08), which opens the picker in its place. A page that repeats can stop here. */
export function SnoozeMenu({ e, many, x, y, onClose, onPick }: { e: SbEntry; many?: readonly SbEntry[]; x: number; y: number; onClose: () => void; onPick?: () => void }) {
  const choices = snoozeChoices(now.value);
  return (
    <Popover x={x} y={y} width={232} onClose={onClose} label="Snooze until">
      <div class="sb-mh">Snooze until</div>
      {choices.map((c) => (
        <MenuItem key={c.id} icon={c.icon} shortcut={c.hint} onClick={() => { onClose(); void snoozeRows(many ?? [e], c.until); }}>{c.label}</MenuItem>
      ))}
      {(many ?? [e]).every(mayWait) && <MenuItem icon="eye" onClick={() => { onClose(); void snoozeRowsUntilChange(many ?? [e], latestAhead(now.value)); }}>When it changes</MenuItem>}
      {onPick && <><MenuSep /><MenuItem icon="cal" onClick={() => { onClose(); onPick(); }}>{(many ?? [e]).every(mayRepeat) ? "Pick a time or repeat…" : "Pick a time…"}</MenuItem></>}
      {!many && e.snoozeRepeat && mayRepeat(e) && <MenuItem icon="refresh" sub={`Comes back ${repeatSaid(e.snoozeRepeat)}`} onClick={() => { onClose(); void sidebarCommand(e, "action", { action: SNOOZE_STOP }); }}>Stop repeating</MenuItem>}
    </Popover>
  );
}

/**
 * Kin, round two hundred and seventy-three: the row menu's words for pulling a row's thread and putting it away. "Kin" is our
 * name for the lab, not a word for people (docs/dev/SIMPLE_FIRST.md, "Words to retire"), so the menu says what it shows.
 */
export const KIN_SHOW_WORDS = "Show related";
export const KIN_HIDE_WORDS = "Hide related";

/** An app's row that only repeats a shell row of the same menu: its Snooze (its times are all behind Snooze…), its Close, or
 * the Browser's "Open in Split Pane" beside "Open beside". */
const repeatsShellRow = (a: { id: string; label: string }, snooze: boolean, close: boolean, beside: boolean): boolean =>
  (snooze && (a.id === "snooze" || a.id.startsWith("snooze:") || a.label === "Snooze" || a.label === "Snooze…"))
  || (close && (a.id === "close" || a.label === "Close"))
  || (beside && a.id === "splitTab");

/**
 * Right-click menu (docs/dev/SIMPLE_FIRST.md): what to do with the row, then how to organise it, then the app's own rows (behind
 * More… when the menu would run long), then Close and the app's destructive rows last. An app row that repeats Snooze… or Close
 * is not listed twice.
 */
export function EntryMenu(p: EntryMenuProps) {
  const rows = pickedWith(p.m.e, sidebarLayoutEntries.value, pickedRows.value);
  return rows ? <PickedMenu {...p} rows={rows} /> : <OneEntryMenu {...p} />;
}
type EntryMenuProps = { m: MenuAt; onClose: () => void; onSnooze: (m: MenuAt) => void; snooze?: boolean };

/** The menu of several picked tabs (pickedActs.ts): each row says how many it acts on, and what only one tab can do is left out. */
function PickedMenu({ m, rows, onClose, onSnooze }: EntryMenuProps & { rows: readonly SbEntry[] }) {
  const e = m.e, n = rows.length;
  const list = sidebarLayoutEntries.value, picked = pickedRows.value;
  const links = copyLinksLabel(e, list, picked);
  const { pin, groups } = sharedActs(rows);
  const same = comparable(rows);
  const [more, showMore] = useMoreFold();
  const keepPlace = useRevealFocus();
  const run = (act: () => unknown) => () => { onClose(); void act(); };
  const toProject = projectMenuFor(rows, m);
  // Pages across workspaces (labs.pagesacross): to another of the person's workspaces.
  useAcross();
  const across = acrossMenuFor(rows, m);
  return (
    <Popover x={m.x} y={m.y} width={300} onClose={onClose} label={`${n} picked tabs`}>
      <MenuItem icon="layers" shortcut={stackKeyShown(e, list, picked) ? chordLabel("makeStack") : undefined} onClick={run(() => { makeStackAsk.value = askFor(e, sidebarLayoutEntries.peek(), pickedRows.peek()); })}>{stackMenuLabel(e, list, picked)}</MenuItem>
      {toProject && <MenuItem icon="folder" onClick={run(toProject.run)}>{toProject.words}</MenuItem>}
      {across && <AcrossMenuItem row={across} onPick={onClose} />}
      {pin && <MenuItem icon="pin" onClick={run(() => actOnRows(rows, "pin", (t) => `Pinned ${t}.`))}>Pin {n} tabs</MenuItem>}
      {links && <MenuItem icon="copy" onClick={run(() => copyPickedLinks(sidebarLayoutEntries.peek(), pickedRows.peek()))}>{links}</MenuItem>}
      {same.length > 0 && <MenuItem icon="columns" onClick={run(() => compareRows(same))}>Compare {same.length} pages</MenuItem>}
      <MenuSep />
      <MenuItem icon="clock" onClick={() => { onClose(); onSnooze({ ...m, snooze: true, many: rows }); }}>Snooze {n} tabs…</MenuItem>
      {groups.length > 0 && <MenuSep />}
      <MenuRoom shows={more}>{!more && folds(5, groups.length)
        ? <MenuItem icon="more" onClick={() => { keepPlace(); showMore(); }}>{MORE_LABEL}</MenuItem>
        : groups.map((a) => <MenuItem key={a.id} icon="layers" onClick={run(() => actOnRows(rows, a.id, (t) => `Moved ${t} to ${a.label.replace(/^Move to /, "")}.`))}>{a.label}</MenuItem>)}</MenuRoom>
      <MenuSep />
      <MenuItem icon="x" shortcut={m.closeKey ? CLOSE_KEY_SHOWN : undefined} onClick={run(() => closeRows(rows))}>Close {n} tabs</MenuItem>
    </Popover>
  );
}

function OneEntryMenu({ m, onClose, onSnooze, snooze }: EntryMenuProps) {
  const e = m.e;
  const acts = e.actions ?? [];
  const kin = m.kin;
  const run = m.run;
  const runActs = run?.actions ?? [];
  // Pair lab: the menu does what a tab's drag onto the Agent's icon or onto another tab does, so the keyboard can too. Never a private tab.
  const pairTab = labPair.value && e.kind === "tab" && e.appId === BROWSER_APP && !e.redacted && !e.private;
  // The same two for a Browser tab, a chat and a Terminal session (tabActions.ts): a pane of its own, and the Agent beside it.
  const toAgent = askSource(e);
  const front = pairTab ? pairMenuTabs(e)?.target : null;
  // Into the note, board or chat on screen: what dropping the tab on that pane does (state/pageTakers.ts). None, no row.
  const takers = takersFor(e);
  const beside = !front && canOpenBeside(e);
  const stackLabel = stackMenuLabel(e, sidebarLayoutEntries.value, pickedRows.value);
  const linksLabel = copyLinksLabel(e, sidebarLayoutEntries.value, pickedRows.value);
  // Kin, round one hundred and ninety-five: a page an Agent run cited. "Open" opens its chat, as a press on the row does, so
  // the page itself is offered too: its tab brought forward, or opened in the Browser (kinFoundPage.ts). Reading the switch
  // here keeps the menu in step with it.
  const page = labKin.value ? foundPageMenu(e) : null;
  // Round two hundred and one: a file an Agent run made or changed opens in the Editor (kinFoundFile.ts), named for the person
  // right after Open; the Agent's own action of the same id is not listed again below.
  const offered = labKin.value ? foundFileMenu(e) : null;
  // Round two hundred and forty-three: as the menu opens, the Agent is asked whether that file is still in the workspace; once it
  // says the file is gone, the menu stops offering it (the row is published again without it too). A file it said was gone is
  // asked about again, in case it is back, so its row offers it again.
  const [fileGoneNow, setFileGoneNow] = useState(false);
  const fileId = offered || foundFileGone(e.id) ? e.id : "";
  useEffect(() => {
    if (!fileId) return;
    let live = true;
    void checkFoundFiles([e]).then((gone) => { if (live && gone.includes(fileId)) setFileGoneNow(true); });
    return () => { live = false; };
  }, [fileId]);
  const file = fileGoneNow ? null : offered;
  // Round two hundred and seven: a note an Agent run made opens in Notes (kinFoundNote.ts), the same way.
  const madeNote = labKin.value ? foundNoteMenu(e) : null;
  // Round two hundred and fifty-two: a tab, note, file or shell an Agent run found, made or started opens the chat it came from
  // (kinFoundChat.ts), named for the person right after Open, with the chat's name beside it.
  const fromChat = labKin.value ? foundChatOf(e) : null;
  const canSnooze = (!!snooze || e.kind === "tab") && maySnooze(e);
  const canClose = canCloseRow(e);
  // Live cards for websites: make or change what resting on this site's tab shows.
  const liveCard = labSiteCards.value && mayHaveLiveCard(e, BROWSER_APP);
  // Rename (state/renameTab.ts): a Browser tab's reset is only in the dialog, and its rename and its group's rename show only when
  // they may be done, since both open the dialog rather than run.
  const browserTab = e.kind === "tab" && e.appId === BROWSER_APP;
  const renameAsk = (id: string): (() => void) | null => !browserTab ? null
    : id === TAB_RENAME_ACTION && canRenameTab(e) ? () => askToRename(e)
    : id === GROUP_RENAME_ACTION && canRenameGroup(e) ? () => askToRenameGroup(e)
    : null;
  const dialogOnly = (id: string) => browserTab && (id === TAB_RENAME_ACTION || id === TAB_RENAME_RESET_ACTION || id === GROUP_RENAME_ACTION);
  const shownActs = acts.filter((a) => !(offered && a.id === KIN_OPEN_FILE) && !(madeNote && a.id === KIN_OPEN_NOTE)
    // "Make a group…" above names the group and picks its tabs, so the app's own row for a new group is not listed beside it.
    && !(stackLabel && browserTab && a.id === "group:new")
    && !(dialogOnly(a.id) && !renameAsk(a.id)) && !GROUP_MENU_HEADER_ONLY.includes(a.id)
    && !repeatsShellRow(a, canSnooze, canClose, beside));
  // A pinned tab's tile has little else to be done with it, so Unpin does not wait behind More….
  const unpin = e.pinned ? shownActs.find((a) => a.id === "unpin") : undefined;
  const appActs = shownActs.filter((a) => !a.destructive && a !== unpin);
  const runAppActs = run ? runActs.filter((a) => !a.destructive) : [];
  const dangerActs = shownActs.filter((a) => a.destructive);
  const runDangerActs = run ? runActs.filter((a) => a.destructive) : [];
  // Projects (labs.projects): out of the project the sidebar shows, or into one.
  const inProject = projectMenuFor([e], m), toTeam = shareRowMenu(e, m.project);
  // Pages across workspaces (labs.pagesacross): to another of the person's workspaces.
  useAcross();
  const across = acrossMenuFor([e], m);
  // Keep things on Home (labs.keptOnHome): onto the home page, or off it.
  const onHome = homeMenuFor(e);
  const homeRow = onHome && <MenuItem key="home" icon="star" onClick={() => { onClose(); onHome.run(); }}>{onHome.words}</MenuItem>;
  const teamRow = toTeam && <MenuItem key="team" icon="share" onClick={() => { onClose(); toTeam.run(); }}>{toTeam.words}</MenuItem>;
  const acrossRow = across && <AcrossMenuItem key="across" row={across} onPick={onClose} />;
  const cardRow = liveCard && <MenuItem key="card" icon="eye" onClick={() => { onClose(); void editLiveCard(e); }}>Live card…</MenuItem>;
  const followRow = liveCard && (isFollowed(e) || liveCardsShown.value) && <MenuItem key="follow" icon="pin" onClick={() => { onClose(); if (isFollowed(e)) stopFollowing(); else followCard(e); }}>{isFollowed(e) ? "Stop following its card" : "Follow its card in the top bar"}</MenuItem>;
  const floatRow = liveCard && (isFloated(e) || mayFloat(e)) && <MenuItem key="float" icon="pip" onClick={() => { onClose(); if (isFloated(e)) stopFloating(); else void floatCard(e); }}>{isFloated(e) ? "Close its card's window" : "Open its card in a window"}</MenuItem>;
  // With many of them there at once, the ones used least wait behind More… too, the first of these first.
  const spare = [floatRow, followRow, acrossRow, teamRow, homeRow, cardRow].filter(Boolean);
  const shellRows = [true, inProject, page, file, madeNote, fromChat, kin, front, beside, toAgent, stackLabel, linksLabel, unpin, canSnooze, canClose].filter(Boolean).length
    + spare.length + dangerActs.length + runDangerActs.length;
  // Into what is on screen, near the top while there is room for it beside More…; behind it in a menu that is full already.
  const takersLate = shellRows + takers.length >= MENU_BUDGET ? takers.length : 0;
  const waiting = takersLate + appActs.length + runAppActs.length;
  const late = shellRows + waiting > MENU_BUDGET ? spare.slice(0, lateRows(shellRows, spare.length)) : [];
  const atRest = (row: (typeof spare)[number]) => !late.includes(row) && row;
  const core = shellRows + takers.length - takersLate - late.length;
  // The app's own rows wait behind More… when the menu would run long (frame/menuFold.ts); Close and destructive rows stay last.
  const [more, showMore] = useMoreFold();
  const keepPlace = useRevealFocus();
  const folded = !more && folds(core, waiting + late.length);
  const runAct = (a: { id: string }) => { onClose(); const ask = renameAsk(a.id); if (ask) ask(); else void runRowAction(e, a.id); };
  const hasDanger = canClose || dangerActs.length + runDangerActs.length > 0;
  const takerRows = takers.map((t) => <MenuItem key={t.into} icon={t.icon} onClick={() => {
    // The row as it is now: one that turned private, closed or went elsewhere while the menu was open is not handed over.
    const now = entries.peek().find((x) => keyOf(x) === keyOf(e)), sent = now && now.kind === e.kind && now.url === e.url ? carriedBy(null, [now]) : null;
    onClose();
    if (sent && takesCarried(t.item.id, sent)) void handOver(t.item, sent, { source: e.ownerInstance });
  }}>{t.words}</MenuItem>);
  return (
    <Popover x={m.x} y={m.y} width={220} onClose={onClose} label={e.title}>
      <MenuItem icon="popout" onClick={() => { onClose(); void sidebarCommand(e, "activate"); }}>Open</MenuItem>
      {page && <MenuItem icon={page.away ? "window" : "globe"} sub={page.site || undefined} onClick={() => { onClose(); page.open(); }}>{page.words}</MenuItem>}
      {file && <MenuItem icon="file" onClick={() => { onClose(); void file.open(); }}>{file.words}</MenuItem>}
      {madeNote && <MenuItem icon="note" onClick={() => { onClose(); void madeNote.open(); }}>{madeNote.words}</MenuItem>}
      {fromChat && <MenuItem icon="agent" sub={fromChat.name} onClick={() => { onClose(); void openFoundChat(e); }}>{fromChat.words}</MenuItem>}
      {kin && <MenuItem icon="branch" shortcut="K" onClick={() => { onClose(); kin.run(); }}>{kin.shown ? KIN_HIDE_WORDS : KIN_SHOW_WORDS}</MenuItem>}
      {front && <MenuItem icon="beside" onClick={() => {
        // Do not act on a different target if the tab or focus changed before the menu caught up.
        const current = labPair.peek() ? pairMenuTabs(e) : null;
        if (!current || keyOf(current.target) !== keyOf(front) || current.target.ownerInstance !== front.ownerInstance) return;
        onClose();
        pairTabs(current.source, current.target);
      }}>Split with {front.title}</MenuItem>}
      {beside && <MenuItem icon="beside" onClick={() => { if (openRowBeside(e)) onClose(); }}>Open beside</MenuItem>}
      {toAgent && <MenuItem icon="agent" onClick={() => {
        // A menu may outlive its row: one that closed, moved or went elsewhere is not attached in its old state.
        if (!askSource(e)) return;
        onClose();
        void askAgentAbout(e);
      }}>{askWords(e)}</MenuItem>}
      {!takersLate && takerRows}
      {stackLabel && <MenuItem icon="layers" shortcut={stackKeyShown(e, sidebarLayoutEntries.value, pickedRows.value) ? chordLabel("makeStack") : undefined} onClick={() => { onClose(); makeStackAsk.value = askFor(e, sidebarLayoutEntries.peek(), pickedRows.peek()); }}>{stackLabel}</MenuItem>}
      {inProject && <MenuItem icon="folder" shortcut="P" onClick={() => { onClose(); inProject.run(); }}>{inProject.words}</MenuItem>}
      {atRest(homeRow)}
      {atRest(teamRow)}
      {atRest(acrossRow)}
      {linksLabel && <MenuItem icon="copy" onClick={() => { onClose(); void copyPickedLinks(sidebarLayoutEntries.peek(), pickedRows.peek()); }}>{linksLabel}</MenuItem>}
      {unpin && <MenuItem icon="pin" onClick={() => runAct(unpin)}>{unpin.label}</MenuItem>}
      {atRest(cardRow)}
      {atRest(followRow)}
      {atRest(floatRow)}
      {canSnooze && <><MenuSep /><MenuItem icon="clock" onClick={() => { onClose(); onSnooze({ ...m, snooze: true, pick: waits(e) }); }}>{waits(e) ? `${CHANGE_TIME}…` : "Snooze…"}</MenuItem></>}
      <MenuRoom shows={more}>{folded ? <><MenuSep /><MenuItem icon="more" onClick={() => { keepPlace(); showMore(); }}>{MORE_LABEL}</MenuItem></> : <>
        {late.length > 0 && <MenuSep />}
        {[...late].reverse()}
        {(takersLate > 0 || appActs.length > 0) && <MenuSep />}
        {takersLate > 0 && takerRows}
        {appActs.map((a) => <MenuItem key={a.id} icon={actIcon(a.label)} shortcut={a.hint} onClick={() => runAct(a)}>{a.label}</MenuItem>)}
        {run && runAppActs.length > 0 && <MenuSep />}
        {run && runAppActs.map((a) => <MenuItem key={`run:${a.id}`} icon={actIcon(a.label)} onClick={() => { onClose(); void runRowAction(run, a.id); }}>{a.label}</MenuItem>)}
      </>}</MenuRoom>
      {hasDanger && <MenuSep />}
      {canClose && <MenuItem icon="x" shortcut={m.closeKey ? CLOSE_KEY_SHOWN : undefined} onClick={() => { onClose(); void closeRow(e); }}>Close</MenuItem>}
      {dangerActs.map((a) => <MenuItem key={a.id} icon={actIcon(a.label)} danger shortcut={a.hint} onClick={() => runAct(a)}>{a.label}</MenuItem>)}
      {run && runDangerActs.map((a) => <MenuItem key={`run:${a.id}`} icon={actIcon(a.label)} danger onClick={() => { onClose(); void runRowAction(run, a.id); }}>{a.label}</MenuItem>)}
    </Popover>
  );
}
