// Saved layouts pinned to the sidebar (state/savedLayouts.ts): one click brings back a whole arrangement, with its apps
// for a bundle. Full sidebar: a list under the favourites, each row with its glyph, name and hint, a ⋯ / right-click menu.
// Rail: icon buttons with the glyph. From the launcher strip, applying one attaches the stage first.
import { useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { openOnStage } from "../../state/stageMode";
import { applySavedLayout, deleteSavedLayoutUndoable, layoutHint, pinnedLayouts, togglePinLayout, updateSavedLayout, isLayoutActive, type SavedLayout } from "../../state/savedLayouts";
import { SavedGlyph } from "../LayoutPicker";

type At = { s: SavedLayout; x: number; y: number } | null;

function LayoutMenu({ at, onClose }: { at: NonNullable<At>; onClose: () => void }) {
  const { s } = at;
  const run = (f: () => void) => () => { onClose(); f(); };
  return (
    <Popover x={at.x} y={at.y} width={244} onClose={onClose} label={`Layout ${s.name}`}>
      <MenuItem icon="columns" sub={layoutHint(s)} onClick={run(() => openOnStage(() => applySavedLayout(s.id)))}>Apply</MenuItem>
      <MenuItem icon="refresh" onClick={run(() => updateSavedLayout(s.id))}>{s.kind === "bundle" ? "Update with current views" : "Update with current layout"}</MenuItem>
      <MenuItem icon="pin" onClick={run(() => togglePinLayout(s.id))}>Unpin from sidebar</MenuItem>
      <MenuSep />
      <MenuItem icon="trash" danger onClick={run(() => deleteSavedLayoutUndoable(s.id))}>Delete</MenuItem>
    </Popover>
  );
}

export function PinnedLayouts({ rail }: { rail?: boolean }) {
  const [menu, setMenu] = useState<At>(null);
  const list = pinnedLayouts.value;
  if (!list.length) return null;
  const active = list.find(isLayoutActive)?.id ?? null;
  const apply = (s: SavedLayout) => openOnStage(() => applySavedLayout(s.id));
  const ctx = (s: SavedLayout) => (e: MouseEvent) => { e.preventDefault(); setMenu({ s, x: e.clientX, y: e.clientY }); };
  const key = (s: SavedLayout) => (e: KeyboardEvent) => {
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ s, x: r.left, y: r.bottom }); }
  };
  const menuEl = menu && <LayoutMenu at={menu} onClose={() => setMenu(null)} />;

  if (rail) {
    return (
      <div class="sb-lays-rail" role="toolbar" aria-label="Pinned layouts">
        {list.map((s) => (
          <button key={s.id} type="button" class={`app-btn sb-lay-ic${active === s.id ? " sel" : ""}`} aria-label={`Layout: ${s.name}`} title={`${s.name} · ${layoutHint(s)}`} aria-current={active === s.id ? "true" : undefined}
            onClick={() => apply(s)} onContextMenu={ctx(s) as never} onKeyDown={key(s) as never}>
            <SavedGlyph s={s} w={18} h={13} />
          </button>
        ))}
        {menuEl}
      </div>
    );
  }
  return (
    <div class="sb-lays" role="group" aria-label="Pinned layouts">
      <div class="sb-lays-h">Layouts</div>
      <ul class="sb-lays-list">
        {list.map((s) => (
          <li key={s.id} class={`sb-lay${active === s.id ? " sel" : ""}`}>
            <button type="button" class="sb-lay-go" aria-current={active === s.id ? "true" : undefined} aria-label={`Apply layout ${s.name}, ${layoutHint(s)}`} title={layoutHint(s)}
              onClick={() => apply(s)} onContextMenu={ctx(s) as never} onKeyDown={key(s) as never}>
              <SavedGlyph s={s} w={22} h={15} />
              <span class="t">{s.name}</span>
              <span class="sb-meta">{layoutHint(s).split(" · ")[0]}</span>
            </button>
            <button type="button" class="sb-x sb-lay-more" aria-label={`More for ${s.name}`} aria-haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ s, x: r.left, y: r.bottom + 4 }); }}>
              <Icon name="more" size={13} />
            </button>
          </li>
        ))}
      </ul>
      {menuEl}
    </div>
  );
}
