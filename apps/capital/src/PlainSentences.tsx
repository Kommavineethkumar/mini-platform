// Capital in plain sentences (Labs): the week as a few sentences above the numbers. Every number is a button that opens
// "Why this sentence?" with the figures it rests on and lights the row of the table below that shows it.
// Read-only: it explains what Capital already counted on this device and changes nothing.
import { useState } from "preact/hooks";
import { figureOf, type Sentence } from "./sentences";

export function PlainSentences({ sentences, onShow }: { sentences: Sentence[]; onShow: (ref: string | null) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!sentences.length) return null;
  const compares = (s: Sentence) => s.figures.some((f) => f.before !== undefined);
  return <section class="cw" aria-labelledby="cw-h">
    <h3 id="cw-h" class="cw-h">In plain sentences</h3>
    <ul class="cw-list">
      {sentences.map((s) => {
        const whyId = `cw-why-${s.id}`;
        return <li key={s.id} class="cw-s" data-sentence={s.id}>
          <p class="cw-text">
            {s.parts.map((p, i) => typeof p === "string" ? p : <button key={i} type="button" class="cw-n" aria-controls={whyId}
              title={`Show the number: ${figureOf(s, p.fig)?.label ?? ""}`}
              onClick={() => { setOpen(s.id); onShow(figureOf(s, p.fig)?.ref ?? null); }}>{p.n}</button>)}
          </p>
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
  </section>;
}
