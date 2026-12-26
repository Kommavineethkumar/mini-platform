// Labs: Compare sources (`labsCompare`): the finished table in the chat. A column for each source, a row for each question; in a
// cell the short answer, and under it the source's own words when Mini found them there (core/compare.ts looked on this device).
// Pressing those words opens the source at the passage. An answer whose words were not found says so and is never drawn as
// backed. The reply's text holds the same table in plain Markdown, which is what every other place shows; here the card stands
// in its place.
import { Button, Icon } from "@mini/kit";
import { sourceOpenLabel } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { NOT_FOUND, aroundTable, silentWords, type ComparedCell, type ComparedSource, type Comparison } from "../core/compare";
import { runWasPrivate } from "../core/run-card";
import type { Run, Source } from "../core/types";
import { SourceLink } from "./AnswerSources";
import { toastError } from "./common";
import { checkedLine, comparisonNote, comparisonTsv, passageOf, passageView, sourcePlace } from "./compareText";
import type { Controller } from "./controller";
import { copyText } from "./copy";
import { SAVE_TO_NOTES_LABEL, openSaveToNotes } from "./notesFromChat";

/** A finished reply: its words as `words` draws them, with the card where the run's checked table stands. */
export function ReplyWithTable({ run, text, c, words }: { run: Run; text: string; c: Controller; words: (text: string) => ComponentChildren }) {
  const around = run.comparison ? aroundTable(text, run.comparison) : null;
  if (!run.comparison || !around) return <>{words(text)}</>;
  return (
    <>
      {around.before && words(around.before)}
      <CompareCard run={run} table={run.comparison} text={text} c={c} />
      {around.after && words(around.after)}
    </>
  );
}

/** Whether the table's own columns already name every source of the run, so the list under the answer would only repeat them. */
export const tableNamesSources = (run: Pick<Run, "comparison" | "sources">): boolean =>
  !!run.comparison && (run.sources ?? []).filter((s) => !s.attached).length === 0;

function CompareCard({ run, table, text, c }: { run: Run; table: Comparison; text: string; c: Controller }) {
  const save = () => {
    const chat = c.state.convs.find((cv) => cv.id === run.conversationId);
    const secret = runWasPrivate(run);
    const places = secret ? [] : table.sources.flatMap((s): Source[] => (s.source ? [s.source] : []));
    const problem = openSaveToNotes(c, { id: run.conversationId, title: chat?.title ?? run.title }, comparisonNote(text, table, !secret), undefined, places);
    if (problem) toastError(c, problem);
  };
  const copy = async () => {
    if (await copyText(comparisonTsv(table)).catch(() => false)) {
      try { c.mini.ui.toast("Copied the table"); } catch { /* outside the shell */ }
    } else toastError(c, "The table could not be copied.");
  };
  return (
    <section class="cmp-card" aria-label="Comparison">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls sideways has to be reachable to scroll it with the arrow keys */}
      <section class="cmp-scroll" aria-label="Comparison table" tabIndex={0}>
        <table class="cmp-table">
          <thead>
            <tr>
              <th scope="col" class="cmp-q">Question</th>
              {table.sources.map((s, i) => <th key={i} scope="col"><ColumnHead s={s} c={c} /></th>)}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r, i) => (
              <tr key={i}>
                <th scope="row" class="cmp-q">{r.question}</th>
                {r.cells.map((cell, n) => { const s = table.sources[n]; return s && <td key={n}><Cell cell={cell} s={s} c={c} /></td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <div class="cmp-foot">
        <p class="muted cmp-note">{checkedLine(table)}</p>
        <div class="cmp-acts">
          <Button size="sm" kind="ghost" icon="copy" onClick={() => void copy()}>Copy as table</Button>
          <Button size="sm" kind="ghost" icon="note" onClick={save}>{SAVE_TO_NOTES_LABEL}</Button>
        </div>
      </div>
    </section>
  );
}

function ColumnHead({ s, c }: { s: ComparedSource; c: Controller }) {
  const under = [sourcePlace(s), s.cut ? "only the start was read" : ""].filter(Boolean).join(" · ");
  return (
    <>
      <span class="cmp-title" title={s.title}>{s.source ? <SourceLink s={s.source} c={c} class="cmp-open">{s.title}</SourceLink> : s.title}</span>
      {under && <span class="cmp-site muted">{under}</span>}
    </>
  );
}

function Cell({ cell, s, c }: { cell: ComparedCell; s: ComparedSource; c: Controller }) {
  if (cell.state === "silent") return <span class="cmp-silent muted">{silentWords(s)}</span>;
  if (cell.state === "missing") {
    return (
      <>
        {cell.answer && <p class="cmp-answer">{cell.answer}</p>}
        {cell.quote ? (
          <details class="cmp-missing">
            <summary>{NOT_FOUND}</summary>
            <p class="muted">The model quoted “{cell.quote}”, but these words are not in the text that was read.</p>
          </details>
        ) : <p class="cmp-missing">{NOT_FOUND}</p>}
      </>
    );
  }
  const at = passageOf(s, cell);
  const open = () => { if (at) try { c.mini.ui.openView(passageView(at, c.mini.context) as never); } catch { toastError(c, "Could not open that source."); } };
  const inner = (
    <>
      <span class="cmp-words">{cell.quote}</span>
      <span class="cmp-found"><Icon name="check" size={12} />Found in the source{cell.page ? `, p. ${cell.page}` : ""}</span>
    </>
  );
  return (
    <>
      {cell.answer && <p class="cmp-answer">{cell.answer}</p>}
      {at ? <button type="button" class="cmp-quote" title={`${cell.quote ?? ""}\n${sourceOpenLabel(at)}`} onClick={open}>{inner}</button> : <span class="cmp-quote" title={cell.quote}>{inner}</span>}
    </>
  );
}
