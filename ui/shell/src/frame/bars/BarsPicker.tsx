// "Sidebar and top bar": how the two bars sit, chosen from pictures of the window as it is (state/bars.ts; docs/design/bar-layouts.md).
// A press puts the bars so at once and the picker stays, so what is behind it is the real preview; "Put back" returns to how they were.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Kbd, MenuItem, MenuSep, Popover, Segmented, formatShortcut } from "@mini/kit";
import { BAR_PRESETS, fitSide, sameBars, SIDE_WORDS, sideFits, SIZE_WORDS, sizeOf, suggestBarName, TOP_WORDS, NAME_MAX, type BarSet, type KeptBars, type SideBar, type TopBar } from "../../state/barsModel";
import { barsNow, barsPicker, deleteBars, keepBars, keptBars, keptNow, renameBars, setBars, setSide, setTop, updateBars } from "../../state/bars";
import { keyShown } from "../../state/shortcuts";
import { CALM_VIEW } from "../../state/shortcutsModel";
import { winW } from "../../state/store";
import { runCommand } from "../commands";
import { isRowMenuKey } from "../palette/pins";
import { BarsPicture } from "./BarsPicture";
import "./bars.css";

const WIDTH = 432;
const close = (): void => { barsPicker.value = false; };

function NameField({ value, label, done, save }: { value: string; label: string; done: () => void; save: (name: string) => string | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [why, setWhy] = useState<string | null>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  return (
    <form class="bars-name" onSubmit={(e) => { e.preventDefault(); const no = save(input.current?.value ?? ""); if (no) { setWhy(no); input.current?.focus(); } else done(); }}>
      <input ref={input} class="lp-input" type="text" aria-label={label} defaultValue={value} maxLength={NAME_MAX} data-own-escape="" aria-invalid={why ? "true" : undefined} aria-describedby={why ? "bars-why" : undefined}
        onInput={() => setWhy(null)} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); } }} />
      <Button size="sm" onClick={done}>Cancel</Button>
      <Button size="sm" kind="primary" type="submit">Save</Button>
      {why && <p id="bars-why" role="alert">{why}</p>}
    </form>
  );
}

function Card({ s, name, on, off, onUse, more }: { s: BarSet; name: string; on: boolean; off?: string; onUse: () => void; more?: (at: { x: number; y: number }) => void }) {
  const at = (el: Element) => { const r = el.getBoundingClientRect(); more?.({ x: r.left, y: r.bottom + 4 }); };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a right press or the menu key anywhere on the card opens the menu its button opens
    <div class="bars-card" data-on={on ? "" : undefined} onContextMenu={more && ((e) => { e.preventDefault(); more({ x: e.clientX, y: e.clientY }); })} onKeyDown={more && ((e) => { if (isRowMenuKey(e)) { e.preventDefault(); at(e.currentTarget); } })}>
      <button type="button" class="bars-use" aria-pressed={on} title={off} onClick={onUse}>
        <BarsPicture s={s} />
        <span class="bars-n" dir="auto">{name}</span>
      </button>
      {more && <button type="button" class="ib bars-more" aria-label={`More for ${name}`} aria-haspopup="menu" title="More" onClick={(e) => at(e.currentTarget)}><Icon name="more" size={14} /></button>}
    </div>
  );
}

export function BarsPicker() {
  const now = barsNow.value, w = winW.value;
  const [before] = useState(now);
  const [naming, setNaming] = useState<"new" | string | null>(null);
  const [menu, setMenu] = useState<{ k: KeptBars; x: number; y: number } | null>(null);
  const kept = keptBars.value, onKept = keptNow.value;
  const shown = (side: SideBar): BarSet => ({ side: fitSide(side, w), top: now.top, width: now.width });
  const act = (go: () => void) => () => { setMenu(null); go(); };
  const key = keyShown(CALM_VIEW);
  const presets = BAR_PRESETS.filter((p) => sideFits(p.side, w));
  return (
    <>
      <Popover x={Math.max(8, w - WIDTH - 12)} y={54} width={WIDTH} role="dialog" modal label="Sidebar and top bar" onClose={() => { if (!menu) close(); }}>
        <div class="bars" data-testid="bars-picker">
          <div class="bars-h"><h2>Sidebar and top bar</h2>{!sameBars(before, now) && <Button size="sm" kind="ghost" icon="undo" onClick={() => setBars(before)}>Put back</Button>}</div>
          <div class="bars-grid">
            {presets.map((p) => { const s = { ...shown(p.side), side: p.side, top: p.top }; return <Card key={p.id} s={s} name={p.name} off={p.does} on={!onKept && now.side === p.side && now.top === p.top} onUse={() => setBars({ side: p.side, top: p.top })} />; })}
          </div>
          <div class="bars-set">
            <span id="bars-side">Sidebar</span>
            <Segmented<SideBar> kind="choice" label="Sidebar" value={now.side} onChange={setSide} items={(["full", "rail", "hidden"] as const).filter((v) => sideFits(v, w)).map((value) => ({ value, label: SIDE_WORDS[value] }))} />
            <span id="bars-top">Top bar</span>
            <Segmented<TopBar> kind="choice" label="Top bar" value={now.top} onChange={setTop} items={(["full", "slim", "hidden"] as const).map((value) => ({ value, label: TOP_WORDS[value] }))} />
          </div>
          {kept.length > 0 && (
            <>
              <h3>Yours</h3>
              <div class="bars-grid">
                {kept.map((k) => <Card key={k.id} s={{ ...k, side: fitSide(k.side, w) }} name={k.name} on={onKept?.id === k.id} onUse={() => setBars(k)} more={(at) => setMenu({ k, ...at })} />)}
              </div>
            </>
          )}
          {naming === "new" ? <NameField key="new" value={suggestBarName(now, kept)} label="Name for these bars" done={() => setNaming(null)} save={(n) => { const r = keepBars(n); return r.ok ? null : r.why; }} />
            : naming ? <NameField key={naming} value={kept.find((k) => k.id === naming)?.name ?? ""} label="New name" done={() => setNaming(null)} save={(n) => renameBars(naming, n)} />
            : <div class="bars-f">
                {!onKept && <Button size="sm" icon="plus" onClick={() => setNaming("new")}>Keep these bars…</Button>}
                <span class="bars-grow" />
                <Button size="sm" icon="window" onClick={() => runCommand(CALM_VIEW)}>Calm view{key && <Kbd>{formatShortcut(key)}</Kbd>}</Button>
              </div>}
          <p class="bars-note">{now.side === "full" ? "Drag the sidebar's edge to change its width. " : ""}Mini remembers this for {SIZE_WORDS[sizeOf(w)]} on this device.</p>
        </div>
      </Popover>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label={menu.k.name} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={act(() => setNaming(menu.k.id))}>Rename</MenuItem>
          {onKept?.id !== menu.k.id && <MenuItem icon="update" onClick={act(() => updateBars(menu.k.id))}>Change it to these bars</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={act(() => deleteBars(menu.k.id))}>Delete</MenuItem>
        </Popover>
      )}
    </>
  );
}
