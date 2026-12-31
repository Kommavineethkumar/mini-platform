// Bringing people in from a contact file or a table: choose it, see who is in it, tick who matters. Nothing is added before that.
import { homeDates } from "@mini/types/region";
import { BusyButton, Button, Checkbox, Dialog, EmptyPanel, ErrorNote, SearchField, FilePicker, LinkButton, Segmented, Select, useAutoChunk, textPx } from "@mini/kit";
import { useGiven } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { useMemo, useState } from "preact/hooks";
import { fold, type PersonRow, STARTER_CIRCLES, wordsOf } from "./core";
import { readTable, type Table } from "./csv";
import { fullDate } from "./days";
import type { Contact } from "./incoming";
import { Dots } from "./PeopleList";
import { explain } from "./usePeople";
import { FileRefusal, readBytes } from "@mini/bring/text";
import { readWorkbook } from "@mini/bring/sheet";
import { bytesToText, isVcard, readVcards } from "./vcard";

const SEARCH_FROM = 9;
interface Read { people: (Contact & { key: number; here: boolean })[]; unnamed: number; table?: Table }

/** Whether people here write the day before the month. */
const dayFirstHere = (): boolean => { try { return new Intl.DateTimeFormat(homeDates()).formatToParts(new Date(2026, 1, 3)).findIndex((p) => p.type === "day") < new Intl.DateTimeFormat(homeDates()).formatToParts(new Date(2026, 1, 3)).findIndex((p) => p.type === "month"); } catch { return true; } };

function readFile(text: string, today: string, names: ReadonlySet<string>, dayFirst?: boolean): Read {
  const table = isVcard(text) ? undefined : readTable(text, today, dayFirst, dayFirstHere()), { people, unnamed } = table ?? readVcards(text, today);
  const seen = new Set<string>();
  // The same entry twice is one person.
  const once = people.filter((p) => { const k = JSON.stringify(p); return !seen.has(k) && seen.add(k); });
  if (!once.length) throw new Error("There is nobody in this file with a name.");
  return { people: once.map((p, key) => ({ ...p, key, here: names.has(fold(p.name)) })).sort((a, b) => fold(a.name).localeCompare(fold(b.name))), unnamed, ...(table ? { table } : {}) };
}
const usual = (r: Read): Set<number> => new Set(r.people.filter((p) => p.birthday && !p.here).map((p) => p.key));
const has = (p: Contact): string => [p.birthday && fullDate(p.birthday), p.phone && "phone", p.email && "email", p.address && "address"].filter(Boolean).join(", ");

/** Address books with photos in them are large. */
const BYTES_MAX = 60 * 1024 * 1024;
/** Somebody who is here already, and what the file knows of them. */
export interface Fill { id: string; from: Contact }
/** Those the file and the app each have once by that name: with two, nobody can tell who is meant. */
function fillsIn(read: Read, here: readonly PersonRow[]): (Fill & { key: number; name: string })[] {
  const once = <T extends { name: string }>(all: readonly T[]) => { const by = new Map<string, T | null>(); for (const p of all) { const k = fold(p.name); by.set(k, by.has(k) ? null : p); } return by; };
  const there = once(here), file = once(read.people);
  return [...file].flatMap(([name, p]) => { const row = there.get(name); if (!p || !row || !(p.birthday || p.dates || p.phone || p.email || p.address)) return []; const { key, here: _here, ...from } = p; return [{ id: row.id, name: row.name, from, key }]; });
}
interface ImportDialogProps { names: ReadonlySet<string>; /** Everyone here, to fill in what the file knows of them. */ here?: readonly PersonRow[]; circles: readonly string[]; today: string; onAdd: (people: Contact[], step: (done: number) => void, fills: Fill[]) => Promise<void>; /** A file chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; onClose: () => void }
export function ImportDialog({ names, here = [], circles, today, onAdd, brought, onClose }: ImportDialogProps) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [query, setQuery] = useState("");
  const [circle, setCircle] = useState(""), [filling, setFilling] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  function look(f: { name: string; text: string }, dayFirst?: boolean) {
    setFile(f); setError("");
    try { const r = readFile(f.text, today, names, dayFirst); setRead(r); if (dayFirst === undefined) { setTicked(usual(r)); setQuery(""); } } catch (e) { setRead(null); setError(explain(e)); }
  }
  async function choose([f]: File[]) {
    if (!f) return;
    try {
      const bytes = await readBytes(f, BYTES_MAX), book = await readWorkbook(bytes);
      look({ name: f.name, text: book?.text ?? bytesToText(bytes) });
    } catch (e) { setError(e instanceof FileRefusal ? e.message : "This file could not be read. Choose it again, or another one."); }
  }
  useGiven(brought, (files) => choose(files.map((f) => f.file)));
  const people = read?.people ?? [];
  // Whoever is ticked is added as somebody else of that name.
  const fills = useMemo(() => (read ? fillsIn(read, here).filter((f) => !ticked.has(f.key)) : []), [read, here, ticked]), fill = filling && fills.length > 0;
  const shown = useMemo(() => { const words = wordsOf(query); return words.length ? people.filter((p) => { const n = fold(p.name); return words.every((w) => n.includes(w)); }) : people; }, [people, query]);
  const chunk = useAutoChunk(shown.length, { resetKey: `${file?.name}|${query}` });
  const flip = (key: number, on: boolean) => setTicked((t) => { const next = new Set(t); if (on) next.add(key); else next.delete(key); return next; });
  const every = shown.length > 0 && shown.every((p) => ticked.has(p.key));
  const flipAll = () => setTicked((t) => { const next = new Set(t); for (const p of shown) if (every) next.delete(p.key); else next.add(p.key); return next; });

  async function add() {
    if (busy || !(ticked.size || fill)) return;
    setBusy("Adding…"); setError("");
    const chosen = people.filter((p) => ticked.has(p.key)).map(({ key: _k, here: _h, ...p }): Contact => (circle ? { ...p, circles: [circle, ...(p.circles ?? []).filter((c) => c.toLowerCase() !== circle.toLowerCase())].slice(0, 8) } : p));
    try { await onAdd(chosen, (done) => setBusy(`Added ${done}…`), fill ? fills.map(({ id, from }) => ({ id, from })) : []); } catch (e) { setError(explain(e)); setBusy(""); }
  }
  const count = ticked.size, table = read?.table, all = [...STARTER_CIRCLES, ...circles.filter((c) => !STARTER_CIRCLES.some((s) => s === c))];
  return (
    <Dialog title="Import people" width={480} typed={read ? [file?.name, [...ticked].sort((a, b) => a - b), circle, read.table?.dayFirst, filling] : []} onClose={onClose}
      sub="A contact file (.vcf) from your phone or address book, or a table (.csv) with names and birthdays. It is read here, and you choose who to add."
      footer={<><Button onClick={onClose}>Cancel</Button>{read && <BusyButton kind="primary" busy={!!busy} busyLabel={busy} disabled={!(count || fill)} onClick={() => void add()}>{count ? `Add ${count} ${count === 1 ? "person" : "people"}` : fill ? "Fill in what is missing" : "Add people"}</BusyButton>}</>}>
      <div class="kt-form">
        <FilePicker ariaLabel="Contact file or table" accept=".vcf,.vcard,.csv,.txt,.xlsx,text/vcard,text/x-vcard,text/csv" buttonLabel={file ? "Choose another file" : "Choose file"} fileNames={file ? [file.name] : []} onFiles={(f) => void choose(f)} />
        <ErrorNote error={error} />
        {file && table?.unsure && (
          <div class="kt-field">
            <span class="lbl" aria-hidden="true">Dates in this file</span>
            <Segmented kind="choice" label="Dates in this file" value={table.dayFirst ? "day" : "month"} items={[{ value: "day", label: "Day first" }, { value: "month", label: "Month first" }]} onChange={(v) => look(file, v === "day")} />
            <p class="hint">{`${table.unsure.text} is read as ${fullDate(table.unsure.date)}.`}</p>
          </div>
        )}
        {!!table?.noDay && <p class="hint">{table.noDay === 1 ? "1 birthday could not be read, so it is left empty." : `${table.noDay} birthdays could not be read, so they are left empty.`}</p>}
        {read && <>
          <Select label="Put them in a group" value={circle} onChange={setCircle} width={textPx(200)} options={[{ value: "", label: "No group" }, ...all.map((c) => ({ value: c as string, label: c }))]} />
          {fills.length > 0 && <Checkbox checked={filling} onChange={setFilling} label={`Fill in what is missing for ${fills.length === 1 ? (fills[0]?.name ?? "") : `${fills.length} people already here`}`} sub="Birthdays, dates, phone numbers, emails and addresses. Nothing you wrote is changed." />}
          {people.length >= SEARCH_FROM && <SearchField label="Search this file" value={query} onInput={setQuery} />}
          <div class="kt-tickhead">
            <p role="status">{`${count} of ${people.length} ticked`}{read.unnamed > 0 && <span class="muted"><span aria-hidden="true"> · </span><span class="sr-only">, </span>{`${read.unnamed} without a name left out`}</span>}</p>
            <LinkButton onClick={flipAll}>{every ? "Untick all" : query ? `Tick these ${shown.length}` : "Tick all"}</LinkButton>
          </div>
          <div class="kt-ticks">
            {shown.length === 0 ? <EmptyPanel size="compact" icon="search" title="Nobody in this file fits" announce />
              : shown.slice(0, chunk.shown).map((p) => <Checkbox key={p.key} label={p.name} sub={p.here || has(p) ? <Dots text={[p.here ? "Already here" : "", has(p)].filter(Boolean).join(" · ")} /> : undefined} checked={ticked.has(p.key)} onChange={(on) => flip(p.key, on)} />)}
            {chunk.hasMore && <div ref={chunk.sentinelRef} />}
          </div>
        </>}
      </div>
    </Dialog>
  );
}
