// What a check-in says is finished, each line with a star that keeps it as a highlight. The words read as they were written; the stars
// of one check-in are one stop for Tab, and the arrows go from one to the next. See highlights.ts.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { ErrorNote } from "@mini/kit";
import { bareLine, writtenParts } from "./checkinBody";
import type { Update } from "./core";
import { Glyph, star } from "./highlightGlyphs";
import { doneLines, markedBy, wordsIn, type DoneLine } from "./highlights";
import type { Highlights } from "./useHighlights";

interface Row { lines: string[]; done?: DoneLine }
/** The written lines, those set in under a thing with it. Only a thing that counts as finished has something to mark. */
function rowsOf(u: Update, most = Infinity): Row[] {
  const left = doneLines(u), out: Row[] = [];
  for (const raw of (writtenParts(u.body)?.done ?? []).filter(l => l.trim()).slice(0, most)) {
    const line = raw.trimEnd(), last = out.at(-1);
    if (/^\s/.test(line) && last) { last.lines.push(line); continue; }
    const words = wordsIn(line), at = left.findIndex(l => l.words === words);
    out.push({ lines: [line], ...(at >= 0 ? { done: left.splice(at, 1)[0] } : {}) });
  }
  return out;
}

/** `glance`: only this many lines show, without their bullets. `mark` draws the team's own words. */
export function DoneLines({ u, good, glance, mark, plain, onNotice }: { u: Update; good: Highlights; glance?: number; mark(text: string): ComponentChildren; plain: ComponentChildren; onNotice(text: string): void }) {
  const box = useRef<HTMLUListElement>(null), [at, setAt] = useState(0), [busy, setBusy] = useState(""), [problem, setProblem] = useState<string | null>(null);
  const kept = good.of(u.id), marked = kept.filter(m => m.words && m.marks.length);
  const rows = rowsOf(u, glance);
  if (!good.ready || !rows.some(r => r.done) || (!good.canWrite && !marked.length)) return <>{plain}</>;
  const stars = () => [...box.current?.querySelectorAll<HTMLButtonElement>(".hl-star:not(span)") ?? []];
  const onKey = (e: KeyboardEvent) => {
    const all = stars(), from = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = from < 0 ? -1 : e.key === "ArrowDown" ? from + 1 : e.key === "ArrowUp" ? from - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : -1;
    if (to < 0 || !all[to] || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    setAt(to);
    all[to].focus();
  };
  const press = async (line: DoneLine) => {
    if (busy) return;
    const m = marked.find(x => x.words === line.words);
    setBusy(line.words);
    const why = await (m ? good.unmark(m) : good.mark(u, line));
    setBusy("");
    setProblem(why);
    if (!why) onNotice(m ? "Taken off the highlights." : good.offline ? "Highlighted. The others see it when you are back online." : good.shared ? `Highlighted for everyone in ${good.place}.` : "Highlighted. Only you see it.");
  };
  let n = -1;
  // It watches the arrows from the stars inside, which are the controls.
  return <><ul class="hl-lines" data-plain={glance === undefined ? "" : undefined} ref={box} onKeyDown={onKey}>{rows.map((r, i) => {
    const { done } = r, m = done && marked.find(x => x.words === done.words), text = (glance === undefined ? r.lines : [bareLine(r.lines[0] ?? ""), ...r.lines.slice(1)]).join("\n");
    // Only whoever marked it, or whose line it is, takes it off.
    const mine = !m || m.mine || m.marks.some(x => x.mine), can = !!done && good.canWrite && mine, label = done && `Highlight “${done.line}”`;
    if (can) n++;
    const place = n;
    return <li key={i} class="hl-line" data-on={m ? "" : undefined}>
      <span class="hl-words">{mark(text)}</span>
      {can && done ? <button type="button" class="ib mini-ib hl-star" aria-label={label} aria-pressed={!!m} title={m ? good.shared ? `${markedBy(m.marks)}. Press to take it off` : "Take it off the highlights" : "Highlight this line"} tabIndex={place === Math.min(at, rows.length - 1) ? 0 : -1}
        aria-busy={busy === done.words || undefined} onFocus={() => setAt(place)} onClick={() => void press(done)}><Glyph of={star} size={15} filled={!!m} /></button>
        : m && <span class="hl-star" title={markedBy(m.marks)}><Glyph of={star} size={15} filled /><span class="sr-only">Highlight. {markedBy(m.marks)}</span></span>}
    </li>;
  })}</ul><ErrorNote error={problem} /></>;
}
