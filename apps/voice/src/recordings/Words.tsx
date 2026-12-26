// The transcript as it is read: paragraphs with the time each starts, highlights painted over it, and what was looked for marked. The word
// and the sentence being said are lit by the player straight on these elements (data-w, data-s), so nothing is drawn again for each word.
import { memo } from "preact/compat";
import { clock, type Mark, spokenClock } from "./model";
import type { Hit } from "./search";
import { type Paragraph, spaced, type Transcript, wordsIn } from "./timing";

export interface Painted { /** The highlight on each word, by index; the last made is on top. */ marks: ReadonlyMap<number, Mark>; hits: ReadonlySet<number>; /** The words of the hit that is shown. */ hit: readonly [number, number] | null }
export function paint(t: Transcript, marks: readonly Mark[], hits: readonly Hit[], at: number): Painted {
  const m = new Map<number, Mark>(), h = new Set<number>(), now = hits[at];
  for (const x of marks) { const w = wordsIn(t.words, x.start, x.end); if (w) for (let i = w[0]; i < w[1]; i++) m.set(i, x); }
  for (const x of hits) for (let i = x.from; i < x.to; i++) h.add(i);
  return { marks: m, hits: h, hit: now ? [now.from, now.to] : null };
}

interface Props { t: Transcript; p: Paragraph; painted: Painted; sig: string; onPlay: (ms: number) => void }
const Para = memo(({ t, p, painted, onPlay }: Props) => {
  const sentences = t.sentences.map((s, k) => ({ s, k })).filter(({ s }) => s.from >= p.from && s.to <= p.to);
  return (
    <div class="rc-para">
      <button type="button" class="rc-at num" aria-label={`Play from ${spokenClock(p.start)}`} onClick={() => onPlay(p.start)}>{clock(p.start)}</button>
      <p dir="auto">{sentences.map(({ s, k }) => {
        const runs: { mark: Mark | undefined; from: number; to: number }[] = [];
        for (let i = s.from; i < s.to; i++) { const mark = painted.marks.get(i), last = runs[runs.length - 1]; if (last && last.mark === mark) last.to = i + 1; else runs.push({ mark, from: i, to: i + 1 }); }
        const word = (i: number) => <span key={i} data-w={i} class={painted.hits.has(i) ? (painted.hit && i >= painted.hit[0] && i < painted.hit[1] ? "rc-hitw rc-hitnow" : "rc-hitw") : undefined}>{t.words[i]?.text}</span>;
        const gap = (i: number) => (i > 0 && t.words[i - 1] && t.words[i] && !spaced(t.words[i - 1]?.text ?? "", t.words[i]?.text ?? "") ? "" : " ");
        return <span key={k} data-s={k} class="rc-s">{runs.map((r) => {
          const inner = Array.from({ length: r.to - r.from }, (_, j) => [j ? gap(r.from + j) : null, word(r.from + j)]);
          const lead = r.from > p.from ? gap(r.from) : null;
          return r.mark ? [lead, <mark key={r.from} class="rc-mk" data-c={r.mark.color} data-m={r.mark.id} title={r.mark.note || undefined}>{inner}</mark>] : [lead, inner];
        })}</span>;
      })}</p>
    </div>
  );
}, (a, b) => a.t === b.t && a.p === b.p && a.sig === b.sig);

export function Words({ t, painted, onPlay }: { t: Transcript; painted: Painted; onPlay: (ms: number) => void }) {
  return <>{t.paragraphs.map((p) => {
    // What is painted on this paragraph, as one string: only those it changed on are drawn again.
    let sig = "";
    for (let i = p.from; i < p.to; i++) { const m = painted.marks.get(i); if (m || painted.hits.has(i)) sig += `${i}${m ? `${m.id}${m.color}${m.note}` : ""}${painted.hits.has(i) ? (painted.hit && i >= painted.hit[0] && i < painted.hit[1] ? "!" : "?") : ""},`; }
    return <Para key={p.from} t={t} p={p} painted={painted} sig={sig} onPlay={onPlay} />;
  })}</>;
}
