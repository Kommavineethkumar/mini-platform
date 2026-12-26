import { Button, Empty, ErrorNote, IconButton, Kbd, motionLevel, Skeleton, useDelayed, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Library, Tell } from "./App";
import { call, openSource, words } from "./api";
import { AskCheck, CheckLine, sharedCard } from "./CheckView";
import { isAsked } from "./checks";
import { counted } from "./days";
import { at, CARD_ANSWERED, CARD_GONE, MORE_NEW } from "./decks";
import { EditCard } from "./dialogs";
import { AgainCount, CountDone, Counted, useChanged, useSettled } from "./motion";
import { More, useEscape, Words } from "./parts";
import { type Answer, ANSWER_WORDS, answered, ANSWERS, comesBack } from "./schedule";
import { kindWord } from "./source";
import type { TeamDecks } from "./useTeamDecks";
import { useWays } from "./useWays";
import { LeaveWay, WayList } from "./WaysView";
import { PageLink, SetPage } from "./PageView";
import { back, begin, beginAll, change, type Item, progress, shuffled, type Sitting, step, stepOn, summary } from "./session";

/** The answers while going through all cards. */
const KNEW: readonly { word: string; knew: boolean }[] = [{ word: "Show again", knew: false }, { word: "I knew it", knew: true }];
const SHOWN_HARD = 8;
/** A second press of Space right after the one that shows the answer is a slip: the answer has not been read yet. */
const READ_MS = 350;
/** What stays free between an answer and the edge it was brought in from. */
const EDGE = 16;
/** The next card stands in the place of the last one: it is never gone, only new. */
const NEXT_CARD = { opacity: 0.2 };
/** Short text is read from further away than a paragraph, and one long word must not break. */
const sizeOf = (text: string) => (text.length <= 28 && !/\S{17}/.test(text) ? "l" : text.length <= 120 ? "m" : "s");

/** "in 6 min" as it is said. */
const spoken = (when: string) => when.replace(/^in 1 min$/, "in 1 minute").replace(/ min$/, " minutes");

/** A list, a poem or a piece of code reads from its left edge, and keeps its indents. */
const manyLines = (text: string) => (text.includes("\n") ? "" : undefined);

/** One sitting. Each answer is saved as it is given, so leaving at any point keeps everything done so far. */
export function ReviewView({ deck, all, from, library, team, tell, refresh, onLeave, onAgain }: {
  deck?: string; /** Every card of the deck, due or not. Nothing is saved: when the cards come back stays as it was. */ all?: boolean; /** Such a sitting that was stopped halfway, to go on with. */ from?: Sitting; library: Library | null; team?: TeamDecks; tell: Tell; refresh: () => Promise<void>; /** `halfway`: what was not finished, and is kept nowhere else. */ onLeave: (halfway?: Sitting) => void; onAgain: () => void;
}) {
  const [sitting, setSitting] = useState<Sitting | null>(from ?? null);
  /** The cards that were missed, once more after a sitting. As when going through all cards, nothing of it is saved. */
  const [once, setOnce] = useState(!!from && !all), free = all || once;
  const [shown, setShown] = useState(false);
  const [editing, setEditing] = useState(false), [leaving, setLeaving] = useState(false), [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  /** For a screen reader only: a card saved here is seen on the card. */
  const [saved, setSaved] = useState("");
  /** All the cards that needed another look are listed, not only the first ones. */
  const [whole, setWhole] = useState(false);
  const busy = useRef(false);
  const reveal = useRef<HTMLDivElement>(null), bar = useRef<HTMLElement>(null), shownAt = useRef(0);
  const answerText = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (from) return;
    let live = true;
    const read = async (): Promise<Sitting> => {
      if (!all || !deck) return begin((await call("flashcards.review.list.v1", deck ? { deck } : {})).cards);
      const r = await call("flashcards.deck.get.v1", { deck });
      return beginAll(shuffled(r.cards.filter((c) => !c.paused).map((card) => ({ deck: r.deck.id, deckName: r.deck.name, card }))));
    };
    read().then((s) => { if (live) setSitting(s); }, (e: unknown) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, []);

  const item: Item | undefined = sitting?.queue[0];
  const ways = useWays(team, library?.decks.find((d) => d.id === item?.deck)?.team), there = item?.card.shared?.id;
  const left = there && ways ? ways.of(there) : [], own = left.find((w) => w.by === ways?.me)?.text;
  const page = there ? ways?.pageOf(there) : undefined, [paging, setPaging] = useState(false);
  const mayLeave = !!there && !!ways?.mayWrite, theirs = sharedCard(item?.card);
  const done = sitting !== null && !item && sitting.steps.length > 0;
  const steps = sitting?.steps.length ?? 0;
  // The heart of it: the answer drops in under the question, which makes room for it, and the next card settles where the last one
  // was. Nothing holds back the next press.
  const stage = useRef<HTMLElement>(null), finish = useRef<HTMLDivElement>(null);
  const onStage = item ? `${item.deck}/${item.card.id}/${steps}` : "";
  // Its answer said "in 10 min", and here it is again: without a word that reads as a press that did not count.
  const early = useMemo(() => !free && steps > 0 && item?.card.plan.k === "learn" && item.card.plan.due > Date.now(), [onStage]);
  useListMotion(stage, shown ? ["answer"] : [], { ready: !!item, still: useChanged(onStage) });
  useSettled(stage, onStage, NEXT_CARD);
  useSettled(finish, done);
  // A long card is taller than the window. The next one starts at its top, and an answer that came in under the edge is brought into sight.
  useLayoutEffect(() => { if (steps > 0 && window.scrollY > 0) window.scrollTo(0, 0); }, [onStage]);
  useLayoutEffect(() => {
    if (!shown || !answerText.current || !bar.current) return;
    const { top, bottom } = answerText.current.getBoundingClientRect(), edge = bar.current.getBoundingClientRect().top;
    // An answer that is taller than the window is read from its first line.
    if (bottom > edge) window.scrollBy({ top: Math.min(bottom - edge + EDGE, top - EDGE), behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, [shown, onStage]);
  // The focus follows the card: to Show answer, then to the answer itself (so it is read out), then to the end.
  useEffect(() => {
    if (editing || leaving || asking) return;
    if (done) end.current?.focus();
    else if (shown) answerText.current?.focus({ preventScroll: true });
    else reveal.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [item?.card.id, item?.deck, steps, shown, done]);
  // What is ready and what comes next is only known again once this sitting's answers are counted.
  const [isCounted, setCounted] = useState(false);
  useEffect(() => { setCounted(false); if (done) void refresh().then(() => setCounted(true)); }, [done]);

  const p = sitting ? progress(sitting) : null;
  const where = done ? "Finished" : p?.total ? `${p.at} of ${p.total}` : "Nothing to review";
  useEffect(() => { if (sitting) mini.ui.setTitle("Flashcards", where); }, [where, sitting !== null]);

  /** One change at a time: a second key pressed while the first is being saved is left out. */
  async function run(work: (s: Sitting) => Promise<void>) {
    if (busy.current || !sitting) return;
    busy.current = true;
    try { await work(sitting); setError(""); } catch (e) {
      const said = words(e);
      if (said.includes(CARD_GONE) || said.includes(CARD_ANSWERED)) { setSitting(change(sitting, null)); setShown(false); tell(said); } else setError(said);
    } finally { busy.current = false; }
  }
  const answer = (a: Answer) => run(async (s) => {
    if (!item) return;
    const { card } = await call("flashcards.review.answer.v1", { deck: item.deck, card: item.card.id, answer: a, reps: item.card.plan.reps });
    setSitting(step(s, a, card, Date.now()));
    setShown(false);
  });
  const goOn = (knew: boolean) => run(async (s) => { setSitting(stepOn(s, knew)); setShown(false); });
  const undo = () => run(async (s) => {
    const last = s.steps[s.steps.length - 1];
    if (!last) return;
    if (free) { setSitting(back(s)); setShown(true); return; }
    const { card } = await call("flashcards.review.undo.v1", { deck: last.item.deck, card: last.item.card.id, before: last.before, after: last.after });
    setSitting(change(back(s), card));
    // The answer was just seen, so the card comes back with it showing: a slip of the finger is one key to put right.
    setShown(true);
  });
  const pause = () => run(async (s) => {
    if (!item) return;
    await call("flashcards.cards.update.v1", { deck: item.deck, card: item.card.id, paused: true });
    setSitting(change(s, null));
    setShown(false);
    tell("Card paused. It is kept, and not shown in reviews.", () => call("flashcards.cards.update.v1", { deck: item.deck, card: item.card.id, paused: false }));
  });

  const remove = () => run(async (s) => {
    if (!item) return;
    const shared = library?.decks.find((d) => d.id === item.deck)?.team, forAll = !!shared && (team?.key !== shared.place || team.mayWrite);
    const { removed } = await call("flashcards.cards.delete.v1", { deck: item.deck, cards: [item.card.id] });
    team?.did(shared?.id, "took a card out");
    setSitting(change(s, null));
    setShown(false);
    tell(forAll ? `Card deleted for everyone in ${shared.where}.` : "Card deleted.", async () => { await call("flashcards.cards.restore.v1", { deck: item.deck, cards: removed }); team?.did(shared?.id, "put a card back"); });
  });
  const missed = (hard: readonly Item[]) => { setOnce(true); setShown(false); setSitting(beginAll(shuffled(hard))); };
  /** Answers of a review are saved as they are given. Going through cards is not, so its place is handed back. */
  const stop = () => onLeave(free && item && steps ? sitting ?? undefined : undefined);

  useEscape(stop);
  // Keys work wherever the focus is, except in a field, a menu or a dialog. The handler reads the newest render through `keys`.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const target = e.target as HTMLElement | null;
    if (editing || leaving || asking || e.repeat || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || target?.closest("input, textarea, select, .mini-menu, [role=dialog]")) return;
    const nth = /^[1-4]$/.test(e.key) ? Number(e.key) : Number(/^(?:Digit|Numpad)([1-4])$/.exec(e.code)?.[1] ?? 0);
    // Space and Enter show the answer, and then say what is said of most cards: it was known.
    const onward = (e.key === " " || e.key === "Enter") && !target?.closest("button, a"), usual = onward && performance.now() - shownAt.current > READ_MS;
    const a = usual ? "good" : ANSWERS[nth - 1], way = usual ? KNEW[1] : KNEW[nth - 1];
    if (e.key === "u" || e.key === "U") void undo();
    else if (item && (e.key === "e" || e.key === "E")) setEditing(true);
    else if (shown && mayLeave && (e.key === "w" || e.key === "W")) setLeaving(true);
    else if (item && shown && free) { if (way) void goOn(way.knew); else return; }
    else if (item && shown && a) void answer(a);
    else if (item && !shown && onward) setShown(true);
    else if (done && e.key === "Enter" && target === end.current) finish.current?.querySelector<HTMLElement>(".do .btn.primary")?.click();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  if (!shown) shownAt.current = performance.now();
  const now = at(Date.now());
  // Read in a moment as a rule: a skeleton for two frames would only flash inside the page that settles.
  const slow = useDelayed(!sitting);

  if (!sitting) return <div class="column">{error ? <><ErrorNote error={error} /><div><Button onClick={() => onLeave()}>Go back</Button></div></> : slow && <Skeleton height={240} radius={12} />}</div>;

  if (!item) {
    const row = deck ? library?.decks.find((d) => d.id === deck) : undefined;
    const known = isCounted || !done;
    const ready = known ? (row ? row.ready : library?.ready) ?? 0 : 0, next = known ? (row ? row.next : library?.next) ?? null : null;
    // One or two more are shown rather than hidden behind a button.
    const sum = summary(sitting), listed = whole || sum.hard.length <= SHOWN_HARD + 2;
    if (!done) {
      return <div class="column first"><Empty level={1} icon="check" title="Nothing to review now" sub={next ? `Next: ${next}.` : "Add cards, and they are ready here."} action={<Button kind="primary" onClick={() => onLeave()}>Go to your decks</Button>} /></div>;
    }
    return (
      <div class="column finish" ref={finish}>
        <header class="top"><h1 ref={end} tabIndex={-1}><CountDone text={free ? `You went through ${counted(sum.reviewed, "card")}` : `${counted(sum.reviewed, "card")} reviewed`} /></h1></header>
        <ErrorNote error={error} />
        <p>{[sum.hard.length ? `${counted(sum.hard.length, "card")} needed another look.` : "No card needed another look.", free ? "This did not change when your cards come back." : next && !ready ? `Next: ${next}.` : ""].filter(Boolean).join(" ")}</p>
        {sum.hard.length > 0 && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul role="list" class="pairs" aria-label="Cards that needed another look">
            {sum.hard.slice(0, listed ? undefined : SHOWN_HARD).map((i) => <li key={`${i.deck}/${i.card.id}`}><Words lines>{i.card.front}</Words><Words lines class="muted">{i.card.back}</Words></li>)}
            {!listed && <li class="rest"><Button kind="ghost" size="sm" onClick={() => setWhole(true)}>{`Show ${sum.hard.length - SHOWN_HARD} more`}</Button></li>}
          </ul>
        )}
        <div class="do">
          {!all && ready > 0 && <Button kind="primary" onClick={onAgain}>{`Review ${counted(ready, "card")}`}</Button>}
          <Button kind={!all && ready > 0 ? undefined : "primary"} onClick={() => onLeave()}>Done</Button>
          {sum.hard.length > 0 && <Button onClick={() => missed(sum.hard)}>{sum.hard.length === 1 ? "Go through this one again" : `Go through these ${sum.hard.length} again`}</Button>}
          {all && !once && sum.hard.length < sum.reviewed && <Button onClick={onAgain}>{sum.hard.length ? "Go through all again" : "Go through them again"}</Button>}
          {!all && known && !ready && row && row.newWaiting > 0 && <Button onClick={() => run(async () => { await call("flashcards.review.more.v1", { deck: row.id }); onAgain(); })}>{`Learn ${Math.min(MORE_NEW, row.newWaiting)} more now`}</Button>}
          <Button kind="ghost" icon="undo" onClick={undo}>Undo the last answer</Button>
        </div>
      </div>
    );
  }

  const { card } = item;
  return (
    <div class="review">
      <h1 class="sr-only">{deck ? `Reviewing ${item.deckName}` : "Reviewing"}</h1>
      {/* The digits on screen roll one by one, so the words for a screen reader stand here, whole. */}
      <p class="sr-only" id="card-at">{`Card ${where}.`}</p>
      <header class="review-top">
        <IconButton icon="x" label="Stop reviewing" shortcut="Esc" onClick={stop} />
        <div class="progress">
          <div class="meter" aria-hidden="true"><span style={{ transform: `scaleX(${p?.part ?? 0})` }} /></div>
          <span class="num" aria-hidden="true"><Counted text={where} /></span>
          {!!p?.again && <AgainCount n={p.again} />}
        </div>
        <IconButton icon="undo" label="Undo the last answer" shortcut="U" disabled={!steps} onClick={undo} />
        <More label="More" items={[
          { label: "Edit card", icon: "edit", shortcut: "E", onSelect: () => setEditing(true) },
          ...(shown && mayLeave ? [{ label: own ? "Change your way to remember it" : "Add a way to remember it", icon: "chat" as const, shortcut: "W", onSelect: () => setLeaving(true) }] : []),
          ...(shown && mayLeave && theirs && !isAsked(ways?.check(theirs)) ? [{ label: "Ask if it is still right", icon: "flag" as const, onSelect: () => setAsking(true) }] : []),
          ...(shown && mayLeave ? [{ label: page ? "Change the web page" : "Add the web page it is from", icon: "globe" as const, onSelect: () => setPaging(true) }] : []),
          { label: "Pause card", icon: "pause", onSelect: pause },
          { label: "Delete card", icon: "trash", danger: true, onSelect: remove },
        ]} />
      </header>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: a press on the card is a larger target for Show answer below it, which has the keys */}
      <section ref={stage} class="stage" onClick={shown ? undefined : () => setShown(true)} aria-label="Card" key={onStage}>
        {!deck && <p class="muted from"><Words>{item.deckName}</Words></p>}
        {free && !steps && <p class="muted from">This does not change when your cards come back.</p>}
        {early && <p class="muted from">Back early, because nothing else is left.</p>}
        <div class="side" id="card-front" data-size={sizeOf(card.front)} data-many={manyLines(card.front)}><span class="sr-only">Front: </span><Words lines>{card.front}</Words></div>
        {/* biome-ignore lint/a11y/useSemanticElements: one text that is read as it takes the focus, not a set of fields */}
        {shown && <div class="side answer" role="group" aria-label={`Back: ${card.back}`} data-flip-key="answer" data-size={sizeOf(card.back)} data-many={manyLines(card.back)} ref={answerText} tabIndex={-1}><Words lines>{card.back}</Words></div>}
        {shown && card.source && <Button kind="ghost" size="sm" onClick={() => card.source && openSource(card.source, tell)}>{`See it in the ${kindWord(card.source)}`}</Button>}
        {shown && theirs && ways && <CheckLine ways={ways} card={theirs} tell={tell} onEdit={() => setEditing(true)} />}
        {shown && page && <PageLink page={page} tell={tell} />}
        {shown && (left.length > 0 || mayLeave) && (
          <div class="ways-in">
            <WayList ways={left} me={ways?.me ?? ""} />
            {mayLeave && <Button kind="ghost" size="sm" onClick={() => setLeaving(true)}>{own ? "Change yours" : left.length ? "Add yours" : "Add a way to remember it"}</Button>}
          </div>
        )}
      </section>
      <footer class="answers-bar" ref={bar}>
        <ErrorNote error={error} />
        {shown && free ? (
          <fieldset class="answers two" aria-label="Did you know it?">
            {KNEW.map(({ word, knew }, i) => <button type="button" key={word} onClick={() => goOn(knew)}><span class="answer-word">{word}<Kbd silent>{i + 1}</Kbd></span></button>)}
          </fieldset>
        ) : shown ? (
          <fieldset class="answers" aria-label="How well did you know it?">
            {ANSWERS.map((a, i) => (
              <button type="button" key={a} data-answer={a} onClick={() => answer(a)}>
                <span class="answer-word">{ANSWER_WORDS[a]}<Kbd silent>{i + 1}</Kbd></span>
                <span class="sr-only">{`, comes back ${spoken(comesBack(answered(card.plan, a, card.id, now), now))}`}</span><span class="muted num" aria-hidden="true">{comesBack(answered(card.plan, a, card.id, now), now)}</span>
              </button>
            ))}
          </fieldset>
        ) : (
          <div class="reveal" ref={reveal}><Button kind="primary" size="lg" label="Show answer" describedBy="card-at card-front" shortcut="Space" onClick={() => setShown(true)}>Show answer <Kbd silent>Space</Kbd></Button></div>
        )}
      </footer>
      {leaving && there && ways && <LeaveWay card={there} front={card.front} ways={ways} onClose={() => setLeaving(false)} onLeft={() => setLeaving(false)} />}
      {paging && there && ways && <SetPage card={there} front={card.front} ways={ways} onClose={() => setPaging(false)} onSet={(now, undo) => { setPaging(false); tell(now ? "Saved. Others can open it from the answer." : "Removed.", undo); }} />}
      {asking && theirs && ways && <AskCheck card={theirs} ways={ways} onClose={() => setAsking(false)} onAsked={(undo) => { setAsking(false); tell("Asked. Others see it with the answer.", undo); }} />}
      {editing && <EditCard card={card} onClose={() => setEditing(false)} onSave={async (sides) => {
        const r = await call("flashcards.cards.update.v1", { deck: item.deck, card: card.id, ...sides });
        team?.did(library?.decks.find((d) => d.id === item.deck)?.team?.id, "changed a card");
        setSitting(change(sitting, r.card));
        setEditing(false);
        setSaved(`Saved: ${sides.front}`);
      }} />}
      <p class="sr-only" role="status">{saved}</p>
    </div>
  );
}
