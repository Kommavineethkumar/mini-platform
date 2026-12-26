// What an import shows before anything changes: the count, the first few rows, what is already here, what stays behind, and every
// row that is left out with its reason. And the line that offers to take the last import back. Words from a file are only ever text.
import { Disclosure, LinkButton } from "@mini/kit";
import "./found.css";
import "./preview.css";
import { Told } from "./told";

const SHOWN_LEFT = 100;

export interface LeftOut { /** The row of the file, when it has rows. */ line?: number; text: string; why: string }
export interface BringPreviewProps {
  /** "43 cards to add to Spanish." */
  message: string;
  /** Column names and the first rows. The first two columns take the room there is. */
  head?: readonly string[];
  sample?: readonly (readonly string[])[];
  /** Sentences under the rows: what is already here, what does not come along. Empty ones are skipped. */
  notes?: readonly string[];
  left?: readonly LeftOut[];
  /** What a left out thing is called: "row" (the usual), "recipe". */
  one?: string;
}

/** An amount or a count as a file writes it: "12.50", "€ 1,200", "15 %". A date or a phone number is not one. */
const FIGURE = /^[+\-−]?\s*\p{Sc}?\s*\d[\d.,'\s]*\s*(?:\p{Sc}|%)?$/u;
/** Columns after the first whose every filled cell is a figure: they end in line, so 9 and 1,200 can be told apart at a glance. */
function figureColumns(sample: readonly (readonly string[])[]): Set<number> {
  const out = new Set<number>();
  for (let n = 1; n < Math.max(0, ...sample.map((r) => r.length)); n++) {
    const cells = sample.map((r) => (r[n] ?? "").trim()).filter(Boolean);
    if (cells.length && cells.every((c) => FIGURE.test(c))) out.add(n);
  }
  return out;
}

export function BringPreview({ message, head, sample = [], notes = [], left = [], one = "row" }: BringPreviewProps) {
  const figures = figureColumns(sample);
  return (
    <div class="bring-found">
      <p><b>{message}</b></p>
      <Told text={message} />
      {sample.length > 0 && (
        <table class="bring-sample">
          {head && <thead><tr>{head.map((h, n) => <th key={h} scope="col" data-cut-tip="" class={figures.has(n) ? "n" : undefined}>{h}</th>)}</tr></thead>}
          <tbody>{sample.map((r, i) => <tr key={`${i}`}>{r.map((c, n) => <td key={`${n}`} dir="auto" data-cut-tip="" class={figures.has(n) ? "n" : undefined}>{c}</td>)}</tr>)}</tbody>
        </table>
      )}
      {notes.filter(Boolean).map((n) => <p key={n}>{n}</p>)}
      {left.length > 0 && (
        <Disclosure title={left.length === 1 ? `1 ${one} is left out` : `${left.length.toLocaleString("en")} ${one}s are left out`}>
          <ul class="bring-left">
            {left.slice(0, SHOWN_LEFT).map((l, i) => <li key={`${i}`}>{l.line !== undefined && <span class="num muted">{`Row ${l.line}`}</span>}<span dir="auto">{l.text || "(empty)"}</span><span class="muted">{l.why}</span></li>)}
          </ul>
          {left.length > SHOWN_LEFT && <p class="muted">{`And ${(left.length - SHOWN_LEFT).toLocaleString("en")} more.`}</p>}
        </Disclosure>
      )}
    </div>
  );
}

/** "Last import: 43 cards from words.txt, 24 Dec 2026. Take them back" */
export function LastImport({ what, name, at, busy, onTakeBack }: { what: string; name: string; at: number; busy?: boolean; onTakeBack: () => void }) {
  const day = new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return <p class="bring-hint">{`Last import: ${what} from ${name}, ${day}. `}<LinkButton size="inline" disabled={busy} onClick={onTakeBack}>Take them back</LinkButton></p>;
}
