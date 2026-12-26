// Bringing in a file of cards: choose it, see what would be added and what is left out and why, then one button.
import { BringFiles, BringPreview, type BroughtFile, FileRefusal, LastImport, readTableText, refusalWords, TABLE_ACCEPT, useGiven } from "@mini/bring";
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, Field, Select } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Tell } from "./App";
import { call, words } from "./api";
import { ALL_OTHERS, ANKI_PACKAGE, deckName, FILE_MAX, isAnkiPackage, openCards, readCards } from "./cardFile";
import { counted } from "./days";
import { type Card, type DeckRow, NAME_MAX, nameProblem, tidyName } from "./decks";
import { addWords, asideWords, behindWords, decksIn, knownWords, LEFT_WORDS, placeFor, planImport, type Target } from "./importPlan";
import type { TeamDecks } from "./useTeamDecks";
import type { Actions } from "./worker";

const PART = 200;
const SHOWN = 5;
/** What "Put them in" can say besides a deck's id. */
const IN_FILE = "file", NEW = "new";
const cut = (s: string): string => (s.length > 200 ? `${s.slice(0, 200)}…` : s).replace(/\n/g, " ");
type Last = Actions["flashcards.import.last.v1"]["output"]["last"];

export function ImportDialog({ decks, team, brought, tell, refresh, onClose }: { decks: DeckRow[]; team?: TeamDecks; /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; tell: Tell; refresh: () => Promise<void>; onClose: () => void }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [header, setHeader] = useState<boolean | undefined>(), [sides, setSides] = useState<{ front?: number; back?: number }>({});
  const [where, setWhere] = useState(""), [name, setName] = useState("");
  const [cardsOf, setCardsOf] = useState<ReadonlyMap<string, Card[]>>(new Map());
  const [last, setLast] = useState<Last>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const readLast = (): void => { call("flashcards.import.last.v1", {}).then((r) => setLast(r.last), () => { /* the line is only an offer */ }); };
  useEffect(readLast, []);

  const table = useMemo(() => (file ? openCards(file.name, file.text, header) : null), [file, header]);
  const open = table && !("help" in table) ? table : null;
  const front = sides.front ?? open?.front ?? 0, back = sides.back ?? open?.back ?? 0;
  const read = useMemo(() => (open ? readCards(open, front, back) : null), [open, front, back]);
  const named = !!read?.cards.some((c) => c.deck), to = where || (named ? IN_FILE : NEW);
  const target: Target = useMemo(() => {
    const deck = decks.find((d) => d.id === to);
    return deck ? { to: "deck", id: deck.id, name: deck.name } : to === IN_FILE ? { to: "file", otherwise: tidyName(name) } : { to: "new", name: tidyName(name) };
  }, [to, name, decks]);

  // The decks the cards would go to are read, to say which cards are there already.
  const needed = useMemo(() => {
    if (!read) return [];
    if (target.to === "deck") return [target.id];
    const names = target.to === "new" ? [target.name] : [...decksIn(read.cards, target.otherwise).values()].map((d) => d.name);
    return [...new Set(names.flatMap((n) => { const { deck, shared } = placeFor(n, decks); return [...(deck ? [deck] : []), ...shared].map((d) => d.id); }))];
  }, [read, target, decks]);
  const missing = needed.filter((id) => !cardsOf.has(id)).join(" ");
  useEffect(() => {
    if (!missing) return;
    let live = true;
    void (async () => {
      const got = new Map(cardsOf);
      try { for (const id of missing.split(" ")) got.set(id, (await call("flashcards.deck.get.v1", { deck: id })).cards); } catch (e) { if (live) setError(words(e)); return; }
      if (live) setCardsOf(got);
    })();
    return () => { live = false; };
  }, [missing]);

  const plan = useMemo(() => (read && !missing ? planImport(read.cards, target, decks, cardsOf) : null), [read, target, decks, cardsOf, missing]);
  const blank = target.to === "new" ? nameProblem(target.name) : null;
  const problem = plan?.problem ?? (table && "help" in table ? table.help : "");

  async function choose([picked]: BroughtFile[]): Promise<void> {
    if (!picked) return;
    setFile(null); setHeader(undefined); setSides({}); setWhere(""); setError("");
    try {
      if (isAnkiPackage(picked.file.name)) throw new FileRefusal(ANKI_PACKAGE, "not-text");
      const text = await readTableText(picked.file, FILE_MAX);
      setName(deckName(picked.file.name.replace(/\.[^.]+$/, "")) || "Imported cards");
      setFile({ name: picked.file.name, text });
    } catch (e) { setError(refusalWords(e)); }
  }

  useGiven(brought, (given) => { if (!busy) void choose(given); });

  async function run(): Promise<void> {
    if (!plan || !file || busy) return;
    setBusy(true); setError("");
    let id: string | undefined, added = 0;
    try {
      for (const g of plan.groups) {
        let deck = g.id ?? g.name;
        for (let i = 0; i < g.cards.length; i += PART) {
          const cards = g.cards.slice(i, i + PART).map(({ front: f, back: b, paused, plan: p }) => ({ front: f, back: b, ...(paused ? { paused } : {}), ...(p && p.k !== "new" ? { plan: p } : {}) }));
          const r = await call("flashcards.import.v1", { ...(id ? { import: id } : {}), name: file.name, deck, cards });
          id ??= r.import;
          deck = r.deck.id;
          added += r.added;
          if (r.added) team?.did(decks.find((d) => d.id === r.deck.id)?.team?.id, "added cards");
        }
      }
      const done = id;
      onClose();
      await refresh();
      tell(`Added ${counted(added, "card")} from ${file.name}.`, done ? async () => tell((await call("flashcards.import.undo.v1", { import: done })).message) : undefined);
    } catch (e) {
      setError(added ? `${counted(added, "card")} ${added === 1 ? "was" : "were"} added, then it stopped. ${words(e)}` : words(e));
      setBusy(false); setCardsOf(new Map()); readLast();
      await refresh();
    }
  }
  async function takeBack(done: string): Promise<void> {
    setBusy(true);
    try { const r = await call("flashcards.import.undo.v1", { import: done }); onClose(); await refresh(); tell(r.message); } catch (e) { setError(words(e)); setBusy(false); }
  }

  const choice = open?.kind === "table" || open?.kind === "anki" ? open : null;
  const columns = (choice?.columns ?? []).map((c) => ({ value: String(c.at), label: c.name }));
  const adds = plan && !problem && !blank ? plan.adds : 0;
  return (
    <Dialog title="Import cards" width={520} onClose={onClose} sub="A file from Anki, Quizlet or a spreadsheet, or one that Flashcards exported. You see what it would add before anything changes." footer={
      <>
        <Button onClick={onClose}>{plan && !adds ? "Close" : "Cancel"}</Button>
        {adds > 0 && <BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void run()}>{`Add ${counted(adds, "card")}`}</BusyButton>}
      </>
    }>
      <div class="bring-form">
        <BringFiles label="File with cards" accept={`${TABLE_ACCEPT},.apkg,.colpkg,text/tab-separated-values`} disabled={busy} buttonLabel={file ? "Choose another file" : "Choose file"} fileNames={file ? [file.name] : []}
          hint={file ? undefined : "In Anki, choose File, then Export, then “Notes in Plain Text”. In Quizlet, open a set, choose Export, copy the text and save it as a file, or use Paste a list."} onFiles={(f) => void choose(f)} />
        <ErrorNote error={error || problem} />
        {choice && columns.length > 2 && (
          <div class="bring-pair">
            <Select label="Front" value={String(front)} options={columns} onChange={(v) => setSides({ front: Number(v), back: Number(v) === back ? choice.columns.find((c) => c.at !== Number(v))?.at : back })} />
            <Select label="Back" value={String(back)} options={[...columns.filter((c) => c.value !== String(front)), { value: String(ALL_OTHERS), label: "All other columns" }]} onChange={(v) => setSides({ front, back: Number(v) })} />
          </div>
        )}
        {choice && columns.length === 2 && read && read.cards.length > 0 && <Checkbox checked={front > back} label="Swap front and back" sub="For a file that has the answer first." onChange={() => setSides({ front: back, back: front })} />}
        {choice && choice.header !== null && <Checkbox checked={choice.header} label="The first row has the column names" onChange={(v) => { setHeader(v); setSides({}); }} />}
        {read && read.cards.length > 0 && (
          <div class="bring-pair">
            <Select label="Put them in" value={to} onChange={setWhere} options={[
              ...(named ? [{ value: IN_FILE, label: "The decks named in the file" }] : []), { value: NEW, label: "New deck" }, ...decks.filter((d) => !d.team).map((d) => ({ value: d.id, label: d.name })),
            ]} />
            {to === NEW && <Field label="Name of the deck" value={name} error={blank ?? undefined} onInput={(v) => setName(v.slice(0, NAME_MAX))} />}
          </div>
        )}
        {open && read && plan && !plan.problem && !blank && (
          <BringPreview message={addWords(plan)} head={["Front", "Back", ...(plan.groups.length > 1 ? ["Deck"] : [])]}
            sample={plan.groups.flatMap((g) => g.cards.slice(0, SHOWN).map((c) => [cut(c.front), cut(c.back), ...(plan.groups.length > 1 ? [g.name] : [])])).slice(0, SHOWN)}
            notes={[
              knownWords(plan.known), asideWords(plan.aside), read.progress ? "How far each card is learned comes along." : "", behindWords(read, open.kind),
              open.unclosedAt ? `The file could be read only up to row ${open.unclosedAt}: a quotation mark there never closes.` : "",
            ]}
            left={read.left.map((l) => ({ line: l.line, text: l.text, why: LEFT_WORDS[l.why] }))} />
        )}
        {(!file || error) && last && <LastImport what={counted(last.cards, "card")} name={last.name} at={last.at} busy={busy} onTakeBack={() => void takeBack(last.id)} />}
      </div>
    </Dialog>
  );
}
