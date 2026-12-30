// How learning goes, for every deck or for one: the days studied, where the cards stand, how often they are remembered, what comes on the
// next days, and the cards that keep being forgotten. Everything here is the person's own, also of a deck that is shared.
import { Button, Empty, ErrorNote, ListRow, Select, Skeleton, useDelayed, useKeepFocus, useListMotion } from "@mini/kit";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Library, Tell } from "./App";
import { call, gapsSaved, saveCard, takeBack, words } from "./api";
import { counted, grouped } from "./days";
import { EditCard, editNote } from "./dialogs";
import { Dots, More, Top, useEscape, Words } from "./parts";
import "./progress.css";
import { type Forgotten, REMEMBERED_DAYS, type Report } from "./progress";
import { Bars, Calendar, dateOnly, dayIn, longDay, shortDay } from "./progressCharts";
import type { Item } from "./session";
import type { TeamDecks } from "./useTeamDecks";

const ALL = "";
/** So many of the forgotten cards are in sight before the others are asked for. */
const SHOWN = 5;
/** With fewer than this, one card more or less moves the share too far to be a percentage. */
const ENOUGH = 10;
/** Below this share the reviews are hard work, and fewer new cards help. */
const HARD_BELOW = 0.75;
const YEAR = 360;
const about = (minutes: number) => (minutes ? `, about ${minutes} min` : "");

/** The one large line, and what stands under it. */
function howItStands(r: Report): [string, string] {
  const { days, today, longest } = r.run, known = r.cards.known + r.cards.wellKnown, last = r.days[r.days.length - 1];
  if (!last) return [known ? `${counted(known, "card")} known` : `${counted(r.cards.learning, "card")} begun`, "The days you study show here from your next review on."];
  const answers = today ? `${counted(last.answers, "answer")} today.` : "";
  if (days > 1) return [`${grouped(days)} days in a row`, today ? `${answers}${days === longest ? " This is your longest run." : ""}` : "Not studied yet today. A review before midnight adds the day."];
  if (days === 1) return [today ? "You studied today" : "You studied yesterday", answers || "A review today makes it two days in a row."];
  return ["Ready when you are", `You last studied on ${longDay(dayIn(last.date))}.`];
}

export function ProgressView({ deck, fromDeck, library, stamp, team, tell, refresh, onDeck, onBack, onReview, onAdd, onPractise }: {
  /** One deck, or all when left out. */ deck?: string; /** The way back leads to a deck. */ fromDeck: boolean; library: Library | null; stamp: number; team?: TeamDecks; tell: Tell; refresh: () => Promise<void>; onDeck: (deck?: string) => void; onBack: () => void; onReview: () => void; onAdd: () => void;
  /** Goes through these cards. When they come back stays as it is. */ onPractise: (cards: Item[]) => void;
}) {
  const [data, setData] = useState<{ of: string; report: Report } | null>(null), [error, setError] = useState("");
  const [editing, setEditing] = useState<Forgotten | null>(null), [whole, setWhole] = useState(false), [saved, setSaved] = useState("");
  const root = useRef<HTMLDivElement>(null), wanted = deck ?? ALL;
  useKeepFocus(root);
  useRowStops(root);
  useEscape(onBack);
  useEffect(() => {
    let live = true;
    // The last deck's numbers stay until the others are there: the page does not jump.
    call("flashcards.progress.get.v1", deck ? { deck } : {}).then((report) => { if (live) { setData({ of: wanted, report }); setError(""); } }, (e: unknown) => { if (live) { setData(null); setError(words(e)); } });
    return () => { live = false; };
  }, [deck, stamp]);
  useEffect(() => setWhole(false), [deck]);
  const forgotten = data?.report.forgotten.cards ?? [], rows = whole ? forgotten : forgotten.slice(0, SHOWN);
  useListMotion(root, rows.map((c) => `${c.deck}/${c.id}`), { view: data?.of, ready: !!data });
  const slow = useDelayed(!data);

  const decks = library?.decks ?? [], name = decks.find((d) => d.id === deck)?.name;
  const top = (
    <Top title="Progress" back={{ label: fromDeck ? "Go back" : "All decks", go: onBack }}>
      {(decks.length > 1 || (deck && !name && decks.length > 0)) && <Select ariaLabel="Show the progress of" value={wanted} width="auto" options={[{ value: ALL, label: "All decks" }, ...decks.map((d) => ({ value: d.id, label: d.name }))]} onChange={(d) => onDeck(d || undefined)} />}
    </Top>
  );
  if (!data) {
    return <div class="column progress-page" ref={root} aria-busy={!error}>{top}
      {error ? <><ErrorNote error={error} /><div><Button onClick={onBack}>Go to your decks</Button></div></> : slow && <><Skeleton height={320} radius={16} /><Skeleton height={120} radius={16} /></>}</div>;
  }
  const r = data.report, { cards, remembered } = r, today = dayIn(r.today), begun = cards.learning + cards.known + cards.wellKnown;
  if (!r.days.length && !begun) {
    return (
      <div class="column progress-page" ref={root}>{top}
        <Empty level={2} icon="chart" title={cards.total ? "Nothing to show yet" : "No cards yet"} sub={cards.total ? "Review a few cards, and you see here which days you studied, what you remember, and what comes next." : "Add a few cards and review them. Then you see here how your learning goes."}
          action={r.ready ? <Button kind="primary" onClick={onReview}>{`Review ${counted(r.ready, "card")}`}</Button> : cards.total ? <Button kind="primary" onClick={onBack}>Go to your cards</Button> : <Button kind="primary" onClick={onAdd}>Add cards</Button>} />
      </div>
    );
  }

  const [large, under] = howItStands(r), days = new Map(r.days.map((d) => [dayIn(d.date), d])), since = r.since ? dayIn(r.since) : today;
  const onDay = (day: number) => { const d = days.get(day); return d ? [counted(d.answers, "answer"), d.begun ? counted(d.begun, "new card") : "", d.cameBack ? `${d.remembered} of ${d.cameBack} remembered` : ""].filter(Boolean).join(", ") : "not studied"; };
  const share = remembered.cameBack ? remembered.remembered / remembered.cameBack : 0;
  const ahead = r.ahead.map((d) => ({ day: dayIn(d.date), n: d.cards, words: d.cards ? `${counted(d.cards, "card")}${about(d.minutes)}` : "no cards" })), coming = ahead.reduce((n, d) => n + d.n, 0);
  const most = ahead.slice(1).reduce((a, d) => (d.n > a.n ? d : a), { day: today, n: 0, words: "" });

  async function run(work: () => Promise<void>) {
    try { await work(); } catch (e) { tell(words(e)); }
    await refresh();
  }
  const pause = (c: Forgotten) => run(async () => {
    await call("flashcards.cards.update.v1", { deck: c.deck, card: c.id, paused: true });
    tell("Card paused. It is kept, and not shown in reviews.", () => call("flashcards.cards.update.v1", { deck: c.deck, card: c.id, paused: false }));
  });
  const practise = async (those: readonly Forgotten[]) => {
    try {
      const read = new Map(await Promise.all([...new Set(those.map((c) => c.deck))].map(async (d) => [d, await call("flashcards.deck.get.v1", { deck: d })] as const)));
      const items = those.flatMap((c): Item[] => { const from = read.get(c.deck), card = from?.cards.find((x) => x.id === c.id); return from && card ? [{ deck: c.deck, deckName: from.deck.name, card, ...(from.deck.how ? { how: from.deck.how } : {}) }] : []; });
      if (items.length) onPractise(items); else await refresh();
    } catch (e) { tell(words(e)); }
  };
  const linkOf = (c: Forgotten) => decks.find((d) => d.id === c.deck)?.team, forAll = (c: Forgotten) => { const link = linkOf(c); return link && (team?.key !== link.place || team.mayWrite) ? link : undefined; };

  return (
    <div class="column progress-page" ref={root}>
      {top}
      <section class="progress-card" aria-label="Days studied">
        <div class="stands">
          <div>
            <h2 class="large">{large}</h2>
            <p class="muted">{under}</p>
          </div>
          {r.ready > 0 && <Button kind="primary" size="lg" onClick={onReview}>{`Review ${counted(r.ready, "card")}`}</Button>}
        </div>
        {r.days.length > 0 && <>
          <dl class="facts">
            <div><dt>Longest run</dt><dd class="num">{counted(r.run.longest, "day")}</dd></div>
            <div><dt>Days studied</dt><dd class="num">{grouped(r.days.length)}</dd></div>
            <div><dt>Answers given</dt><dd class="num">{grouped(r.days.reduce((n, d) => n + d.answers, 0))}</dd></div>
          </dl>
          <Calendar today={today} since={since} answers={new Map(r.days.map((d) => [dayIn(d.date), d.answers]))} about={onDay}>{today - since < YEAR ? `Kept since ${dateOnly(since)}.` : "The last year is kept."}</Calendar>
        </>}
      </section>

      <section class="progress-card" aria-label="Your cards">
        <h2>{counted(cards.total - cards.paused, "card")}</h2>
        <Stages cards={cards} />
        {cards.paused > 0 && <p class="muted">{`${counted(cards.paused, "paused card")} ${cards.paused === 1 ? "is" : "are"} not counted.`}</p>}
      </section>

      <div class="progress-pair">
        <section class="progress-card" aria-label="Remembered">
          <h2>Remembered</h2>
          {remembered.cameBack ? <p class="figure"><strong class="num">{remembered.cameBack < ENOUGH ? `${remembered.remembered} of ${remembered.cameBack}` : `${Math.round(100 * share)}%`}</strong> <span class="muted">{remembered.cameBack < ENOUGH ? "known cards that came back" : `of ${counted(remembered.cameBack, "known card")} that came back`}</span></p>
            : <p class="muted">Cards you know come back after a day or more. How many of them you remember shows here.</p>}
          {(remembered.cameBack > 0 || coming > 0) && <Bars label={`Remembered and forgotten on each of the last ${REMEMBERED_DAYS} days`} today={today} bars={Array.from({ length: REMEMBERED_DAYS }, (_, i) => {
            const day = today - REMEMBERED_DAYS + 1 + i, d = days.get(day), came = d?.cameBack ?? 0, kept = d?.remembered ?? 0;
            return { day, n: kept, rest: came - kept, words: came ? `${kept} of ${came} remembered` : remembered.since && day < dayIn(remembered.since) ? "not counted yet" : "none came back" };
          })}>{remembered.since ? `Counted since ${dateOnly(dayIn(remembered.since))}.` : `The last ${REMEMBERED_DAYS} days.`}{remembered.cameBack >= ENOUGH * 2 && share < HARD_BELOW && " Fewer new cards a day make it easier."}</Bars>}
          {remembered.cameBack > 0 && <p class="keys muted" aria-hidden="true"><span><span class="key" />Remembered</span><span><span class="key" data-rest />Forgotten</span></p>}
        </section>
        <section class="progress-card" aria-label="Coming up">
          <h2>Coming up</h2>
          {coming ? <>
            <p class="figure"><strong class="num">{grouped(Math.max(1, Math.round(coming / ahead.length)))}</strong> <span class="muted">{`${coming / ahead.length < 1.5 ? "card" : "cards"} a day, over the next ${ahead.length / 7} weeks`}</span></p>
            <Bars label={`Cards on each of the next ${ahead.length} days`} today={today} bars={ahead}>{most.n ? `Most on ${shortDay(most.day)}: ${most.words}.` : "Only today has cards."}</Bars>
            <p class="muted">Later days are a guess: your answers move cards.</p>
          </> : <p class="muted">{`No card comes back in the next ${ahead.length / 7} weeks.`}</p>}
        </section>
      </div>

      {forgotten.length > 0 && (
        <section class="often" aria-label="Often forgotten">
          <div class="often-head">
            <div><h2>Often forgotten</h2><p class="muted">A shorter question, or an example on the back, often helps.</p></div>
            <Button icon="layers" onClick={() => void practise(forgotten)}>{forgotten.length === 1 ? "Practise it" : `Practise these ${forgotten.length}`}</Button>
          </div>
          <p class="sr-only" role="status">{saved}</p>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="rows mini-home-list forgotten" onKeyDown={moveRows} aria-label="Cards that are often forgotten">
            {rows.map((c) => (
              <li key={`${c.deck}/${c.id}`} data-flip-key={`${c.deck}/${c.id}`}>
                <ListRow size="lg" data-col="open" title={<Words>{c.front}</Words>} sub={<><span class="narrow">{`Forgotten ${c.times} times · `}</span><Dots facts={[<Words>{c.back}</Words>, ...(!deck && decks.length > 1 ? [<Words>{c.deckName}</Words>] : [])]} /></>} tip={`${c.front}\n${c.back}`} meta={<span class="num">{`Forgotten ${c.times} times`}</span>} onClick={() => setEditing(c)}
                  actions={<span data-col="menu"><More row label={`More for ${c.front}`} items={[
                    { label: "Edit card", icon: "edit", onSelect: () => setEditing(c) },
                    { label: "Practise this card", icon: "layers", onSelect: () => void practise([c]) },
                    { label: "Pause card", icon: "pause", onSelect: () => void pause(c) },
                  ]} /></span>} />
              </li>
            ))}
          </ul>
          {!whole && forgotten.length > SHOWN && <div><Button onClick={() => setWhole(true)}>{`Show all ${forgotten.length}`}</Button></div>}
          {whole && r.forgotten.total > forgotten.length && <p class="muted">{`And ${grouped(r.forgotten.total - forgotten.length)} more. These are the ones forgotten most.`}</p>}
        </section>
      )}
      {editing && <EditCard card={editing} sub={forAll(editing) ? editNote(forAll(editing)?.where, undefined) : undefined} onClose={() => setEditing(null)} onSave={async (sides, changed, more) => {
        const { undo } = await saveCard(editing.deck, editing, changed, more);
        if (more.length) tell(gapsSaved(more.length), () => takeBack(undo));
        team?.did(linkOf(editing)?.id, "changed a card");
        setEditing(null); setSaved(`Saved: ${sides.front}`);
        await refresh();
      }} />}
    </div>
  );
}

const STAGES = [["new", "New", "Not seen yet"], ["learning", "Being learned", "Back within minutes"], ["known", "Known", "Back within 3 weeks"], ["wellKnown", "Well known", "Back after 3 weeks or more"]] as const;
/** The four stages as one bar, from the lightest to the deepest, and each in words with its number. */
function Stages({ cards }: { cards: Report["cards"] }) {
  const all = Math.max(1, cards.total - cards.paused);
  return (
    <>
      <div class="stages" aria-hidden="true">{STAGES.map(([key]) => cards[key] > 0 && <span key={key} data-stage={key} style={{ flexGrow: cards[key] / all }} />)}</div>
      <dl class="stage-words">{STAGES.map(([key, name, what]) => <div key={key}><dt><span class="key" data-stage={key} aria-hidden="true" />{name}</dt><dd><strong class="num">{grouped(cards[key])}</strong><span class="muted">{what}</span></dd></div>)}</dl>
    </>
  );
}
