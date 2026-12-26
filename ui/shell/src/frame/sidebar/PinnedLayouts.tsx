// Saved layouts pinned to the sidebar (state/savedLayouts.ts): one click brings back a whole arrangement, with its apps
// for a bundle. Full sidebar: one folded row "Layouts · N" under the favourites (docs/dev/SIMPLE_FIRST.md); open, a list with
// each row's glyph, name and hint, a ⋯ / right-click menu. Rail: icon buttons with the glyph. From the launcher strip, applying
// one attaches the stage first.
import { signal } from "@preact/signals";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover, useListMotion } from "@mini/kit";
import { openOnStage } from "../../state/stageMode";
import { applySavedLayout, deleteSavedLayoutUndoable, layoutHint, pinnedLayouts, togglePinLayout, updateSavedLayout, isLayoutActive, type SavedLayout } from "../../state/savedLayouts";
import { RenameField, SavedGlyph } from "../LayoutPicker";

type At = { s: SavedLayout; x: number; y: number } | null;

/** Whether the full sidebar's list is open. It starts folded and is kept for this window's session. */
const OPEN_KEY = "mini.sidebar.layoutsOpen";
const readOpen = (): boolean => { try { return sessionStorage.getItem(OPEN_KEY) === "1"; } catch { return false; } };
export const layoutsOpen = signal(readOpen());
export function setLayoutsOpen(open: boolean) {
  layoutsOpen.value = open;
  try { sessionStorage.setItem(OPEN_KEY, open ? "1" : "0"); } catch { /* private mode */ }
}

function LayoutMenu({ at, onClose, onRename }: { at: NonNullable<At>; onClose: () => void; onRename?: (s: SavedLayout) => void }) {
  const { s } = at;
  const run = (f: () => void) => () => { onClose(); f(); };
  return (
    <Popover x={at.x} y={at.y} width={244} onClose={onClose} label={`Layout ${s.name}`}>
      <MenuItem icon="columns" sub={layoutHint(s)} onClick={run(() => openOnStage(() => applySavedLayout(s.id)))}>Apply</MenuItem>
      <MenuItem icon="refresh" onClick={run(() => updateSavedLayout(s.id))}>{s.kind === "bundle" ? "Update with current views" : "Update with current layout"}</MenuItem>
      {onRename && <MenuItem icon="edit" onClick={run(() => onRename(s))}>Rename…</MenuItem>}
      <MenuItem icon="pin" onClick={run(() => togglePinLayout(s.id))}>Unpin from sidebar</MenuItem>
      <MenuSep />
      <MenuItem icon="trash" danger onClick={run(() => deleteSavedLayoutUndoable(s.id))}>Delete</MenuItem>
    </Popover>
  );
}

export function PinnedLayouts({ rail }: { rail?: boolean }) {
  const [menu, setMenu] = useState<At>(null);
  // SHL-15: Rename from the sidebar. The row turns into the picker's own name field (same refusals, Enter saves, Escape
  // cancels); leaving it puts focus back on that row's ⋯ button. The rail has no room for a field, so its menu has no Rename.
  const [renaming, setRenaming] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const renameFocus = useRef<{ id: string; list: HTMLUListElement; from: Element }>();
  const endRename = (id: string) => () => {
    const list = listRef.current;
    const doc = list?.ownerDocument;
    const from = doc?.activeElement;
    renameFocus.current = list && from && doc?.hasFocus() && from.closest(".sb-lay-rename")?.parentElement === list
      ? { id, list, from } : undefined;
    setRenaming(null);
  };
  useLayoutEffect(() => {
    if (renaming !== null) return;
    const restore = renameFocus.current;
    renameFocus.current = undefined;
    if (!restore || listRef.current !== restore.list || restore.from.isConnected) return;
    const doc = restore.list.ownerDocument;
    // Only fill the gap left by this field; a newer keyboard destination already owns focus.
    if (!doc.hasFocus() || (doc.activeElement !== doc.body && doc.activeElement !== restore.from)) return;
    [...restore.list.querySelectorAll<HTMLButtonElement>("[data-more]")].find((button) => button.dataset.more === restore.id)?.focus({ preventScroll: true });
  }, [renaming]);
  const list = pinnedLayouts.value;
  useListMotion(listRef, list.map((s) => s.id), { selector: ":scope > li" });
  if (!list.length) return null;
  const active = list.find(isLayoutActive)?.id ?? null;
  const apply = (s: SavedLayout) => openOnStage(() => applySavedLayout(s.id));
  const ctx = (s: SavedLayout) => (e: MouseEvent) => { e.preventDefault(); setMenu({ s, x: e.clientX, y: e.clientY }); };
  const key = (s: SavedLayout) => (e: KeyboardEvent) => {
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ s, x: r.left, y: r.bottom }); }
  };
  const open = layoutsOpen.value;
  const menuEl = menu && <LayoutMenu at={menu} onClose={() => setMenu(null)} onRename={rail ? undefined : (s) => setRenaming(s.id)} />;

  if (rail) {
    return (
      <fieldset class="sb-lays-rail" aria-label="Pinned layouts">
        {list.map((s) => (
          <button key={s.id} type="button" class={`app-btn sb-lay-ic${active === s.id ? " sel" : ""}`} aria-label={`Layout: ${s.name}`} title={`${s.name} · ${layoutHint(s)}`} aria-current={active === s.id ? "true" : undefined}
            onClick={() => apply(s)} onContextMenu={ctx(s) as never} onKeyDown={key(s) as never}>
            <SavedGlyph s={s} w={18} h={13} />
          </button>
        ))}
        {menuEl}
      </fieldset>
    );
  }
  return (
    <div class="sb-lays" role="group" aria-label="Pinned layouts">
      <button type="button" class="sb-sechead" aria-expanded={open} onClick={() => setLayoutsOpen(!open)}>
        <span class="grow">Layouts · {list.length}</span>
        <Icon name="right" size={10} style={{ transform: open ? "rotate(90deg)" : undefined }} />
      </button>
      {open && <ul ref={listRef} class="sb-lays-list">
        {list.map((s) => renaming === s.id ? (
          <li key={s.id} class="sb-lay sb-lay-rename"><RenameField s={s} onDone={endRename(s.id)} /></li>
        ) : (
          <li key={s.id} class={`sb-lay${active === s.id ? " sel" : ""}`}>
            <button type="button" class="sb-lay-go" aria-current={active === s.id ? "true" : undefined} aria-label={`Apply layout ${s.name}, ${layoutHint(s)}`} title={layoutHint(s)}
              onClick={() => apply(s)} onContextMenu={ctx(s) as never} onKeyDown={key(s) as never}>
              <SavedGlyph s={s} w={22} h={15} />
              <span class="t">{s.name}</span>
              <span class="sb-meta">{layoutHint(s).split(" · ")[0]}</span>
            </button>
            <button type="button" class="sb-x sb-lay-more" data-more={s.id} aria-label={`More for ${s.name}`} title={`More for ${s.name}`} aria-haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ s, x: r.left, y: r.bottom + 4 }); }}>
              <Icon name="more" size={14} />
            </button>
          </li>
        ))}
      </ul>}
      {menuEl}
    </div>
  );
}
