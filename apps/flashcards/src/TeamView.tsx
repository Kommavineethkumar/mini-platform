// A shared deck on screen: the line on its page, the decks to add from the workspace, and the two questions before others see
// something or stop seeing it.
import { Button, BusyButton, ErrorNote, KindTile, ListRow, toneOf } from "@mini/kit";
import { cardsStackGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { words } from "./api";
import { counted, dayOf } from "./days";
import type { DeckRow } from "./decks";
import { Ask } from "./dialogs";
import { dayWords } from "./KnowBy";
import { Dots, Words } from "./parts";
import { LaterRoundMenu, laterRound } from "./RoundPlans";
import { moveRows } from "@mini/kit/src/rowStops";
import type { Shared, TeamDecks } from "./useTeamDecks";

/** Under a shared deck's name: what is everyone's here, and what is not. */
export function SharedNote({ deck, team }: { deck: DeckRow; team?: TeamDecks }) {
  if (!deck.team) return null;
  const { where } = deck.team, at = team?.of(deck);
  if (!team || team.key !== deck.team.place) return <p class="muted shared-note">Shared with {where}. Changes go both ways while you are there.</p>;
  return (
    <p class="muted shared-note">
      {team.mayWrite ? `Shared with ${where}. The cards are everyone's, and your reviews are only yours.` : `Shared with ${where}. You can look there, so what you change stays in your copy.`}
      {at?.behind ? ` ${where} cannot be reached right now, so this may be behind.` : team.mayWrite && at && at.here > 0 ? ` There is no room there for ${counted(at.here, "card")} of yours.` : ""}
    </p>
  );
}

/** A live round that somebody started, with the way in. `only`: of this deck. */
export function LiveRounds({ team, only, onJoin }: { team: TeamDecks; only?: string; onJoin: (round: { id: string; name: string }) => void }) {
  const on = team.rounds.filter((r) => !only || r.id === only);
  return (
    <div class="live-rounds" role="status">
      {on.map((r) => (
        <section class="due-now live" key={r.id} aria-label={`Live round: ${r.name}`}>
          <div>
            <p class="due-title">{only ? "A live round is on" : <Words>{r.name}</Words>}</p>
            <p class="muted">{only ? "" : "Live round. "}Started by <bdi>{r.who}</bdi>.</p>
          </div>
          <Button size="lg" label={`${team.mayWrite ? "Join" : "Watch"} the live round of ${r.name}`} onClick={() => onJoin(r)}>{team.mayWrite ? "Join" : "Watch"}</Button>
        </section>
      ))}
    </div>
  );
}

/** What others share here that the person does not have yet. */
export function SharedDecks({ team, tell, focus, onFocused, onAdd }: { team: TeamDecks; tell: Tell; /** The deck a teammate's link leads to. */ focus?: string; onFocused: () => void; onAdd: (deck: Shared) => Promise<void> }) {
  const id = useId(), busy = useRef(false), list = useRef<HTMLUListElement>(null);
  const [adding, setAdding] = useState(""), [error, setError] = useState("");
  useEffect(() => {
    const row = focus && list.current?.querySelector<HTMLElement>(`[data-shared="${CSS.escape(focus)}"] button`);
    if (row) { row.focus(); onFocused(); }
  }, [focus, team.others.length]);
  if (!team.others.length) return null;
  async function add(deck: Shared) {
    if (busy.current) return;
    busy.current = true; setAdding(deck.id); setError("");
    try { await onAdd(deck); } catch (e) { setError(words(e)); }
    busy.current = false; setAdding("");
  }
  return (
    <section class="shared-decks" aria-labelledby={id}>
      <h2 id={id}>In {team.place}</h2>
      <ErrorNote error={error} />
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="rows mini-home-list decks" ref={list} aria-labelledby={id} onKeyDown={moveRows}>
        {team.others.map((d) => (
          <li key={d.id} data-shared={d.id}>
            <ListRow size="lg" wrap lead={<KindTile glyph={cardsStackGlyph} tone={toneOf(d.name)} />} title={<Words>{d.name}</Words>} tip={d.name} sub={<Dots facts={[counted(d.cards, "card"), <>Shared by <bdi>{d.who}</bdi></>, laterRound(team, d.id), ((by) => by && `Know it by ${dayWords(by.day, dayOf(Date.now()))}`)(team.dayFor(d.id))].filter(Boolean)} />}
              actions={<span class="do" data-col="add"><BusyButton size="sm" busy={adding === d.id} label={`Add ${d.name} to my decks`} onClick={() => void add(d)}>Add to my decks</BusyButton><LaterRoundMenu team={team} id={d.id} tell={tell} /></span>} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ShareDeck({ deck, place, onShare, onClose }: { deck: DeckRow; place: string; onShare: () => Promise<void>; onClose: () => void }) {
  return (
    <Ask title={`Share ${deck.name} with ${place}?`} verb="Share deck" onClose={onClose} act={onShare}>
      {() => <>
        <p>Anyone in {place} can add it to their decks. Cards that one of you adds, changes or deletes change for everyone.</p>
        <p class="muted">Your reviews, the cards you pause and how well you know them stay yours.</p>
      </>}
    </Ask>
  );
}

export function StopSharing({ deck, place, onStop, onClose }: { deck: DeckRow; place: string; onStop: () => Promise<void>; onClose: () => void }) {
  return (
    <Ask title={`Stop sharing ${deck.name}?`} verb="Stop sharing" onClose={onClose} act={onStop}>
      {() => <p>It is taken out of {place}. Everyone who added it keeps the copy they have, and so do you.</p>}
    </Ask>
  );
}
