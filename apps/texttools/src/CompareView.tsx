// Two texts beside each other, and under them one text with what was added and taken away.
import { Button } from "@mini/kit";
import { useMemo } from "preact/hooks";
import { compare, comparedLine } from "./compare";
import { TextBox } from "./TextBox";

/** More marked pieces than anyone reads would only slow the screen. */
const SHOWN = 2000;

export function CompareView({ before, after, onBefore, onAfter, onSwap }: { before: string; after: string; onBefore: (t: string) => void; onAfter: (t: string) => void; /** The two texts change places. */ onSwap: () => void }) {
  const c = useMemo(() => (before && after ? compare(before, after) : null), [before, after]);
  return (
    <>
      <div class="pair short">
        <TextBox label="Before" value={before} onText={onBefore} placeholder="Paste the earlier text" />
        <TextBox label="After" value={after} onText={onAfter} placeholder="Paste the later text" />
      </div>
      <section class="diff" aria-label="What changed">
        <div class="box-head"><h2>What changed</h2><p class="muted" role="status">{c ? comparedLine(c) : ""}</p>{(before || after) && <Button size="sm" kind="ghost" onClick={onSwap}>Swap the texts</Button>}</div>
        {!c && <p class="muted">Put a text in both boxes to see which words were added and which were taken away.</p>}
        {c?.rough && <p class="muted">These texts have little in common, so the part that differs is shown as one change.</p>}
        {c && (
          <div class="marked" dir="auto">
            {c.parts.slice(0, SHOWN).map((p, i) => p.kind === "same" ? <span key={i}>{p.text}</span>
              : p.kind === "added" ? <ins key={i}><span class="sign" aria-hidden="true">+</span><span class="sr-only">added: </span>{p.text}</ins>
              : <del key={i}><span class="sign" aria-hidden="true">−</span><span class="sr-only">taken away: </span>{p.text}</del>)}
          </div>
        )}
        {c && c.parts.length > SHOWN && <p class="muted">There are more changes after this. Compare a shorter part to see them.</p>}
      </section>
    </>
  );
}
