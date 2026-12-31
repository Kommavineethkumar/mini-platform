// What an app keeps outside its lists (settings, or everything an app without lists has), readable, in Saved data. A value may hold
// many things: each single one is changed on its own and stays the kind it is, so the app can always read the whole back.
import { Button, Checkbox, EmptyPanel, Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import { groupsOf, type Json, type Leaf, num, type PlainValue, tools, valueWords, withLeaf } from "../core/savedData";

export function DataValues({ values, find, onChange, onDelete }: {
  values: PlainValue[]; find: string;
  /** Keeps a new value for one of them. `what`: the part that changed, in words. */
  onChange: (v: PlainValue, to: Json, what: string) => void;
  onDelete: (v: PlainValue) => void;
}) {
  const [open, setOpen] = useState<string | null>(values.length === 1 ? values[0]?.key ?? null : null);
  const want = find.trim().toLowerCase();
  const shown = want ? values.filter((v) => `${v.name} ${JSON.stringify(v.value)}`.toLowerCase().includes(want)) : values;
  if (values.length === 0) return <EmptyPanel fill icon="db" title="Nothing is saved yet" body="Use the app under Try it. What it keeps shows here, and you can change or delete it." />;
  if (shown.length === 0) return <EmptyPanel fill icon="search" title={`Nothing matches “${find.trim()}”`} />;
  return (
    <ul class="bd-dv-values">
      {shown.map((v) => {
        const on = open === v.key;
        const { groups, more } = on ? groupsOf(v.value) : { groups: [], more: 0 };
        return (
          <li key={v.key} class="bd-dv-value" data-open={on ? "" : undefined}>
            <button type="button" class="bd-dv-value-head" aria-expanded={on} onClick={() => setOpen(on ? null : v.key)}>
              <Icon name={on ? "down" : "right"} size={12} /><b class="ell">{v.name}</b><span class="muted ell">{valueWords(v.value)}</span>
            </button>
            {on && (
              <div class="bd-dv-value-body">
                {groups.map((g, i) => (
                  <fieldset key={i}>
                    {g.name && <legend>{g.name}</legend>}
                    {g.leaves.length === 0 && <p class="muted small">Nothing in it.</p>}
                    {g.leaves.map((l) => <LeafBox key={l.path.join("/")} leaf={l} onKeep={(to) => onChange(v, withLeaf(v.value, l.path, to), [g.name, l.path.length ? l.name.toLowerCase() : ""].filter(Boolean).join(", ") || v.name)} />)}
                  </fieldset>
                ))}
                {more > 0 && <p class="muted small">And {num(more)} more items. Search does not reach into them here.</p>}
                <div><Button size="sm" kind="ghost" icon="trash" onClick={() => onDelete(v)}>Delete {v.name.toLowerCase()}</Button></div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function LeafBox({ leaf, onKeep }: { leaf: Leaf; onKeep: (v: Leaf["value"]) => void }) {
  const was = leaf.value === null ? "" : String(leaf.value);
  const [typed, setTyped] = useState<{ was: string; now: string }>({ was, now: was });
  const [wrong, setWrong] = useState("");
  const now = typed.was === was ? typed.now : was;
  if (typeof leaf.value === "boolean") return <Checkbox checked={leaf.value} label={leaf.name} onChange={onKeep} />;
  const keep = () => {
    if (now === was) return;
    if (typeof leaf.value === "number") {
      // Read as in a record, where "12,5" is twelve and a half.
      try { onKeep(tools.value([], { name: "number", type: "number", required: false }, now, () => []) as number); } catch { setWrong("This must be a number."); }
    } else onKeep(now);
  };
  const shared = {
    class: "inp", value: now, "aria-label": leaf.name, "aria-invalid": wrong ? true : undefined,
    onInput: (e: Event) => { setTyped({ was, now: (e.target as HTMLInputElement).value }); setWrong(""); }, onBlur: keep,
  };
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the box is inside it, drawn from `shared`
    <label class="bd-dv-leaf">
      <span class="muted small ell" title={leaf.name}>{leaf.name}</span>
      {was.length > 80 || was.includes("\n")
        ? <textarea {...shared} rows={3} />
        : <input {...shared} type="text" inputMode={typeof leaf.value === "number" ? "decimal" : undefined}
            onKeyDown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === "Enter") { e.preventDefault(); keep(); } else if (e.key === "Escape" && now !== was) { e.preventDefault(); e.stopPropagation(); setTyped({ was, now: was }); setWrong(""); } }} />}
      {wrong && <span class="bd-dv-wrong" role="alert">{wrong}</span>}
    </label>
  );
}
