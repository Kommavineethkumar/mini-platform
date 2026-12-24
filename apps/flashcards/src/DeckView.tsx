import { Button, EmptyPanel, ErrorNote, Field, ListRow, Skeleton, useAutoChunk, useDelayed, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { AskAgent } from "./AskAgent";
import { call, words } from "./api";
import { capital, counted } from "./days";
import { at, type Card, type DeckRow, findCards, MORE_NEW } from "./decks";
import { EditCard, ExportDeck, MoveCard, RenameDeck } from "./dialogs";
import { Counted, useScrolledOn } from "./motion";
import { More, Top, Words } from "./parts";
import { comesBack } from "./schedule";

type Open = { kind: "edit" | "move"; card: Card } | { kind: "rename" | "export" } | null;
/** From this many cards on, a deck has a search box. */
const SEARCH_FROM = 8;

/** One deck: its cards, and what can be done with them. */
export function DeckView({ id, stamp, decks, tell, refresh, onBack, onReview, onAdd }: {
  id: string; stamp: number; decks: DeckRow[]; tell: Tell; refresh: () => Promise<void>; onBack: () => void; onReview: () => void; onAdd: (how: "one" | "list") => void;
}) {
  const [data, setData] = useState<{ deck: DeckRow; cards: Card[] } | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open>(null);
  /** For a screen reader only: a card saved here is seen in its row. */
  const [saved, setSaved] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLDivElement>(null);
  useKeepFocus(root);

  useEffect(() => {
    let live = true;
    call("flashcards.deck.get.v1", { deck: id }).then((d) => { if (live) { setData(d); setError(""); } }, (e: unknown) => { if (live) { setData(null); setError(words(e)); } });
    return () => { live = false; };
  }, [id, stamp]);

  const found = useMemo(() => findCards(data?.cards ?? [], query), [data, query]);
  const chunk = useAutoChunk(found.length, { resetKey: query });
  // "empty" and "cards" are two pages of one deck; a card added, deleted or put back moves among the others.
  useListMotion(root, found.slice(0, chunk.shown).map((c) => c.id), { view: data?.cards.length ? "cards" : "empty", ready: !!data, still: useScrolledOn(found.length, chunk.shown) });

  // Read in a moment as a rule: a skeleton for two frames would only flash inside the page that settles.
  const slow = useDelayed(!data);
  if (!data) {
    return <div class="column" ref={root}><Top title={decks.find((d) => d.id === id)?.name ?? "Deck"} back={{ label: "All decks", go: onBack }} />
      {error ? <><ErrorNote error={error} /><div><Button onClick={onBack}>Go to your decks</Button></div></> : slow && <><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /></>}</div>;
  }
  const { deck, cards } = data;
  const now = at(Date.now());
  const others = decks.filter((d) => d.id !== id);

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
    tell("Card deleted.", () => call("flashcards.cards.restore.v1", { deck: id, cards: removed }));
  });
  const removeDeck = () => run(async () => {
    await call("flashcards.deck.delete.v1", { deck: id });
    onBack();
    tell(`Deleted ${deck.name} and its ${counted(deck.cards, "card")}.`, () => call("flashcards.deck.restore.v1", { deck: id }));
  });
  const more = () => run(async () => { await call("flashcards.review.more.v1", { deck: id }); onReview(); });

  return (
    <div class="column" ref={root}>
      <Top title={deck.name} back={{ label: "All decks", go: onBack }}>
        <Button icon="plus" onClick={() => onAdd("one")}>Add cards</Button>
        <More label="More" items={[
          { label: "Paste a list", icon: "list", onSelect: () => onAdd("list") },
          ...(cards.length ? [{ label: "Copy as text", icon: "copy" as const, onSelect: () => setOpen({ kind: "export" }) }] : []),
          { label: "Rename deck", icon: "edit", onSelect: () => setOpen({ kind: "rename" }) },
          { label: "Delete deck", icon: "trash", danger: true, onSelect: removeDeck },
        ]} />
      </Top>
      {cards.length === 0 ? (
        <EmptyPanel title="No cards in this deck yet" body="Add the first one, or paste a list." action={{ label: "Add cards", onClick: () => onAdd("one") }} secondary={{ label: "Paste a list", onClick: () => onAdd("list") }}><AskAgent deck={deck.name} tell={tell} /></EmptyPanel>
      ) : (
        <>
          <section class="due-now" aria-label="Ready to review">
            <div>
              <p class="due-title">{deck.ready ? "Ready to review" : "Nothing to review now"}</p>
              <p class="muted">{[deck.next ? `${deck.ready ? "After that, " : "Next: "}${deck.next}.` : "", !deck.ready && deck.newWaiting ? `${counted(deck.newWaiting, "new card")} left to begin.` : ""].filter(Boolean).join(" ")}</p>
            </div>
            {deck.ready > 0 ? <Button kind="primary" size="lg" onClick={onReview}>{`Review ${counted(deck.ready, "card")}`}</Button>
              : deck.newWaiting > 0 && <Button size="lg" onClick={more}>{`Learn ${Math.min(MORE_NEW, deck.newWaiting)} more now`}</Button>}
          </section>
          <div class="list-head" ref={search}>
            <h2><Counted text={query.trim() ? `${counted(found.length, "card")} found` : counted(cards.length, "card")} /></h2>
            {cards.length >= SEARCH_FROM && <Field icon="search" type="search" ariaLabel="Search this deck" placeholder="Search this deck" value={query} onInput={setQuery} />}
          </div>
          {/* Nothing found is said by the panel below. */}
          <p class="sr-only" role="status">{query.trim() && found.length ? `${counted(found.length, "card")} found` : saved}</p>
          {found.length === 0 && <EmptyPanel size="compact" announce title="No card has those words" secondary={{ label: "Clear search", onClick: () => { setQuery(""); search.current?.querySelector("input")?.focus(); } }} />}
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="rows cards" aria-label={`Cards in ${deck.name}`}>
            {found.slice(0, chunk.shown).map((c) => (
              <li key={c.id} data-flip-key={c.id}>
                <ListRow size="lg" title={<Words>{c.front}</Words>} sub={<Words>{c.back}</Words>} tip={`${c.front}\n${c.back}`} meta={c.paused ? "Paused" : capital(comesBack(c.plan, now))}
                  onClick={() => setOpen({ kind: "edit", card: c })}
                  actions={<More label={`More for ${c.front}`} items={[
                    { label: "Edit card", icon: "edit", onSelect: () => setOpen({ kind: "edit", card: c }) },
                    { label: c.paused ? "Show again" : "Pause card", icon: c.paused ? "play" : "pause", onSelect: () => pause(c) },
                    ...(others.length ? [{ label: "Move to another deck", icon: "move" as const, onSelect: () => setOpen({ kind: "move", card: c }) }] : []),
                    { label: "Delete card", icon: "trash", danger: true, onSelect: () => remove(c) },
                  ]} />} />
              </li>
            ))}
          </ul>
          {chunk.hasMore && <div ref={chunk.sentinelRef} class="sentinel" aria-hidden="true" />}
        </>
      )}
      {open?.kind === "edit" && <EditCard card={open.card} onClose={() => setOpen(null)} onSave={async (sides) => {
        await call("flashcards.cards.update.v1", { deck: id, card: open.card.id, ...sides });
        setOpen(null);
        setSaved(`Saved: ${sides.front}`);
        await refresh();
      }} />}
      {open?.kind === "move" && <MoveCard card={open.card} decks={others} onClose={() => setOpen(null)} onMove={async (to) => {
        const r = await call("flashcards.cards.move.v1", { deck: id, cards: [open.card.id], to });
        setOpen(null);
        tell(`Moved to ${r.deck.name}.`, () => call("flashcards.cards.move.v1", { deck: r.deck.id, cards: r.cards, to: id }));
        await refresh();
      }} />}
      {open?.kind === "rename" && <RenameDeck name={deck.name} onClose={() => setOpen(null)} onSave={async (name) => {
        const r = await call("flashcards.deck.rename.v1", { deck: id, name });
        setOpen(null);
        if (r.before !== name) tell(`Renamed to ${r.deck.name}.`, () => call("flashcards.deck.rename.v1", { deck: id, name: r.before }));
        await refresh();
      }} />}
      {open?.kind === "export" && <ExportDeck name={deck.name} cards={cards} onClose={() => setOpen(null)} onCopied={() => { setOpen(null); tell(`Copied ${counted(cards.length, "card")}.`); }} />}
    </div>
  );
}
