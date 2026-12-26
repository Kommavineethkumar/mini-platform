// Writing down what somebody told you about. One line is taken apart as it is typed, and every part of it can be changed before it is
// kept; many lines at once are shown one under the other. The empty page has the same box, open.
import { BusyButton, Button, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, NumberField, Segmented, Select, TextArea, textPx } from "@mini/kit";
import { type KeptForm, TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useState } from "preact/hooks";
import { explain } from "./api";
import { dateText, lastText } from "./days";
import type { Given } from "./listFile";
import { atText, KIND_WORD, type Row, STATE_WORD } from "./rows";
import { goesBack, type Kind, KINDS, type Length, LENGTHS, Shelf } from "./title";
import { Dots, Tile } from "./Tile";
import { understandLines } from "./understand";
import type { Details } from "./worker";

const USUAL_SHOWN = 3;
const STARTERS = ["Dune book from Ravi", "The Bear series on Disney+", "Perfect Days, film, 2023"];

/** What the form holds. Texts are as typed; the worker tidies them. */
export interface Draft { name: string; kind: Kind; by: string; from: string; where: string; year: number | null; length: Length | ""; out: string; until: string; lists: string[]; notes: string }
const EMPTY: Draft = { name: "", kind: "film", by: "", from: "", where: "", year: null, length: "", out: "", until: "", lists: [], notes: "" };
export const draftOf = (r: Row): Draft => ({ ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).flatMap((k) => { const v = r[k as keyof Draft]; return v === undefined ? [] : [[k, v]]; })) });
export const fieldsOf = ({ year, ...d }: Draft): Details => ({ ...d, year: year ?? 0 });

const lengths = [{ value: "", label: "Not set" }, ...LENGTHS.map((l) => ({ value: l, label: { short: "Short, under an hour", evening: "An evening", long: "Long, several evenings" }[l] }))] as { value: Length | ""; label: string }[];

/** A text box with what the person used before one press away. */
function UsualField({ label, value, usual, placeholder, onInput, onEnter }: { label: string; value: string; usual: readonly string[]; placeholder: string; onInput: (v: string) => void; onEnter: () => void }) {
  return (
    <div class="wr-field">
      <Field label={label} value={value} onInput={onInput} placeholder={placeholder} onEnter={onEnter} />
      {!value && usual.length > 0 && <ChipGroup label={`${label}, used before`}>{usual.slice(0, USUAL_SHOWN).map((u) => <Chip key={u} size="sm" onClick={() => onInput(u)}>{u}</Chip>)}</ChipGroup>}
    </div>
  );
}

export interface Usual { people: readonly string[]; places: readonly string[]; /** Their own lists. */ lists: readonly string[] }

/** The fields of one title, for adding it and for changing it. `missing`: how often it was saved without its title, which takes the keyboard then. */
export function TitleFieldsBox({ draft, usual, missing, autoFocus, onChange, onEnter }: { draft: Draft; usual: Usual; missing?: number; autoFocus?: boolean; onChange: (part: Partial<Draft>) => void; onEnter: () => void }) {
  useEffect(() => { if (missing) document.querySelector<HTMLElement>('input[aria-invalid="true"]')?.focus(); }, [missing]);
  return <>
    <Field label="Title" value={draft.name} onInput={(name) => onChange({ name })} error={missing ? "Give the title, like “Dune”." : undefined} onEnter={onEnter} autoFocus={autoFocus ?? false} />
    <div class="wr-field"><span class="lbl">Kind</span><Segmented kind="choice" label="Kind" value={draft.kind} onChange={(kind) => onChange({ kind })} items={KINDS.map((k) => ({ value: k, label: KIND_WORD[k].one }))} /></div>
    <div class="wr-pair">
      <UsualField label="Who told you" value={draft.from} usual={usual.people} placeholder="Ravi" onInput={(from) => onChange({ from })} onEnter={onEnter} />
      <UsualField label="Where to find it" value={draft.where} usual={usual.places} placeholder="Netflix, the library" onInput={(where) => onChange({ where })} onEnter={onEnter} />
    </div>
    <div class="wr-pair">
      <NumberField label="Year" value={draft.year} min={1} onInput={(year) => onChange({ year })} placeholder="2023" />
      <Select label="How long it takes" value={draft.length} options={lengths} onChange={(length) => onChange({ length })} />
    </div>
  </>;
}
/** Enter in a number or date box saves, as it does in a text box. */
export const enterSaves = (save: () => void) => (e: KeyboardEvent): void => {
  if (e.key !== "Enter" || e.repeat || !(e.target instanceof HTMLInputElement) || !/^(number|date)$/.test(e.target.type)) return;
  e.preventDefault();
  save();
};

/** Where a title that is here already stands. */
const standsIn = (r: Row, today: string): string => (r.state === "finished" ? `Finished${r.ended ? ` ${dateText(r.ended, today)}` : ""}` : STATE_WORD[r.state]);

interface AddProps { rows: readonly Row[]; usual: Usual; today: string; /** The kind when a line does not say it: what the list shows now. */ kind?: Kind | undefined; /** The list that is looked at: what is added goes on it. */ list?: string | undefined; /** What the box holds to begin with. */ start?: string | undefined; onAdd: (fields: Details) => Promise<void>; onAddMany: (titles: Given[]) => Promise<void> }

/** What the box holds, and what would be added. */
function useAdding({ rows, usual, today, kind = "film", list, start = "", onAdd, onAddMany }: AddProps) {
  const [text, setText] = useState(start), [changed, setChanged] = useState<Partial<Draft>>({}), [kinds, setKinds] = useState<Record<string, Kind>>({});
  const [busy, setBusy] = useState(false), [missing, setMissing] = useState(0), [empty, setEmpty] = useState(false), [error, setError] = useState("");
  const lines = useMemo(() => understandLines(text, { thisYear: Number(today.slice(0, 4)), today, from: usual.people, where: usual.places, lists: usual.lists }), [text, usual, today]);
  const shelf = useMemo(() => new Shelf(rows), [rows]);
  const alone = lines.length === 1 ? lines[0]?.got : undefined, bare = !!alone && /^https?:\/\/\S+$/i.test(alone.name), got = alone && bare ? { ...alone, name: "", notes: alone.name } : alone, draft: Draft | null = got ? { ...EMPTY, kind, ...(list ? { lists: [list] } : {}), ...got, ...changed } : null;
  const twin = draft?.name.trim() ? shelf.find({ name: draft.name, kind: draft.kind, ...(draft.year ? { year: draft.year } : {}), ...(draft.by ? { by: draft.by } : {}) }) : undefined;
  const many = useMemo(() => {
    if (lines.length < 2) return [];
    const mine = new Shelf<Given>([]);
    return lines.map(({ text: line, got: g }, i) => {
      // A line that says the same again stays out, also after the kind of the first one was changed.
      const read: Given = { ...(list ? { lists: [list] } : {}), ...g, kind: g.kind ?? kind }, title: Given = { ...read, kind: kinds[line] ?? read.kind }, there = shelf.find(title), again = !there && !!mine.find(read);
      if (!there && !again) mine.add(read);
      return { key: `${i} ${line}`, line, title, left: there ? `Already here: ${standsIn(there, today)}` : again ? "Twice in what you pasted" : "" };
    });
  }, [lines, kinds, kind, list, shelf, today]);
  const fresh = many.filter((m) => !m.left).map((m) => m.title);
  const kept: KeptForm = useKeptForm(mini, "add", draft?.name.trim() || many[0]?.title.name || "", { text, changed, kinds }, (v) => { setText(v.text); setChanged(v.changed); setKinds(v.kinds); setMissing(0); setError(""); }, { text: "" });
  async function save() {
    if (busy) return;
    if (!lines.length) { setEmpty(true); document.querySelector<HTMLElement>(".wr-box textarea")?.focus(); return; }
    // What is here already is said beside it.
    if (draft ? twin : !fresh.length) return;
    if (draft && !draft.name.trim()) { setMissing((n) => n + 1); return; }
    setBusy(true); setError("");
    try { await (draft ? onAdd({ ...placed(got), ...fieldsOf(draft) }) : onAddMany(fresh)); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return {
    kept, text, draft, many, busy, bare, error, empty, missing, twin: twin && `${twin.name} is already here: ${standsIn(twin, today)}.`, at: got && draft?.kind === (got.kind ?? kind) ? atText(got) : undefined,
    label: many.length ? (fresh.length === 1 ? "Add 1 title" : `Add ${fresh.length} titles`) : "Add title", stuck: many.length ? !fresh.length : !!twin,
    type: (v: string) => { setText(v); setError(""); setEmpty(false); if (!v.trim()) { setChanged({}); setMissing(0); } }, change: (part: Partial<Draft>) => { setChanged((c) => ({ ...c, ...part })); setError(""); if (part.name) setMissing(0); },
    keys: (e: KeyboardEvent) => {
      // Enter adds one title; between many it starts a new line, as in any text, and Ctrl or Cmd with it adds them all.
      if (!(e.target as HTMLElement).closest(".wr-box")) return enterSaves(() => void save())(e);
      if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.repeat || (many.length && !e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      void save();
    },
    setKind: (line: string, k: Kind) => setKinds((all) => ({ ...all, [line]: k })), save: () => void save(),
  };
}
const placed = (got: { season?: number; episode?: number } | undefined): Details => ({ ...(got?.season ? { season: got.season } : {}), ...(got?.episode ? { episode: got.episode } : {}) });
type Adding = ReturnType<typeof useAdding>;

function AddBox({ a, usual, today }: { a: Adding; usual: Usual; today: string }) {
  const { draft, many } = a;
  return (
    <div class="wr-form">
      <TypedBack kept={a.kept} />
      <div class="wr-box">
        <TextArea label="What do you want to watch or read" value={a.text} onInput={a.type} error={a.empty ? "Write down a title first, like “Dune book from Ravi”." : undefined} rows={many.length ? Math.min(6, many.length + 1) : 2} placeholder="Dune book from Ravi"
          hint={many.length || a.twin ? undefined : a.bare ? "This link does not say what it goes to. Write its title below, and the link stays in the notes." : draft ? "Press Enter to add it, or check what was understood first." : "Write it as you would say it. Or paste a list, one title on each line."} />
      </div>
      <p class="sr-only" role="status">{many.length ? `${many.length} titles understood` : a.twin ?? ""}</p>
      {a.twin && <p class="wr-note">{a.twin} Change the kind or the year if this is another one.</p>}
      {draft && (
        <div class="wr-understood">
          <TitleFieldsBox draft={draft} usual={usual} missing={a.missing} onChange={a.change} onEnter={a.save} />
          {a.at && <p class="hint">{`Begins at ${a.at.toLowerCase()}.`}</p>}
          <Disclosure title="More details" sub={`Who made it, when it comes out, how long you have it, ${usual.lists.length ? "lists, " : ""}notes`} defaultOpen={!!draft.by || !!draft.out || !!draft.until || draft.lists.length > 0 || !!draft.notes}>
            <div class="wr-form wr-details">
              <Field label="Who made it" value={draft.by} onInput={(by) => a.change({ by })} placeholder="Author or director" onEnter={a.save} />
              <div class="wr-pair"><DateField label="Comes out on" value={draft.out} onInput={(out) => a.change({ out })} /><DateField label="You have it until" value={draft.until} onInput={(until) => a.change({ until })} /></div>
              {usual.lists.length > 0 && <div class="wr-field"><span id="wr-add-lists" class="lbl">On your lists</span><ChipGroup labelledBy="wr-add-lists">{[...new Set([...usual.lists, ...draft.lists])].map((l) => <Chip key={l} pressed={draft.lists.includes(l)} onClick={() => a.change({ lists: draft.lists.includes(l) ? draft.lists.filter((x) => x !== l) : [...draft.lists, l] })}>{l}</Chip>)}</ChipGroup></div>}
              <TextArea label="Notes" value={draft.notes} onInput={(notes) => a.change({ notes })} rows={2} placeholder="Why it sounded good" />
            </div>
          </Disclosure>
        </div>
      )}
      {many.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul role="list" class="wr-lines">{many.map(({ key, line, title, left }) => (
          <li key={key} class="wr-line" data-left={left ? "" : undefined}>
            <Tile row={title} />
            <span class="wr-line-words"><b>{title.name}</b><span class="muted">{left || <Dots text={[title.until && lastText(title.until, today, goesBack({ kind: title.kind ?? "film", where: title.where })), title.out ? `out ${dateText(title.out, today)}` : title.year, title.where, title.from && `from ${title.from}`, title.by && `by ${title.by}`, atText(title)].filter(Boolean).join(" · ")} />}</span></span>
            {!left && <Select ariaLabel={`Kind of ${title.name}`} width={textPx(104)} value={title.kind} onChange={(k) => a.setKind(line, k)} options={KINDS.map((k) => ({ value: k, label: KIND_WORD[k].one }))} />}
          </li>
        ))}</ul>
      )}
      <ErrorNote error={a.error} />
    </div>
  );
}

export function AddDialog({ onClose, ...props }: AddProps & { onClose: () => void }) {
  const a = useAdding(props);
  return (
    <Dialog title="Add to your list" width={500} typed={[a.text]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={a.busy} busyLabel="Adding…" disabled={a.stuck} onClick={a.save}>{a.label}</BusyButton></>}>
      <form onSubmit={(e) => { e.preventDefault(); a.save(); }} onKeyDown={a.keys}><AddBox a={a} usual={props.usual} today={props.today} /></form>
    </Dialog>
  );
}

/** The first title, on the empty page. */
export function FirstTitle({ onImport, ...props }: AddProps & { onImport: () => void }) {
  const a = useAdding(props);
  return (
    <form class="wr-first" onSubmit={(e) => { e.preventDefault(); a.save(); }} onKeyDown={a.keys}>
      <AddBox a={a} usual={props.usual} today={props.today} />
      {!a.text && <ChipGroup label="Try one of these" class="wr-starters">{STARTERS.map((s) => <Chip key={s} onClick={() => { a.type(s); document.querySelector<HTMLElement>(".wr-box textarea")?.focus(); }}>{s}</Chip>)}</ChipGroup>}
      <div class="wr-do"><BusyButton kind="primary" busy={a.busy} busyLabel="Adding…" disabled={a.stuck} onClick={a.save}>{a.label}</BusyButton><Button haspopup="dialog" onClick={onImport}>Import a list</Button></div>
    </form>
  );
}
