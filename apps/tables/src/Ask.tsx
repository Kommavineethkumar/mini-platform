// Asking, beside the table: the field, the question as a sentence, and its answer. The field is always in the same place, at the
// top left; the answer opens under it, with the table to its right in a wide view and below in a narrow one (styles.css).
// Over the table one quiet line says which rows are left on screen and why.
import { Icon, IconButton, MenuItem, Popover } from "@mini/kit";
import type { Question } from "@mini/tables";
import type { Ref } from "preact";
import { useMemo, useState } from "preact/hooks";
import type { Asker } from "./asker";
import { groupOf, placeOfGroup, questionOf } from "./asking";
import { copyTable } from "./clipboard";
import type { Desk, OpenFile, SheetView } from "./desk";
import { answerNote, answerTable, AnswerView, AskBox, Conditions, forms, headline, Sentence } from "./parts";
import { TidyLine } from "./Tidy";
import { canKeep, keepAsChart } from "./views/charts";
import { gathered, modelLine } from "./words";

const NO_STARTERS: Question[] = [];
type Say = { toast(text: string): void; error(text: string): void; /** Hands an answer to Notes; Mini asks the person which app, and says how it went. */ note(note: { title: string; text: string }): void };

export function Ask({ desk, asker, file, view: v, canSave, fieldRef, answerRef, onAway, onRow, onTidy, say }: {
  desk: Desk; asker: Asker; file: OpenFile; view: SheetView; canSave: boolean; fieldRef: Ref<HTMLInputElement>; answerRef: Ref<HTMLElement>; onAway: () => void; onRow: (row: number, column?: number) => void; /** Left out where nothing can be changed. */ onTidy?: (column: number) => void; say: Say;
}) {
  const question = questionOf(v), a = v.answer, sheet = v.shown, note = useMemo(() => caveat(v), [a]);
  return (
    <section class="ask" aria-label="Ask about this table" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && (question || v.talk.busy || v.talk.words || v.talk.note)) { e.preventDefault(); onAway(); } }}>
      <AskBox sheet={sheet} inputRef={fieldRef} hint="/" words={v.talk.words} onWords={(words) => desk.say({ ...v.talk, words })} onAsk={(words) => void asker.ask(words)}
        starters={question || v.talk.busy ? NO_STARTERS : v.starters ?? NO_STARTERS} onStart={(q) => { asker.drop(); desk.start(q); requestAnimationFrame(() => (answerRef as { current: HTMLElement | null }).current?.focus({ preventScroll: true })); }}
        busy={!!v.talk.busy} wait={v.talk.wait} onStop={() => asker.stop()} note={v.talk.note} />
      {question && <section class="answer" ref={answerRef} tabIndex={-1} aria-label="The question and its answer">
        <AnswerTools desk={desk} file={file} view={v} canSave={canSave} onAway={onAway} onBack={v.past.length ? () => { asker.drop(); desk.back(); } : undefined} say={say} />
        <Sentence sheet={sheet} question={question} onChange={(q) => { asker.drop(); desk.change(q); }} />
        {a && <AnswerView sheet={sheet} answer={a} chosen={v.chosen === "all" ? "all" : v.chosen ? placeOfGroup(a, v.chosen) : null} onChoose={(g) => desk.choose(g)} onRow={(row) => onRow(row, a.question.pick?.column)} note={note} origin={v.byModel || v.talk.sent ? modelLine(!!v.byModel) : undefined} />}
        {onTidy && <TidyLine file={file} view={v} onTidy={onTidy} />}
        <p class="sr-only" role="status">{a ? headline(sheet, a).said : ""}</p>
      </section>}
    </section>
  );
}

/** What is wrong with a figure through no fault of the question: said beside it, not only at the foot of the table. */
export function caveat(v: SheetView): string | undefined {
  const a = v.answer, m = a?.question.measure;
  if (!a || !m) return undefined;
  const out: string[] = [], { base } = v;
  if (!base.whole) out.push(`${base.notes.find((n) => /^Only the first/.test(n)) ?? "Not all of the file is open."} The figures cover only what is open.`);
  // "The 5 highest" are judged by a column too: a line of totals would be the first of them.
  const column = m.of === "rows" ? a.question.pick?.column : m.column;
  if (column !== undefined && a.rows.includes(v.lastRow())) {
    const known = base.notes.filter((n) => /^The last row adds up/.test(n));
    out.push(...(known.length || !saysTotal(v) ? known : ["The last row is a total, and it is counted here as well."]));
  }
  // Only when the figure is made of such cells: a note about another column would cast doubt where there is none.
  if (column !== undefined && base.formulas) { const note = base.notes.filter((n) => /worked out by formulas/.test(n)); if (note.length && a.rows.some((r) => v.shown.formula(r, column) !== null)) out.push(...note); }
  return out.join(" ") || undefined;
}

/** A pasted table or a CSV file has no formulas to tell a line of totals by: there the word at its start does. */
function saysTotal(v: SheetView): boolean {
  const row = v.lastRow(), first = v.shown.rows > 1 ? v.shown.columns.findIndex((_, c) => v.shown.text(row, c).trim() !== "") : -1;
  return first >= 0 && /^(?:grand |sub-?)?totals?:?$|^sum:?$/i.test(v.shown.text(row, first).trim());
}

const MENU_W = 220;
function AnswerTools({ desk, file, view: v, canSave, onAway, onBack, say }: { desk: Desk; file: OpenFile; view: SheetView; canSave: boolean; onAway: () => void; /** Left out while this is the first question. */ onBack?: () => void; say: Say }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const a = v.answer, draws = useMemo(() => !!a?.rows.length && canKeep(v, a.question), [a]), pick = (go: () => void) => () => { setAt(undefined); go(); };
  const copy = async () => { if (a) { if (await copyTable(forms(answerTable(v.shown, a), true))) say.toast("Copied. Paste it into a spreadsheet, a letter or a chat."); else say.error("This device did not let Mini copy. Save the answer as a file instead."); } };
  const toNote = () => { const sheets = file.table?.sheets ?? []; if (a) say.note(answerNote(v.shown, a, { file: file.name, sheet: sheets.length > 1 ? sheets[file.sheet]?.name : undefined, when: new Date(), caveat: caveat(v) })); };
  return (
    <span class="answer-tools">
      {onBack && <IconButton icon="undo" label="Back to the last question" onClick={onBack} />}
      {a && draws && <IconButton icon="chart" label="Keep as a chart" onClick={() => keepAsChart(desk, file, v, a.question)} />}
      {!!a?.rows.length && <IconButton icon="more" label="More for this answer" haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? undefined : { x: Math.max(8, r.right - MENU_W), y: r.bottom + 4 }); }} />}
      <IconButton icon="x" label="Close the answer" onClick={onAway} />
      {at && <Popover x={at.x} y={at.y} width={MENU_W} label="More for this answer" onClose={() => setAt(undefined)}>
        <MenuItem icon="copy" onClick={pick(() => void copy())}>Copy as a table</MenuItem>
        <MenuItem icon="note" onClick={pick(toNote)}>Save to Notes</MenuItem>
        {canSave && <MenuItem icon="download" onClick={pick(() => void desk.saveAnswer(file, v))}>Save as a CSV file</MenuItem>}
      </Popover>}
    </span>
  );
}

/** Which rows are on screen, when it is not all of them: the ones behind a figure, or the ones the conditions keep. */
export function RowsLine({ desk, view: v, onAll }: { desk: Desk; view: SheetView; onAll: () => void }) {
  const a = v.answer, g = a && groupOf(a, v.chosen), m = a?.question.measure;
  const none = useMemo(() => (g && m && m.of !== "rows" && m.of !== "different" ? g.rows.reduce((n, r) => (v.shown.key(r, m.column) === null ? n + 1 : n), 0) : 0), [g]);
  if (g && m) {
    const col = m.of === "rows" ? undefined : v.shown.columns[m.column], t = gathered(m.of, col?.kind === "date", g.rows.length, g.shown, none, col?.name ?? "");
    return (
      <div class="rows-line" role="status">
        <span class="rows-tx">{v.chosen !== "all" && <><b>{g.label}</b><span class="rows-dot" aria-hidden="true"> · </span></>}<span class="num">{t.before}{t.figure && <> <b>{t.figure}</b></>}{t.after && (t.figure && !t.after.startsWith(" different") ? <>.{t.after}</> : t.after)}</span></span>
        <button type="button" class="rows-all" onClick={onAll}><Icon name="left" size={12} /><span>Show all</span></button>
      </div>
    );
  }
  if (v.asked || !v.only.length) return null;
  return (
    <div class="rows-line">
      <Conditions sheet={v.shown} only={v.only} onOnly={(only) => desk.setOnly(only)} />
      <button type="button" class="rows-all" onClick={() => desk.showEvery()}>Show every row</button>
    </div>
  );
}

/** The rows to mark: those that still belong to the chosen figure, and for the highest or the lowest only the ones that have it. */
export function litRows(v: SheetView): ReadonlySet<number> | undefined {
  const a = v.answer, g = a && groupOf(a, v.chosen), m = a?.question.measure;
  if (!g || !m) return undefined;
  return new Set((m.of === "highest" || m.of === "lowest") && g.value !== null ? g.rows.filter((r) => v.shown.key(r, m.column) === g.value) : g.rows);
}
