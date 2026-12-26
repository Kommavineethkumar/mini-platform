import { Button, Empty, KindTile, ListRow, Skeleton, useKeepFocus, useListMotion, toneOf } from "@mini/kit";
import { cardsStackGlyph } from "@mini/kit/src/parts/homeGlyphs";
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { Library, Tell } from "./App";
import { askAgent, AskAgent, askPrompt } from "./AskAgent";
import { capital, counted, dayOf, grouped } from "./days";
import type { DeckRow } from "./decks";
import { ExampleLine, isExample, TryCard } from "./FirstDeck";
import { dayWords } from "./KnowBy";
import { Counted, useChanged } from "./motion";
import { Dots, More, Words } from "./parts";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";
import { WaitingLine } from "./SuggestView";
import type { Waiting } from "./suggest";
import { laterRound } from "./RoundPlans";
import type { TeamDecks } from "./useTeamDecks";

const about = (d: DeckRow, team: TeamDecks | undefined) => {
  const id = d.team?.id, by = d.own ? { day: d.own.by } : id && team?.dayFor(id), asked = (id && team?.askedOf(id)) || 0, open = (id && team?.openOf(id)) || 0;
  return [counted(d.cards, "card"), d.paused ? `${grouped(d.paused)} paused` : "", d.team ? `With ${d.team.where}` : "", id && team ? laterRound(team, id) : "", by ? `Know it by ${dayWords(by.day, dayOf(Date.now()))}` : "", asked ? `${counted(asked, "card")} to check` : "", open ? `${counted(open, "card")} ${open === 1 ? "needs" : "need"} an answer` : "", d.team?.news ? `${[d.team.news.added && `${grouped(d.team.news.added)} added`, d.team.news.changed && `${grouped(d.team.news.changed)} changed`].filter(Boolean).join(", ")} since you looked` : ""].filter(Boolean);
};

/** The first screen: what is ready, and every deck. */
export function DecksView({ library, focusDeck, limit, team, tell, onReview, onOpen, onAdd, onNewDeck, onImport, onExport, onTried, onRemoveExample, onLimit, onTime, waiting, onCheck, live, children }: {
  library: Library | null; focusDeck: string | null; limit: number; tell: Tell;
  /** What is known of the shared decks where the person is. */
  team?: TeamDecks;
  onReview: (deck?: string) => void; onOpen: (id: string) => void; onAdd: (how: "one" | "list") => void; onNewDeck: (how: "one" | "list") => void; onImport: () => void; onExport: () => void; /** The example was added by answering its first card. */ onTried: (deck: string) => Promise<void>; onRemoveExample: (deck: DeckRow) => void; onLimit: () => void; /** Finds a time to review. Left out when there is none to find. */ onTime?: () => void;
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
          ...(onTime ? [{ label: "Set a time to review", icon: "clock" as const, onSelect: onTime }] : []),
          { label: `New cards a day: ${limit}`, icon: "sliders", onSelect: onLimit },
        ]} />
      </header>
      <section class="due-now" aria-label="Ready to review">
        <div>
          <p class="due-title">{nothing ? "Nothing to review now" : "Ready to review"}</p>
          <p class="muted">{nothing ? (library.next ? `Next: ${library.next}.` : "Add cards to go on.") : [library.decks.length > 1 ? `From ${counted(readyDecks, "deck")}.` : "", library.next ? `After that, ${library.next}.` : ""].filter(Boolean).join(" ")}</p>
        </div>
        {!nothing && <Button kind="primary" size="lg" onClick={() => onReview()}><span><Counted text={`Review ${counted(library.ready, "card")}`} /></span></Button>}
      </section>
      <WaitingLine waiting={waiting} onCheck={onCheck} />
      {live}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="rows mini-home-list decks" ref={list} onKeyDown={moveRows} aria-label="Decks">
        {library.decks.map((d) => (
          <li key={d.id} data-flip-key={d.id}>
            <ListRow size="lg" wrap lead={<KindTile glyph={cardsStackGlyph} tone={toneOf(d.name)} />} title={<Words>{d.name}</Words>} tip={d.name} sub={<><Dots facts={about(d, team)} />{!d.ready && d.next && <span class="narrow">{`. Next: ${d.next}`}</span>}</>} data-deck={d.id} data-col="open" onClick={() => onOpen(d.id)}
              meta={d.ready ? undefined : d.next ? capital(d.next) : undefined}
              actions={d.ready ? <span data-col="act"><Button size="sm" label={`Review ${counted(d.ready, "card")} in ${d.name}`} onClick={() => onReview(d.id)}>{`Review ${grouped(d.ready)}`}</Button></span> : undefined} />
          </li>
        ))}
      </ul>
      {example && <ExampleLine onRemove={() => onRemoveExample(example)}>“Countries and capitals” is an example to try.</ExampleLine>}
      {children}
    </div>
  );
}
