// A table of a note, in the reading view, that can be sorted, says what its numbers add up to, and takes a question whose answer
// opens under it (`labsTableAsk`). Looking changes nothing: the order, the total and the answer are drawn over the note, and only
// "Keep this answer in the note" writes into it, once, as plain words (`answerWords`). The figures come from `@mini/tables`; no model
// is asked and nothing leaves the page.
import { type ComponentChildren, isValidElement } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import type { Question, RowSort, Sheet } from "@mini/tables";
import { answer, order, read, starters } from "@mini/tables/ask";
import { AnswerView, answerWords, AskBox, headline, Sentence } from "@mini/tables/view";
import { under } from "./keep";
import { leftOut, readTable } from "./sheet";
import type { Kept, TableCardProps } from "./useTableCard";
import "./tablecard.css";

const UNDO_MS = 10_000;
/** With two rows the answer is the table. */
const WORTH_ASKING = 3;
const NONE: Question[] = [];
/** Whose rows are marked: a group's by its place, those of all of them, nobody's, or one row that the answer names. */
type Chosen = number | "all" | null | { row: number };

/** Whether something drawn in a heading is pressed for itself, such as a link: it cannot stand inside the button that sorts. */
const pressed = (v: ComponentChildren): boolean => (Array.isArray(v) ? v.some(pressed) : isValidElement(v) && (v.type === "a" || v.type === "button" || pressed((v.props as { children?: ComponentChildren }).children)));

/** What could not be placed in the words, and what to do. */
function unsure(sheet: Sheet, missed: readonly string[], reading: boolean): string {
  const said = missed.slice(0, 2).map((w) => `“${w.length > 30 ? `${w.slice(0, 29)}…` : w}”`).join(" or ");
  const what = said ? `Not sure what ${said} ${missed.length > 1 ? "mean" : "means"} here.` : reading ? "This is the closest reading of your words." : "Not sure what you mean.";
  return `${what} ${reading ? "Press a word to change it." : `Try words from the headings, such as “${sheet.columns[0]?.name}”.`}`;
}

export function TableCard({ table: t, onKeep }: TableCardProps) {
  const raw = JSON.stringify([t.head.map((h) => h.raw), t.rows.map((r) => r.map((d) => d.raw))]);
  const note = useMemo(() => { const [head, rows] = JSON.parse(raw) as [string[], string[][]]; return readTable(head, rows, { above: t.above }); }, [raw, t.above]);
  const { sheet, at, own, sums, off, kept } = note, shape = sheet.columns.map((c) => `${c.name}:${c.kind}`).join("|");
  const [sort, setSort] = useState<RowSort | null>(null);
  const [open, setOpen] = useState(false), [words, setWords] = useState(""), [hint, setHint] = useState("");
  const [question, setQuestion] = useState<Question | null>(null), [chosen, setChosen] = useState<Chosen>(null);
  const [undo, setUndo] = useState<Kept | null>(null), [said, setSaid] = useState("");
  const panel = useRef<HTMLElement>(null), field = useRef<HTMLInputElement>(null), opener = useRef<HTMLButtonElement>(null), undoLine = useRef<HTMLParagraphElement>(null), result = useRef<HTMLDivElement>(null), body = useRef<HTMLTableSectionElement>(null);

  // Other columns than the ones the question names: it is about a table that is not there any more.
  const drawn = useRef(shape);
  if (drawn.current !== shape) { drawn.current = shape; if (question) setQuestion(null); if (sort) setSort(null); if (chosen !== null) setChosen(null); }
  const shownFor = drawn.current === shape ? question : null;
  const a = useMemo(() => (shownFor ? answer(sheet, shownFor) : null), [sheet, shownFor]);
  const rows = useMemo(() => order(sheet, Array.from({ length: sheet.rows }, (_, r) => r), sort), [sheet, sort]);
  const ready = useMemo(() => (open ? starters(sheet) : NONE), [open, sheet]);
  const asks = !kept && sheet.rows >= WORTH_ASKING;

  // The rows behind the chosen figure; of the highest and the lowest only the ones that have it. "The 3 highest" are rows of the
  // table themselves, so they are marked until one of them is pressed.
  const row = chosen !== null && typeof chosen === "object" ? chosen.row : null, m = a?.question.measure, ranked = !!a?.question.pick && !a.question.by && m?.of === "rows";
  const group = !a || row !== null ? undefined : chosen === "all" || (chosen === null && ranked) ? a.all : typeof chosen === "number" ? a.groups[chosen] : undefined;
  const lit = row !== null ? new Set([row]) : group?.rows.length && m ? new Set((m.of === "highest" || m.of === "lowest") && group.value !== null ? group.rows.filter((r) => sheet.key(r, m.column) === group.value) : group.rows) : null;

  const change = (q: Question) => { setQuestion(q); setChosen(null); setHint(""); };
  const ask = (typed: string) => {
    const got = read(sheet, typed);
    if (got.question) setQuestion(got.question);
    setChosen(null);
    setHint(got.sure && got.question ? "" : unsure(sheet, got.missed, !!got.question));
  };
  const clear = () => { setQuestion(null); setChosen(null); setHint(""); setWords(""); };
  const close = () => { clear(); setOpen(false); requestAnimationFrame(() => opener.current?.focus({ preventScroll: true })); };
  const keep = () => {
    if (!a || !onKeep) return;
    const block = answerWords(sheet, a, { when: new Date() }), put = onKeep((text) => under(text, t.last, block));
    if (!put) { setHint("The note changed meanwhile, so nothing was added. Press the button again."); return; }
    clear(); setOpen(false); setUndo(put); setSaid("Kept in the note, under this table. Undo is under it too.");
    requestAnimationFrame(() => undoLine.current?.querySelector("button")?.focus({ preventScroll: true }));
  };
  const takeBack = () => { undo?.back(); setUndo(null); setSaid("Taken back."); requestAnimationFrame(() => opener.current?.focus({ preventScroll: true })); };

  // Undone in the text itself, or the note written on: this Undo has nothing left to take back, and the question can be asked again.
  useEffect(() => { if (undo && !undo.holds()) setUndo(null); });
  // Never from under the keyboard.
  useEffect(() => {
    if (!undo) return;
    const timer = setInterval(() => { if (!undoLine.current?.contains(document.activeElement)) setUndo(null); }, UNDO_MS);
    return () => clearInterval(timer);
  }, [undo]);
  // In the same step as the press: someone types their question at once, and the first keys must not fall beside the field.
  useLayoutEffect(() => { if (open) { field.current?.focus({ preventScroll: true }); panel.current?.scrollIntoView?.({ block: "nearest" }); } }, [open]);
  const first = !!a;
  useEffect(() => { if (first) result.current?.scrollIntoView?.({ block: "nearest" }); }, [first]);
  useEffect(() => { if (a) setSaid(headline(sheet, a).said); }, [a]);
  /** Goes to a row the answer names: in a long table it may be out of sight. A second press lets it go. */
  const goTo = (r: number) => {
    if (row === r) { setChosen(null); return; }
    setChosen({ row: r }); setSaid(`Marked in the table: ${sheet.text(r, 0)}`);
    body.current?.children[rows.indexOf(r)]?.scrollIntoView?.({ block: "nearest" });
  };

  const side = (c: number) => t.align[c] ?? (sheet.columns[c]?.kind === "number" ? "right" : undefined);
  const style = (c: number) => { const s = side(c); return s ? { textAlign: s } : undefined; };
  const press = (c: number) => setSort(sort?.column !== c ? { column: c, down: false } : sort.down ? null : { column: c, down: true });
  const line = (i: number, cls?: string) => <tr key={i} class={cls || undefined}>{t.rows[i]?.map((d, c) => <td style={style(c)}>{d.shown}</td>)}</tr>;
  return (
    <div class="tc" data-block-line={t.line}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table is scrolled with the arrow keys, as the plain one is */}
      <section class="md-table" aria-label="Table" tabIndex={0}>
        <table class={lit ? "tc-picked" : undefined}>
          <thead><tr>{t.head.map((h, c) => {
            const on = sort?.column === c ? (sort.down ? "down" : "up") : "", name = sheet.columns[c]?.name ?? "", next = on === "down" ? "Back to the order of the note" : `Sort by ${name}${on ? ", the other way round" : ""}`;
            const arrow = <span class="tc-arrow" aria-hidden="true"><Icon name={on === "down" ? "down" : "up"} size={10} /></span>, apart = pressed(h.shown) || !h.raw;
            return (
              <th scope="col" style={style(c)} class={`${side(c) === "right" ? "n" : ""}${on ? " sorted" : ""}`} aria-sort={on ? (on === "up" ? "ascending" : "descending") : undefined}>
                {apart ? <span class="tc-head">{h.shown}<button type="button" class="tc-sort only" aria-label={next} title={next} onClick={() => press(c)}>{arrow}</button></span>
                  : <button type="button" class="tc-sort" title={next} onClick={() => press(c)}><span>{h.shown}</span>{arrow}</button>}
              </th>
            );
          })}</tr></thead>
          <tbody ref={body}>
            {rows.map((r) => line(at[r] ?? 0, lit ? (lit.has(r) ? "lit" : "") : ""))}
            {own.map((i) => line(i, "tc-own"))}
          </tbody>
          {sums.some((s) => s !== null) && (
            <tfoot data-not-note><tr>{sums.map((s, c) => {
              const label = c === 0 ? <span class="tc-total">Total</span> : null;
              return c === 0 && s === null ? <th scope="row">{label}</th> : <td style={style(c)} title={s === null ? undefined : leftOut(sheet, c) || undefined}>{label}{label && " "}{s ?? ""}</td>;
            })}</tr></tfoot>
          )}
        </table>
      </section>
      <div class="tc-under" data-not-note>
        {off && <p class="tc-line">{off}</p>}
        {undo && <p class="tc-line" ref={undoLine}><Icon name="check" size={13} color="var(--ok)" /> Kept in the note, under this table. <Button size="sm" kind="ghost" onClick={takeBack}>Undo</Button></p>}
        {asks && !open && !undo && <button ref={opener} type="button" class="tc-ask" onClick={() => { setUndo(null); setOpen(true); }}>Ask about this table</button>}
        {asks && open && (
          <section ref={panel} class="tc-panel" aria-label="Ask about this table" onKeyDown={(e) => { if (e.key !== "Escape" || e.defaultPrevented) return; e.preventDefault(); e.stopPropagation(); if (shownFor || words || hint) { clear(); field.current?.focus(); } else close(); }}>
            <div class="tc-top">
              <AskBox sheet={sheet} inputRef={field} words={words} onWords={setWords} onAsk={ask} starters={shownFor ? NONE : ready} onStart={change} note={hint || undefined} />
              <IconButton icon="x" label="Close" onClick={close} />
            </div>
            {a && shownFor && (
              <div ref={result} class="tc-answer">
                <Sentence sheet={sheet} question={shownFor} onChange={change} />
                <AnswerView sheet={sheet} answer={a} chosen={row === null ? chosen as number | "all" | null : null} onChoose={setChosen} onRow={goTo} />
                {onKeep && a.rows.length > 0 && <div class="tc-keep"><Button size="sm" icon="note" onClick={keep}>Keep this answer in the note</Button></div>}
              </div>
            )}
          </section>
        )}
        <span class="sr-only" role="status">{said}</span>
      </div>
    </div>
  );
}
