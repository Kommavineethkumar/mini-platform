// Writing a dish down: plain fields, with ingredients and steps typed or pasted as lines. "Paste a whole recipe" takes a text
// apart into the same fields, so the person sees and corrects what was read before anything is saved.
import { BusyButton, Button, Chip, ChipGroup, Dialog, Disclosure, ErrorNote, Field, NumberField, TextArea } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { DishOut } from "./answers";
import { call, linesOf, type Undo, words } from "./api";
import { amountText } from "./amount";
import { type DishFields, dishProblem, flat, ingredientLines, LIMITS, readTags, SERVES, stepLines, tidyFields } from "./dish";
import { hasUnread, readIngredient } from "./ingredient";
import { useSettled } from "./motion";
import { readWhole } from "./paste";
import { focusSoon, Top, useEscape, Words } from "./parts";
import { counted } from "./sentences";

interface Draft { name: string; serves: number | null; minutes: number | null; ingredients: string; steps: string; tags: string; notes: string; source: string }
const EMPTY: Draft = { name: "", serves: SERVES, minutes: null, ingredients: "", steps: "", tags: "", notes: "", source: "" };
/** Tags already in use that are offered to press. */
const OFFERED = 8;

const draftOf = (f: DishFields): Draft => ({
  name: f.name ?? "", serves: f.serves ?? SERVES, minutes: f.minutes ?? null, ingredients: (f.ingredients ?? []).join("\n"), steps: (f.steps ?? []).join("\n"), tags: (f.tags ?? []).join(", "), notes: f.notes ?? "", source: f.source ?? "",
});
const fieldsOf = (d: Draft): DishFields => tidyFields({ name: d.name, serves: d.serves ?? 0, minutes: d.minutes, ingredients: [d.ingredients], steps: [d.steps], tags: [d.tags], notes: d.notes, source: d.source });

/** How the lines were read: the amount, the thing, and what was only kept. */
function Understood({ lines }: { lines: string[] }) {
  const list = useMemo(() => lines.map(readIngredient), [lines.join("\n")]);
  return (
    <table class="understood">
      <thead><tr><th scope="col">Amount</th><th scope="col">What</th></tr></thead>
      <tbody>{list.map((i, n) => (i.head
        ? <tr key={`${n}`}><th colSpan={2} scope="colgroup"><Words>{i.text}</Words></th></tr>
        : <tr key={`${n}`}><td class="num">{i.amount ? amountText(i.amount, i.unit, i.size) : hasUnread(i) ? <span class="muted">Kept as written</span> : <span class="muted">No amount</span>}</td><td><Words>{i.item}</Words>{i.note && <span class="muted">, <Words>{i.note}</Words></span>}</td></tr>))}</tbody>
    </table>
  );
}

export function DishForm({ id, paste, tags, onSaved, onPaste, onBack }: {
  id?: string; paste?: boolean; tags: { name: string; count: number }[]; onSaved: (d: DishOut, message: string, undo: Undo | undefined, isNew: boolean) => void; onPaste: (paste: boolean) => void; onBack: () => void;
}) {
  const [d, setD] = useState<Draft | null>(id ? null : EMPTY), [start, setStart] = useState<Draft>(EMPTY);
  const [text, setText] = useState(""), [wasPasted, setWasPasted] = useState(false);
  const [problem, setProblem] = useState<{ field: string; text: string } | null>(null), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const set = (patch: Partial<Draft>): void => { setProblem(null); setD((was) => (was ? { ...was, ...patch } : was)); };
  const field = (name: string): HTMLElement | null | undefined => form.current?.querySelector<HTMLElement>(`[data-field="${name}"] :is(input, textarea)`);

  useEffect(() => {
    if (!id) { focusSoon(() => field(paste ? "text" : "name")); return; }
    let live = true;
    call("cookbook.dish.get.v1", { id }).then(({ dish }) => { if (live) { const was = draftOf({ ...dish, ingredients: linesOf(dish) }); setD(was); setStart(was); } }, (e: unknown) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, [id, paste]);

  const dirty = d !== null && JSON.stringify(d) !== JSON.stringify(start) || text.trim() !== "";
  const leave = (): void => { if (dirty) setLeaving(true); else onBack(); };
  useEscape(leave);

  function read(): void {
    if (!text.trim()) { setProblem({ field: "text", text: "Paste the recipe first." }); field("text")?.focus(); return; }
    setD(draftOf(readWhole(text)));
    setWasPasted(true);
    setProblem(null);
    focusSoon(() => field("name"));
  }
  async function save(): Promise<void> {
    if (!d || busy) return;
    const fields = fieldsOf(d), wrong = dishProblem(fields);
    if (wrong) { setProblem(wrong); focusSoon(() => field(wrong.field)); return; }
    setBusy(true);
    setError("");
    try {
      const r = id ? await call("cookbook.dish.update.v1", { id, ...fields }) : await call("cookbook.dish.add.v1", fields);
      onSaved(r.dish, r.message, r.undo, !id);
    } catch (e) { setError(words(e)); setBusy(false); }
  }

  const reading = paste && !wasPasted;
  useSettled(form, reading);
  const lines = d ? ingredientLines(d.ingredients) : [], read_ = lines.map(readIngredient).filter((i) => !i.head), kept = read_.filter(hasUnread).length;
  const chosen = d ? readTags(d.tags) : [], offered = tags.filter((t) => !chosen.some((c) => flat(c) === flat(t.name))).slice(0, OFFERED);
  const wrong = (name: string): string | undefined => (problem?.field === name ? problem.text : undefined);
  return (
    <form ref={form} class="form" onSubmit={(e) => { e.preventDefault(); if (reading) read(); else void save(); }}>
      <Top title={id ? "Edit dish" : paste ? "Paste a whole recipe" : "Add a dish"} back={{ label: "Go back", go: leave }} focus={false} />
      {!d ? <ErrorNote error={error} /> : reading ? (
        <>
          <div data-field="text"><TextArea label="The whole recipe" rows={14} value={text} error={wrong("text")} onInput={(v) => { setText(v); setProblem(null); }} hint="Name, ingredients and steps as one text. You see what was read, and can correct it, before it is saved." /></div>
          <div class="do"><Button kind="primary" type="submit">Read it</Button><Button kind="ghost" onClick={() => onPaste(false)}>Type it instead</Button></div>
        </>
      ) : (
        <>
          {wasPasted && <p class="read-note" role="status">This is what was read. Check it, then save.</p>}
          <div data-field="name"><Field label="Name" value={d.name} error={wrong("name")} onInput={(name) => set({ name })} /></div>
          <div class="pair">
            <div data-field="serves"><NumberField label="Serves" value={d.serves} min={1} max={LIMITS.serves} steppers error={wrong("serves")} onInput={(serves) => set({ serves })} /></div>
            <div data-field="minutes"><NumberField label="Time in minutes" value={d.minutes} min={1} placeholder="Optional" error={wrong("minutes")} onInput={(minutes) => set({ minutes })} /></div>
          </div>
          <div data-field="ingredients">
            <TextArea label="Ingredients, one on each line" rows={Math.min(14, Math.max(6, lines.length + 1))} value={d.ingredients} error={wrong("ingredients")} onInput={(ingredients) => set({ ingredients })} placeholder={"200 g paneer, cubed\n2 onions, chopped\nSalt to taste"}
              hint={!read_.length ? undefined : `${counted(read_.length, "ingredient")}.${kept ? ` ${counted(kept, "line")} could not be read and ${kept === 1 ? "is" : "are"} kept as written.` : ""}`} />
          </div>
          {lines.length > 0 && <Disclosure title="How they are understood" defaultOpen={wasPasted && kept > 0}><Understood lines={lines} /></Disclosure>}
          <div data-field="steps"><TextArea label="Steps, one on each line" rows={Math.min(14, Math.max(5, stepLines(d.steps).length * 2))} value={d.steps} error={wrong("steps")} onInput={(steps) => set({ steps })} /></div>
          <div data-field="tags">
            <Field label="Tags" value={d.tags} error={wrong("tags")} onInput={(t) => set({ tags: t })} placeholder="quick, soup" hint="A few words to find it by, with commas between." />
            {offered.length > 0 && <ChipGroup class="offered" label="Tags you use">{offered.map((t) => <Chip key={t.name} size="sm" icon="plus" onClick={() => set({ tags: [...chosen, t.name].join(", ") })}>{t.name}</Chip>)}</ChipGroup>}
          </div>
          <Disclosure key={`${start.name}${wasPasted}`} title="Notes and where it came from" defaultOpen={!!(d.notes || d.source)}>
            <div class="fields">
              <TextArea label="Notes" rows={3} value={d.notes} error={wrong("notes")} onInput={(notes) => set({ notes })} />
              <div data-field="source"><Field label="Link" type="url" value={d.source} error={wrong("source")} onInput={(source) => set({ source })} placeholder="https://" /></div>
            </div>
          </Disclosure>
          <ErrorNote error={error} />
          <div class="do sticky">
            <BusyButton kind="primary" type="submit" busy={busy} busyLabel="Saving…">Save dish</BusyButton>
            {wasPasted ? <Button onClick={() => { setWasPasted(false); focusSoon(() => field("text")); }}>Back to the text</Button> : <Button onClick={leave}>Cancel</Button>}
          </div>
        </>
      )}
      {leaving && (
        <Dialog title="Leave without saving?" sub="What you typed here will be lost." width={380} onClose={() => setLeaving(false)}
          footer={<><Button onClick={() => setLeaving(false)}>Keep editing</Button><Button kind="danger" onClick={onBack}>Discard</Button></>} />
      )}
    </form>
  );
}
