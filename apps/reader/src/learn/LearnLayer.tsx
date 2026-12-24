// Learn a PDF's words (Labs: the Reader's `labsLearnWords`), what the person sees of it. "Terms in this PDF" gets one button that
// makes a deck of its words in Flashcards; a term's card gets a small one for that term. From then on each word has a pencil line
// on the page, and knowing the word rubs it out: the line gets shorter and lighter step by step, and is gone once the word is
// known. The card says the same in words. Fetched only with the switch on.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox } from "@mini/kit";
import type { Term, TermIndex } from "../labs/terms";
import type { LabsApi } from "../labs/useReaderLabs";
import { type Known, type LearnApi, setKnown } from "./known";
import { PageLines } from "./PageLines";
import { cardOf, deckName, LIMITS, tallyWords, wordCount } from "./steps";
import { useLearn } from "./useLearn";
import "./learn.css";

/** A little more than the rubbing takes (learn.css). */
export const RUB_MS = 1000;

export function LearnLayer({ api, index, path, title }: { api: LabsApi; index: TermIndex; path: string; title: string }) {
  const { tell, say, problem } = api.deps;
  const learn = useLearn({ path, title, terms: index.terms, tell, say, problem });
  const { steps, rub, rubbed, left, busy, note, gone, deck, here, keeps, words: wordsFor } = learn;

  // ---- the lines -------------------------------------------------------------------------------------------------------
  const inSight = useRef<IntersectionObserver | null>(null), timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const watch = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    delete el.dataset.rubbing;
    const start = (line: HTMLElement) => {
      const term = line.dataset.term;
      if (!term || line.dataset.rubbing !== undefined) return;
      line.dataset.rubbing = "";
      const t = setTimeout(() => { timers.current.delete(t); rubbed(term); }, RUB_MS);
      timers.current.add(t);
    };
    if (typeof IntersectionObserver !== "function") { start(el); return; }
    // Rubbed where the person can see it, and not somewhere down the page.
    inSight.current ??= new IntersectionObserver((seen) => { for (const s of seen) if (s.isIntersecting) { inSight.current?.unobserve(s.target); start(s.target as HTMLElement); } });
    inSight.current.observe(el);
  }, [rubbed]);
  useEffect(() => () => { inSight.current?.disconnect(); inSight.current = null; for (const t of timers.current) clearTimeout(t); }, []);
  const known = useMemo<Known>(() => ({ steps, rub, watch }), [steps, rub, watch]);
  useLayoutEffect(() => { setKnown(known); }, [known]);
  useEffect(() => () => setKnown(null), []);

  // ---- picking what to learn -------------------------------------------------------------------------------------------
  const [picks, setPicks] = useState<ReadonlySet<string> | null>(null);
  const listed = api.panel === "terms";
  useEffect(() => { if (!listed) setPicks(null); }, [listed]);

  const now = useRef({ learn, left });
  now.current = { learn, left };
  const learnApi = useMemo<LearnApi>(() => {
    const ready = here && keeps;
    const into = deck?.name ?? deckName(title);
    const pick = (keys: Iterable<string>) => setPicks(new Set([...keys].slice(0, LIMITS.cards)));
    const chosen = picks ? left.filter((t) => picks.has(t.key)) : [];
    const said = (at: string) => note?.at === at && <p class={`learn-said${note.bad ? " bad" : ""}`} role="status">{note.text}</p>;
    const one = (t: Term) => {
      void now.current.learn.learn([t], t.key).then(() => {
        // The button has gone and taken the keyboard with it: the card's next one has it.
        const at = document.activeElement;
        if (!at || at === document.body) document.querySelector<HTMLElement>(".term-card .term-foot button")?.focus();
      });
    };
    const foot = () => {
      if (!here) return null;
      if (!keeps) return left.length ? <p class="learn-said">Save this PDF in your workspace to learn its words with Flashcards.</p> : null;
      if (picks) {
        return <>
          <p class="learn-said">{deck?.where ? `Goes to “${into}” in Flashcards, shared with ${deck.where}: everyone there gets the words.` : `Goes to ${deck ? "the" : "a new"} deck “${into}” in Flashcards`}{deck?.where ? "" : ": each word, and what this PDF says it means."}</p>
          {left.length > LIMITS.cards && <p class="learn-said">Flashcards takes {LIMITS.cards} at a time. Learn the others after these.</p>}
          {said("")}
          <Button kind="primary" size="sm" disabled={!chosen.length || !!busy} busy={busy?.at === ""} onClick={() => { void now.current.learn.learn(chosen).then((done) => { if (done) setPicks(null); }); }}>
            {busy?.at === "" ? (busy.waiting ? "Waiting for your answer…" : "Adding…") : chosen.length ? `Add ${wordCount(chosen.length)} to Flashcards` : "Add words to Flashcards"}
          </Button>
          <Button size="sm" disabled={busy?.at === ""} onClick={() => setPicks(null)}>Cancel</Button>
        </>;
      }
      if (gone) {
        const had = new Set(now.current.learn.had);
        return <>
          <p class="learn-said" role="status">The deck for this PDF is no longer in Flashcards.</p>
          <Button kind="primary" size="sm" onClick={() => pick(left.filter((t) => had.has(t.key)).map((t) => t.key))}>Make it again</Button>
        </>;
      }
      const more = left.length > 0 && <Button size="sm" kind={deck ? undefined : "primary"} onClick={() => pick(left.map((t) => t.key))}>{deck ? `Learn ${left.length} more` : left.length === 1 ? "Learn this word" : `Learn these ${left.length} words`}</Button>;
      return deck || more || note?.at === "" ? <>
        {said("")}
        {deck && <Button size="sm" kind={deck.ready ? "primary" : undefined} onClick={() => now.current.learn.open()}>{deck.ready ? `Review ${deck.ready} in Flashcards` : "Open in Flashcards"}</Button>}
        {more}
      </> : null;
    };
    const tally = picks ? null : tallyWords(index.terms.flatMap((t) => steps.get(t.key) ?? []));
    return {
      card(t) {
        if (t.reference) return null;
        const words = wordsFor(t.key), can = ready && !words && left.some((x) => x.key === t.key);
        if (!words && !can) return null;
        return (
          <div class="learn-card">
            {words ? <p class="learn-said" role="status">{words}</p> : said(t.key)}
            {can && deck?.where && note?.at !== t.key && <p class="learn-said">Its deck is shared with {deck.where}: everyone there gets the word.</p>}
            {can && <Button size="sm" disabled={!!busy} busy={busy?.at === t.key} title={`Adds “${t.term}” and this meaning to ${deck ? "the" : "a new"} deck “${into}” in Flashcards${deck?.where ? `, shared with ${deck.where}` : ""}`} onClick={() => one(t)}>
              {busy?.at === t.key ? (busy.waiting ? "Waiting for your answer…" : "Adding…") : "Learn it"}</Button>}
          </div>
        );
      },
      row(t) { const words = wordsFor(t.key); return words ? <span class="labs-sub">{words}</span> : null; },
      picking: picks && ((found) => (
        <ul class="labs-list learn-picks" aria-label="Words to learn">
          {found.filter((t) => left.some((x) => x.key === t.key)).map((t) => (
            <li key={t.key}><Checkbox checked={picks.has(t.key)} disabled={!!busy || (!picks.has(t.key) && picks.size >= LIMITS.cards)} label={<span class="term-row-name">{t.term}</span>} sub={cardOf(t)?.back}
              onChange={(on) => setPicks((was) => { const next = new Set(was); if (on) next.add(t.key); else next.delete(t.key); return next; })} /></li>
          ))}
        </ul>
      )),
      tally: tally && <p class="labs-note learn-tally">{tally}</p>,
      foot: foot(),
      over: (d) => (steps.size ? <PageLines key={`learn-${d.page}`} drawn={d} index={index} /> : null),
    };
  }, [here, keeps, steps, left, busy, note, gone, deck, wordsFor, picks, index, title]);
  const give = useRef(api.setLearn);
  give.current = api.setLearn;
  useLayoutEffect(() => { give.current(learnApi); }, [learnApi]);
  useEffect(() => () => give.current(null), []);
  return null;
}
