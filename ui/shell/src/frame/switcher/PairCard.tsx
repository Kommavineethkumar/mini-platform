// A kept pair on the switcher: its two apps in the widths they open at. A press opens both; its menu renames it, turns it round, keeps
// the widths on screen, puts it in the sidebar or deletes it (with Undo). It is a saved layout, so all of that is state/savedLayouts.ts.
import { useRef, useState } from "preact/hooks";
import { AppIcon, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { api } from "../../api/client";
import { pairOnScreen, pairShare, pairSides, shareText, swapPair, TOO_NARROW } from "../../state/appPairs";
import { categoryIcon } from "../../state/launcher";
import { deleteSavedLayoutUndoable, renameSavedLayoutChecked, togglePinLayout, updateSavedLayout, type SavedLayout } from "../../state/savedLayouts";
import { appById } from "../../state/store";
import { isRowMenuKey } from "../palette/pins";

export function PairCard({ s, active, disabled, onOpen }: { s: SavedLayout; active: boolean; disabled: boolean; onOpen: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [edit, setEdit] = useState<{ why?: string } | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [left, right] = pairSides(s), share = pairShare(s);
  const here = pairOnScreen.value;
  const onScreen = !!here && here.left.appId === left.appId && here.right.appId === right.appId;
  const run = (act: () => unknown) => () => { setMenu(null); act(); };
  const icon = (id: string) => { const a = appById.value.get(id); return <AppIcon src={api.iconUrl(id)} size={18} fallback={a ? categoryIcon(a) : "box"} />; };
  const save = (name: string) => { const r = renameSavedLayoutChecked(s.id, name); if (r.ok) { setEdit(null); more.current?.focus(); } else setEdit({ why: r.message }); };
  const at = (el: Element) => { const r = el.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a right press or the menu key anywhere on the card opens the menu its button opens
    <div class="aps-pair" data-active={active || onScreen ? "" : undefined} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }} onKeyDown={(e) => { if (isRowMenuKey(e)) { e.preventDefault(); at(e.currentTarget); } }}>
      {edit ? (
        <form class="aps-pair-edit" onSubmit={(e) => { e.preventDefault(); save(new FormData(e.currentTarget).get("name") as string); }}>
          {/* biome-ignore lint/a11y/noAutofocus: Rename was just chosen, and this is the field it asked for */}
          <input name="name" class="field" autoFocus defaultValue={s.name} maxLength={60} aria-label="Pair name" aria-invalid={!!edit.why} aria-describedby={edit.why ? `aps-why-${s.id}` : undefined}
            onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); setEdit(null); } }} onBlur={(e) => { if (!edit.why) save(e.currentTarget.value); }} />
          {edit.why && <span class="aps-why" id={`aps-why-${s.id}`} role="alert">{edit.why}</span>}
        </form>
      ) : (
        <button type="button" class="aps-pair-go" disabled={disabled} title={disabled ? TOO_NARROW : `${s.name}, ${shareText(share)}`} aria-label={`Open ${s.name} side by side`} onClick={onOpen}>
          <span class="aps-pair-pic" aria-hidden="true" style={{ gridTemplateColumns: `${share}fr ${1 - share}fr` }}><span>{icon(left.appId)}</span><span>{icon(right.appId)}</span></span>
          <span class="t" dir="auto">{s.name}</span>
          {s.pinned && <Icon name="pin" size={12} />}
        </button>
      )}
      {!edit && <button ref={more} type="button" class="ib aps-pair-more" aria-label={`More for ${s.name}`} title="More" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => at(e.currentTarget)}><Icon name="more" size={14} /></button>}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={232} label={s.name} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={run(() => setEdit({}))}>Rename</MenuItem>
          <MenuItem icon="split" onClick={run(() => swapPair(s.id))}>Swap sides</MenuItem>
          {onScreen && !active && <MenuItem icon="beside" sub={shareText(here.share)} onClick={run(() => updateSavedLayout(s.id))}>Keep the widths on screen</MenuItem>}
          <MenuItem icon="pin" check={s.pinned} onClick={run(() => togglePinLayout(s.id))}>Show in the sidebar</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" onClick={run(() => deleteSavedLayoutUndoable(s.id))}>Delete pair</MenuItem>
        </Popover>
      )}
    </div>
  );
}
