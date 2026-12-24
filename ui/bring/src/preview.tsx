// What an import shows before anything changes: the count, the first few rows, what is already here, what stays behind, and every
// row that is left out with its reason. And the line that offers to take the last import back. Words from a file are only ever text.
import { Disclosure, LinkButton } from "@mini/kit";
import "./preview.css";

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

export function BringPreview({ message, head, sample = [], notes = [], left = [], one = "row" }: BringPreviewProps) {
  return (
    <div class="bring-found">
      <p role="status"><b>{message}</b></p>
      {sample.length > 0 && (
        <table class="bring-sample">
          {head && <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>}
          <tbody>{sample.map((r, i) => <tr key={`${i}`}>{r.map((c, n) => <td key={`${n}`} dir="auto">{c}</td>)}</tr>)}</tbody>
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
