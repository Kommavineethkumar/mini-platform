import { type BroughtFile, useBrought } from "@mini/bring";
import { windowOpen } from "@mini/bring/brought";
import { Button, Dialog, ErrorNote, type StackToast, ToastStack, UNDO_WINDOW_MS } from "@mini/kit";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { mineId, mineKey } from "@mini/sdk/linked";
import { startWithOf } from "@mini/sdk/startWith";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { AddView, EMPTY_DRAFT } from "./AddView";
import { DraftBox, halfWritten } from "./keepDraft";
import { call, takeBack, words } from "./api";
import { counted } from "./days";
import { deleteDeck } from "./deckRow";
import { DECK_GONE, type DeckRow, perDay } from "./decks";
import { DecksView } from "./DecksView";
import { DeckView } from "./DeckView";
import { NewPerDay } from "./dialogs";
import { ExportDialog } from "./ExportDialog";
import { focusTry, isExample } from "./FirstDeck";
import { ImportDialog } from "./ImportDialog";
import { useSettled } from "./motion";
import { MatchView } from "./MatchView";
import type { PractiseWay } from "./PractiseView";
import { ProgressView } from "./ProgressView";
import { ReviewView } from "./ReviewView";
import { TestView } from "./TestView";
import { beginAll, type Item, progress, shuffled, type Sitting } from "./session";
import { KeepPage, type ToKeep } from "./PageView";
import { readSent, type Sent } from "./sent";
import { RoundView } from "./RoundView";
import { OwnRounds, OwnRoundView } from "./OwnRound";
import { newTag } from "./teamRoom";
import { RoundPlans } from "./RoundPlans";
import { reviewAsked } from "./study";
import type { Waiting } from "./suggest";
import { SuggestView } from "./SuggestView";
import { SetTime, useNear } from "./TimeView";
import { deckOfOwn, deckOfRound, ownKey, questions, roundKey } from "./round";
import { LiveRounds, SharedDecks } from "./TeamView";
import { Follow, useTeamDecks } from "./useTeamDecks";

export interface Library { decks: DeckRow[]; latest: string | null; ready: number; next: string | null; changesAt: number }
/** Say what was done, with a way back when there is one. */
export type Tell = (text: string, undo?: () => Promise<unknown>, /** What that way back is called when it is not an Undo. */ verb?: string) => void;

type Page =
  | { at: "decks" }
  /** `kept`: cards made from a source were just added to it. */
  | { at: "deck"; id: string; kept?: boolean; /** One of its cards, to be changed. */ card?: string; /** The ways to practise it are open. */ practise?: boolean }
  /** A game or a test over the deck `id`. `turn` tells one from the next. */
  | { at: "practise"; id: string; way: PractiseWay; turn: number; /** Straight on with the test that was left. */ goOn?: boolean }
  /** Cards made from a source, to be checked before they are kept. `from`: the deck to go back to. */
  | { at: "check"; id: string; from?: string }
  /** `deck`: where the cards go; "" makes a new one. `from`: the deck to go back to. `turn`: goes up with every text another app hands over. */
  | { at: "add"; deck: string; how: "one" | "list"; from?: string; turn?: number; /** The person's first deck: once it has a card, it can be answered from here. */ first?: boolean }
  /** A live round of the shared deck `id`. */
  | { at: "round"; id: string; name: string; from?: string }
  /** The round of it that people take in their own time. */
  | { at: "own"; id: string; name: string; from?: string }
  /** How learning goes, of one deck or of all. `from`: the deck to go back to. */
  | { at: "progress"; deck?: string; from?: string }
  /** `deck`: only this one. `all`: every card of it, due or not. `sitting` tells one review from the next. */
  | { at: "review"; deck?: string; from?: string; all?: boolean; sitting: number; /** Cards that were stopped halfway, to go on with. */ halfway?: Sitting; /** Only these cards. */ only?: Item[]; /** The page to go back to, when it is not a deck or the list of them. */ back?: Page };

let ids = 0;

export function App() {
  const [page, setPage] = useState<Page>({ at: "decks" });
  const [library, setLibrary] = useState<Library | null>(null);
  /** Goes up whenever something may have changed: the open deck reads its cards again. */
  const [stamp, setStamp] = useState(0);
  const [error, setError] = useState("");
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const [limit, setLimit] = useState(() => perDay(mini.settings));
  const [askingLimit, setAskingLimit] = useState(false);
  /** A file coming in or going out; `deck`: the one that is open. */
  const [files, setFiles] = useState<{ way: "import" | "export"; deck?: string; brought?: BroughtFile[] } | null>(null);
  /** The deck the person was just in, or "" after another screen: the list of decks puts the focus there. Null when the app opens. */
  const [lastDeck, setLastDeck] = useState<string | null>(null);
  const [draft] = useState(() => new DraftBox());
  const bringBack = async () => {
    const kept = await draft.open(workspace.current);
    if (!kept) return;
    setPage((p) => (p.at === "add" ? { ...p, turn: ++ids } : p));
    tell(kept.list.trim() ? "The list you had not added yet is still here, under Add cards, Paste a list." : "The card you were writing is still here, under Add cards.");
  };
  /** Handed over by another app. It waits here for the decks to be read, and for an answer when a card is half written. */
  const [sent, setSent] = useState<Sent | null>(null);
  /** Cards that wait to be checked, by their source. */
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  /** What is being looked for in every deck. */
  const finding = useRef("");
  const near = useNear(), [settingTime, setSettingTime] = useState(false);
  /** Pages of cards just added, until the cards are in the shared deck. */
  const [keeping, setKeeping] = useState<ToKeep[]>([]);
  /** "Start something" elsewhere in Mini asked for the first step. With decks here there is nothing to start. */
  const [startAsked, setStartAsked] = useState(false);
  /** Asked for by a link or the command bar: practice of `deck`, or else of the one used last. */
  const [practiceAsked, setPracticeAsked] = useState<{ deck?: string; way?: PractiseWay } | null>(null);
  useBrought((take) => onBroughtFiles(mini, take), (brought) => {
    // Which cards are here already is part of the preview, and something half done stays.
    if (!library) return false;
    if (files?.way === "export" || askingLimit || sent) return "Finish or close what is open in Flashcards first.";
    setFiles({ way: "import", brought });
  });
  const asked = useRef(0);
  const workspace = useRef(mini.context?.workspace);

  const refresh = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const next = await call("flashcards.decks.list.v1", {});
      if (mine !== asked.current) return;
      setLibrary(next); setStamp((n) => n + 1); setError("");
      const made = await call("flashcards.suggested.list.v1", {}).catch(() => null);
      if (made && mine === asked.current) setWaiting(made.waiting);
    } catch (e) { if (mine === asked.current) setError(words(e)); }
  }, []);

  const go = useCallback((next: Page) => {
    setPage(next);
    // Going on to add or review leaves the last change behind, and its Undo with it.
    if (next.at === "add" || next.at === "review" || next.at === "practise") setToasts([]);
    window.scrollTo?.(0, 0);
  }, []);
  const toDecks = (from?: string) => { setLastDeck(from ?? ""); go({ at: "decks" }); void refresh(); };
  const review = useCallback((deck?: string, from?: string, all?: boolean, halfway?: Sitting) => go({ at: "review", deck, from, all, sitting: ++ids, halfway }), [go]);

  const practise = useCallback((id: string, way: PractiseWay, goOn?: boolean) => go({ at: "practise", id, way, turn: ++ids, goOn }), [go]);
  /** Goes through a few cards that were chosen on a page. */
  const goThrough = (only: Item[], back?: Page, halfway = beginAll(shuffled(only))) => go({ at: "review", all: true, sitting: ++ids, halfway, only, back });

  const tell: Tell = useCallback((text, undo, verb = "Undo") => {
    const id = ++ids;
    const drop = () => setToasts((list) => list.filter((t) => t.id !== id));
    const actions = undo && [{ label: verb, run: async () => {
      try { await undo(); drop(); } catch (e) { drop(); tell(words(e)); }
      await refresh();
    } }];
    // Only the newest matters: an older line has been read, and two Undo buttons would be a guess.
    setToasts([{ id, text, icon: undo && verb === "Undo" ? "check" : "info", duration: UNDO_WINDOW_MS, actions }]);
  }, [refresh]);

  useEffect(() => {
    void refresh();
    void bringBack();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), 120); };
    const offs = [
      mini.on("storage.changed", (e) => { if (typeof e.key === "string" && /^(?:deck|suggest):/.test(e.key)) soon(); }),
      mini.on("events.lagged", soon),
      // Mini closes this view, or itself: what is typed is written at once.
      mini.on("lifecycle", ({ state }) => { if (state === "discarding") draft.keep(); }),
      mini.on("context", (c) => {
        if (c.workspace === workspace.current) return;
        // Another workspace has its own decks: nothing of the last one stays on screen.
        workspace.current = c.workspace;
        finding.current = "";
        void bringBack();
        setLibrary(null); setLastDeck(null); setToasts([]); setSent(null); setKeeping([]); setWaiting([]); go({ at: "decks" }); void refresh();
      }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.on("settings", (s) => { setLimit(perDay(s)); soon(); }),
      mini.onViewParams((params, handoff) => {
        const given = readSent(params);
        // A pane that was drawn again is told what it was opened with once more: that text has been here already.
        if (given) { if (!handoff?.resume) setSent(given); }
        else if (typeof params.check === "string") go({ at: "check", id: params.check });
        // A time to review that was pressed in Schedule.
        else if (reviewAsked(params.task)) review(reviewAsked(params.task)?.deck);
        else if (startWithOf(params) === "first") setStartAsked(true);
        else if (params.practise) setPracticeAsked({ ...(typeof params.deck === "string" ? { deck: params.deck } : {}), ...(params.practise === "match" || params.practise === "test" ? { way: params.practise } : {}) });
        else if (params.progress === true) go({ at: "progress", ...(typeof params.deck === "string" ? { deck: params.deck, from: params.deck } : {}) });
        else if (params.review === true) review(typeof params.deck === "string" ? params.deck : undefined);
        else if (typeof params.deck === "string") go({ at: "deck", id: params.deck });
      }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, []);

  // What is ready changes by itself at midnight and when a card's minutes are over.
  const changesAt = library?.changesAt;
  useEffect(() => {
    if (!changesAt) return;
    const t = setTimeout(() => void refresh(), Math.min(2 ** 31 - 1, Math.max(1000, changesAt - Date.now() + 250)));
    return () => clearTimeout(t);
  }, [changesAt, refresh]);

  useEffect(() => {
    if (page.at === "review" || page.at === "round" || page.at === "own" || page.at === "practise" || !library) return;
    mini.ui.setTitle("Flashcards", library.ready ? `${counted(library.ready, "card")} to review` : library.decks.length ? "Nothing to review" : "No decks yet");
  }, [page.at, library]);

  const team = useTeamDecks(library?.decks, page.at === "deck" ? page.id : page.at === "review" ? page.deck : undefined, useCallback((deck: DeckRow) => {
    call("flashcards.team.unlink.v1", { deck: deck.id }).then(() => tell(`${deck.name} is no longer shared with ${deck.team?.where}. The cards you have stay yours.`), () => {}).then(refresh);
  }, [tell, refresh]));
  /** Cards that are being checked have ticks or words that are kept nowhere yet. */
  const checking = useRef(false);
  /** A link does not take away what is half done: it says so, and everything stays. */
  const inTheWay = () => { const on = windowOpen() || checking.current; if (on) tell("Finish or close what is open in Flashcards first."); return on; };
  /** A shared deck that a teammate's link asks for, and then the row of the list to go to. */
  const [wanted, setWanted] = useState(""), [toRow, setToRow] = useState("");
  useEffect(() => mini.shared?.onOpen((key) => { const id = mineId(key); if (id) setLinked(id); else setWanted(key); }), []);
  /** One of the person's own, from what it is linked to in another app. */
  const [linked, setLinked] = useState("");
  useEffect(() => {
    if (!linked || !library) return;
    setLinked("");
    if (!library.decks.some((d) => d.id === linked)) tell(DECK_GONE); else if (!inTheWay()) go({ at: "deck", id: linked });
  }, [linked, library]);
  useEffect(() => {
    if (!wanted || !team) return;
    const inRound = deckOfRound(wanted), inOwn = deckOfOwn(wanted), key = inRound ?? inOwn ?? wanted, own = team.deckOf(key);
    if ((!own || inRound || inOwn) && !team.ready) return;
    setWanted("");
    if (inTheWay()) return;
    // Asked into a round: straight to it. One that is over by now leads to its deck.
    const round = inRound && team.rounds.find((r) => r.id === inRound);
    if (round) { toRound(round.id, round.name); return; }
    const time = inOwn && team.ownRounds.find((r) => r.id === inOwn);
    if (time) { toOwn(time.id, time.name); return; }
    if (inRound || inOwn) tell(inRound ? "That live round is over." : "That round is over.");
    if (own) { go({ at: "deck", id: own.id }); return; }
    setLastDeck(null); go({ at: "decks" });
    if (team.others.some((d) => d.id === key)) setToRow(key); else if (!inRound && !inOwn) tell(`That deck is not shared with ${team.place} any more.`);
  }, [wanted, team?.key, team?.ready]);
  // A round is in one workspace: in another there is nothing of it to show.
  useEffect(() => { if (page.at === "round" || page.at === "own") toDecks(); }, [team?.key]);
  const open = page.at === "deck" ? library?.decks.find((d) => d.id === page.id) : undefined;
  const seen = team && open?.team?.place === team.key ? open.team.id : undefined;
  // Only a shared deck and a round of it are others' to hear of, by the name they already see. Never what a person reviews.
  const item = seen && open ? { key: seen, title: open.name } : team && page.at === "round" ? { key: roundKey(page.id), title: `Live round of ${page.name}` } : team && page.at === "own" ? { key: ownKey(page.id), title: `Round of ${page.name}` } : null;
  useEffect(() => { mini.shared?.show(item); }, [item?.key, item?.title]);
  useEffect(() => { mini.shared?.linkable?.(open ? { key: mineKey(open.id), title: open.name } : null); }, [open?.id, open?.name]);
  const toRound = (id: string, name: string, from?: string) => go({ at: "round", id, name, from });
  const toOwn = (id: string, name: string, from?: string) => go({ at: "own", id, name, from });
  /** A round takes its cards from the person's own copy, which is the workspace's while they are there. */
  const deal = async (d: DeckRow) => {
    const asked = questions((await call("flashcards.deck.get.v1", { deck: d.id })).cards, newTag());
    if (!asked.length) tell("A round needs at least four cards with different answers.");
    return asked;
  };
  const startOwn = async (d: DeckRow, day: number) => {
    const asked = team && d.team ? await deal(d) : [];
    if (!team || !d.team || !asked.length) return;
    await team.startOwn(d, asked, day);
    toOwn(d.team.id, d.name, d.id);
  };
  const startRound = async (d: DeckRow) => {
    const asked = team && d.team ? await deal(d) : [];
    if (!team || !d.team || !asked.length) return;
    await team.startRound(d, asked);
    toRound(d.team.id, d.name, d.id);
  };
  const forAll = (d: DeckRow) => (d.team && (d.team.place !== team?.key || team.mayWrite) ? `Shared with ${d.team.where}: everyone there who has this deck gets what you add.` : "");
  const live = team && <>
    <LiveRounds team={team} onJoin={(r) => toRound(r.id, r.name)} />
    <RoundPlans team={team} when="today" tell={tell} onStart={(id) => { const d = team.deckOf(id); return d && (() => startRound(d).catch((e) => tell(words(e)))); }} />
    <OwnRounds team={team} tell={tell} onOpen={(r) => toOwn(r.id, r.name)} />
  </>;
  const shared = team && <SharedDecks team={team} tell={tell} focus={toRow} onFocused={() => setToRow("")} onAdd={async (d) => {
    const { id, name } = await team.add(d);
    await refresh();
    go({ at: "deck", id });
    tell(`${name} is in your decks.`, () => call("flashcards.deck.delete.v1", { deck: id }).then(() => go({ at: "decks" })));
  }} />;

  // Another screen settles in, and so does the list once the first deck is in it. A sitting settles its cards itself.
  const screen = useRef<HTMLDivElement>(null);
  useSettled(screen, page.at === "deck" ? page.id : page.at === "review" ? page.sitting : page.at === "practise" ? page.turn : page.at === "round" || page.at === "own" ? `${page.at} ${page.id}` : page.at === "decks" && library && !library.decks.length ? "first" : page.at);

  useEffect(() => { if (startAsked && library) { setStartAsked(false); if (page.at === "decks" && !library.decks.length) focusTry(screen.current); } }, [startAsked, library]);
  useEffect(() => {
    if (!practiceAsked || !library) return;
    setPracticeAsked(null);
    const id = practiceAsked.deck ?? library.latest ?? library.decks[0]?.id;
    if (!id || inTheWay()) return;
    if (practiceAsked.way) practise(id, practiceAsked.way); else go({ at: "deck", id, practise: true });
  }, [practiceAsked, library]);
  const tried = async (deck: string) => { await refresh(); review(deck); };
  const removeExample = async (d: DeckRow) => {
    try { await call("flashcards.deck.delete.v1", { deck: d.id }); tell("The example is removed.", () => call("flashcards.deck.restore.v1", { deck: d.id })); } catch (e) { tell(words(e)); }
    await refresh();
  };

  /** Add cards from the list of decks goes to the deck used last, else the first one; "New deck" is a choice of its own. Never to the example. */
  const own = () => (library?.decks ?? []).filter((d) => !isExample(d));
  const usual = () => { const all = own(); return (all.find((d) => d.id === draft.current.deck) ?? all.find((d) => d.id === lastDeck) ?? all.find((d) => d.id === library?.latest) ?? all[0])?.id ?? ""; };
  const add = (deck: string, how: "one" | "list" = "one", from?: string) => go({ at: "add", deck, how, from, first: !own().length });

  const typing = halfWritten(draft.current);
  const take = (given: Sent) => {
    const deck = usual(), list = "list" in given;
    draft.current = { ...EMPTY_DRAFT, deck, ...(list ? { list: given.list, sent: given.list } : { back: given.back, sent: given.back, page: given.page, from: given.from }) };
    setSent(null);
    go({ at: "add", deck, how: list ? "list" : "one", turn: ++ids });
  };
  useEffect(() => { if (sent && library && !typing) take(sent); }, [sent, library]);

  return (
    <main class="flashcards mini-root">
      {team?.following.map((f) => <Follow key={`${f.place} ${f.deck.id} ${f.deck.team?.id}`} {...f} />)}
      {team && keeping.map((k) => <KeepPage key={k.cards.join()} keep={k} deck={library?.decks.find((d) => d.id === k.deck)} stamp={stamp} team={team} tell={tell} onDone={() => setKeeping((all) => all.filter((x) => x !== k))} />)}
      {error && <div class="column"><ErrorNote error={error} /></div>}
      <div ref={screen}>
      {page.at === "decks" && (
        <DecksView library={library} focusDeck={lastDeck} onReview={(deck) => review(deck)} onOpen={(id, card) => go({ at: "deck", id, card })} finding={finding.current} onFinding={(q) => { finding.current = q; }}
          onAdd={(how) => add(usual(), how)} onNewDeck={(how) => add("", how)}
          onImport={() => setFiles({ way: "import" })} onExport={() => setFiles({ way: "export" })} onTried={tried} onRemoveExample={(d) => void removeExample(d)} onAddTo={(deck) => add(deck)} onAll={(deck) => review(deck, undefined, true)} onExportOne={(deck) => setFiles({ way: "export", deck })} refresh={refresh}
          onLearn={(deck) => void call("flashcards.review.more.v1", { deck }).then(() => review(deck), async (e) => { tell(words(e)); await refresh(); })} onDelete={(d) => void deleteDeck(d, tell).catch((e) => tell(words(e))).then(refresh)} tell={tell} limit={limit} team={team} onLimit={() => setAskingLimit(true)} onProgress={() => go({ at: "progress" })} live={live}
          waiting={waiting} onCheck={(id) => go({ at: "check", id })} onTime={near.plan && library?.decks.length ? () => setSettingTime(true) : undefined}>{shared}</DecksView>
      )}
      {page.at === "deck" && (
        <DeckView key={page.id} id={page.id} stamp={stamp} decks={library?.decks ?? []} team={team} limit={limit} tell={tell} refresh={refresh} onBack={() => toDecks(page.id)}
          onReview={() => review(page.id, page.id)} onAll={() => review(page.id, page.id, true)} onPractise={(way) => practise(page.id, way)} practise={page.practise} onProgress={() => go({ at: "progress", deck: page.id, from: page.id })} onRound={startRound} onOwn={startOwn} onTake={(r) => toOwn(r.id, r.name, page.id)} onJoin={(r) => toRound(r.id, r.name, page.id)} onAdd={(how) => add(page.id, how, page.id)} onExport={() => setFiles({ way: "export", deck: page.id })}
          waiting={waiting.filter((w) => w.deck === open?.name)} onCheck={(id) => go({ at: "check", id, from: page.id })} justKept={page.kept} card={page.card} />
      )}
      {page.at === "practise" && (page.way === "match"
        ? <MatchView key={page.turn} deck={page.id} onLeave={() => go({ at: "deck", id: page.id })} onMissed={(cards) => review(page.id, page.id, false, cards)} />
        : <TestView key={page.turn} deck={page.id} goOn={page.goOn} tell={tell} onGoOn={() => practise(page.id, "test", true)} onLeave={() => go({ at: "deck", id: page.id })} onAgain={() => practise(page.id, "test")} onMissed={(cards) => review(page.id, page.id, false, cards)} />
      )}
      {page.at === "progress" && (
        <ProgressView deck={page.deck} fromDeck={!!page.from} library={library} stamp={stamp} team={team} tell={tell} refresh={refresh} onDeck={(deck) => setPage({ ...page, deck })} onBack={() => (page.from ? go({ at: "deck", id: page.from }) : toDecks())}
          onReview={() => go({ at: "review", deck: page.deck, sitting: ++ids, back: page })} onAdd={() => add(page.deck ?? "", "one", page.from)} onPractise={(cards) => goThrough(cards, page)} />
      )}
      {page.at === "check" && (
        <SuggestView key={page.id} id={page.id} decks={library?.decks ?? []} tell={tell} refresh={refresh} onTouched={(on) => { checking.current = on; }} onLeave={() => (page.from ? go({ at: "deck", id: page.from }) : toDecks())} onKept={(deck) => go({ at: "deck", id: deck, kept: true })} onAgain={() => go({ at: "check", id: page.id, from: page.from })} />
      )}
      {page.at === "round" && team && (
        <RoundView key={`${team.key} ${page.id}`} id={page.id} name={page.name} team={team} again={((d) => (d && team.mayWrite ? () => startRound(d) : undefined))(team.deckOf(page.id))}
          onLeave={() => (page.from ? go({ at: "deck", id: page.from }) : toDecks())} />
      )}
      {page.at === "own" && team && <OwnRoundView key={`${team.key} ${page.id}`} id={page.id} name={page.name} team={team} onLeave={() => (page.from ? go({ at: "deck", id: page.from }) : toDecks())} />}
      {page.at === "add" && (
        <AddView key={page.turn} deck={page.deck} how={page.how} decks={library?.decks ?? []} stamp={stamp} draft={draft} team={team} tell={tell} forAll={forAll} refresh={refresh} onReview={page.first && page.deck ? () => review(page.deck) : undefined}
          onHow={(how) => setPage({ ...page, how })} onDeck={(deck) => setPage({ ...page, deck })}
          onBack={() => (page.from ? go({ at: "deck", id: page.from }) : toDecks())}
          onKeep={(k) => setKeeping((all) => [...all, k])}
          onListAdded={(r, left) => {
            go({ at: "deck", id: r.deck.id });
            tell(`Added ${counted(r.added, "card")} to ${r.deck.name}.${r.skipped ? ` ${counted(r.skipped, "card")} left out: already there.` : ""}${left ? ` ${counted(left, "line")} could not be read and ${left === 1 ? "is" : "are"} still under Paste a list.` : ""}`, () => takeBack(r.undo));
          }} />
      )}
      {page.at === "review" && (
        <ReviewView key={page.sitting} deck={page.deck} all={page.all} from={page.halfway} library={library} team={team} tell={tell} refresh={refresh}
          onLeave={(halfway) => {
            const { only, back } = page;
            if (back) go(back); else if (page.from) go({ at: "deck", id: page.from }); else toDecks(page.deck);
            if (halfway) tell(`Stopped at card ${progress(halfway).at} of ${halfway.total}.`, async () => (only ? goThrough(only, back, halfway) : review(page.deck, page.from, page.all, halfway)), "Go on");
          }} onAgain={() => (page.only ? goThrough(page.only, page.back) : go({ ...page, sitting: ++ids, halfway: undefined }))} />
      )}
      </div>
      {files?.way === "import" && <ImportDialog decks={library?.decks ?? []} team={team} brought={files.brought} tell={tell} refresh={refresh} onClose={() => setFiles(null)} />}
      {files?.way === "export" && <ExportDialog decks={library?.decks ?? []} deck={files.deck} tell={tell} onClose={() => setFiles(null)} />}
      {settingTime && <SetTime ready={library?.ready ?? 0} near={near} tell={tell} onReview={() => { setSettingTime(false); review(); }} onSet={() => {}} onClose={() => setSettingTime(false)} />}
      {askingLimit && <NewPerDay value={limit} onClose={() => setAskingLimit(false)} onSave={async (n) => {
        setLimit(perDay(await mini.updateSettings({ newPerDay: n })));
        setAskingLimit(false);
        await refresh();
      }} />}
      {sent && library && typing && (
        <Dialog title="Use the new text?" sub="The card you were writing is not added yet. The new text takes its place." width={380} onClose={() => setSent(null)}
          footer={<><Button onClick={() => setSent(null)}>Keep mine</Button><Button kind="primary" onClick={() => take(sent)}>Use the new text</Button></>} />
      )}
      <ToastStack items={toasts} onDismiss={(id) => setToasts((list) => list.filter((t) => t.id !== id))} pauseOnHover pauseWhenHidden />
    </main>
  );
}
