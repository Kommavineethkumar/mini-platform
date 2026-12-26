// The chips under the filters: three views that come with Mini, the person's own, and "Save view" while the filters say
// something no chip does. A name is typed in place, where the chip will stand.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Field, IconButton, MenuItem, Popover } from "@mini/kit";
import type { PageProps } from "../common/shell";
import { numbersMasked } from "../../state/stainNumber";
import { NAME_MAX, PLAIN, READY_VIEWS, activityViews, cleanName, refreshViews, removeView, renameView, sameFilter, saveView, suggestName, type ActivityView, type ViewFilter } from "./views";

/** The person's own chips in sight; the rest are one press away. */
const SHOWN = 5;

export function SavedViews({ filter, mayKeep, onPick, words, toast }: { filter: ViewFilter; /** False while an hour of a day is picked, which a view does not hold. */ mayKeep: boolean; onPick: (f: ViewFilter) => void; words: Parameters<typeof suggestName>[1]; toast: PageProps["toast"] }) {
  useEffect(() => refreshViews(), []);
  const own = activityViews.value.views;
  const [naming, setNaming] = useState<"" | "new" | (string & {})>("");
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const on = mayKeep ? [...READY_VIEWS, ...own].find((v) => sameFilter(v.filter, filter)) : undefined;
  // The one in use is in sight wherever it stands.
  const shown = all ? own : own.filter((v, i) => i < SHOWN || v.id === on?.id);
  const failed = (why: string | undefined) => { if (why) toast(why, undefined, "error"); return !!why; };
  const start = (what: string, name: string) => { setText(name); setNaming(what); };
  const focusChip = () => setTimeout(() => box.current?.querySelector<HTMLElement>('[aria-pressed="true"], .act-save')?.focus(), 0);
  const done = () => { setNaming(""); focusChip(); };
  useEffect(() => { if (naming) box.current?.querySelector<HTMLInputElement>("form input")?.select(); }, [naming]);
  const submit = (e: Event) => {
    e.preventDefault();
    const name = cleanName(text);
    if (!name) return;
    if (naming === "new") {
      const r = saveView(name, filter);
      if (failed("why" in r ? r.why : undefined)) return;
    } else if (failed(renameView(naming, name))) return;
    done();
  };
  const remove = (v: ActivityView) => {
    const r = removeView(v.id);
    if ("why" in r) { failed(r.why); return; }
    focusChip();
    toast(`Removed “${numbersMasked(v.name)}”`, { label: "Undo", run: () => { failed(r.undo()); } });
  };
  const form = (label: string) => (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape leaves the name as it was, from the field and from its buttons
    <form class="act-name" onSubmit={submit} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); } }}>
      <Field ariaLabel={label} value={text} onInput={(v) => setText(v.slice(0, NAME_MAX))} autoFocus />
      <Button type="submit" kind="primary" disabled={!cleanName(text)}>{naming === "new" ? "Save view" : "Rename"}</Button>
      <Button kind="ghost" onClick={done}>Cancel</Button>
    </form>
  );
  const chip = (v: ActivityView) => <Chip key={v.id} pressed={on?.id === v.id} title={on?.id === v.id ? "Show everything again" : undefined} onClick={() => onPick(on?.id === v.id ? PLAIN : v.filter)}>{numbersMasked(v.name)}</Chip>;
  return (
    <div ref={box} class="act-views">
      <ChipGroup label="Saved views">
        {READY_VIEWS.map(chip)}
        {shown.map((v) => naming === v.id ? form(`New name for ${numbersMasked(v.name)}`) : <>
          {chip(v)}
          {on?.id === v.id && <IconButton icon="more" size={14} label={`More for ${numbersMasked(v.name)}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }} />}
        </>)}
        {own.length > shown.length && <Chip onClick={() => setAll(true)}>{`${own.length - shown.length} more`}</Chip>}
        {naming === "new" ? form("Name of the view")
          : mayKeep && !on && !sameFilter(filter, PLAIN) && <Button size="sm" kind="ghost" icon="plus" class="act-save" title="Keep this search and these filters under a name" onClick={() => start("new", suggestName(filter, words))}>Save view</Button>}
      </ChipGroup>
      {menu && on && <Popover x={menu.x} y={menu.y} width={180} label={`More for ${numbersMasked(on.name)}`} onClose={() => setMenu(null)}>
        <MenuItem icon="edit" onClick={() => { setMenu(null); start(on.id, on.name); }}>Rename…</MenuItem>
        <MenuItem icon="trash" danger onClick={() => { setMenu(null); remove(on); }}>Remove</MenuItem>
      </Popover>}
    </div>
  );
}
