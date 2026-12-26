// What can be done with a whole deck, from its row on the first screen and from its own page.
import { useState } from "preact/hooks";
import type { Tell } from "./App";
import { call } from "./api";
import { counted } from "./days";
import type { DeckRow } from "./decks";
import { RenameDeck } from "./dialogs";
import { More } from "./parts";

export async function deleteDeck(deck: DeckRow, tell: Tell): Promise<void> {
  await call("flashcards.deck.delete.v1", { deck: deck.id });
  tell(deck.team ? `Deleted ${deck.name} from your decks. ${deck.team.where} still has it.` : deck.cards ? `Deleted ${deck.name} and its ${counted(deck.cards, "card")}.` : `Deleted ${deck.name}.`, () => call("flashcards.deck.restore.v1", { deck: deck.id }));
}
export async function renameDeck(deck: DeckRow, name: string, tell: Tell): Promise<void> {
  const r = await call("flashcards.deck.rename.v1", { deck: deck.id, name });
  if (r.before !== name) tell(`Renamed to ${r.deck.name}.`, () => call("flashcards.deck.rename.v1", { deck: deck.id, name: r.before }));
}

/** The menu of a deck's row. */
export function DeckMenu({ deck, onAdd, onAll, onExport, onDelete, tell, refresh }: {
  deck: DeckRow; onAdd: () => void; /** Every card, due or not. */ onAll: () => void; onExport: () => void; onDelete: () => void; tell: Tell; refresh: () => Promise<void>;
}) {
  const [naming, setNaming] = useState(false);
  return (
    <>
      <More row label={`More for ${deck.name}`} items={[
        { label: "Add cards", icon: "plus", onSelect: onAdd },
        ...(deck.cards > deck.paused ? [{ label: "Go through all cards", icon: "layers" as const, onSelect: onAll }] : []),
        ...(deck.cards ? [{ label: "Export", icon: "download" as const, onSelect: onExport }] : []),
        { label: "Rename deck", icon: "edit", onSelect: () => setNaming(true) },
        { label: "Delete deck", icon: "trash", danger: true, onSelect: onDelete },
      ]} />
      {naming && <RenameDeck name={deck.name} onClose={() => setNaming(false)} onSave={async (name) => { await renameDeck(deck, name, tell); setNaming(false); await refresh(); }} />}
    </>
  );
}
