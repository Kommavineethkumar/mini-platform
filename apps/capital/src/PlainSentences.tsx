// Capital in plain sentences (Labs): the week as a few sentences above the numbers. Every number is a button that opens
// "Why this sentence?" with the figures it rests on and lights the row of the table below that shows it. Each sentence
// can also be selected (its "Show rows" button, or a click on its words) to light every row it was built from at once.
// Read-only: it explains what Capital already counted on this device and changes nothing.
import { figureOf, sentenceRows, type Sentence } from "./sentences";
import { useState } from "preact/hooks";

export interface PlainSentencesProps {
  sentences: Sentence[];
  /** A number was pressed: light the one row it came from. */
  onShow: (ref: string | null) => void;
  /** The selected sentence, whose rows are lit. */
  selected?: string | null;
  /** Select a sentence (light all its rows), or clear the selection with null. Left out where no rows can be seen. */
  onSelect?: (id: string | null) => void;
}

export function PlainSentences({ sentences, onShow, selected = null, onSelect }: PlainSentencesProps) {
  const [open, setOpen] = useState<string | null>(null);
  if (!sentences.length) return null;
  const compares = (s: Sentence) => s.figures.some((f) => f.before !== undefined);
  const chosen = sentences.find((s) => s.id === selected);
  const litLabels = chosen ? sentenceRows(chosen).map((r) => r.label) : [];
  return <section class="cw" aria-labelledby="cw-h"
    onKeyDown={(e) => { if (e.key === "Escape" && selected && onSelect) { e.stopPropagation(); onSelect(null); } }}>
    <h3 id="cw-h" class="cw-h">In plain sentences</h3>
    <ul class="cw-list">
      {sentences.map((s) => {
        const whyId = `cw-why-${s.id}`;
        const rows = sentenceRows(s);
        const isSel = selected === s.id;
        const select = onSelect && rows.length > 0 ? () => onSelect(isSel ? null : s.id) : undefined;
        return <li key={s.id} class={`cw-s${isSel ? " cw-sel" : ""}`} data-sentence={s.id}>
          <div class="cw-line">
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: a mouse shortcut only; the Show rows button beside it does the same from the keyboard */}
            <p class="cw-text" onClick={select && ((e) => { if (!(e.target as HTMLElement).closest("button")) select(); })}>
              {s.parts.map((p, i) => typeof p === "string" ? p : <button key={i} type="button" class="cw-n" aria-controls={whyId}
                title={`Show the number: ${figureOf(s, p.fig)?.label ?? ""}`}
                onClick={() => { setOpen(s.id); onShow(figureOf(s, p.fig)?.ref ?? null); }}>{p.n}</button>)}
            </p>
            {select && <button type="button" class="cw-rows" aria-pressed={isSel} onClick={select}
              title={`Light the ${rows.length === 1 ? "row" : `${rows.length} rows`} of the numbers this sentence was built from: ${rows.map((r) => r.label).join(", ")}`}>Show rows</button>}
          </div>
          <details id={whyId} class="cw-why" open={open === s.id}
            onToggle={(e) => { const isOpen = (e.currentTarget as HTMLDetailsElement).open; setOpen((cur) => (isOpen ? s.id : cur === s.id ? null : cur)); }}>
            <summary>Why this sentence?</summary>
            <p>{s.why}</p>
            <table class="cw-table">
              <thead><tr><th scope="col">Figure</th><th scope="col">This week</th>{compares(s) && <th scope="col">Week before</th>}</tr></thead>
              <tbody>{s.figures.map((f) => <tr key={f.id}>
                <th scope="row">{f.ref ? <button type="button" class="cw-n" onClick={() => onShow(f.ref ?? null)}>{f.label}</button> : f.label}</th>
                <td>{f.now}</td>{compares(s) && <td>{f.before ?? "—"}</td>}
              </tr>)}</tbody>
            </table>
          </details>
        </li>;
      })}
    </ul>
    <p class="sr-only" role="status">{litLabels.length ? `Lit in the numbers: ${litLabels.join(", ")}.` : ""}</p>
  </section>;
}
