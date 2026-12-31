// Writing a dish down: plain fields, with ingredients and steps typed or pasted as lines. "Paste a whole recipe" takes a text
// apart into the same fields, so the person sees and corrects what was read before anything is saved.
import { BusyButton, Button, Chip, ChipGroup, Dialog, Disclosure, ErrorNote, Field, FilePicker, NumberField, Skeleton, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import { Fragment } from "preact";
import type { MutableRef } from "preact/hooks";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { DishOut } from "./answers";
import { call, linesOf, type Undo, words } from "./api";
import { amountText } from "./amount";
import { type DishFields, dishProblem, flat, ingredientLines, LIMITS, readTags, SERVES, stepLines, tidyFields } from "./dish";
import { ACCEPT } from "./image";
import { hasUnread, readIngredient } from "./ingredient";
import { useSettled } from "./motion";
import { readWhole } from "./paste";
import { focusSoon, Top, useEscape, Words } from "./parts";
import type { Sent } from "./sent";
import { counted } from "./sentences";
import { type Draft, here, keep, type Written, writtenKey, writtenOf } from "./unfinished";
import { keepFile, usePhoto, usePictureIn } from "./usePhotos";

const EMPTY: Draft = { name: "", serves: SERVES, minutes: null, ingredients: "", steps: "", tags: "", notes: "", source: "" };
/** Tags already in use that are offered to press. */
const OFFERED = 8;
/** How long typing rests before the words are kept. */
const KEEP_AFTER_MS = 600;

const draftOf = (f: DishFields): Draft => ({
  name: f.name ?? "", serves: f.serves ?? SERVES, minutes: f.minutes ?? null, ingredients: (f.ingredients ?? []).join("\n"), steps: (f.steps ?? []).join("\n"), tags: (f.tags ?? []).join(", "), notes: f.notes ?? "", source: f.source ?? "", ...(f.photo ? { photo: f.photo } : {}),
});
const fieldsOf = (d: Draft): DishFields => tidyFields({ name: d.name, serves: d.serves ?? 0, minutes: d.minutes, ingredients: [d.ingredients], steps: [d.steps], tags: [d.tags], notes: d.notes, source: d.source, photo: d.photo || null });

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

export function DishForm({ id, paste, name, sent, tags, unsaved, onSaved, onBack }: {
  id?: string; /** Begin with a whole recipe as text. */ paste?: boolean; /** What a new dish is called to begin with. */ name?: string; /** What another app handed over. */ sent?: Sent; tags: { name: string; count: number }[];
  /** Whether something is typed here and not saved, for App to ask before it opens something else. */ unsaved: MutableRef<boolean>;
  onSaved: (d: DishOut, message: string, undo: Undo | undefined, isNew: boolean) => void; onBack: () => void;
}) {
  const first = sent ? draftOf(sent.fields) : name && !id ? { ...EMPTY, name } : EMPTY;
  const [d, setD] = useState<Draft | null>(id ? null : first), [start, setStart] = useState<Draft>(first);
  /** `reading`: the box for a whole recipe is in place of the fields. */
  const [text, setText] = useState(sent?.text ?? ""), [reading, setReading] = useState(!!paste), [wasPasted, setWasPasted] = useState(!!sent?.text);
  const [problem, setProblem] = useState<{ field: string; text: string } | null>(null), [error, setError] = useState("");
  /** More details: open when something in it has a value, until the person opens or closes it. */
  const [more, setMore] = useState<boolean | null>(null), filled = useMemo(() => !!(d?.tags || d?.notes || d?.source || d?.photo), [d === null, start, wasPasted]);
  const [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const set = (patch: Partial<Draft>): void => { setProblem(null); setD((was) => (was ? { ...was, ...patch } : was)); };
  const field = (name: string): HTMLElement | null | undefined => form.current?.querySelector<HTMLElement>(`[data-field="${name}"] :is(input, textarea)`);

  // What was written here before Mini or the pane closed is back, with its note above it.
  /** `back`: what was put away with Start again. */
  const [came, setCame] = useState(false), [back, setBack] = useState<Written | null>(null);
  const at = useRef(here()), ready = useRef(!!sent), stored = useRef(false), later = useRef<{ timer: ReturnType<typeof setTimeout>; write: () => void } | null>(null);
  const flush = (): void => { const l = later.current; later.current = null; if (l) { clearTimeout(l.timer); l.write(); } };
  const show = (w: Written): void => { setD(w.d); setText(w.text); setReading(w.reading); setWasPasted(w.wasPasted); };
  const written = useRef(false);
  useEffect(() => {
    let live = true;
    const restore = (w: Written | null, start: Draft): void => {
      ready.current = true;
      // Changes to a dish that is another one by now are left, and so is everything once something new is typed.
      if (!w || written.current || JSON.stringify(w.start) !== JSON.stringify(start) && id) return;
      stored.current = true; setStart(w.start); show(w); setCame(true);
    };
    if (!id) {
      focusSoon(() => field(reading ? "text" : name ? "ingredients" : "name"));
      if (!sent) void writtenOf(undefined, at.current).then((w) => { if (live) restore(w, first); });
      return () => { live = false; };
    }
    Promise.all([call("cookbook.dish.get.v1", { id }), writtenOf(id, at.current)]).then(([{ dish }, w]) => { if (live) { const was = draftOf({ ...dish, ingredients: linesOf(dish) }); setD(was); setStart(was); restore(w, was); } }, (e: unknown) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, [id]);

  const dirty = d !== null && JSON.stringify(d) !== JSON.stringify(start) || text.trim() !== (sent?.text ?? "");
  written.current = dirty;
  useEffect(() => { unsaved.current = dirty; });
  useEffect(() => {
    if (!d || !ready.current) return;
    if (later.current) clearTimeout(later.current.timer);
    later.current = null;
    if (!dirty) { if (stored.current) { stored.current = false; void keep(writtenKey(id), null, at.current); } return; }
    const write = (): void => { stored.current = true; void keep(writtenKey(id), { at: Date.now(), d, start, text, reading, wasPasted }, at.current); };
    later.current = { write, timer: setTimeout(flush, KEEP_AFTER_MS) };
  }, [d, start, text, reading, wasPasted, dirty]);
  useEffect(() => {
    const hidden = (): void => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", hidden); window.addEventListener("pagehide", flush);
    const off = mini.on("lifecycle", ({ state }) => { if (state === "discarding") flush(); });
    return () => {
      document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", flush); off?.();
      // Gone while something is unsaved, as when another workspace opens: it stays. Saved or discarded: it is over.
      if (unsaved.current) flush();
      else { if (later.current) clearTimeout(later.current.timer); if (stored.current) void keep(writtenKey(id), null, at.current); }
      unsaved.current = false;
    };
  }, []);
  /** Leaves the form with nothing of it to come back to. */
  const done = (then: () => void): void => { unsaved.current = false; then(); };
  const leave = (): void => { if (dirty) setLeaving(true); else onBack(); };
  useEscape(leave);
  const startAgain = (): void => {
    if (!d) return;
    setBack({ d, start, text, reading, wasPasted }); setCame(false); setProblem(null);
    show({ d: start, start, text: "", reading: !!paste, wasPasted: false });
    focusSoon(() => field(paste ? "text" : "name"));
  };

  const readText = (): void => { setReading(true); focusSoon(() => field("text")); };
  function read(): void {
    if (!text.trim()) { setProblem({ field: "text", text: "Paste the recipe first." }); field("text")?.focus(); return; }
    const got = draftOf(readWhole(text, d?.name));
    // The page it was handed over from is still where it came from.
    setD({ ...got, source: got.source || start.source, ...(d?.photo ? { photo: d.photo } : {}) });
    setWasPasted(true);
    setReading(false);
    setProblem(null);
    focusSoon(() => field("name"));
  }
  async function save(): Promise<void> {
    if (!d || busy) return;
    const fields = fieldsOf(d), wrong = dishProblem(fields);
    if (wrong) { setProblem(wrong); if (["photo", "tags", "notes", "source"].includes(wrong.field)) setMore(true); focusSoon(() => field(wrong.field)); return; }
    // The picture is still being made small: the dish is saved with it in a moment.
    if (adding) { setWaiting(true); return; }
    setBusy(true);
    setError("");
    try {
      // What was not touched here may have been changed elsewhere since: only the rest is sent.
      const was = fieldsOf(start), changed = Object.fromEntries(Object.entries(fields).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k as keyof DishFields])));
      const r = id ? await call("cookbook.dish.update.v1", { id, ...changed }) : await call("cookbook.dish.add.v1", fields);
      done(() => onSaved(r.dish, r.message, r.undo, !id));
    } catch (e) { setError(words(e)); setBusy(false); }
  }

  const picture = usePhoto(d?.photo), [adding, setAdding] = useState(false), /** Save was pressed meanwhile. */ [waiting, setWaiting] = useState(false);
  /** A picture that was chosen, dropped or pasted. It is kept at once, and is the dish's once the dish is saved. */
  async function addPhoto(file: File): Promise<void> {
    if (!d || adding) return;
    setMore(true); setAdding(true); setProblem(null);
    try { const photo = await keepFile(file); set({ photo }); } catch (e) { setProblem({ field: "photo", text: words(e) }); }
    setAdding(false);
  }
  useEffect(() => { if (waiting && !adding) { setWaiting(false); if (problem?.field !== "photo") void save(); } }, [waiting, adding]);
  const { over } = usePictureIn(form, (file) => void addPhoto(file), !!d && !reading);
  useSettled(form, reading);
  const lines = d ? ingredientLines(d.ingredients) : [], read_ = lines.map(readIngredient).filter((i) => !i.head), kept = read_.filter(hasUnread).length;
  const chosen = d ? readTags(d.tags) : [], offered = tags.filter((t) => !chosen.some((c) => flat(c) === flat(t.name))).slice(0, OFFERED);
  const wrong = (name: string): string | undefined => (problem?.field === name ? problem.text : undefined);
  return (
    <form ref={form} class="form" onSubmit={(e) => { e.preventDefault(); if (reading) read(); else void save(); }}>
      <Top title={id ? "Edit dish" : reading || (wasPasted && !sent) ? "Paste a whole recipe" : sent ? "Save as a dish" : "Add dish"} back={{ label: "Go back", go: leave }} focus={false} />
      {d && came && <div class="read-note"><p role="status">{id ? "These are the changes you had begun. They are not saved yet." : "This is the dish you had begun. It is not saved yet."}</p><Button size="sm" onClick={startAgain}>Start again</Button></div>}
      {d && back && !dirty && <div class="read-note"><p role="status">{id ? "The dish is as it was saved." : "Started again."}</p><Button size="sm" onClick={() => { show(back); setBack(null); setCame(true); }}>Bring it back</Button></div>}
      {!d ? <ErrorNote error={error} /> : reading ? (
        // Keyed, so that no button of one becomes the button in the same place of the other while it is pressed.
        <Fragment key="text">
          <div data-field="text"><TextArea label="The whole recipe" rows={14} value={text} error={wrong("text")} onInput={(v) => { setText(v); setProblem(null); }} hint="Name, ingredients and steps as one text. You see what was read, and can correct it, before it is saved." /></div>
          <div class="do"><Button kind="primary" type="submit">Read it</Button><Button kind="ghost" onClick={() => { setReading(false); setProblem(null); focusSoon(() => field("name")); }}>Type it instead</Button></div>
        </Fragment>
      ) : (
        <Fragment key="fields">
          {wasPasted && !came && <p class="read-note" role="status">This is what was read. Check it, then save.</p>}
          {sent && !wasPasted && <div class="read-note"><p role="status">{`Only the page's ${sent.fields.name ? "name and address" : "address"} came along, not the recipe itself. Copy the recipe from the page and paste it, or type it here.`}</p><Button size="sm" icon="copy" onClick={readText}>Paste the recipe</Button></div>}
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
          <Disclosure title="More details" sub={id ? undefined : "Photo, tags, notes, where it came from"} open={more ?? filled} onToggle={setMore}>
            <div class="fields">
              <div data-field="photo" class="photo-field" data-over={over || undefined}>
                {d.photo && <><span class="lbl">Photo</span>{picture ? <img class="photo-small" src={picture} alt="" /> : <Skeleton width={120} height={90} radius={8} />}</>}
                <FilePicker label={d.photo ? undefined : "Photo"} accept={ACCEPT} disabled={adding} buttonLabel={d.photo ? "Choose another" : "Choose a photo"} emptyText={adding ? "Adding…" : "or drop or paste one"} onFiles={([file]) => { if (file) void addPhoto(file); }} />
                {d.photo && <div><Button size="sm" onClick={() => { setProblem(null); setD((was) => { if (!was) return was; const { photo: _off, ...rest } = was; return rest; }); }}>Remove the photo</Button></div>}
                {wrong("photo") && <p class="hint photo-wrong" role="alert">{wrong("photo")}</p>}
              </div>
              <div data-field="tags">
                <Field label="Tags" value={d.tags} error={wrong("tags")} onInput={(t) => set({ tags: t })} placeholder="quick, soup" hint="A few words to find it by, with commas between." />
                {offered.length > 0 && <ChipGroup class="offered" label="Tags you use">{offered.map((t) => <Chip key={t.name} size="sm" icon="plus" onClick={() => set({ tags: [...chosen, t.name].join(", ") })}>{t.name}</Chip>)}</ChipGroup>}
              </div>
              <TextArea label="Notes" rows={3} value={d.notes} error={wrong("notes")} onInput={(notes) => set({ notes })} />
              <div data-field="source"><Field label="Link" type="url" value={d.source} error={wrong("source")} onInput={(source) => set({ source })} placeholder="https://" /></div>
            </div>
          </Disclosure>
          <ErrorNote error={error} />
          <div class="do sticky">
            <BusyButton kind="primary" type="submit" busy={busy || waiting} busyLabel="Saving…">{id || sent || wasPasted ? "Save dish" : "Add dish"}</BusyButton>
            {wasPasted ? <Button onClick={() => { setWasPasted(false); readText(); }}>Back to the text</Button> : <Button onClick={leave}>Cancel</Button>}
          </div>
        </Fragment>
      )}
      {leaving && (
        <Dialog title="Leave without saving?" sub="What you typed here will be lost." width={380} onClose={() => setLeaving(false)}
          footer={<><Button onClick={() => setLeaving(false)}>Keep editing</Button><Button kind="danger" onClick={() => done(onBack)}>Discard</Button></>} />
      )}
    </form>
  );
}
