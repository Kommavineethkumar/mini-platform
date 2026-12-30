// A test over a deck (quiz.ts): how many cards and how they are asked, the questions one by one, and at the end each answer beside the
// right one. What is answered is kept as it is given, so that leaving halfway loses nothing.
import { Button, Checkbox, Dialog, ErrorNote, Icon, IconButton, Kbd, Segmented, Skeleton, useDelayed } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { AnswerWords, TypeBox, TypedLine } from "./AnswerView";
import { call, words } from "./api";
import { counted } from "./days";
import type { Card } from "./decks";
import { asAsked } from "./gaps";
import { CountDone, Counted, useSettled } from "./motion";
import { Top, useEscape, Words } from "./parts";
import { halfwayOf, keepHalfway, keepScore, keepSetUp, marks, workspace } from "./practiceMarks";
import { answeredIn, type Asked, cardsFor, countsFor, type Halfway, type Kind, KINDS, kindsIn, type Mark, mark, testOf, WHY_NOT } from "./quiz";
import { choiceOf, Choices } from "./roundParts";
import { beginAll, shuffled, type Sitting } from "./session";
import { newTag } from "./teamRoom";

const KIND_WORDS: Record<Kind, { title: string; sub: string; ask: string }> = {
  pick: { title: "Choose the answer", sub: "Find it among others from the same deck.", ask: "Choose the answer" },
  type: { title: "Type the answer", sub: "A small slip or a missing accent is fine.", ask: "Type the answer" },
  tf: { title: "True or false", sub: "Say if the answer shown is the right one.", ask: "Is this the answer?" },
};
const TRUTHS = [{ said: "true", word: "True" }, { said: "false", word: "False" }] as const;
/** The choice is seen on its button before the next question takes its place, and a second press can still change it. */
const NEXT_MS = 260;
const KEEP_MS = 400;
/** Choices longer than this need the room more than the card does. */
const LONG = 60;
const NEXT_CARD = { opacity: 0.2 };
/** More right answers than this wait behind a button. */
const RIGHT_SHOWN = 5;
const sizeOf = (text: string) => (text.length <= 28 && !/\S{17}/.test(text) ? "l" : text.length <= 120 ? "m" : "s");
const manyLines = (text: string) => (text.includes("\n") ? "" : undefined);

interface Read { id: string; name: string; cards: Card[] }

/** One test of a deck. `onAgain` begins another one. */
export function TestView({ deck, goOn, tell, onLeave, onGoOn, onAgain, onMissed }: { deck: string; /** Straight on with the test that was left. */ goOn?: boolean; tell: Tell; onGoOn: () => void; onLeave: () => void; onAgain: () => void; /** Goes through the cards that were missed. */ onMissed: (cards: Sitting) => void }) {
  const [read, setRead] = useState<Read | null>(null), [error, setError] = useState("");
  const [halfway, setHalfway] = useState<Halfway | null>(null), [setUp, setSetUp] = useState<{ kinds?: Kind[]; count?: number; last?: { had: number; of: number } }>({});
  const [test, setTest] = useState<Halfway | null>(null), [over, setOver] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([call("flashcards.deck.get.v1", { deck }), halfwayOf(deck), marks()]).then(([r, kept, all]) => {
      if (!live) return;
      if (goOn && kept) change(kept);
      setHalfway(kept); setSetUp({ kinds: all.kinds, count: all.count, last: all.decks[deck]?.test });
      setRead({ id: r.deck.id, name: r.deck.name, cards: asAsked(r.cards.filter((c) => !c.paused)) });
    }, (e: unknown) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, [deck]);
  // Kept at each pause, and at once when the view goes.
  const [place] = useState(workspace), now = useRef<Halfway | null>(null), timer = useRef<ReturnType<typeof setTimeout>>();
  const keep = () => { clearTimeout(timer.current); timer.current = undefined; if (now.current && answeredIn(now.current.said)) void keepHalfway(deck, now.current, place); };
  const change = (next: Halfway) => { now.current = next; setTest(next); clearTimeout(timer.current); timer.current = setTimeout(keep, KEEP_MS); };
  useEffect(() => {
    const off = mini.on("lifecycle", ({ state }) => { if (state === "discarding") keep(); });
    return () => { off(); if (timer.current !== undefined) keep(); };
  }, []);
  const finish = () => { clearTimeout(timer.current); timer.current = undefined; now.current = null; void keepHalfway(deck, null); setOver(true); };
  const leave = () => {
    keep();
    const n = test ? answeredIn(test.said) : 0;
    onLeave();
    if (test && n) tell(`Your test is kept, with ${n} of ${test.asked.length} answered.`, async () => onGoOn(), "Go on");
  };

  const slow = useDelayed(!read);
  if (!read) return <div class="column">{error ? <><Top title="Test" back={{ label: "Go back", go: onLeave }} /><ErrorNote error={error} /><div><Button onClick={onLeave}>Go back</Button></div></> : slow && <Skeleton height={320} radius={12} />}</div>;
  if (test && over) return <Score read={read} test={test} last={setUp.last} tell={tell} onLeave={onLeave} onAgain={onAgain} onMissed={onMissed} />;
  if (test) return <Questions name={read.name} test={test} onChange={change} onFinish={finish} onLeave={leave} />;
  return <SetUp read={read} was={setUp} halfway={halfway} onLeave={onLeave} onGoOn={() => halfway && change(halfway)} onStart={(kinds, count) => {
    const asked = testOf(shuffled(read.cards), read.cards, kinds, count, newTag());
    void keepSetUp(deck, kinds, count);
    void keepHalfway(deck, null);
    change({ asked, said: asked.map(() => ""), at: 0 });
  }} />;
}

// ---------------------------------------------------------------- before

function SetUp({ read, was, halfway, onStart, onGoOn, onLeave }: { read: Read; was: { kinds?: Kind[]; count?: number }; halfway: Halfway | null; onStart: (kinds: Kind[], count: number) => void; onGoOn: () => void; onLeave: () => void }) {
  const may = useMemo(() => kindsIn(read.cards), [read]);
  const [kinds, setKinds] = useState<Kind[]>(() => { const some = may.filter((k) => !was.kinds || was.kinds.includes(k)); return some.length ? some : may; });
  const most = cardsFor(read.cards, kinds), counts = most ? countsFor(most) : [], [want, setWant] = useState(was.count ?? 10), count = counts.find((n) => n >= want) ?? counts.at(-1) ?? 0;
  const out = kinds.length ? read.cards.length - most : 0;
  useEffect(() => { mini.ui.setTitle("Flashcards", "Test"); }, []);
  useEscape(onLeave);
  const label = (n: number) => (n === read.cards.length ? `All ${n}` : String(n));
  return (
    <div class="column">
      <Top title="Test" back={{ label: `Back to ${read.name}`, go: onLeave }} />
      <p class="muted test-of"><Words>{read.name}</Words></p>
      {!read.cards.length ? <p>This deck has no cards to ask. Add some, or show a paused one again.</p> : <>
        {halfway && <section class="due-now" aria-label="A test you began">
          <div><p class="due-title">You began a test</p><p class="muted">{`${answeredIn(halfway.said)} of ${halfway.asked.length} answered. A new one takes its place.`}</p></div>
          <Button kind="primary" size="lg" onClick={onGoOn}>Go on</Button>
        </section>}
        {counts.length > 1 && <section class="block"><h2>How many cards</h2><div><Segmented kind="choice" label="How many cards" value={String(count)} onChange={(v) => setWant(Number(v))} items={counts.map((n) => ({ value: String(n), label: label(n) }))} /></div></section>}
        <section class="block"><h2>How they are asked</h2>
          <div class="kinds">{KINDS.map((k) => <Checkbox key={k} checked={kinds.includes(k)} disabled={!may.includes(k)} label={KIND_WORDS[k].title} sub={may.includes(k) ? KIND_WORDS[k].sub : WHY_NOT[k]} onChange={(on) => setKinds(KINDS.filter((x) => (x === k ? on : kinds.includes(x))))} />)}</div>
        </section>
        <p class="muted" role="status">{!kinds.length ? "Choose one way or more." : `${out > 0 ? `${counted(out, "card")} ${out === 1 ? "is" : "are"} left out: too long to choose from. ` : ""}You see how it went at the end. It does not change when your cards come back.`}</p>
        <div class="do"><Button kind={halfway ? undefined : "primary"} size="lg" disabled={!count} onClick={() => onStart(kinds, count)}>{count ? `Start with ${counted(count, "card")}` : "Start"}</Button></div>
      </>}
    </div>
  );
}

// ---------------------------------------------------------------- the questions

function Questions({ name, test, onChange, onFinish, onLeave }: { name: string; test: Halfway; onChange: (next: Halfway) => void; onFinish: () => void; onLeave: () => void }) {
  const { asked, said, at } = test, q = asked[at] as Asked, own = said[at] ?? "", many = asked.length, last = at === many - 1, blank = said.filter((s) => !s.trim()).length;
  const [asking, setAsking] = useState(false), stage = useRef<HTMLElement>(null), bar = useRef<HTMLElement>(null), next = useRef<ReturnType<typeof setTimeout>>();
  const newest = useRef(test);
  newest.current = test;
  const go = (to: number) => { clearTimeout(next.current); if (to >= 0 && to < many) onChange({ ...newest.current, at: to }); };
  const say = (text: string) => { const { said: had, at: n } = newest.current; onChange({ ...newest.current, said: had.map((s, i) => (i === n ? text : s)) }); };
  const end = () => { clearTimeout(next.current); if (newest.current.said.some((s) => !s.trim())) setAsking(true); else onFinish(); };
  const onward = () => (last ? end() : go(at + 1));
  /** A press on an answer is enough: the next question comes by itself. */
  const choose = (text: string) => {
    say(text);
    clearTimeout(next.current);
    if (last) bar.current?.querySelector<HTMLElement>(".onward")?.focus({ preventScroll: true });
    else next.current = setTimeout(() => go(at + 1), NEXT_MS);
  };
  useEffect(() => () => clearTimeout(next.current), []);
  useSettled(stage, at, NEXT_CARD);
  useEffect(() => {
    if (window.scrollY > 0) window.scrollTo(0, 0);
    (q.kind === "type" ? stage.current?.querySelector("textarea") : stage.current)?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => { mini.ui.setTitle("Flashcards", `Test, ${at + 1} of ${many}`); }, [at, many]);
  useEscape(onLeave);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const target = e.target as HTMLElement | null;
    if (asking || e.repeat || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || target?.closest("input, textarea, select, [role=dialog]")) return;
    const n = choiceOf(e), text = n === undefined ? undefined : q.kind === "pick" ? q.choices?.[n] : q.kind === "tf" ? TRUTHS[n]?.said : undefined;
    if (text !== undefined) choose(text);
    else if (e.key === "ArrowLeft") go(at - 1);
    else if (e.key === "ArrowRight") go(at + 1);
    else if (e.key === "Enter" && !target?.closest("button, a")) onward();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  return (
    <div class="review test" data-kind={q.kind} data-long={q.choices?.some((c) => c.length > LONG) || undefined}>
      <h1 class="sr-only">{`Test: ${name}`}</h1>
      <p class="sr-only" id="question-at">{`Question ${at + 1} of ${many}. ${KIND_WORDS[q.kind].ask}.`}</p>
      <header class="review-top">
        <IconButton icon="x" label="Leave the test" shortcut="Esc" onClick={onLeave} />
        <div class="progress">
          <div class="meter" aria-hidden="true"><span style={{ transform: `scaleX(${(many - blank) / many})` }} /></div>
          <span class="num" aria-hidden="true"><Counted text={`${at + 1} of ${many}`} /></span>
        </div>
      </header>
      <section class="stage round-stage" ref={stage} key={at} tabIndex={-1} aria-label="Question" aria-describedby={`question-at question-front${q.kind === "tf" ? " question-claim" : ""}`}>
        <p class="muted from">{KIND_WORDS[q.kind].ask}</p>
        <div class="side" id="question-front" data-size={sizeOf(q.front)} data-many={manyLines(q.front)}><Words lines>{q.front}</Words></div>
        {q.kind === "type" && <TypeBox key={at} back={q.back} text={own} hints={0} onInput={say} onCheck={onward} />}
        {q.kind === "tf" && <div class="side answer" id="question-claim" data-size={sizeOf(q.claim ?? "")} data-many={manyLines(q.claim ?? "")}><Words lines>{q.claim ?? ""}</Words></div>}
      </section>
      {/* Not in the bar: four long answers would take the whole of a small window. */}
      {q.kind === "pick" && <Choices at={String(at)} card={{ tag: "", front: q.front, choices: q.choices ?? [], right: -1 }} pick={own ? q.choices?.indexOf(own) : undefined} shown={false} still={false} onChoose={(i) => { const text = q.choices?.[i]; if (text !== undefined) choose(text); }} />}
      <footer class="answers-bar" ref={bar}>
        {q.kind === "tf" && <fieldset class="answers two truths" aria-label="Is this the answer?">{TRUTHS.map(({ said: v, word }, i) => <button type="button" key={`${at}/${v}`} aria-pressed={own === v} data-own={own === v || undefined} onClick={() => choose(v)}><span class="answer-word">{word}<Kbd silent>{i + 1}</Kbd></span></button>)}</fieldset>}
        <div class="test-nav">
          <Button kind="ghost" icon="left" disabled={at === 0} onClick={() => go(at - 1)}>Back</Button>
          <Button class="onward" kind={last || (q.kind === "type" && own.trim()) ? "primary" : undefined} onClick={onward}>{last ? "See my score" : own.trim() ? "Next" : "Skip"}</Button>
        </div>
      </footer>
      {asking && <Dialog title={`${counted(blank, "question")} ${blank === 1 ? "has" : "have"} no answer yet`} sub="Without one it counts as missed." width={400} onClose={() => setAsking(false)}
        footer={<><Button onClick={() => { setAsking(false); onFinish(); }}>See my score</Button><Button kind="primary" onClick={() => { setAsking(false); go(said.findIndex((s) => !s.trim())); }}>{blank === 1 ? "Answer it" : "Answer them"}</Button></>} />}
    </div>
  );
}

// ---------------------------------------------------------------- after

function Score({ read, test, last, tell, onLeave, onAgain, onMissed }: { read: Read; test: Halfway; last?: { had: number; of: number }; tell: Tell; onLeave: () => void; onAgain: () => void; onMissed: (cards: Sitting) => void }) {
  const first = useMemo(() => test.asked.map((q, n) => mark(q, test.said[n] ?? "", read.cards)), [test, read]);
  /** Typed answers that the person says were right after all: they know best. */
  const [mine, setMine] = useState<ReadonlySet<number>>(new Set()), [whole, setWhole] = useState(false);
  const ok = (n: number) => !!first[n]?.ok || mine.has(n), rows = test.asked.map((q, n) => ({ q, n, m: first[n] as Mark })), of = rows.length, had = rows.filter(({ n }) => ok(n)).length;
  const missed = rows.filter(({ n }) => !first[n]?.ok), right = rows.filter(({ n }) => first[n]?.ok), again = rows.filter(({ n }) => !ok(n));
  const box = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), [begun, setBegun] = useState(false);
  useSettled(box, begun);
  useEffect(() => { setBegun(true); title.current?.focus({ preventScroll: true }); window.scrollTo?.(0, 0); mini.ui.setTitle("Flashcards", "Test finished"); }, []);
  useEffect(() => { void keepScore(read.id, had, of); }, [had]);
  useEscape(onLeave);
  /** With the words the cards have now, and without those that are gone or paused by now. */
  const goThrough = async () => {
    try {
      const r = await call("flashcards.deck.get.v1", { deck: read.id }), ids = new Set(again.map(({ q }) => q.id));
      const items = r.cards.filter((c) => ids.has(c.id) && !c.paused).map((card) => ({ deck: r.deck.id, deckName: r.deck.name, card, ...(r.deck.how ? { how: r.deck.how } : {}) }));
      if (items.length) onMissed(beginAll(shuffled(items))); else tell(ids.size === 1 ? "That card is no longer in this deck, or it is paused." : "Those cards are no longer in this deck, or they are paused.");
    } catch (e) { tell(words(e)); }
  };
  const list = (some: typeof rows, label: string) => (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="marks" aria-label={label}>{some.map(({ q, n, m }) => <Marked key={n} q={q} said={test.said[n] ?? ""} m={m} ok={ok(n)} onCount={m.judged && !m.ok ? () => setMine((all) => { const now = new Set(all); if (!now.delete(n)) now.add(n); return now; }) : undefined} />)}</ul>
  );
  const change = last && last.of > 0 ? ` Last time you had ${last.had} of ${last.of}.` : "";
  return (
    <div class="column finish test-end" ref={box}>
      <header class="top"><h1 ref={title} tabIndex={-1}>You had <CountDone text={`${had} of ${of}`} /></h1></header>
      <div class="score" aria-hidden="true">{rows.map(({ n, m }) => <span key={n} data-is={ok(n) ? "right" : m.blank ? "blank" : "missed"} />)}</div>
      <p>{`${had === of ? "Every answer was right." : ""}${change} This did not change when your cards come back.`.trim()}</p>
      <div class="do">
        {again.length > 0 && <Button kind="primary" onClick={() => void goThrough()}>{again.length === 1 ? "Go through the missed card" : `Go through the ${again.length} missed cards`}</Button>}
        <Button kind={again.length ? undefined : "primary"} onClick={onLeave}>Done</Button>
        <Button onClick={onAgain}>Take another test</Button>
      </div>
      {missed.length > 0 && <section><h2>To look at again</h2>{list(missed, "Cards to look at again")}</section>}
      {right.length > 0 && <section><h2>You had these</h2>{list(whole || right.length <= RIGHT_SHOWN + 2 ? right : right.slice(0, RIGHT_SHOWN), "Cards you had")}{!whole && right.length > RIGHT_SHOWN + 2 && <div><Button kind="ghost" size="sm" onClick={() => setWhole(true)}>{`Show ${right.length - RIGHT_SHOWN} more`}</Button></div>}</section>}
    </div>
  );
}

/** One question with what was said to it and the right answer. */
function Marked({ q, said, m, ok, onCount }: { q: Asked; said: string; m: Mark; ok: boolean; onCount?: () => void }) {
  const truth = q.claim === q.back;
  return (
    <li data-ok={ok || undefined}>
      <span class="mark-sign"><Icon name={ok ? "check" : "x"} size={16} /><span class="sr-only">{ok ? "Right: " : m.blank ? "No answer: " : "Missed: "}</span></span>
      <div class="mark-body">
        <p class="mark-front"><Words lines>{q.front}</Words></p>
        {q.kind === "tf" && <p class="muted mark-line">You were shown: <Words>{q.claim ?? ""}</Words></p>}
        {m.blank ? <p class="muted mark-line">You gave no answer.</p>
          : m.judged ? <TypedLine judged={m.judged} />
          : q.kind === "tf" ? <p class="mark-line">{m.ok ? `You said ${said}, and it is.` : `You said ${said}, but it is ${truth ? "true" : "false"}.`}</p>
          : !m.ok && <p class="mark-line"><span class="muted">You chose: </span><Words>{said}</Words></p>}
        {(m.judged?.verdict !== "right" || m.judged.note) && !(q.kind === "tf" && truth) && <p class="mark-answer"><span class="muted">Answer: </span><AnswerWords judged={m.judged}>{q.back}</AnswerWords></p>}
      </div>
      {onCount && <Button size="sm" pressed={ok} label={`Count as right: ${q.front}`} onClick={onCount}>{ok ? "Counted as right" : "Count as right"}</Button>}
    </li>
  );
}
