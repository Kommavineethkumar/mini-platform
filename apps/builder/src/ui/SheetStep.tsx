// Start › a spreadsheet was given: what the app will be, on one card, in place (docs/design/builder-from-sheet.md). Everything is
// guessed (the names, what each column holds) and everything can be changed; most people press the one button.
import { Button, Checkbox, Field, Icon, IconButton, Segmented, Select, settle, SETTLE_SM } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { appOf, askWith, type ColumnKind, KIND_WORDS, kindsFor, planSheet, rowsOf, type SheetPlan, type SheetRows } from "../core/fromSheet";
import { partsOf, TOO_BIG } from "../core/keptRows";
import { MAX_NAME } from "../core/draftCreate";
import { ownApp } from "../core/ready/own";
import { RECORD_LIMITS } from "../core/app/records";
import { type Book, type Sheet, SHEET_LIMITS } from "../core/sheet";

/** Columns that show at first: enough to see that they were read right. */
const SHOWN = 8;
const n = (x: number) => x.toLocaleString();

export function SheetStep({ file, book, first, words, handed, onMake, onAsk, onClose }: {
  file: string;
  book: Book;
  first: Sheet;
  /** What the person has in the box, when a model could make the app from it. */
  words?: string;
  /** A table another app handed over (ui/SeedSheet.tsx): its plan, the app it came from, and the way to say it in words instead. */
  handed?: { plan: SheetPlan; from: string; onDescribe?: () => void };
  onMake: (plan: SheetPlan, rows: SheetRows) => Promise<void>;
  onAsk?: (ask: string) => void;
  onClose: () => void;
}) {
  const root = useRef<HTMLElement>(null);
  const [sheet, setSheet] = useState(first);
  const [plan, setPlan] = useState<SheetPlan>(() => handed?.plan ?? planSheet(first, file));
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  useLayoutEffect(() => {
    if (!root.current) return;
    settle(root.current, SETTLE_SM);
    // Pasted rows come without a name, and "My list" is nobody's: what is typed first is the name, and Enter makes the app.
    const name = file || handed ? null : root.current.querySelector<HTMLInputElement>(".bd-sheet-names input");
    (name ?? root.current.querySelector<HTMLElement>(".bd-sheet-acts .btn"))?.focus({ preventScroll: true });
    name?.select();
    root.current.scrollIntoView?.({ block: "nearest" });
  }, []);

  const { columns, table } = plan;
  const rows = useMemo(() => rowsOf(plan), [columns, table]);
  const tooBig = useMemo(() => partsOf(rows) === null, [rows]);
  const used = columns.filter((c) => c.kind).length;
  const views = useMemo(() => (used ? Object.values(ownApp(appOf(plan)).views).map((v) => v.label) : []), [columns, plan.one, plan.many]);
  const change = (at: number, to: Partial<SheetPlan["columns"][number]>) => setPlan((now) => ({ ...now, columns: now.columns.map((c, i) => (i === at ? { ...c, ...to } : c)) }));
  const kind = (at: number, to: ColumnKind | "") => {
    if (to && !columns[at]?.kind && used >= RECORD_LIMITS.fields) { setProblem(`An app keeps up to ${RECORD_LIMITS.fields} columns. Leave another one out first.`); return; }
    setProblem(undefined);
    change(at, { kind: to || null });
  };
  const other = async (index: number) => {
    setProblem(undefined);
    try {
      const next = { ...await book.sheet(index), name: book.names[index] ?? "" };
      if (next.rows.length === 0) throw new Error("There are no rows in this sheet.");
      setSheet(next);
      setPlan(planSheet(next, file));
      setAll(false);
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
  };
  // Dates in figures that could be read both ways: asked once, for all such columns together.
  const both = columns.filter((c) => c.found.assumed && c.kind === "date" || c.found.assumed && c.kind === "datetime");
  const order = both[0]?.found.order ?? "day";
  const make = async () => {
    setBusy(true);
    setProblem(undefined);
    try { await onMake(plan, tooBig ? { records: [], at: [], odd: [] } : rows); }
    catch (e) { setProblem(`This app could not be made. ${e instanceof Error ? e.message : String(e)}`); setBusy(false); }
  };

  const ready = !busy && used > 0 && Boolean(plan.name.trim() && plan.one.trim());
  const shown = all ? columns : columns.slice(0, SHOWN);
  const odd = rows.odd[0];
  const none = used === 0 ? "Choose at least one column." : rows.records.length === 0 ? "There are no rows under the names of the columns. The app starts empty." : "";
  const notes = [
    none,
    tooBig ? TOO_BIG : "",
    plan.more ? `This sheet has more than ${n(SHEET_LIMITS.rows)} rows. The app gets the first ${n(rows.records.length)}.` : "",
    plan.of ? `${plan.of === true ? "This table is longer than what came." : `This table has ${n(plan.of)} rows, too many to come at once.`} The app gets the first ${n(rows.records.length)}.` : "",
    plan.wide || columns.length > RECORD_LIMITS.fields ? `An app keeps up to ${RECORD_LIMITS.fields} columns. The ones after that are left out.` : "",
    plan.table.total !== undefined ? `Row ${n(plan.table.total)} only adds up the others, so it is left out.` : "",
    odd ? `${n(rows.odd.length)} ${rows.odd.length === 1 ? "cell does not fit its column and is" : "cells do not fit their column and are"} left empty. Row ${odd.row}, ${odd.message}` : "",
  ].filter(Boolean);
  return (
    <section ref={root} class="bd-ready bd-sheet" aria-labelledby="bd-sheet-h"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); onClose(); }
        if (e.key === "Enter" && !e.isComposing && ready && (e.target as HTMLElement).matches(".bd-sheet-names input")) { e.preventDefault(); void make(); }
      }}>
      <div class="bd-ready-head">
        <Icon name="columns" size={16} />
        <h3 id="bd-sheet-h" class="ell">{file ? `Make an app from ${file}` : "Make an app from these rows"}</h3>
        <span class="muted small num">{handed && `${handed.from} · `}{table.rows.length === 1 ? "1 row" : `${n(table.rows.length)} rows`}</span>
        <IconButton icon="x" size={14} label="Close" onClick={onClose} />
      </div>
      <div class="bd-sheet-names">
        <Field label="App name" value={plan.name} onInput={(name) => setPlan((now) => ({ ...now, name: name.slice(0, MAX_NAME) }))} />
        <Field label="One row is one" value={plan.one} placeholder="member" onInput={(one) => setPlan(({ many: _, ...now }) => ({ ...now, one: one.slice(0, 40) }))} />
        {book.names.length > 1 && (
          <Select label="Sheet" value={String(Math.max(0, book.names.indexOf(sheet.name)))} options={book.names.map((name, i) => ({ value: String(i), label: name || `Sheet ${i + 1}` }))} onChange={(i) => { void other(Number(i)); }} />
        )}
      </div>
      {plan.unsure && (
        <Checkbox checked={table.named >= 0} onChange={(on) => setPlan((now) => ({ ...planSheet(sheet, file, on), name: now.name }))} label="The first row holds the names" />
      )}
      <ul class="bd-sheet-cols" aria-label="Columns">
        {shown.map((c, i) => (
          <li key={i} data-out={c.kind ? undefined : ""}>
            <span class="bd-sheet-col">
              <b class="ell">{c.label}</b>
              <span class="muted small ell">{c.found.samples.length ? c.found.samples.join(", ") : "Nothing in it"}</span>
            </span>
            <Select<ColumnKind | ""> ariaLabel={`What ${c.label} is`} value={c.kind ?? ""} width={132} onChange={(k) => kind(i, k)}
              options={[...kindsFor(plan, i).map((k) => ({ value: k, label: KIND_WORDS[k] })), { value: "" as const, label: "Leave out" }]} />
          </li>
        ))}
      </ul>
      {columns.length > SHOWN && <div><Button kind="ghost" size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer columns" : `Show all ${columns.length} columns`}</Button></div>}
      {both.length > 0 && (
        <div class="bd-sheet-order">
          <span>{`In dates like ${both[0]?.found.samples[0] ?? "03/04/2026"}, what comes first?`}</span>
          <Segmented kind="choice" label="What comes first in a date" value={order} items={[{ value: "day", label: "The day" }, { value: "month", label: "The month" }]}
            onChange={(first) => setPlan((now) => ({ ...now, columns: now.columns.map((c) => (c.found.assumed ? { ...c, found: { ...c.found, order: first } } : c)) }))} />
        </div>
      )}
      {notes.length > 0 && <ul class="bd-sheet-notes" role="status">{notes.map((t) => <li key={t}><Icon name="info" size={14} /><span>{t}</span></li>)}</ul>}
      {problem && <p class="bd-sheet-wrong" role="alert">{problem}</p>}
      <div class="bd-ready-acts bd-sheet-acts">
        <Button kind="primary" busy={busy} disabled={!ready} onClick={() => { void make(); }}>{busy ? "Making it" : "Make the app"}</Button>
        {words && onAsk && <Button disabled={busy || used === 0} title="The model gets your words and the names and kinds of these columns, never the rows." onClick={() => onAsk(askWith(words, plan))}>Make it from my words</Button>}
        {handed?.onDescribe && <Button kind="ghost" disabled={busy} title="Your AI model writes the app from your words. It starts without your rows." onClick={handed.onDescribe}>Describe it in words instead</Button>}
        <span class="muted small">{words && onAsk
          ? "From your words, the model gets the names of the columns, never the rows."
          : views.length > 1 ? `You get ${views.slice(0, -1).join(", ")} and ${views.at(-1)}. Your rows stay on this device. The app itself has only the names of the columns and the words of each choice.` : "Your rows stay on this device."}</span>
      </div>
    </section>
  );
}
