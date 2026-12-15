// Arc-style ("Browser") layout: favourites grid, the workspace's tabs (folders, lineage, "Earlier today"), then
// Tasks, Sessions, Chats and runs and each app's items. Sections show only when they have entries.
import { useRef } from "preact/hooks";
import { Icon, useBump } from "@mini/kit";
import { buildArc, flatten, keyOf, type Folder, type Node, type SbEntry } from "../../state/sidebarModel";
import { appName, closedRows, sidebarLayoutEntries as entries, folded, now, rowShow, toggleFold } from "../../state/sidebar";
import { closedToday } from "../../state/sidebarHistory";
import { ClosedToday } from "./ClosedTabs";
import { EntryIcon, EntryRow, SectionHead, tileLabel, useOpen, type MenuAt } from "./rows";
import { sidebarCommand } from "./commands";
import { dropOnFolder, leave, overFolder, sbDrop } from "./dnd";
import { PLACE_HOME_ACTION, placeAway } from "../../state/places";
import { labGravity } from "../../state/labSignals";
import { askingOf } from "../../state/askPulse";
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
      <div class="sb-item sb-folder" data-drop={sbDrop.value?.key === dropKey ? "into" : undefined}
        onDragOver={(ev) => overFolder(appId, f.id, ev)} onDragLeave={(ev) => leave(dropKey, ev)} onDrop={(ev) => dropOnFolder(appId, f.id, f.title, ev)}>
        <button type="button" class="sb-r" aria-expanded={open} onClick={() => toggleFold(key)} aria-label={`${f.title}, folder, ${f.count} ${f.count === 1 ? "tab" : "tabs"}`}>
          <span class="sb-disc in"><Icon name="right" size={10} stroke={2} style={{ transform: open ? "rotate(90deg)" : undefined }} /></span>
          <span style={{ display: "flex", color: folderInk(TAG[f.color?.toLowerCase() ?? ""] ?? f.color) }}><Icon name="folder" size={15} /></span>
          <span class="t">{f.title}</span>
          <span class="sb-right"><span class="sb-meta num">{f.count}</span></span>
        </button>
      </div>
      {open ? f.nodes.map((n) => <EntryRow key={keyOf(n.entry)} node={n} level={1} onMenu={onMenu} sibs={dropKey} />)
        : active && <EntryRow node={{ entry: active, children: [] }} level={1} onMenu={onMenu} sibs={dropKey} />}
    </>
  );
}

/** "Earlier today": tabs untouched since this part of the day, then today's closed tabs (TAB-33), which reopen on a click. */
function EarlierRow({ nodes, label, closed, onMenu }: { nodes: Node[]; label: string; closed: SbEntry[]; onMenu: (m: MenuAt) => void }) {
  const open = !folded.value.has("earlier");
  const all = [...flatten(nodes), ...closed];
  return (
    <>
      <div class="sb-item">
        <button type="button" class="sb-r dim" aria-expanded={open} onClick={() => toggleFold("earlier")} aria-label={`${label}, ${all.length} ${all.length === 1 ? "tab" : "tabs"}`}>
          <span class="sb-disc in"><Icon name="right" size={10} stroke={2} style={{ transform: open ? "rotate(90deg)" : undefined }} /></span>
          <span style={{ display: "flex", color: "var(--sb-label3)" }}><Icon name="history" size={15} /></span>
          <span class="t">{label}</span>
          <span class="sb-right">
            {!open && <span class="sb-fstack">{all.slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>}
            <span class="sb-meta num">{all.length}</span>
          </span>
        </button>
      </div>
      {open && nodes.map((n) => <EntryRow key={keyOf(n.entry)} node={n} level={1} onMenu={onMenu} dim sibs="earlier" />)}
      {open && <ClosedToday list={closed} />}
    </>
  );
}

export function ArcList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const m = buildArc(entries.value, now.value, appName);
  const closed = closedToday(closedRows.value, now.value);
  const tabsOpen = useOpen("tabs");
  const hasTabs = m.tabs.length > 0 || m.earlier.length > 0 || closed.length > 0;
  return (
    <>
      <PlacesSection />
      {hasTabs && (
        <>
          <SectionHead id="tabs" title="Tabs" />
          {tabsOpen && (
            <>
              {m.tabs.map((r) => (r.type === "tab" ? <EntryRow key={keyOf(r.node.entry)} node={r.node} onMenu={onMenu} sibs="tabs" /> : <FolderRow key={`f${r.folder.id}`} f={r.folder} onMenu={onMenu} />))}
              {(m.earlier.length > 0 || closed.length > 0) && <EarlierRow nodes={m.earlier} label={m.earlier.length ? m.earlierLabel : "Earlier today"} closed={closed} onMenu={onMenu} />}
            </>
          )}
        </>
      )}
      {m.sections.map((s) => <ArcSection key={s.id} id={s.id} title={s.title} count={s.count} nodes={s.nodes} onMenu={onMenu} />)}
    </>
  );
}

function ArcSection({ id, title, count, nodes, onMenu }: { id: string; title: string; count: number; nodes: Node[]; onMenu: (m: MenuAt) => void }) {
  const open = useOpen(id);
  return (
    <>
      <SectionHead id={id} title={title} count={count} />
      {open && nodes.map((n) => <EntryRow key={keyOf(n.entry)} node={n} onMenu={onMenu} sibs={`sec:${id}`} />)}
    </>
  );
}

/** Pinned entries for the favourites grid (the Sidebar adds the apps after them). */
export function usePins(): SbEntry[] {
  const list = entries.value;
  const t = now.value;
  const out: SbEntry[] = [];
  for (const e of list) {
    if (e.pinned && (e.kind === "tab" || e.kind === "item") && !((e.snoozedUntil ?? 0) > t)) {
      out.push(e);
    }
  }
  return out;
}

/** Pins as places: show the pinned tab, then load the page it was pinned on in it (the Browser's `home` action). */
export async function backToPlace(e: SbEntry): Promise<void> {
  await sidebarCommand(e, "activate");
  await sidebarCommand(e, "action", { action: PLACE_HOME_ACTION });
}

/** `tab`: the tile's tabIndex in a strip that is one Tab stop (frame/Sidebar.tsx `RovingStrip`); its corner buttons follow it. */
export function PinButton({ e, tab }: { e: ReturnType<typeof usePins>[number]; tab?: 0 | -1 }) {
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
  const tip = away ? `${e.title}\nAway from ${away.place}` : e.title;
  const wrapped = !!(away || spot);
  const tile = (
    <button type="button" class={`sb-pin${e.selected ? " sel" : ""}`} aria-label={name} title={spot ? `${tip}\n${spot.line}` : tip} aria-current={e.selected ? "true" : undefined} onClick={() => void sidebarCommand(e, "activate")}
      tabIndex={tab} data-grid-focus="" data-grid-cell={wrapped ? undefined : ""}>
      <EntryIcon e={e} size={22} />
      {badge !== undefined && badge !== 0 && badge !== "" && <span ref={mark} class="sb-badge num" aria-hidden="true">{badge}</span>}
      {waits && <span class="sb-badge sb-ask-pin" aria-hidden="true" />}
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
