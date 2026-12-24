import { NumberField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { categories, categoryLabel, type Row } from "./core";

export interface BacklogPatch { title: string; minutes: number; category?: string; energy?: string }

/** One backlog item as a small form in its own place in the list. Enter saves and Escape leaves it as it was. */
export function BacklogEdit({ item, onSave, onCancel }: { item: Row; onSave: (patch: BacklogPatch) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(String(item.title ?? ""));
  const [minutes, setMinutes] = useState(Number(item.minutes) || 60);
  const [category, setCategory] = useState(String(item.category ?? "")), [energy, setEnergy] = useState(String(item.energy ?? ""));
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  // Only what was changed is sent: a value from an old backup that Capital does not know stays as it is.
  const submit = () => onSave({ title: title.trim(), minutes, ...(category !== item.category ? { category } : {}), ...(energy !== item.energy ? { energy } : {}) });
  const known = (list: readonly string[], value: string) => (list.includes(value) ? list : [value, ...list]);
  return <form aria-label={`Edit ${String(item.title)}`} onSubmit={e => { e.preventDefault(); submit(); }}
    onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
    <label>Title<input ref={box} required value={title} onInput={e => setTitle(e.currentTarget.value)}/></label>
    <NumberField label="Minutes" min={1} value={minutes} onInput={v => setMinutes(v ?? 1)}/>
    <label>Category<select value={category} onChange={e => setCategory(e.currentTarget.value)}>{known(categories, category).map(c => <option key={c} value={c}>{categoryLabel(c)}</option>)}</select></label>
    <label>Energy<select value={energy} onChange={e => setEnergy(e.currentTarget.value)}>{known(["Low", "Medium", "High"], energy).map(x => <option key={x}>{x}</option>)}</select></label>
    <div class="form-acts"><button type="submit" class="primary">Save</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}
