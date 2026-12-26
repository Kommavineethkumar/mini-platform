import { Button, Empty, EmptyPanel, KindTile, ListRow, SearchField, Skeleton, useKeepFocus, useListMotion, toneOf } from "@mini/kit";
import { cardsStackGlyph } from "@mini/kit/src/parts/homeGlyphs";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { call } from "./api";
import type { Library, Tell } from "./App";
import { SEARCH_FROM } from "./DeckView";
import { askAgent, AskAgent, askPrompt } from "./AskAgent";
import { capital, counted, dayOf, grouped } from "./days";
import { type DeckRow, MORE_NEW } from "./decks";
import { DeckMenu } from "./deckRow";
import { ExampleLine, isExample, TryCard } from "./FirstDeck";
import { dayWords } from "./KnowBy";
import { Found as Marked } from "./found";
import { Counted, useChanged } from "./motion";
import { Dots, More, Words } from "./parts";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";
import { WaitingLine } from "./SuggestView";
import type { Waiting } from "./suggest";
import { laterRound } from "./RoundPlans";
import type { TeamDecks } from "./useTeamDecks";
import type { Actions } from "./worker";

const about = (d: DeckRow, team: TeamDecks | undefined) => {
  const id = d.team?.id, by = d.own ? { day: d.own.by } : id && team?.dayFor(id), asked = (id && team?.askedOf(id)) || 0, open = (id && team?.openOf(id)) || 0;
  return [counted(d.cards, "card"), d.paused ? `${grouped(d.paused)} paused` : "", d.team ? `With ${d.team.where}` : "", id && team ? laterRound(team, id) : "", by ? `Know it by ${dayWords(by.day, dayOf(Date.now()))}` : "", asked ? `${counted(asked, "card")} to check` : "", open ? `${counted(open, "card")} ${open === 1 ? "needs" : "need"} an answer` : "", d.team?.news ? `${[d.team.news.added && `${grouped(d.team.news.added)} added`, d.team.news.changed && `${grouped(d.team.news.changed)} changed`].filter(Boolean).join(", ")} since you looked` : ""].filter(Boolean);
};

/** The first screen: what is ready, and every deck. */
export function DecksView({ library, focusDeck, limit, team, tell, finding, onFinding, onReview, onOpen, onAdd, onNewDeck, onImport, onExport, onTried, onRemoveExample, onAddTo, onAll, onLearn, onExportOne, onDelete, refresh, onLimit, onProgress, onTime, waiting, onCheck, live, children }: {
  library: Library | null; focusDeck: string | null; limit: number; tell: Tell;
  /** What is known of the shared decks where the person is. */
  team?: TeamDecks;
  onReview: (deck?: string) => void; onOpen: (id: string, card?: string) => void; /** What is being looked for in every deck. It outlives the screen, so coming back from a card found leads to the others. */ finding: string; onFinding: (query: string) => void; onAdd: (how: "one" | "list") => void; onNewDeck: (how: "one" | "list") => void; onImport: () => void; onExport: () => void; /** The example was added by answering its first card. */ onTried: (deck: string) => Promise<void>; onRemoveExample: (deck: DeckRow) => void; /** From a deck's row: cards for it, all of its cards, more of its new ones today, a file of it, and taking it away. */ onAddTo: (deck: string) => void; onAll: (deck: string) => void; onLearn: (deck: string) => void; onExportOne: (deck: string) => void; onDelete: (deck: DeckRow) => void; refresh: () => Promise<void>; onLimit: () => void; onProgress: () => void; /** Finds a time to review. Left out when there is none to find. */ onTime?: () => void;
  /** Cards that were made from a source and wait to be checked. */
  waiting: readonly Waiting[]; onCheck: (id: string) => void;
  /** The live rounds that are on. */
  live?: ComponentChildren;
  /** The decks that others share in the workspace. */
  children?: ComponentChildren;
}) {
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useKeepFocus(root);
  useRowStops(root);
  const shown = library !== null;
  const [query, setQuery] = useState(finding), look = (q: string) => { setQuery(q); onFinding(q); };
  const found = useFound(query, library);
  // A deck deleted, or put back by Undo. The screen itself settles in App.tsx.
  useListMotion(root, library?.decks.map((d) => d.id) ?? [], { ready: shown, still: useChanged(!library?.decks.length) });
  // Back from another screen: on to the deck the person was in, else to the top.
  useEffect(() => {
    if (!shown || focusDeck === null) return;
    (list.current?.querySelector<HTMLElement>(`[data-deck="${CSS.escape(focusDeck)}"]`) ?? root.current?.querySelector<HTMLElement>("h1"))?.focus();
  }, [shown]);

  if (!library) return <div class="column" ref={root} aria-busy="true"><Skeleton height={68} radius={10} /><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /></div>;
  if (!library.decks.length) {
    return (
      <div class="column first" ref={root}>
        {live}
        <WaitingLine waiting={waiting} onCheck={onCheck} />
        <Empty level={1} icon="layers" title="Make your first deck" sub="Write a question on one side and the answer on the other. Review a few cards a day, and each one comes back when it is time to see it again."
          action={<Button kind="primary" onClick={() => onNewDeck("one")}>Add deck</Button>} />
        <div class="starters">
          <Button icon="list" onClick={() => onNewDeck("list")}>Paste a list</Button>
          <Button icon="upload" onClick={onImport}>Import a file</Button>
          <AskAgent tell={tell} />
        </div>
        <TryCard onGoOn={onTried} />
        {children}
      </div>
    );
  }
  const example = library.decks.find(isExample);
  const readyDecks = library.decks.filter((d) => d.ready).length;
  const nothing = library.ready === 0;
  // Done for today, and there is more to begin: from the deck used last, else the first that has some.
  const fresh = nothing ? library.decks.filter((d) => d.newWaiting > 0) : [], next = fresh.find((d) => d.id === library.latest) ?? fresh[0];
  return (
    <div class="column" ref={root}>
      <header class="top">
        <h1 class="mini-home-figure" tabIndex={-1}>Flashcards</h1>
        <Button icon="plus" onClick={() => onAdd("one")}>Add cards</Button>
        <More label="More" items={[
          { label: "Add deck", icon: "plus", onSelect: () => onNewDeck("one") },
          { label: "Paste a list", icon: "list", onSelect: () => onAdd("list") },
          { label: "Make cards from a note", icon: "agent", onSelect: () => askAgent(askPrompt(), tell) },
          { label: "Import", icon: "upload", onSelect: onImport },
          { label: "Export", icon: "download", onSelect: onExport },
          { label: "Progress", icon: "chart", onSelect: onProgress },
          ...(onTime ? [{ label: "Set a time to review", icon: "clock" as const, onSelect: onTime }] : []),
          { label: `New cards a day: ${limit}`, icon: "sliders", onSelect: onLimit },
        ]} />
      </header>
      <section class="due-now" aria-label="Ready to review">
        <div>
          <p class="due-title">{nothing ? "Nothing to review now" : "Ready to review"}</p>
          <p class="muted">{nothing ? [library.next ? `Next: ${library.next}.` : next ? "" : "Add cards to go on.", next ? `${counted(next.newWaiting, "new card")} left to begin in ${next.name}.` : ""].filter(Boolean).join(" ") : [library.decks.length > 1 ? `From ${counted(readyDecks, "deck")}.` : "", library.next ? `After that, ${library.next}.` : ""].filter(Boolean).join(" ")}</p>
        </div>
        {next && <Button size="lg" onClick={() => onLearn(next.id)}>{`Learn ${Math.min(MORE_NEW, next.newWaiting)} more now`}</Button>}
        {!nothing && <Button kind="primary" size="lg" onClick={() => onReview()}><span><Counted text={`Review ${counted(library.ready, "card")}`} /></span></Button>}
      </section>
      <WaitingLine waiting={waiting} onCheck={onCheck} />
      {live}
      {(query !== "" || (library.decks.length > 1 && library.decks.reduce((n, d) => n + d.cards, 0) >= SEARCH_FROM)) && <SearchField label="Find a card in every deck" value={query} onInput={look} />}
      {found ? <Found found={found} query={query} onOpen={onOpen} onClear={() => { look(""); root.current?.querySelector("input")?.focus(); }} /> : <>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="rows mini-home-list decks" ref={list} onKeyDown={moveRows} aria-label="Decks">
        {library.decks.map((d) => (
          <li key={d.id} data-flip-key={d.id}>
            <ListRow size="lg" wrap lead={<KindTile glyph={cardsStackGlyph} tone={toneOf(d.name)} />} title={<Words>{d.name}</Words>} tip={d.name} sub={<><Dots facts={about(d, team)} />{!d.ready && d.next && <span class="narrow">{`. Next: ${d.next}`}</span>}</>} data-deck={d.id} data-col="open" onClick={() => onOpen(d.id)}
              meta={d.ready ? undefined : d.next ? capital(d.next) : undefined}
              actions={<>
                {d.ready > 0 && <span data-col="act"><Button size="sm" label={`Review ${counted(d.ready, "card")} in ${d.name}`} onClick={() => onReview(d.id)}>{`Review ${grouped(d.ready)}`}</Button></span>}
                <span data-col="menu"><DeckMenu deck={d} onAdd={() => onAddTo(d.id)} onAll={() => onAll(d.id)} onExport={() => onExportOne(d.id)} onDelete={() => onDelete(d)} tell={tell} refresh={refresh} /></span>
              </>} />
          </li>
        ))}
      </ul>
      {example && <ExampleLine onRemove={() => onRemoveExample(example)}>“Countries and capitals” is an example to try.</ExampleLine>}
      {children}
      </>}
    </div>
  );
}

type FoundCards = Actions["flashcards.cards.search.v1"]["output"];
const FIND_LIMIT = 50;
const FIND_AFTER_MS = 120;

/** The cards of every deck that have the words, or null while nothing is looked for. The last ones stay until the next are there. */
function useFound(query: string, library: Library | null): FoundCards | null {
  const [found, setFound] = useState<FoundCards | null>(null), wanted = query.trim(), typing = useRef(false);
  useEffect(() => {
    if (!wanted) { setFound(null); return; }
    let live = true;
    const t = setTimeout(() => { call("flashcards.cards.search.v1", { query: wanted, limit: FIND_LIMIT }).then((r) => { if (live) setFound(r); }, () => { /* the decks stay in sight */ }); }, typing.current ? FIND_AFTER_MS : 0);
    typing.current = true;
    return () => { live = false; clearTimeout(t); };
  }, [wanted, library]);
  return wanted ? found : null;
}

function Found({ found: { cards, total }, query, onOpen, onClear }: { found: FoundCards; query: string; onOpen: (id: string, card?: string) => void; onClear: () => void }) {
  if (!total) return <EmptyPanel size="compact" announce title="No card has those words" secondary={{ label: "Clear search", onClick: onClear }} />;
  return (
    <>
      <p class="sr-only" role="status">{`${counted(total, "card")} found`}</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="rows mini-home-list found" onKeyDown={moveRows} aria-label="Cards found">
        {cards.map((c) => <li key={`${c.deck}/${c.id}`}><ListRow size="lg" data-col="open" title={<Marked query={query}>{c.front}</Marked>} sub={<Marked query={query}>{c.back}</Marked>} tip={`${c.front}\n${c.back}`} meta={<Words>{c.deckName}</Words>} onClick={() => onOpen(c.deck, c.id)} /></li>)}
      </ul>
      {total > cards.length && <p class="muted">{`And ${grouped(total - cards.length)} more. Type more words to find the one you want.`}</p>}
    </>
  );
}
