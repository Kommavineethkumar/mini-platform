// Taking cards out as a file: one deck or all of them, as a spreadsheet file that Mini can read back, or as a text file for Anki.
import { dayStamp, fileTitle, saveCsv, saveFile } from "@mini/bring";
import { BusyButton, Button, Dialog, ErrorNote, Segmented, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Tell } from "./App";
import { call, words } from "./api";
import { type DeckOut, deckAnki, deckCsv } from "./cardFile";
import { counted } from "./days";
import type { DeckRow } from "./decks";

const ALL = "all";
type Kind = "csv" | "anki";
const ABOUT: Record<Kind, string> = {
  csv: "Opens in any spreadsheet. It also holds how far each card is learned, so Flashcards can read it back as it was.",
  anki: "A text file for Anki: choose File, then Import there. It holds the front, the back and the deck of each card. How far each card is learned is not in it.",
};

export function ExportDialog({ decks, deck, tell, onClose }: { decks: DeckRow[]; /** The deck that is open. */ deck?: string; tell: Tell; onClose: () => void }) {
  const [which, setWhich] = useState(deck ?? ALL), [kind, setKind] = useState<Kind>("csv"), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const chosen = decks.filter((d) => d.cards > 0 && (which === ALL || d.id === which)), count = chosen.reduce((n, d) => n + d.cards, 0);
  async function save(): Promise<void> {
    setBusy(true); setError("");
    try {
      const out: DeckOut[] = [];
      for (const d of chosen) { const r = await call("flashcards.deck.get.v1", { deck: d.id }); out.push({ name: r.deck.name, cards: r.cards }); }
      const name = `${which === ALL ? "Flashcards" : fileTitle(out[0]?.name ?? "", "Flashcards")} ${dayStamp()}`;
      if (!(kind === "csv" ? saveCsv(`${name}.csv`, deckCsv(out)) : saveFile(`${name}.txt`, deckAnki(out), "text/plain;charset=utf-8"))) throw new Error("This window could not save the file.");
      onClose();
      tell(`Exported ${counted(out.reduce((n, d) => n + d.cards.length, 0), "card")}.`);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title="Export cards" width={440} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Reading…" disabled={!count} onClick={() => void save()}>{`Save ${counted(count, "card")}`}</BusyButton></>}>
      <div class="bring-form">
        {decks.length > 1 && <Select label="Which cards" value={which} onChange={setWhich} options={[{ value: ALL, label: "All decks" }, ...decks.map((d) => ({ value: d.id, label: d.name }))]} />}
        <div>
          <span class="lbl" aria-hidden="true">Kind of file</span>
          <Segmented kind="choice" label="Kind of file" value={kind} onChange={setKind} items={[{ value: "csv", label: "Spreadsheet (CSV)" }, { value: "anki", label: "For Anki" }]} />
          <p class="bring-hint">{ABOUT[kind]}</p>
        </div>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
