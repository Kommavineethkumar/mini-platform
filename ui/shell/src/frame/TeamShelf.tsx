// "Team shelf": the sheet at the window's right edge with the few items a workspace or project is working from
// (docs/design/collaboration-framework.md, "Team shelf"). Loaded when first opened. Like the discussion sheet it is no modal: the
// app beside it stays in view and in use, and Escape closes it. Everything a teammate wrote is drawn as text.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Empty, ErrorNote, IconButton, ListRow, MenuItem, MenuSep, Popover, StatePanel, useExit, useFocusScope, useKeepFocus, useListMotion, useOverlayHold, useScrollEdges } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { openLauncher } from "../state/launcher";
import { sharedViews } from "../state/sharedItems";
import { connection, focused } from "../state/store";
import { closeShelf, keepForTeam, keptEntry, loadShelf, moveOnShelf, placeName, rowsOf, setShelfNote, shelfIsOld, shelfOf, shelfSheet, takeOffShelf, type ShelfRow } from "../state/teamShelf";
import { SHELF_MAX, SHELF_NOTE_MAX } from "../state/teamShelfLogic";
import { nobodyIn } from "../state/teamSize";
import { STOPS_FROM, useRowStops } from "../pages/common/rowStops";
import { LookOnly } from "./LookOnly";
import { focusFrontView } from "./focusReturn";
import "./teamSheet.css";
import "./teamShelf.css";

const MENU_W = 232;

export function TeamShelf() {
  const scope = shelfSheet.value;
  return scope ? <Sheet key={scope.key} scope={scope} /> : null;
}

function Sheet({ scope }: { scope: CollabScope }) {
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [editing, setEditing] = useState<string | null>(null);
  // Escape in the line being written leaves the line (NoteForm), not the sheet.
  useFocusScope(box, { onEscape: closeShelf, canEscape: () => !document.activeElement?.closest(".shelf-edit"), trap: false, first: [".mini-lr-main", ".mini-empty button", "button"] });
  useOverlayHold("sheet");
  useExit(box);
  useScrollEdges(body);

  const shelf = shelfOf(scope), rows = rowsOf(scope), shown = rows.slice(0, SHELF_MAX);
  const canWrite = scope.capabilities.canWrite, nobody = nobodyIn(scope);
  const f = focused.value, front = f && sharedViews.value.get(f.id);
  const here = canWrite && !nobody && front?.scope.key === scope.key && !keptEntry(front) ? front : null;
  const keepButton = here && <Button kind={rows.length ? undefined : "primary"} size="sm" icon="bookmark" onClick={() => void keepForTeam(here)}>{`Keep ${here.title} for the team`}</Button>;
  const again = () => void loadShelf(scope);

  const open = (r: ShelfRow) => { if (r.open()) { closeShelf(); focusFrontView(); } };
  return (
    <aside ref={box} tabIndex={-1} role="dialog" aria-labelledby={id} class="mini-sheet shelf">
      <div class="dh">
        <div class="shelf-name">
          <h2 class="tt" id={id}>Team shelf</h2>
          <div class="st">{`What people in ${placeName(scope)} are working from`}</div>
          {rows.length > 0 && keepButton && <div class="shelf-acts">{keepButton}</div>}
        </div>
        <IconButton icon="x" label="Close" onClick={closeShelf} />
      </div>
      <div class="db shelf-body" ref={body}>
        {rows.length > 0 && shelfIsOld(scope) && (
          <div class="sheet-old" role="status"><span>You are seeing the shelf as it was. Mini cannot reach your team right now.</span><Button size="sm" onClick={again}>Try again</Button></div>
        )}
        {rows.length > 0 ? <Rows list={list} rows={shown} scope={scope} canWrite={canWrite} editing={editing} setEditing={setEditing} onOpen={open} />
          : !shelf || shelf.status === "loading" ? <StatePanel kind="loading" title="Loading the team shelf" rows={4} />
            : shelf.status === "failed" ? connection.value === "online"
              ? <StatePanel kind="error" title="Mini cannot load the team shelf" message="Check the connection to your Portal, then try again." action={{ label: "Try again", onClick: again }} />
              : <StatePanel kind="offline" title="You are offline" message="The team shelf shows again when Mini is connected." action={{ label: "Try again", onClick: again }} />
              : !canWrite || nobody ? <Empty icon="bookmark" title="Nothing on the shelf yet" sub={nobody ? "Once somebody else is here, what you keep for the team shows here." : "What your teammates keep for the team shows here."} />
                : <Empty icon="bookmark" title="Nothing on the shelf yet"
                  sub={here ? "Keep what you are working from here, and everyone can find and open it." : "Open something your team can open too, then choose Keep for the team from its View options menu."}
                  action={keepButton ?? <Button kind="primary" onClick={() => { closeShelf(); openLauncher(); }}>Choose an app</Button>} />}
        {rows.length > shown.length && <p class="shelf-quiet">{`${rows.length - shown.length} more ${rows.length - shown.length === 1 ? "is" : "are"} not shown. Take something off to make room.`}</p>}
        {rows.length > 0 && !canWrite && <LookOnly scope={scope} class="on-shelf">You can open what is here but not change the shelf.</LookOnly>}
      </div>
    </aside>
  );
}

function Rows({ list, rows, scope, canWrite, editing, setEditing, onOpen }: {
  list: { current: HTMLUListElement | null }; rows: ShelfRow[]; scope: CollabScope; canWrite: boolean; editing: string | null; setEditing: (id: string | null) => void; onOpen: (r: ShelfRow) => void;
}) {
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  useListMotion(list, rows.map((r) => r.id));
  // One stop for a long shelf: Up and Down go between the rows, Tab to the row's own menu. Not while a line is written in one.
  useRowStops(() => list.current, "li", rows.length > STOPS_FROM && !editing);
  useKeepFocus(list); // a row taken off while it has the keyboard hands it to the next one
  // A row that changes places is taken out of the page for a moment, which drops the focus in it: give it back.
  const active = document.activeElement, held = list.current?.contains(active) ? (active as HTMLElement) : null;
  useLayoutEffect(() => { if (held?.isConnected && document.activeElement === document.body) held.focus({ preventScroll: true }); });
  const at = menu ? rows.findIndex((r) => r.id === menu.id) : -1, on = rows[at];
  const run = (f: () => void) => () => { setMenu(null); f(); };
  const endEdit = (id: string) => { setEditing(null); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-flip-key="${id}"] .mini-lr-main`)?.focus()); };
  return (
    <>
      <ul class="team-list" ref={list} aria-label="On the shelf">
        {rows.map((r) => (
          <li key={r.id} data-flip-key={r.id}>
            <ListRow size="lg" lead={<AppIcon src={r.app ? api.iconUrl(r.appId) : ""} size={18} fallback="box" />} title={r.title}
              sub={<>{r.note && <span class="sheet-line shelf-note">{r.note}</span>}<span class="sheet-line">{r.blocked ?? `${r.app}, kept by ${r.by}`}</span></>}
              onClick={() => onOpen(r)}
              actions={canWrite && editing !== r.id ? (
                <IconButton icon="more" label={`Change ${r.title}`} haspopup="menu" expanded={menu?.id === r.id}
                  onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ id: r.id, x: Math.max(8, b.right - MENU_W), y: b.bottom + 4 }); }} />
              ) : undefined} />
            {editing === r.id && <NoteForm scope={scope} row={r} onDone={() => endEdit(r.id)} />}
          </li>
        ))}
      </ul>
      {menu && on && (
        <Popover x={menu.x} y={menu.y} width={MENU_W} onClose={() => setMenu(null)} label={`Change ${on.title}`}>
          <MenuItem icon="edit" onClick={run(() => setEditing(on.id))}>{on.note ? "Change the line…" : "Add a line…"}</MenuItem>
          {at > 0 && <MenuItem icon="up" onClick={run(() => { void moveOnShelf(scope, on.id, -1); })}>Move up</MenuItem>}
          {at < rows.length - 1 && <MenuItem icon="down" onClick={run(() => { void moveOnShelf(scope, on.id, 1); })}>Move down</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" onClick={run(() => { void takeOffShelf(scope, on.id); })}>Take off the team shelf</MenuItem>
        </Popover>
      )}
    </>
  );
}

/** One line under an item: why it is here. Empty takes the line away. */
function NoteForm({ scope, row, onDone }: { scope: CollabScope; row: ShelfRow; onDone: () => void }) {
  const [text, setText] = useState(row.note ?? "");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // The line this person saw: a teammate's newer one is said before it is written over.
  const was = useRef(row.note);
  // After the menu that opened this has given the keyboard back.
  useEffect(() => { const t = setTimeout(() => { field.current?.focus(); field.current?.select(); }, 0); return () => clearTimeout(t); }, []);
  const save = async () => {
    if (busy) return;
    setBusy(true); setFailed(null);
    const no = await setShelfNote(scope, row.id, text, was.current);
    setBusy(false);
    if (!no) { announce("Saved."); onDone(); return; }
    if (no.newer) was.current = no.newer.note;
    setFailed(no.why);
    field.current?.focus();
  };
  return (
    <form class="shelf-edit" aria-label={`A line about ${row.title}`} onSubmit={(e) => { e.preventDefault(); void save(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onDone(); } }}>
      <input ref={field} class="inp" type="text" maxLength={SHELF_NOTE_MAX} aria-label={`A line about ${row.title}`} placeholder="Why it is here" value={text} readOnly={busy} onInput={(e) => setText(e.currentTarget.value)} />
      {failed && <ErrorNote error={`Not saved. ${failed}`} />}
      <div class="shelf-save">
        <Button size="sm" onClick={onDone}>Cancel</Button>
        <Button type="submit" kind="primary" size="sm" busy={busy} disabled={busy}>Save</Button>
      </div>
    </form>
  );
}
