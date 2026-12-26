// "Kept on Home" (labs.keptOnHome): what the person keeps on the home page, from any app and any of their workspaces, in their order,
// and under those the widgets they keep (HomeWidgets.tsx). Which rows is state/homeKept.ts; keeping, saving and opening are
// state/homeKeptStore.ts. While a sidebar row that may be kept is dragged, the section says where to drop it, or one line does when
// nothing is kept yet; the drop itself is the sidebar's (dnd.ts).
import { Button, IconButton, MenuItem, MenuSep, Popover, formatShortcut } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useMoreRows } from "../pages/common/hooks";
import { KEPT_SHOWN, LINE_MAX, type KeptRow } from "../state/homeKept";
import { keepable, keptOnHome, moveOnHome, openHomeKept, takeOffHome, writeLine } from "../state/homeKeptStore";
import { heldTitle } from "../state/homeProject";
import { homeWidgets } from "../state/homeWidgetsStore";
import { appName } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { useHomeRows } from "./homeMoves";
import { HomeSection, menuAt } from "./HomeSection";
import { HomeWidgets } from "./HomeWidgets";
import { sidebarCommand } from "./sidebar/commands";
import { externalPaneHover, KEEP_KEY, sbDragAll } from "./sidebar/dnd";
import { EntryIcon } from "./sidebar/rows";
import { WorkspaceMosaic } from "./sidebar/WorkspaceMosaic";
import "./homeKept.css";

const DROP_WORDS = "Drop to keep on Home";
/** What makes a part of the page the place to drop, while a row that may be kept is dragged. */
const dropAttrs = () => (keepable(sbDragAll.value).length ? { "data-drop": KEEP_KEY, "data-hot": externalPaneHover.value === KEEP_KEY ? "" : undefined } : null);

/** Where to drop while nothing is kept yet. */
export function KeepHere() {
  const drop = dropAttrs();
  return drop && !keptOnHome.value.length && !homeWidgets.value.length ? <p class="hk-drop" {...drop}>{DROP_WORDS}</p> : null;
}

const open = (r: KeptRow) => void openHomeKept(r, (e) => sidebarCommand(e, "activate"));

const Icon = ({ r }: { r: KeptRow }) => (
  <span class="home-row-icon"><EntryIcon e={r.live ?? ({ appId: r.item.appId, id: r.item.id, kind: r.item.kind, title: heldTitle(r) } as SbEntry)} size={18} agentMark={false} /></span>
);

function Words({ r }: { r: KeptRow }) {
  const { item } = r, title = heldTitle(r);
  return (
    <>
      <Icon r={r} />
      <span class="home-row-text">
        <span class="home-row-title">{title}</span>
        <span class="home-row-sub">{item.line ?? appName(item.appId)}</span>
      </span>
      {!r.place.here && <span class="hk-where"><WorkspaceMosaic seed={r.place.context.workspace} /><span>{r.place.name}</span></span>}
    </>
  );
}

/** The person's line, written in the row: Enter keeps it, Escape leaves it as it was. */
function LineField({ r, onDone }: { r: KeptRow; onDone: (byKey: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null), done = useRef(false), title = heldTitle(r);
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.select(); }, []);
  const end = (save: boolean, byKey: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && box.current) writeLine(r, box.current.value);
    onDone(byKey);
  };
  return (
    <div class="hk-edit">
      <Icon r={r} />
      <span class="home-row-title">{title}</span>
      <input ref={box} class="hk-line" type="text" data-own-escape="" aria-label={`Your line about ${title}`} placeholder="What it is for, in a few words" defaultValue={r.item.line ?? ""} maxLength={LINE_MAX} onBlur={() => end(true, false)}
        onKeyDown={(e) => {
          if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
          e.preventDefault(); e.stopPropagation();
          end(e.key === "Enter", true);
        }} />
    </div>
  );
}

export function HomeKept() {
  const rows = keptOnHome.value, cards = homeWidgets.value, drop = dropAttrs();
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const box = useRef<HTMLUListElement>(null), refocus = useRef<string | null>(null);
  // A row that moved, or whose line was written, has the keyboard again.
  useLayoutEffect(() => {
    const key = refocus.current;
    if (!key) return;
    refocus.current = null;
    [...(box.current?.querySelectorAll<HTMLElement>("[data-kept]") ?? [])].find((li) => li.dataset.kept === key)?.querySelector<HTMLElement>(".home-row")?.focus();
  });
  // A row goes to its new place, and one taken off fades; which rows there are is told whole, so "Show more" is no change of theirs.
  useHomeRows("kept", rows.map((r) => r.key));
  useMoreRows(box, all, KEPT_SHOWN);
  if (!rows.length && !cards.length) return null;
  const more = rows.length - KEPT_SHOWN, on = menu && rows.findIndex((r) => r.key === menu.key), r = on === null ? undefined : rows[on];
  const move = (row: KeptRow, dir: -1 | 1) => {
    refocus.current = row.key;
    const at = moveOnHome(row, dir);
    if (at !== null && at >= KEPT_SHOWN) setAll(true);
  };
  const pick = (act: () => void) => () => { setMenu(null); act(); };
  return (
    <>
      <HomeSection title="Kept on Home" name="kept" attrs={drop} more={drop ? <span class="hk-say">{DROP_WORDS}</span>
        : more > 0 && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</Button>}>
        {rows.length > 0 && <ul ref={box} class="home-list">
          {(all ? rows : rows.slice(0, KEPT_SHOWN)).map((row) => (
            <li key={row.key} class="hk-row" data-kept={row.key} data-flip-key={row.key} data-rest-scope="">
              {writing === row.key ? <LineField r={row} onDone={(byKey) => { if (byKey) refocus.current = row.key; setWriting(null); }} /> : (
                <>
                  <button type="button" class="home-row" title={heldTitle(row)} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onClick={() => open(row)} {...menuAt((x, y) => setMenu({ key: row.key, x, y }))}
                    onKeyDown={(e) => {
                      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                      e.preventDefault();
                      move(row, e.key === "ArrowUp" ? -1 : 1);
                    }}>
                    <Words r={row} />
                  </button>
                  <span class="hk-more" data-rest="hover"><IconButton icon="more" label={`More for ${heldTitle(row)}`} title="More" haspopup="menu" expanded={menu?.key === row.key} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ key: row.key, x: b.left, y: b.bottom }); }} /></span>
                </>
              )}
            </li>
          ))}
        </ul>}
        {cards.length > 0 && <HomeWidgets list={cards} />}
      </HomeSection>
      {menu && r && on !== null && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label={heldTitle(r)}>
          <MenuItem icon="popout" onClick={pick(() => open(r))}>Open</MenuItem>
          <MenuItem icon="edit" onClick={pick(() => setWriting(r.key))}>{r.item.line ? "Change the line…" : "Add a line…"}</MenuItem>
          {rows.length > 1 && <MenuSep />}
          {on > 0 && <MenuItem icon="up" shortcut={formatShortcut("Alt+ArrowUp")} onClick={pick(() => move(r, -1))}>Move up</MenuItem>}
          {on < rows.length - 1 && <MenuItem icon="down" shortcut={formatShortcut("Alt+ArrowDown")} onClick={pick(() => move(r, 1))}>Move down</MenuItem>}
          <MenuSep />
          <MenuItem icon="x" onClick={pick(() => takeOffHome(r))}>Take off Home</MenuItem>
        </Popover>
      )}
    </>
  );
}
