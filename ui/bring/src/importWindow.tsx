// The window an app shows to bring in a file: choose it, see what would be added, what is left out and why, then one button.
// The app reads the file and works out the preview; this holds the order of things, so every import looks and behaves alike.
import { BusyButton, Button, Dialog, Disclosure, ErrorNote, LinkButton, Segmented, Select } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { useGiven } from "./brought";
import { BringFiles, type BroughtFile } from "./drop";
import type { Found } from "./found";
import "./found.css";
import "./importWindow.css";
import { FileRefusal } from "./text";
import { Told } from "./told";

export type { Found } from "./found";

export interface ImportWindowProps<F, C extends object, P extends Found> {
  title: string;
  sub: string;
  /** For a screen reader: "Bills file". */
  label: string;
  accept: string;
  hint?: ComponentChildren;
  multiple?: boolean;
  /** What to choose before anything else, such as where it goes. Shown with the file button. */
  before?: ComponentChildren;
  /** Reads what was chosen. Throws a FileRefusal with words for the person. */
  read: (files: BroughtFile[]) => Promise<F>;
  /** What it would add, with the person's choices. Asked again after each choice. */
  look: (file: F, choices: C) => Promise<P>;
  first: C;
  /** Questions only the person can answer, such as which of two dates is meant. They stand above what was found. */
  choose?: (found: P, choices: C, set: (next: C) => void) => ComponentChildren;
  /** What most people never change, such as which column is which. It stands under what was found. */
  adjust?: (found: P, choices: C, set: (next: C) => void) => ComponentChildren;
  /** "Add 12 bills" */
  addLabel: (n: number, found: P) => string;
  /** Adds it and closes the window. */
  add: (file: F, choices: C) => Promise<void>;
  /** "12 bills from list.csv, 24 Dec", while it can still be taken back. */
  last?: string;
  onTakeBack?: () => void;
  explain: (e: unknown) => string;
  onClose: () => void;
  /** Files chosen already, in Mini's "Bring something in" (`useBrought`). */
  brought?: BroughtFile[] | undefined;
}

export function ImportWindow<F, C extends object, P extends Found>(p: ImportWindowProps<F, C, P>) {
  const [names, setNames] = useState<string[]>([]);
  const [file, setFile] = useState<{ read: F } | null>(null);
  const [choices, setChoices] = useState<C>(p.first);
  const [found, setFound] = useState<P | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const words = (e: unknown): string => (e instanceof FileRefusal ? e.message : p.explain(e));

  async function look(read: F, next: C): Promise<void> {
    const mine = ++asked.current;
    setChoices(next);
    setError("");
    try {
      const f = await p.look(read, next);
      if (mine === asked.current) setFound(f);
    } catch (e) {
      if (mine === asked.current) { setFound(null); setError(words(e)); }
    }
  }
  async function choose(files: BroughtFile[]): Promise<void> {
    if (!files.length || busy) return;
    const mine = ++asked.current;
    setNames(files.map((f) => f.file.name));
    setFile(null);
    setFound(null);
    setError("");
    try {
      const read = await p.read(files);
      if (mine !== asked.current) return;
      setFile({ read });
      await look(read, p.first);
    } catch (e) {
      if (mine === asked.current) setError(words(e));
    }
  }
  useGiven(p.brought, choose);
  async function run(): Promise<void> {
    if (!file) return;
    setBusy(true);
    setError("");
    try { await p.add(file.read, choices); } catch (e) { setError(words(e)); setBusy(false); }
  }

  const adds = found?.adds ?? 0, set = (next: C): void => { if (file) void look(file.read, next); };
  return (
    <Dialog title={p.title} sub={p.sub} width={480} onClose={p.onClose} footer={<>
      <Button onClick={p.onClose}>{found && !adds ? "Close" : "Cancel"}</Button>
      {found && adds > 0 && <BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void run()}>{p.addLabel(adds, found)}</BusyButton>}
    </>}>
      <div class="bring-body">
        <BringFiles label={p.label} accept={p.accept} multiple={p.multiple} disabled={busy} fileNames={names} buttonLabel={names.length ? "Choose another file" : "Choose file"} hint={names.length ? undefined : p.hint} onFiles={(f) => void choose(f)} />
        {p.before}
        <ErrorNote error={error} />
        {found && p.choose?.(found, choices, set)}
        {found && <FoundView found={found} />}
        <Told text={found ? [found.message, ...found.notes, found.leftOut > 0 ? `${found.leftOut} left out.` : ""].filter(Boolean).join(" ") : ""} />
        {found && p.adjust?.(found, choices, set)}
        {!names.length && p.last && p.onTakeBack && <p class="muted">{`Last import: ${p.last}. `}<LinkButton size="inline" onClick={p.onTakeBack}>Take them back</LinkButton></p>}
      </div>
    </Dialog>
  );
}

function FoundView({ found }: { found: Found }) {
  const { leftOut, leftRows } = found;
  return (
    <div class="bring-found">
      <p><b>{found.message}</b></p>
      {found.sample.length > 0 && (
        <table class="bring-sample">
          <caption class="sr-only">The first of them</caption>
          <tbody>{found.sample.map((cells, i) => <tr key={i}>{cells.map((c, k) => <td key={k} class={k ? "num" : undefined}>{c}</td>)}</tr>)}</tbody>
        </table>
      )}
      {found.notes.map((n) => <p key={n}>{n}</p>)}
      {leftOut > 0 && (
        <Disclosure title={`${leftOut} left out`} sub={found.leftReasons.join(" ")}>
          <ul class="bring-left">{leftRows.map((r, i) => <li key={i}>{r.line !== undefined && <span class="num muted">{`${found.counted ?? "Row"} ${r.line} `}</span>}<span>{r.text || "(empty)"}</span> <span class="muted">{r.reason}</span></li>)}</ul>
          {leftOut > leftRows.length && <p class="muted">{`And ${leftOut - leftRows.length} more.`}</p>}
        </Disclosure>
      )}
    </div>
  );
}

/** Asks which number is the day when a file's dates fit both ways. `example` says how one of them is read now. */
export function DayOrder({ dayFirst, example, onChange }: { dayFirst: boolean; example: string; onChange: (dayFirst: boolean) => void }) {
  return (
    <div class="bring-ask">
      <span class="lbl" aria-hidden="true">Dates in this file</span>
      <Segmented kind="choice" label="Dates in this file" value={dayFirst ? "day" : "month"} items={[{ value: "day", label: "Day first" }, { value: "month", label: "Month first" }]} onChange={(v) => onChange(v === "day")} />
      <p class="muted">{example}</p>
    </div>
  );
}

/** Which column of the file holds what. -1 is no column. */
export type ColumnMap = Record<string, number>;
export interface ColumnField { id: string; label: string; /** What it means to have no such column: "Not in this file". Absent when one is needed. */ none?: string }

/** The columns Mini picked, folded away, for the person to change. It stands open when one that is needed was not found. */
export function ColumnChoices({ columns, fields, value, onChange }: { columns: readonly string[]; fields: readonly ColumnField[]; value: ColumnMap; onChange: (next: ColumnMap) => void }) {
  const missing = fields.some((f) => !f.none && (value[f.id] ?? -1) < 0);
  const nameAt = (i: number): string => columns[i]?.trim() || `Column ${i + 1}`;
  const picked = fields.filter((f) => (value[f.id] ?? -1) >= 0).map((f) => `${f.label}: ${nameAt(value[f.id] ?? -1)}`).join(", ");
  return (
    <Disclosure title={missing ? "Choose the columns" : "Columns in this file"} sub={picked || undefined} defaultOpen={missing}>
      <div class="bring-columns">
        {fields.map((f) => {
          const at = value[f.id] ?? -1;
          return <Select key={f.id} label={f.label} value={String(at)} onChange={(v) => onChange({ ...value, [f.id]: Number(v) })}
            options={[...(f.none || at < 0 ? [{ value: "-1", label: f.none ?? "Choose a column" }] : []), ...columns.map((_, i) => ({ value: String(i), label: nameAt(i) }))]} />;
        })}
      </div>
    </Disclosure>
  );
}
