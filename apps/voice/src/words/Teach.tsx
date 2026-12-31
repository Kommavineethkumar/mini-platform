// "From what you just said": the words of the last request, to press the one Voice got wrong and write it right.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button } from "@mini/kit";

const bare = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}]+$/gu, "").replace(/['’]s$/i, "");

/** `onPick`: the words pressed, next to each other, as they were heard. */
export function Teach({ said, onPick }: { said: string; onPick: (heard: string) => void }) {
  const words = useMemo(() => said.trim().split(/\s+/).slice(0, 40), [said]);
  const [on, setOn] = useState<{ from: number; to: number } | null>(null);
  useEffect(() => setOn(null), [said]);
  if (!words.some((w) => bare(w).length > 1)) return null;
  const press = (i: number) => {
    // Next to what is pressed already it is one name of two words; anywhere else it starts again.
    const next = on && i === on.to + 1 && on.to - on.from < 3 ? { from: on.from, to: i } : on && i === on.from - 1 && on.to - on.from < 3 ? { from: i, to: on.to } : on && i === on.from && i === on.to ? null : { from: i, to: i };
    setOn(next);
  };
  const heard = on ? words.slice(on.from, on.to + 1).map(bare).join(" ").trim() : "";
  return (
    <section class="wx-teach" aria-label="From what you just said">
      <p class="sub">You just said this. Press a word that is wrong, or two next to each other.</p>
      <div class="wx-chips">{words.map((w, i) => <button key={`${i} ${w}`} type="button" class="wx-chip" aria-pressed={!!on && i >= on.from && i <= on.to} onClick={() => press(i)}>{w}</button>)}</div>
      {heard && <div class="btns"><Button size="sm" kind="primary" onClick={() => { onPick(heard); setOn(null); }}>{`Write “${heard}” another way`}</Button></div>}
    </section>
  );
}
