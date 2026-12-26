// Arc-style ("Browser") layout: favourites grid, a row per open app with its items under it (OpenApps.tsx), then what the apps
// that are not open have published: tabs (folders, lineage, "Earlier today"), Tasks, Sessions, Chats and runs and each app's
// items. Sections show only when they have entries.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Icon, RollingTally, useBump, useHoverCard } from "@mini/kit";
import { buildArc, flatten, keyOf, rowsByApp, type ArcModel, type Folder, type Node, type SbEntry, type Section } from "../../state/sidebarModel";
import { appName, closedRows, sidebarLayoutEntries as entries, folded, now, rowShow, toggleFold } from "../../state/sidebar";
import { closedToday } from "../../state/sidebarHistory";
import { ClosedToday } from "./ClosedTabs";
import { AllRow, EarlierFold, EntryIcon, EntryRow, SectionHead, tileLabel, useOpen, type MenuAt } from "./rows";
import { sidebarCommand } from "./commands";
import { GroupMenuHost } from "./GroupMenu";
import { topPhase, withoutCarriedRuns } from "../../state/agentRow";
import { openRows } from "../../state/openApps";
import { OPEN_SECTION, OpenAppRows, type AppItems } from "./OpenApps";
import { dropOnFolder, dropOnPin, endDrag, leave, overFolder, overPin, pinKeyMove, restoreRowFocus, sbDrag, sbDragAll, sbDrop, startDrag } from "./dnd";
import { isRowMenuKey } from "../palette/pins";
import { PLACE_HOME_ACTION, placeAway } from "../../state/places";
import { labGravity } from "../../state/labSignals";
import { glanceAudience } from "../../state/glanceSafeStore";
import { SiteCardBody, hasLiveCard } from "./siteCard";
import { tabCardOf } from "./tabCard";
import { askingOf } from "../../state/askPulse";
import { engineLine } from "../../state/rowFacts";
import { pinAccent } from "../../state/pinAccent";
import { openPlace, PlacesSection } from "./Places";
import { TilePage, tileSpotOf } from "./PinSpot";
import "./places.css";

/** A folder keeps its hue but is pulled toward the row ink, so a yellow or orange folder still reads (3:1) on a white or a glass sidebar. */
const folderInk = (c: string | undefined) => (c ? `color-mix(in srgb, ${c} 55%, var(--sb-label))` : "var(--sb-label2)");
const TAG: Record<string, string> = { grey: "#8e8e93", gray: "#8e8e93", red: "#ff3b30", orange: "#ff9500", yellow: "#ffcc00", green: "#34c759", teal: "#30b0c7", blue: "#0a84ff", indigo: "#5856d6", purple: "#af52de", pink: "#ff2d55", brown: "#a2845e" };

function FolderRow({ f, onMenu }: { f: Folder; onMenu: (m: MenuAt) => void }) {
  const key = `folder:${f.id}`;
  const open = !folded.value.has(key);
  const active = flatten(f.nodes).find((e) => e.state?.active);
  const appId = f.nodes[0]?.entry.appId ?? "";
  const dropKey = `folder:${appId}:${f.id}`;
  return (
    <>
      <GroupMenuHost rows={flatten(f.nodes)} fold={{ key, open }}>{(menu) => (
        <div class="sb-item sb-folder" data-drop={sbDrop.value?.key === dropKey ? "into" : undefined} {...menu}
          onDragOver={(ev) => overFolder(appId, f.id, ev)} onDragLeave={(ev) => leave(dropKey, ev)} onDrop={(ev) => dropOnFolder(appId, f.id, f.title, ev)}>
          <button type="button" class="sb-r" aria-expanded={open} onClick={() => toggleFold(key)} aria-label={`${f.title}, group, ${f.count} ${f.count === 1 ? "tab" : "tabs"}`}>
            <span class="sb-disc in"><Icon name="right" size={10} style={{ transform: open ? "rotate(90deg)" : undefined }} /></span>
            <span style={{ display: "flex", color: folderInk(TAG[f.color?.toLowerCase() ?? ""] ?? f.color) }}><Icon name="folder" size={15} /></span>
            <span class="t">{f.title}</span>
            <span class="sb-right"><RollingTally class="sb-meta num" value={f.count} /></span>
          </button>
        </div>
      )}</GroupMenuHost>
      {open ? f.nodes.map((n) => <EntryRow key={keyOf(n.entry)} node={n} level={1} onMenu={onMenu} sibs={dropKey} />)
        : active && <EntryRow node={{ entry: active, children: [] }} level={1} onMenu={onMenu} sibs={dropKey} />}
    </>
  );
}

/** "Earlier today": tabs untouched since this part of the day, then today's closed tabs (TAB-33), which reopen on a click. */
function EarlierRow({ nodes, label, closed, onMenu }: { nodes: Node[]; label: string; closed: SbEntry[]; onMenu: (m: MenuAt) => void }) {
  const all = [...flatten(nodes), ...closed];
  return (
    <EarlierFold label={label} count={all.length} noun="tab" open={!folded.value.has("earlier")} onToggle={() => toggleFold("earlier")} preview={all}>
      {nodes.map((n) => <EntryRow key={keyOf(n.entry)} node={n} level={1} onMenu={onMenu} dim sibs="earlier" />)}
      <ClosedToday list={closed} />
    </EarlierFold>
  );
}

export function ArcList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const open = openRows.value;
  // Each open app's rows are under the app; what the other apps have published keeps its own section below them.
  const { of, rest } = rowsByApp(entries.value, open.map((r) => r.appId));
  const m = buildArc(rest, now.value, appName, true);
  const allClosed = closedToday(closedRows.value, now.value);
  const closed = allClosed.filter((e) => !of.has(e.appId));
  const sectionOpen = useOpen(OPEN_SECTION);
  const itemsOf = (appId: string): AppItems | undefined => {
    const mine = buildArc(of.get(appId) ?? [], now.value, appName, true);
    const gone = allClosed.filter((e) => e.appId === appId);
    const live = [...mine.tabs.flatMap((r) => (r.type === "tab" ? flatten([r.node]) : flatten(r.folder.nodes))), ...flatten(mine.earlier), ...mine.sections.flatMap((s) => [...flatten(s.nodes), ...flatten(s.earlier)])];
    if (!live.length && !gone.length) return undefined;
    // A run is the mark of its chat's row, not one more thing in the list.
    const listed = withoutCarriedRuns(live);
    const kinds = new Set(listed.map((e) => e.kind));
    const noun = kinds.size === 1 ? NOUN[listed[0].kind] : "item";
    return {
      count: listed.length, run: topPhase(live), selected: live.some((e) => e.selected), calls: live.some((e) => e.state?.unread || e.state?.asks), noun,
      body: () => (
        <>
          {/* An app with tabs lists its other rows first (the Browser's watched pages that changed): below, a long list of tabs hides them. */}
          {mine.sections.map((s) => <ArcSection key={s.id} s={s} onMenu={onMenu} bare={mine.sections.length === 1} />)}
          <ArcTabs m={mine} closed={gone} onMenu={onMenu} />
        </>
      ),
    };
  };
  const tabsOpen = useOpen("tabs");
  const hasTabs = m.tabs.length > 0 || m.earlier.length > 0 || closed.length > 0;
  return (
    <>
      <PlacesSection />
      {open.length > 0 && (
        <>
          <SectionHead id={OPEN_SECTION} title="Open apps" count={sectionOpen ? undefined : open.length} />
          {sectionOpen && <OpenAppRows itemsOf={itemsOf} />}
        </>
      )}
      {hasTabs && (
        <>
          <SectionHead id="tabs" title="Tabs" />
          {tabsOpen && <ArcTabs m={m} closed={closed} onMenu={onMenu} />}
        </>
      )}
      {m.sections.map((s) => <ArcSection key={s.id} s={s} onMenu={onMenu} />)}
    </>
  );
}

/** What one row of each kind is called, for the count on a folded app. */
const NOUN: Record<SbEntry["kind"], string> = { tab: "tab", task: "task", session: "session", chat: "chat", run: "run", item: "item" };

/** A list of tabs: folders and single tabs, then the ones left alone and today's closed ones. */
function ArcTabs({ m, closed, onMenu }: { m: ArcModel; closed: SbEntry[]; onMenu: (m: MenuAt) => void }) {
  return (
    <>
      {m.tabs.map((r) => (r.type === "tab" ? <EntryRow key={keyOf(r.node.entry)} node={r.node} onMenu={onMenu} sibs="tabs" /> : <FolderRow key={`f${r.folder.id}`} f={r.folder} onMenu={onMenu} />))}
      {(m.earlier.length > 0 || closed.length > 0) && <EarlierRow nodes={m.earlier} label={m.earlier.length ? m.earlierLabel : "Earlier today"} closed={closed} onMenu={onMenu} />}
    </>
  );
}

/**
 * Chats, tasks and sessions past the first few fold into one "Earlier" row, closed until opened; its memory id is shared
 * with Classic, and the section id ("chat", "task", "session") is the noun heard with the count.
 */
function ArcSection({ s, onMenu, bare }: { s: Section; onMenu: (m: MenuAt) => void; /** Under its app's own row, the only section there: no heading of its own. */ bare?: boolean }) {
  const unfolded = useOpen(s.id);
  const open = bare || unfolded;
  const fold = `earlier:${s.id}`;
  const foldOpen = useOpen(fold, false);
  const sibs = `sec:${s.id}`;
  return (
    <>
      {!bare && <SectionHead id={s.id} title={s.title} count={s.count} />}
      {open && s.nodes.map((n) => <EntryRow key={keyOf(n.entry)} node={n} onMenu={onMenu} sibs={sibs} />)}
      {open && s.earlier.length > 0 && (
        <EarlierFold label={s.earlierLabel} count={s.earlier.length} noun={s.id.startsWith("item:") ? "item" : s.id} open={foldOpen} onToggle={() => toggleFold(`open:${fold}`)}>
          {s.earlier.map((n) => <EntryRow key={keyOf(n.entry)} node={n} level={1} onMenu={onMenu} dim sibs={sibs} />)}
        </EarlierFold>
      )}
      {open && s.all && <AllRow e={s.all} />}
    </>
  );
}

/** Pinned entries for the favourites grid (the Sidebar adds the apps after them). An app that orders its tabs has its pins in that order. */
export function usePins(): SbEntry[] {
  const list = entries.value;
  const t = now.value;
  const out: SbEntry[] = [];
  for (const e of list) {
    if (e.pinned && (e.kind === "tab" || e.kind === "item") && !((e.snoozedUntil ?? 0) > t)) {
      out.push(e);
    }
  }
  // An app's entries stay where they were in the list when one moves, so the order it published places its tiles.
  const byApp = new Map<string, SbEntry[]>();
  for (const e of out) if (e.order !== undefined) byApp.set(e.appId, [...(byApp.get(e.appId) ?? []), e]);
  for (const own of byApp.values()) own.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return out.map((e) => (e.order === undefined ? e : byApp.get(e.appId)?.shift() ?? e));
}

/** Pins as places: show the pinned tab, then load the page it was pinned on in it (the Browser's `home` action). */
export async function backToPlace(e: SbEntry): Promise<void> {
  await sidebarCommand(e, "activate");
  await sidebarCommand(e, "action", { action: PLACE_HOME_ACTION });
}

/**
 * `tab`: the tile's tabIndex in a strip that is one Tab stop (frame/Sidebar.tsx `RovingStrip`); its corner buttons follow it.
 * `onMenu`: the row menu, on right-click, the Menu key or Shift+F10. The tile drags as a row does (dnd.ts, "pinned tabs").
 */
export function PinButton({ e, tab, onMenu }: { e: ReturnType<typeof usePins>[number]; tab?: 0 | -1; onMenu?: (m: MenuAt) => void }) {
  const key = keyOf(e);
  const btn = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => restoreRowFocus(key, btn.current)); // a keyboard move keeps focus on the tile
  // Labs, Ask from where it asked: a pinned tab whose permission card waits away from view shows the calm mark, not the word.
  const ask = askingOf(e);
  const badge = ask ? undefined : e.state?.badge;
  const waits = ask && !e.selected ? ask : null;
  const mark = useRef<HTMLSpanElement>(null);
  useBump(mark, badge); // a count that changes pops once (kit bump.ts)
  // Rides on Gravity's switch (queue row 12 is "Gravity, with Pins as places").
  const away = labGravity.value ? placeAway(e) : null;
  // The kept spot drawn on the tile (PinSpot.tsx): only while Gravity is on and the Browser said where the spot is.
  const spot = labGravity.value ? tileSpotOf(e) : null;
  // The name says what the tile draws: the waiting mark, its badge and the Agent mark whatever Row details say, and the rest
  // of the row's state as the row would say it.
  const meta = [away ? `away from ${away.place}` : "", spot ? spot.said : ""].filter(Boolean).join(", ");
  const name = tileLabel(e, { ...rowShow.value, badge: true, agent: true }, { asking: ask, meta: meta || undefined });
  const tip = [e.title, away ? `Away from ${away.place}` : "", engineLine(e)].filter(Boolean).join("\n");
  const wrapped = !!(away || spot);
  // Live cards for websites (siteCard.tsx): the tile opens a card with what its page says, and the card stands in for the tooltip.
  const card = hasLiveCard(e) ? tabCardOf(e, { audience: glanceAudience.value, dragging: sbDrag.value !== null, picking: false }) : null;
  const hc = useHoverCard({ id: `pin:${key}`, disabled: !card });
  const said = spot ? `${tip}\n${spot.line}` : tip;
  // The site's colour on the tile you are on: a soft tint and a thin ring, only while it is selected and only when the site has one.
  const acc = e.selected && !e.private && !e.redacted ? pinAccent(e.accent) : null;
  const ringColours = acc ? { "--pin-a-l": acc.light, "--pin-a-d": acc.dark } : undefined; // style-ok: two measured colours from state/pinAccent.ts, not literals
  const tile = (
    <button ref={btn} type="button" class={`sb-pin${e.selected ? " sel" : ""}${sbDragAll.value.some((x) => keyOf(x) === key) ? " lifting" : ""}`} data-drop={sbDrop.value?.key === key ? sbDrop.value.pos : undefined} data-accent={acc ? "" : undefined} style={ringColours} aria-label={name} title={card ? undefined : said} aria-describedby={hc.describedBy} {...(card ? hc.props : {})} aria-current={e.selected ? "true" : undefined} onClick={() => void sidebarCommand(e, "activate")}
      tabIndex={tab} data-grid-focus="" data-grid-cell={wrapped ? undefined : ""}
      draggable={!e.redacted} onDragStart={(ev) => { ev.stopPropagation(); startDrag(e, ev); }} onDragEnd={endDrag}
      onDragOver={(ev) => overPin(e, ev, ev.currentTarget)} onDragLeave={(ev) => leave(key, ev)} onDrop={(ev) => dropOnPin(e, ev, ev.currentTarget)}
      onContextMenu={onMenu && ((ev) => { ev.preventDefault(); onMenu({ e, x: ev.clientX, y: ev.clientY }); })}
      aria-keyshortcuts={e.kind === "tab" ? "Alt+ArrowLeft Alt+ArrowRight" : undefined}
      onKeyDown={(ev) => {
        if (pinKeyMove(e, ev) || !onMenu || !isRowMenuKey(ev)) return;
        ev.preventDefault();
        const r = ev.currentTarget.getBoundingClientRect();
        onMenu({ e, x: r.left, y: r.bottom });
      }}>
      <EntryIcon e={e} size={22} />
      {badge !== undefined && badge !== 0 && badge !== "" && <span ref={mark} class="sb-badge num" aria-hidden="true">{badge}</span>}
      {waits && <span class="sb-badge sb-ask-pin" aria-hidden="true" />}
      {card && <SiteCardBody hc={hc} card={{ ...card, thumbnail: null }} e={e} more={said.split("\n").slice(1).filter((l) => l !== card.engine)} />}
    </button>
  );
  if (!wrapped) return tile;
  // At the place, the small page goes back to the kept spot on a press; away, it only shows and the corner pin goes back.
  const page = spot && (spot.back
    ? (
      <button type="button" class="sb-pin-spot" aria-label={spot.back} title={spot.back} tabIndex={tab} onClick={() => void openPlace(spot.place)}>
        <TilePage at={spot.at} others={spot.others} />
      </button>
    )
    : <span class="sb-pin-spot"><TilePage at={spot.at} others={spot.others} /></span>);
  // A pinned tab that followed a link elsewhere: the tile still opens it where it is now; the corner takes it back in one press.
  return (
    <span class="sb-pinw" data-away={away ? "" : undefined} data-spot={spot ? "" : undefined} data-grid-cell="">
      {tile}
      {page}
      {away && (
        <button type="button" class="sb-place-back" aria-label={away.back} title={away.back} tabIndex={tab} onClick={() => void backToPlace(e)}>
          <Icon name="pin" size={9} stroke={2} />
        </button>
      )}
    </span>
  );
}
