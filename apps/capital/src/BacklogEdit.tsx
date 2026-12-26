import { NumberField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { ProjectSelect } from "./projects/parts";
import { projectIdOf } from "./projects/projectModel";
import { categories, categoryName, type Row } from "./core";

/** Said when the box for the length is empty. */
export const MINUTES_WANTED = "Say how many minutes.";

export interface BacklogPatch { title?: string; minutes?: number; category?: string; energy?: string; /** A project's id, or "" for none. */ project?: string }

/** One backlog item as a small form in its own place in the list. Enter saves and Escape leaves it as it was. */
export function BacklogEdit({ item, onSave, onCancel }: { item: Row; onSave: (patch: BacklogPatch) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(String(item.title ?? ""));
  const [minutes, setMinutes] = useState<number | null>(Number(item.minutes) || 60), [wrong, setWrong] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const [category, setCategory] = useState(String(item.category ?? "")), [energy, setEnergy] = useState(String(item.energy ?? "")), [project, setProject] = useState(projectIdOf(item));
  // The list can be read again while this is open, so what was changed is told from the item as it was opened.
  const [asOpened] = useState(item), box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  // Only what was changed is sent: a value from an old backup that Capital does not know stays as it is.
  const submit = () => {
    if (minutes === null) { setWrong(MINUTES_WANTED); form.current?.querySelector<HTMLElement>('[type="number"]')?.focus(); return; }
    onSave({ ...(title.trim() !== asOpened.title ? { title: title.trim() } : {}), ...(minutes !== asOpened.minutes ? { minutes } : {}), ...(category !== asOpened.category ? { category } : {}), ...(energy !== asOpened.energy ? { energy } : {}), ...(project !== projectIdOf(asOpened) ? { project } : {}) });
  };
  const known = (list: readonly string[], value: string) => (list.includes(value) ? list : [value, ...list]);
  return <form ref={form} aria-label={`Edit ${String(item.title)}`} onSubmit={e => { e.preventDefault(); submit(); }}
    onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
    <label>Title<input ref={box} required value={title} onInput={e => setTitle(e.currentTarget.value)}/></label>
    <NumberField label="Minutes" min={1} value={minutes} error={wrong || undefined} onInput={v => { setWrong(""); setMinutes(v); }}/>
    <label>Category<select value={category} onChange={e => setCategory(e.currentTarget.value)}>{known(categories, category).map(c => <option key={c} value={c}>{categoryName(c)}</option>)}</select></label>
    <label>Energy<select value={energy} onChange={e => setEnergy(e.currentTarget.value)}>{known(["Low", "Medium", "High"], energy).map(x => <option key={x}>{x}</option>)}</select></label>
    <ProjectSelect value={project} onChange={setProject}/>
    <div class="form-acts"><button type="submit" class="primary">Save</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}
