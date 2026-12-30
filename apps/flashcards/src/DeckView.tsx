import { mini } from "@mini/sdk";
import { Button, EmptyPanel, ErrorNote, SearchField, ListRow, RemindMeDialog, Select, Skeleton, useAutoChunk, useDelayed, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { askAgent, AskAgent, updatePrompt } from "./AskAgent";
import { call, gapsSaved, openSource, saveCard, takeBack, words } from "./api";
import type { Undo } from "./worker";
import { HowChoice } from "./AnswerView";
import { AskCheck, AskedLine, SeeCheck, useAsked, useListed } from "./CheckView";
import { isAsked } from "./checks";
import { capital, counted, dayOf } from "./days";
import { Before, TakenOutCards, useEarlier } from "./EarlierView";
import { ExampleLine, isExample } from "./FirstDeck";
import { at, type Card, type CardRow, type DeckRow, findCards, type How, MORE_NEW } from "./decks";
import { deleteDeck, renameDeck } from "./deckRow";
import { EditCard, editNote, ExportDeck, MoveCards, RenameDeck } from "./dialogs";
import { Found } from "./found";
import { Counted, useScrolledOn } from "./motion";
import { KnowByLine, OwnDayLine, SetDay, SetOwnDay } from "./KnowBy";
import { NewsLine, useNews } from "./News";
import { More, type MoreItem, Top, useEscape, Words } from "./parts";
import { CHOICES, LATE_MS } from "./round";
import { OwnRounds, OwnUntil } from "./OwnRound";
import { PlanRound, RoundPlans } from "./RoundPlans";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";
import { comesBack } from "./schedule";
import { kindWord, sourceTitle } from "./source";
import type { SourceState } from "./suggestRun";
import type { Waiting } from "./suggest";
import { WaitingLine } from "./SuggestView";
import { plannedWords, SetTime, useNear, usePlanned } from "./TimeView";
import { LiveRounds, SharedNote, ShareDeck, StopSharing } from "./TeamView";
import type { TeamDecks } from "./useTeamDecks";
import { Together, type Way } from "./TogetherView";
import { useWays } from "./useWays";
import { AnswerCards, WantedLine } from "./WantedView";
import { LeaveWay } from "./WaysView";
import { SetPage } from "./PageView";
import { Practise, type PractiseWay } from "./PractiseView";
import { ordered, ORDERS, SeveralBar, Tick, useOrder } from "./Several";

type Open = { kind: "edit" | "way" | "ask" | "check" | "page"; card: Card } | { kind: "rename" | "export" | "share" | "stop" | "plan" | "by" | "own" | "out" | "together" | "answer" | "time" | "practise" | "remind" } | { kind: "move"; cards: Card[] } | null;
/** From this many cards on, a deck has a search box. */
export const SEARCH_FROM = 8;
/** So many go in one change. */
const PART = 200;
/** One change for many cards, some at a time, until all are done or one answers why it stopped. What fails before any was changed is thrown. */
async function inParts<T>(list: readonly T[], work: (some: T[]) => Promise<string | undefined>): Promise<string | undefined> {
  for (let i = 0; i < list.length; i += PART) {
    try { const stopped = await work(list.slice(i, i + PART)); if (stopped) return stopped; } catch (e) { if (!i) throw e; return words(e); }
  }
  return undefined;
}

const newsMeta = (what: "added" | "changed" | undefined, who: string | undefined) => <>{what === "changed" ? "Changed" : "Added"}{who && <> by <bdi>{who}</bdi></>}</>;

/** One deck: its cards, and what can be done with them. */
export function DeckView({ id, stamp, decks, team, limit, tell, refresh, onBack, onReview, onAll, onProgress, onRound, onOwn, onTake, onJoin, onAdd, onExport, waiting, onCheck, justKept, card: asksFor, practise, onPractise }: {
  id: string; stamp: number; decks: DeckRow[]; team?: TeamDecks; /** How many new cards a day the person chose. */ limit: number; tell: Tell; refresh: () => Promise<void>; onBack: () => void; onReview: () => void; /** Every card, due or not. */ onAll: () => void; onProgress: () => void; onRound: (deck: DeckRow) => Promise<void>; /** Starts one that people take in their own time, until `day`. */ onOwn: (deck: DeckRow, day: number) => Promise<void>; onTake: (round: { id: string; name: string }) => void; onJoin: (round: { id: string; name: string }) => void; onAdd: (how: "one" | "list") => void; onExport: () => void;
  /** Cards for this deck that wait to be checked. */ waiting: readonly Waiting[]; onCheck: (id: string) => void; /** Cards were just made from a source: a time to review them is offered. */ justKept?: boolean; /** The card it was opened for, by its id: it is there to be changed. */ card?: string; /** Opens with the ways to practise it. */ practise?: boolean; onPractise: (way: PractiseWay) => void;
}) {
  const [data, setData] = useState<{ deck: DeckRow; cards: CardRow[] } | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open>(null);
  /** For a screen reader only: a card saved here is seen in its row. */
  const [saved, setSaved] = useState("");
  /** Only the cards that others added or changed, that somebody asks about, or that are paused. */
  const [part, setPart] = useState<"news" | "asked" | "paused" | null>(null);
  /** The cards chosen, by their ids, while several are being chosen. */
  const [picks, setPicks] = useState<ReadonlySet<string> | null>(null), [changing, setChanging] = useState(false), lastPick = useRef("");
  const [order, setOrder] = useOrder();
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLDivElement>(null);
  const ways = useWays(team, data?.deck.team), earlier = useEarlier(team, data?.deck.team, data?.cards);
  const stopPicking = () => setPicks(null);
  useKeepFocus(root);
  useRowStops(root);
  // In the search, Escape empties it first. A menu or a dialog has taken the key before it gets here.
  useEscape(() => { if (query && search.current?.contains(document.activeElement)) setQuery(""); else if (picks) stopPicking(); else onBack(); });

  useEffect(() => {
    let live = true;
    call("flashcards.deck.get.v1", { deck: id }).then((d) => { if (live) { setData(d); setError(""); } }, (e: unknown) => { if (live) { setData(null); setError(words(e)); } });
    return () => { live = false; };
  }, [id, stamp]);

  // A note a card is from is read again when the deck opens: what it no longer says is worth a look.
  const [sources, setSources] = useState<SourceState[]>([]), fromNotes = !!data?.cards.some((c) => c.source?.kind === "note" && c.source.quote);
  useEffect(() => {
    if (!fromNotes) { setSources([]); return; }
    let live = true;
    call("flashcards.sources.check.v1", { deck: id }).then((r) => { if (live) setSources(r.sources); }, () => {});
    return () => { live = false; };
  }, [id, stamp, fromNotes]);
  const near = useNear(), [times, setTimes] = useState(0), planned = usePlanned(near, id, times);

  const standing = data ? team?.of(data.deck) : undefined, news = useNews(id, data?.cards, standing);
  const asked = useAsked(data?.deck.team && { id: data.deck.team.id, name: data.deck.name }, data?.cards, ways, team, !standing || standing.behind);
  const wanted = data && ways ? ways.wanted(data.cards.map((c) => c.front)) : [], link = data?.deck.team;
  useListed(!!data && !!ways?.mayWrite && !!team?.ready && !!standing && !standing.behind, link?.id, wanted.length, link && team ? team.openOf(link.id) : 0, () => link && team?.setOpen(link.id, data.deck.name, wanted.length));
  const resting = data?.cards.filter((c) => c.paused) ?? [];
  const only = part === "news" ? news && part : (part === "paused" ? resting : asked.cards).length ? part : null, listed = only === "news" ? news?.cards : only === "paused" ? resting : only ? asked.cards : data?.cards;
  const found = useMemo(() => ordered(findCards(listed ?? [], query), order), [data, query, only, listed?.length, order]);
  const chunk = useAutoChunk(found.length, { resetKey: `${only} ${query} ${order}` });
  // "empty" and "cards" are two pages of one deck; a card added, deleted or put back moves among the others.
  useListMotion(root, found.slice(0, chunk.shown).map((c) => c.id), { view: data?.cards.length ? "cards" : "empty", ready: !!data, still: useScrolledOn(found.length, chunk.shown) });

  // Found from the list of decks: straight to its words, once.
  const opened = useRef(false);
  useEffect(() => { if (practise && data?.cards.some((c) => !c.paused)) setOpen({ kind: "practise" }); }, [practise, !data]);
  useEffect(() => {
    if (!asksFor || !data || opened.current) return;
    opened.current = true;
    const card = data.cards.find((c) => c.id === asksFor);
    if (card) setOpen({ kind: "edit", card });
  }, [data, asksFor]);
  const picking = !!picks;
  // The focus goes to the list as the choosing begins, and back to it when it ends.
  const firstPick = useRef(true);
  useEffect(() => {
    if (firstPick.current) { firstPick.current = false; return; }
    (root.current?.querySelector<HTMLElement>(`.cards [data-card="${CSS.escape(lastPick.current)}"]`) ?? root.current?.querySelector<HTMLElement>(".cards [data-card]"))?.focus();
  }, [picking]);

  // Read in a moment as a rule: a skeleton for two frames would only flash inside the page that settles.
  const slow = useDelayed(!data);
  if (!data) {
    return <div class="column" ref={root}><Top title={decks.find((d) => d.id === id)?.name ?? "Deck"} back={{ label: "All decks", go: onBack }} />
      {error ? <><ErrorNote error={error} /><div><Button onClick={onBack}>Go to your decks</Button></div></> : slow && <><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /></>}</div>;
  }
  const { deck, cards } = data;
  const now = at(Date.now());
  const inUse = cards.some((c) => !c.paused);
  const others = decks.filter((d) => d.id !== id);
  const where = deck.team?.where;
  /** What is changed here changes for others too. Not for someone who may only look. */
  const forAll = !!deck.team && (team?.key !== deck.team.place || team.mayWrite);

  /** Do something, then read again. A refusal is said where the person looks for the result. */
  async function run(work: () => Promise<void>) {
    try { await work(); } catch (e) { tell(words(e)); }
    await refresh();
  }
  const pause = (card: Card) => run(async () => {
    const paused = !card.paused;
    await call("flashcards.cards.update.v1", { deck: id, card: card.id, paused });
    tell(paused ? "Card paused. It is kept, and not shown in reviews." : "Card is shown again.", () => call("flashcards.cards.update.v1", { deck: id, card: card.id, paused: !paused }));
  });
  const remove = (card: Card) => run(async () => {
    const { removed } = await call("flashcards.cards.delete.v1", { deck: id, cards: [card.id] });
    team?.did(deck.team?.id, "took a card out");
    tell(forAll ? `Card deleted for everyone in ${where}.` : "Card deleted.", async () => { await call("flashcards.cards.restore.v1", { deck: id, cards: removed }); team?.did(deck.team?.id, "put a card back"); });
  });
  const removeDeck = () => run(async () => {
    await deleteDeck(deck, tell);
    onBack();
  });
  const leave = () => run(async () => {
    await team?.leave(deck);
    tell(`${deck.name} is only yours now. What changes in ${where} no longer comes in.`, () => team?.rejoin(deck) ?? Promise.resolve());
  });
  const sharing: MoreItem[] = !team ? [] : !deck.team
    ? (team.mayWrite && cards.length ? [{ label: `Share with ${team.place}`, icon: "share", onSelect: () => setOpen({ kind: "share" }) }] : [])
    : standing?.mine && team.mayWrite ? [{ label: "Stop sharing", icon: "lock", onSelect: () => setOpen({ kind: "stop" }) }]
      : [{ label: "Keep my own copy", icon: "user", onSelect: leave }];
  const mayAsk = !!team?.mayWrite && deck.team?.place === team.key && cards.length >= CHOICES, mayStart = mayAsk && !team.rounds.some((r) => r.id === deck.team?.id);
  const own = team?.ownRounds.find((r) => r.id === deck.team?.id && r.day >= dayOf(Date.now()));
  const plan = team?.plans.find((p) => p.id === deck.team?.id && p.at + LATE_MS > Date.now());
  const together: Way[] = [
    ...(mayStart ? [{ key: "now", icon: "play" as const, title: "Start a live round", sub: "Everyone answers the same card at the same time.", go: () => { setOpen(null); void run(() => onRound(deck)); } }] : []),
    ...(mayStart && !plan ? [{ key: "time", icon: "clock" as const, title: "Set a time for a live round", sub: "Everyone sees when it is, so they can be there.", go: () => setOpen({ kind: "plan" }) }] : []),
    ...(mayAsk && !own ? [{ key: "own", icon: "cal" as const, title: "Start a round for any time", sub: "Each person answers when it suits them, until a day you choose.", go: () => setOpen({ kind: "own" }) }] : []),
  ];
  const withTeam: MoreItem[] = [
    ...(together.length > 1 ? [{ label: "Answer cards together", icon: "play" as const, onSelect: () => setOpen({ kind: "together" }) }] : together.map((w) => ({ label: w.title, icon: w.icon, onSelect: w.go }))),
    ...(team?.mayWrite && cards.length && deck.team?.place === team.key && !team.dayFor(deck.team.id) ? [{ label: "Set a day to know it by", icon: "cal" as const, onSelect: () => setOpen({ kind: "by" }) }] : []),
    ...(earlier.out.length ? [{ label: "Cards taken out", icon: "history" as const, onSelect: () => setOpen({ kind: "out" }) }] : []),
    ...sharing,
  ];
  const chosen = picks ? cards.filter((c) => picks.has(c.id)) : [];
  /** With Shift, everything from the last one on. */
  const pick = (card: Card, upTo: boolean) => {
    const had = picks ?? new Set<string>(), next = new Set(had), ids = found.map((c) => c.id), from = ids.indexOf(lastPick.current), to = ids.indexOf(card.id);
    if (upTo && from >= 0) for (const c of ids.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(c);
    else if (!next.delete(card.id)) next.add(card.id);
    lastPick.current = card.id;
    setPicks(next);
  };
  /** One change for all that are chosen. The choosing ends with it, so that the next press opens a card again. */
  const several = async (work: () => Promise<void>) => {
    if (changing) return;
    setChanging(true);
    await run(async () => { await work(); setPicks(null); });
    setChanging(false);
  };
  const pauseSeveral = () => several(async () => {
    const paused = !chosen.every((c) => c.paused), those = chosen.filter((c) => !!c.paused !== paused);
    const set = async (to: boolean) => { for (const c of those) await call("flashcards.cards.update.v1", { deck: id, card: c.id, paused: to }); };
    await set(paused);
    tell(paused ? `${counted(those.length, "card")} paused. ${those.length === 1 ? "It is" : "They are"} kept, and not shown in reviews.` : `${counted(those.length, "card")} ${those.length === 1 ? "is" : "are"} shown again.`, () => set(!paused));
  });
  const removeSeveral = () => several(async () => {
    const back: Undo[] = [];
    let n = 0;
    const stopped = await inParts(chosen, async (some) => {
      const r = await call("flashcards.cards.delete.v1", { deck: id, cards: some.map((c) => c.id) });
      n += r.removed.length;
      if (r.undo) back.unshift(r.undo);
      return r.stopped;
    });
    team?.did(deck.team?.id, "took a card out");
    tell(`${counted(n, "card")} deleted${forAll ? ` for everyone in ${where}` : ""}${stopped ? `, then it stopped. ${stopped}` : "."}`, putBack(back, () => team?.did(deck.team?.id, "put a card back")));
  });
  /** What came back stays back when it stops half way, and Undo is offered again for the rest. */
  const putBack = (back: Undo[], done?: () => void) => async (): Promise<void> => {
    try { for (let undo = back[0]; undo; undo = back[0]) { await takeBack([undo]); back.shift(); } } catch (e) { tell(words(e), putBack(back, done)); return; }
    done?.();
  };
  const answerAs = (how: How) => run(async () => { setData({ ...data, deck: { ...deck, how: how === "flip" ? undefined : how } }); await call("flashcards.deck.how.v1", { deck: id, how }); });
  const more = () => run(async () => { await call("flashcards.review.more.v1", { deck: id }); onReview(); });

  // One line at a time: cards that wait come before a note that changed.
  const changed = waiting.length ? undefined : sources.find((s) => s.stale?.length), stale = changed?.stale?.length ?? 0;
  const needed = <WantedLine wanted={wanted} me={ways?.me ?? ""} mayWrite={!!ways?.mayWrite} onOpen={() => setOpen({ kind: "answer" })} />;

  return (
    <div class="column" ref={root}>
      <Top title={deck.name} back={{ label: "All decks", go: onBack }}>
        <Button icon="plus" onClick={() => onAdd("one")}>Add cards</Button>
        <More label="More" items={[
          { label: "Paste a list", icon: "list", onSelect: () => onAdd("list") },
          ...(inUse ? [{ label: "Go through all cards", icon: "layers" as const, onSelect: onAll }, { label: "Practise", icon: "puzzle" as const, onSelect: () => setOpen({ kind: "practise" }) }] : []),
          ...(cards.length ? [{ label: "Progress", icon: "chart" as const, onSelect: onProgress }] : []),
          ...(cards.length > 1 && !picks ? [{ label: "Choose several cards", icon: "check" as const, onSelect: () => { lastPick.current = ""; setPicks(new Set()); } }] : []),
          ...(resting.length && resting.length < cards.length && only !== "paused" ? [{ label: `Show ${counted(resting.length, "paused card")}`, icon: "pause" as const, onSelect: () => { setQuery(""); setPart("paused"); } }] : []),
          ...(cards.length ? [{ label: "Copy as text", icon: "copy" as const, onSelect: () => setOpen({ kind: "export" }) }, { label: "Export", icon: "download" as const, onSelect: onExport }] : []),
          ...(inUse && near.plan ? [{ label: "Set a time to review", icon: "clock" as const, onSelect: () => setOpen({ kind: "time" }) }] : []),
          { label: "Remind me about it…", icon: "bell" as const, onSelect: () => setOpen({ kind: "remind" }) },
          ...(inUse && !deck.team && !deck.own ? [{ label: "Set a day to know it by", icon: "cal" as const, onSelect: () => setOpen({ kind: "by" }) }] : []),
          { label: "Rename deck", icon: "edit", onSelect: () => setOpen({ kind: "rename" }) },
          ...withTeam.map((m, i) => (i ? m : { ...m, apart: true })),
          { label: "Delete deck", icon: "trash", danger: true, onSelect: removeDeck },
        ]} />
      </Top>
      <SharedNote deck={deck} team={team} />
      {isExample(deck) && <ExampleLine onRemove={removeDeck}>This is an example to try.</ExampleLine>}
      <WaitingLine waiting={waiting} onCheck={onCheck} />
      {team && deck.team?.place === team.key && <LiveRounds team={team} only={deck.team.id} onJoin={onJoin} />}
      {team && deck.team?.place === team.key && <RoundPlans team={team} only={deck.team.id} when="today" tell={tell} onStart={() => (mayStart ? () => run(() => onRound(deck)) : undefined)} />}
      {team && deck.team?.place === team.key && <OwnRounds team={team} only={deck.team.id} tell={tell} onOpen={onTake} onChange={() => setOpen({ kind: "own" })} />}
      {cards.length === 0 && needed}
      {cards.length === 0 ? (
        <EmptyPanel title="No cards in this deck yet" body="Add the first one, or paste a list." action={{ label: "Add cards", onClick: () => onAdd("one") }} secondary={{ label: "Paste a list", onClick: () => onAdd("list") }}><AskAgent deck={deck.name} tell={tell} /></EmptyPanel>
      ) : (
        <>
          <section class="due-now" aria-label="Ready to review">
            <div>
              <p class="due-title">{deck.ready ? "Ready to review" : "Nothing to review now"}</p>
              <p class="muted">{[deck.next ? `${deck.ready ? "After that, " : "Next: "}${deck.next}.` : "", planned ? `Time to review set for ${plannedWords(planned)}.` : "", !deck.ready && deck.newWaiting ? `${counted(deck.newWaiting, "new card")} left to begin.` : ""].filter(Boolean).join(" ")}</p>
            </div>
            {deck.ready > 0 ? <Button kind="primary" size="lg" onClick={onReview}><span><Counted text={`Review ${counted(deck.ready, "card")}`} /></span></Button>
              : deck.newWaiting > 0 ? <Button size="lg" onClick={more}>{`Learn ${Math.min(MORE_NEW, deck.newWaiting)} more now`}</Button>
              : inUse && <Button size="lg" onClick={onAll}>Go through all cards</Button>}
            {inUse && <HowChoice value={deck.how ?? "flip"} onChange={answerAs} />}
          </section>
          {team && deck.team?.place === team.key && <RoundPlans team={team} only={deck.team.id} when="later" tell={tell} />}
          {team && deck.team?.place === team.key && <KnowByLine deck={deck} team={team} limit={limit} tell={tell} refresh={refresh} onChange={() => setOpen({ kind: "by" })} />}
          <OwnDayLine deck={deck} limit={limit} tell={tell} refresh={refresh} onChange={() => setOpen({ kind: "by" })} />
          {justKept && near.plan && !planned && !waiting.length && <div class="news"><p>Do you want a time to review these cards?</p><Button size="sm" onClick={() => setOpen({ kind: "time" })}>Set a time</Button></div>}
          {changed && <div class="news"><p role="status"><Words>{`“${sourceTitle(changed.source)}”`}</Words>{` changed. ${counted(stale, "card")} may be out of date.`}</p><Button size="sm" onClick={() => askAgent(updatePrompt(sourceTitle(changed.source), deck.name), tell)}>Ask the Agent to update</Button></div>}
          {news && <NewsLine news={news} all={cards.length} only={only === "news"} onOnly={(on) => setPart(on ? "news" : null)} />}
          {needed}
          {only === "paused" && <div class="news"><p>{`${counted(resting.length, "card")} ${resting.length === 1 ? "is" : "are"} paused: kept, and not shown in reviews.`}</p><Button size="sm" onClick={() => setPart(null)}>Show all cards</Button></div>}
          <AskedLine asked={asked} me={ways?.me ?? ""} all={cards.length} only={only === "asked"} onOnly={(on) => setPart(on ? "asked" : null)} />
          <div class="list-head" ref={search}>
            <h2><Counted text={query.trim() ? `${counted(found.length, "card")} found` : only ? `${counted(found.length, "card")} of ${cards.length}` : counted(cards.length, "card")} /></h2>
            {cards.length >= SEARCH_FROM && <Select ariaLabel="Order of the cards" value={order} options={ORDERS} onChange={setOrder} width="auto" />}
            {cards.length >= SEARCH_FROM && <SearchField label="Search this deck" value={query} onInput={setQuery} />}
          </div>
          {/* Nothing found is said by the panel below. */}
          <p class="sr-only" role="status">{query.trim() && found.length ? `${counted(found.length, "card")} found` : only ? `${counted(found.length, "card")} of ${cards.length}` : saved}</p>
          {found.length === 0 && <EmptyPanel size="compact" announce title="No card has those words" secondary={{ label: "Clear search", onClick: () => { setQuery(""); search.current?.querySelector("input")?.focus(); } }} />}
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="rows mini-home-list cards" onKeyDown={moveRows} aria-label={`Cards in ${deck.name}`}>
            {found.slice(0, chunk.shown).map((c) => { const q = asked.of(c), open = isAsked(q); return (
              <li key={c.id} data-flip-key={c.id}>
                <ListRow size="lg" data-col="open" title={<Found query={query}>{c.front}</Found>} sub={<Found query={query}>{c.back}</Found>} tip={`${c.front}\n${c.back}`} meta={only === "news" ? newsMeta(news?.of(c), standing?.who(c.shared?.id ?? "")) : open ? "To check" : c.paused ? "Paused" : capital(comesBack(c.plan, now))}
                  data-card={c.id} lead={picks ? <Tick on={picks.has(c.id)} /> : undefined} selected={picks?.has(c.id)} aria-pressed={picks ? picks.has(c.id) : undefined}
                  onClick={(e) => (picks || e.shiftKey || e.ctrlKey || e.metaKey ? pick(c, e.shiftKey) : setOpen({ kind: open && ways?.mayWrite ? "check" : "edit", card: c }))}
                  actions={picks ? undefined : <span data-col="menu"><More row label={`More for ${c.front}`} items={[
                    { label: "Edit card", icon: "edit", onSelect: () => setOpen({ kind: "edit", card: c }) },
                    ...(c.source ? [{ label: `See it in the ${kindWord(c.source)}`, icon: "link" as const, onSelect: () => c.source && openSource(c.source, tell) }] : []),
                    ...(ways?.mayWrite && c.shared ? [{ label: "A way to remember it", icon: "chat" as const, onSelect: () => setOpen({ kind: "way", card: c }) }, ...(open ? [] : [{ label: "Ask if it is still right", icon: "flag" as const, onSelect: () => setOpen({ kind: "ask", card: c }) }]), { label: ways.pageOf(c.shared.id) ? "Change the web page" : "Add the web page it is from", icon: "globe" as const, onSelect: () => setOpen({ kind: "page", card: c }) }] : []),
                    { label: c.paused ? "Show again" : "Pause card", icon: c.paused ? "play" : "pause", onSelect: () => pause(c) },
                    ...(!deck.team ? [{ label: "Move to another deck", icon: "move" as const, onSelect: () => setOpen({ kind: "move", cards: [c] }) }] : []),
                    { label: "Delete card", icon: "trash", danger: true, onSelect: () => remove(c) },
                  ]} /></span>} />
              </li>
            ); })}
          </ul>
          {chunk.hasMore && <div ref={chunk.sentinelRef} class="sentinel" aria-hidden="true" />}
          {picks && <SeveralBar cards={chosen} of={found.length} busy={changing} onAll={() => setPicks(new Set([...picks, ...found.map((c) => c.id)]))} onMove={deck.team ? undefined : () => setOpen({ kind: "move", cards: chosen })} onPause={pauseSeveral} onDelete={removeSeveral} onDone={stopPicking} />}
        </>
      )}
      {open?.kind === "edit" && <EditCard card={open.card} sub={forAll ? editNote(where, open.card.shared && standing?.who(open.card.shared.id)) : undefined} below={(use) => <Before former={earlier.of(open.card)} me={team?.me ?? ""} onUse={use} />} onClose={() => setOpen(null)} onSave={async (sides, changed, more) => {
        const { undo } = await saveCard(id, open.card, changed, more);
        team?.did(deck.team?.id, "changed a card");
        setOpen(null);
        if (more.length) tell(gapsSaved(more.length), () => takeBack(undo));
        setSaved(`Saved: ${sides.front}`);
        await refresh();
      }} />}
      {open?.kind === "way" && ways && open.card.shared && <LeaveWay card={open.card.shared.id} front={open.card.front} ways={ways} onClose={() => setOpen(null)} onLeft={(text, before) => {
        const id = open.card.shared?.id ?? "";
        setOpen(null);
        if (text !== before) tell(text ? `Saved. Others see it with the answer to ${open.card.front}.` : "Removed.", () => ways.leave(id, before));
      }} />}
      {open?.kind === "page" && ways && open.card.shared && <SetPage card={open.card.shared.id} front={open.card.front} ways={ways} onClose={() => setOpen(null)} onSet={(now, undo) => { setOpen(null); tell(now ? `Saved. Others can open it from the answer to ${open.card.front}.` : "Removed.", undo); }} />}
      {open?.kind === "ask" && ways && open.card.shared && <AskCheck card={{ ...open.card, id: open.card.shared.id }} ways={ways} onClose={() => setOpen(null)} onAsked={(undo) => { setOpen(null); tell("Asked. Others see it with the answer.", undo); }} />}
      {open?.kind === "check" && ways && open.card.shared && <SeeCheck card={{ ...open.card, id: open.card.shared.id }} ways={ways} tell={tell} onClose={() => setOpen(null)} onEdit={() => setOpen({ kind: "edit", card: open.card })} />}
      {open?.kind === "move" && <MoveCards cards={open.cards} decks={others} all={decks} onClose={() => setOpen(null)} onMove={async (to, create) => {
        const back: Undo[] = [];
        let there = { id: to, name: to }, n = 0;
        const stopped = await inParts(open.cards, async (some) => {
          const r = await call("flashcards.cards.move.v1", { deck: id, cards: some.map((c) => c.id), to: back.length ? there.id : to, ...(create && !back.length ? { create } : {}) });
          there = r.deck; n += r.cards.length;
          back.unshift(r.undo);
          return r.stopped;
        });
        setOpen(null); setPicks(null);
        tell(`Moved ${open.cards.length === 1 ? "" : `${counted(n, "card")} `}to ${there.name}${stopped ? `, then it stopped. ${stopped}` : "."}`, putBack(back));
        await refresh();
      }} />}
      {open?.kind === "rename" && <RenameDeck name={deck.name} onClose={() => setOpen(null)} onSave={async (name) => {
        await renameDeck(deck, name, tell);
        setOpen(null);
        await refresh();
      }} />}
      {open?.kind === "remind" && <RemindMeDialog what={{ text: `Review ${deck.name}`, about: { app: mini.app.id, params: { deck: id }, ...(mini.context.workspace ? { workspace: mini.context.workspace } : {}) } }}
        invoke={mini.invoke} onClose={() => setOpen(null)} onSet={(said) => tell(said)} />}
      {open?.kind === "time" && <SetTime deck={{ id, name: deck.name }} ready={deck.ready} near={near} tell={tell} onReview={onReview} onSet={() => setTimes((n) => n + 1)} onClose={() => setOpen(null)} />}
      {open?.kind === "answer" && ways && <AnswerCards deck={id} wanted={wanted} ways={ways} tell={tell} refresh={refresh} onClose={() => setOpen(null)} />}
      {open?.kind === "practise" && <Practise deck={{ id, name: deck.name }} cards={cards.filter((c) => !c.paused)} onStart={onPractise} onClose={() => setOpen(null)} />}
      {open?.kind === "together" && <Together name={deck.name} ways={together} onClose={() => setOpen(null)} />}
      {open?.kind === "plan" && team && deck.team && <PlanRound team={team} deck={{ id: deck.team.id, name: deck.name }} tell={tell} onClose={() => setOpen(null)} />}
      {open?.kind === "own" && team && deck.team && <OwnUntil team={team} deck={{ id: deck.team.id, name: deck.name }} was={own?.day} tell={tell} onStart={(day) => onOwn(deck, day).then(() => setOpen(null))} onClose={() => setOpen(null)} />}
      {open?.kind === "by" && team && deck.team && <SetDay team={team} deck={{ id: deck.team.id, name: deck.name }} tell={tell} onClose={() => setOpen(null)} />}
      {open?.kind === "by" && !deck.team && <SetOwnDay deck={{ id, name: deck.name }} was={deck.own?.by} tell={tell} refresh={refresh} onClose={() => setOpen(null)} />}
      {open?.kind === "out" && team && deck.team && <TakenOutCards team={team} deck={{ id: deck.team.id, name: deck.name }} out={earlier.out} tell={tell} onClose={() => setOpen(null)} />}
      {open?.kind === "share" && team && <ShareDeck deck={deck} place={team.place} onClose={() => setOpen(null)} onShare={async () => {
        await team.share(deck);
        setOpen(null);
        tell(`${deck.name} is shared with ${team.place}.`);
        await refresh();
      }} />}
      {open?.kind === "stop" && team && where && <StopSharing deck={deck} place={where} onClose={() => setOpen(null)} onStop={async () => {
        await team.stop(deck);
        setOpen(null);
        tell(`${deck.name} is no longer shared.`);
        await refresh();
      }} />}
      {open?.kind === "export" && <ExportDeck name={deck.name} cards={cards} onClose={() => setOpen(null)} onCopied={() => { setOpen(null); tell(`Copied ${counted(cards.length, "card")}.`); }} />}
    </div>
  );
}
