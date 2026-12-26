// The row under Activity's filters: quick filters for what usually matters, each only while there is something in it, and the
// person's own saved views.
import { useState } from "preact/hooks";
import type { ActivityEvent } from "@mini/types";
import { Button, Chip, ChipGroup, Field, IconButton, MenuItem, Popover } from "@mini/kit";
import { QUICK, SAVED_MAX, canTell, countResults, freeName, loadSaved, narrowed, quickKept, samePick, storeSaved, suggestName, worthSaving, type Picked, type ResultFilter, type SavedView } from "./views";

const FORM_W = 280, MENU_W = 280;

export interface QuickFiltersProps {
  picked: Picked;
  /** What the other filters leave, before a quick filter: the numbers on the chips. */
  within: readonly ActivityEvent[];
  /** Older events are still unread, so a number counts what was read so far. */
  partly: boolean;
  /** The same for the quick filter that is on, which reads the older ones itself. */
  partlyOn: boolean;
  whoLabel: string;
  appLabel: string;
  /** An hour of a day is picked too, which a view does not hold. */
  hourly?: boolean;
  nameOf: (app: string) => string;
  onPick: (p: Picked) => void;
  onResult: (r: ResultFilter) => void;
  onClear: () => void;
  toast: (text: string, action?: { label: string; run: () => void }, tone?: "error" | "quiet") => void;
}

export function QuickFilters({ picked, within, partly, partlyOn, whoLabel, appLabel, hourly, nameOf, onPick, onResult, onClear, toast }: QuickFiltersProps) {
  const [saved, setSaved] = useState<SavedView[]>(loadSaved);
  const [form, setForm] = useState<{ x: number; y: number; name: string; id?: string; from: HTMLElement } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; from: HTMLElement } | null>(null);
  const counts = countResults(within);
  const own = saved.filter((v) => quickKept(saved, v.result) !== v);
  const quick = QUICK.filter((q) => counts[q.id] > 0 || !!quickKept(saved, q.id) || picked.result === q.id || (partly && q.id === "failed"));
  const current = saved.find((v) => samePick(v, picked)), some = narrowed(picked);
  const keep = (next: SavedView[]) => { setSaved(next); if (!storeSaved(next)) toast("Mini could not keep this on this device, so it is gone when you leave the page.", undefined, "error"); };
  const save = () => {
    if (!form?.name.trim()) return;
    const name = freeName(form.name, saved, form.id);
    keep(form.id ? saved.map((v) => (v.id === form.id ? { ...v, name } : v)) : [...saved, { ...picked, id: `v${Date.now().toString(36)}`, name }]);
    setForm(null);
  };
  const tell = (v: SavedView, on: boolean) => {
    const { tell: _was, ...rest } = v;
    keep(saved.map((x) => (x.id === v.id ? (on ? { ...rest, tell: true } : rest) : x)));
    toast(on ? `Mini tells you when something new is in ${v.name}` : `Mini no longer tells you about ${v.name}`);
  };
  /** A quick filter alone, kept and told of in one press. */
  const tellQuick = () => {
    const v: SavedView = { ...picked, id: `v${Date.now().toString(36)}`, name: freeName(suggestName(picked, whoLabel, appLabel), saved), tell: true };
    keep([...saved, v]);
    toast(`Mini tells you when something new is in ${v.name}`);
  };
  const remove = (v: SavedView) => {
    const at = saved.indexOf(v);
    keep(saved.filter((x) => x.id !== v.id));
    // Undo puts it back where it stood, among whatever is saved by then.
    toast(`Removed ${v.name}`, { label: "Undo", run: () => { const now = loadSaved(); keep([...now.slice(0, at), v, ...now.slice(at)].slice(0, SAVED_MAX)); } });
  };
  const place = (b: HTMLElement, width: number) => { const r = b.getBoundingClientRect(); return { x: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), y: r.bottom + 4, from: b }; };
  const out = picked.without ?? [];
  if (!quick.length && !saved.length && !some) return null;
  return (
    <div class="act-quick">
      {(quick.length > 0 || saved.length > 0) && <ChipGroup label="Quick filters">
        {quick.map((q) => {
          const on = picked.result === q.id, n = counts[q.id];
          return <Chip key={q.id} pressed={on} icon={quickKept(saved, q.id)?.tell ? "bell" : undefined} count={n > 0 ? `${n.toLocaleString()}${(on ? partlyOn : partly) ? "+" : ""}` : undefined} title={on ? "Show everything again" : q.title} onClick={() => onResult(on ? "all" : q.id)}>{q.label}</Chip>;
        })}
        {quick.length > 0 && own.length > 0 && <span class="act-quick-sep" aria-hidden="true" />}
        {own.map((v) => <Chip key={v.id} pressed={current?.id === v.id} icon={v.tell ? "bell" : current?.id === v.id ? undefined : "bookmark"} title={current?.id === v.id ? "Show everything again" : v.tell ? "Your saved view. Mini tells you when something new is in it" : "Your saved view"} onClick={() => (current?.id === v.id ? onClear() : onPick(v))}>{v.name}</Chip>)}
      </ChipGroup>}
      {out.length > 0 && <ChipGroup label="Left out">{out.map((app) => <Chip key={app} title="Not in the list. Remove this to bring it back" removeLabel={`Bring ${nameOf(app)} back`} onRemove={() => onPick({ ...picked, without: out.filter((x) => x !== app) })}>Without {nameOf(app)}</Chip>)}</ChipGroup>}
      {current && <IconButton icon="more" label={`More for ${current.name}`} title="Alerts, name, remove" haspopup="menu" expanded={!!menu} onClick={(e) => setMenu(place(e.currentTarget as HTMLElement, MENU_W))} />}
      {worthSaving(picked) && !hourly && !current && saved.length < SAVED_MAX && <Button size="sm" kind="ghost" icon="bookmark" haspopup="dialog" expanded={!!form && !form.id} title="Keep this search and these filters under a name" onClick={(e) => setForm({ ...place(e.currentTarget as HTMLElement, FORM_W), name: suggestName(picked, whoLabel, appLabel, nameOf) })}>Save this view</Button>}
      {picked.result !== "all" && !worthSaving(picked) && canTell(picked) && !hourly && !current && saved.length < SAVED_MAX && <Button size="sm" kind="ghost" icon="bell" title="Keep this as a view, and hear when something new is in it" onClick={tellQuick}>Tell me about new ones</Button>}
      {some && <Button size="sm" kind="ghost" onClick={onClear}>Clear filters</Button>}
      {menu && current && <Popover x={menu.x} y={menu.y} width={MENU_W} label={`More for ${current.name}`} onClose={() => setMenu(null)}>
        {canTell(current) && <MenuItem icon="bell" check={!!current.tell} sub="A short message in Mini, at most once a minute" onClick={() => { setMenu(null); tell(current, !current.tell); }}>Tell me about new ones</MenuItem>}
        <MenuItem icon="edit" onClick={() => { const at = menu; setMenu(null); setForm({ x: at.x, y: at.y, from: at.from, id: current.id, name: current.name }); }}>Rename</MenuItem>
        <MenuItem icon="trash" danger onClick={() => { setMenu(null); remove(current); }}>Remove</MenuItem>
      </Popover>}
      {form && <Popover x={form.x} y={form.y} width={FORM_W} role="dialog" label={form.id ? "Rename this view" : "Save this view"} onClose={() => setForm(null)}>
        <form class="act-save" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Field label="Name" value={form.name} autoFocus onInput={(name) => setForm({ ...form, name: name.slice(0, 40) })} />
          <div class="act-save-end">
            <Button size="sm" onClick={() => setForm(null)}>Cancel</Button>
            <Button size="sm" kind="primary" type="submit" disabled={!form.name.trim()}>{form.id ? "Rename" : "Save"}</Button>
          </div>
        </form>
      </Popover>}
    </div>
  );
}
