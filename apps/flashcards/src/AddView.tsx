import { BusyButton, Button, Checkbox, ErrorNote, Field, IconButton, Select, Tabs, TextArea, useKeepFocus, useListMotion } from "@mini/kit";
import type { RefObject } from "preact";
import { type MutableRef, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { type Added, addAll, call, gapsSaved, saveCard, takeBack, words } from "./api";
import { counted, grouped } from "./days";
import { editNote } from "./dialogs";
import { type CardRow, type DeckRow, FIRST_DECK, NAME_MAX, nameProblem, type Pair, pairKey, planAdd, sameFront, TEXT_MAX, tidy, tidyName } from "./decks";
import { isExample } from "./FirstDeck";
import { FrontField, GapCards } from "./GapField";
import { type GapPair, readWritten } from "./gaps";
import { Counted, useSettled } from "./motion";
import { EditTwin, twinLine, Twins, useTwins } from "./Twins";
import { siteOf, type WebPage } from "./page";
import { kindWord, type SourceRef } from "./source";
import type { ToKeep } from "./PageView";
import { focusField, SideField, Top, useEscape, Words } from "./parts";
import type { TeamDecks } from "./useTeamDecks";
import { useWays } from "./useWays";
import { type BadRow, type List, type Mark, MARK_WORDS, NO_SIDES, parseList, withoutLines } from "./paste";

/** What is typed and not added yet. It outlives the screen, so going back to look at a deck loses nothing. */
export interface Draft {
  deck: string; name: string; front: string; back: string; list: string; both: boolean;
  /** The text another app handed over, as it came. */ sent?: string;
  /** The way back to it, which the card keeps. */ from?: SourceRef; /** The page that text was read on. `keep`: others are to find it with the answer. */ page?: WebPage; keep?: boolean;
}
/** Also once the screen is left: the draft outlives it. */
type SetDraft = (patch: Partial<Draft> | ((now: Draft) => Partial<Draft>)) => void;
export const EMPTY_DRAFT: Draft = { deck: "", name: "", front: "", back: "", list: "", both: false };

const NEW_DECK = "new";
const SHOWN_ROWS = 100;
const SHOWN_BAD = 20;
/** In a deck that others fill too: asks them for the backs of these. `back`: what taking it back does here. */
interface Ask { place: string; fronts: (fronts: string[], back?: () => void) => Promise<void> }

/** Cards that ask the same as one being written: who wrote one, and saving a change to it. */
interface There { who: (card: CardRow) => string | undefined; note: (card: CardRow) => string | undefined; save: (card: CardRow, changed: Partial<Pair>, more: readonly GapPair[]) => Promise<void> }

interface JustAdded extends Pair { /** As it was written, when it has gaps. */ typed?: Pair; undo: Added["undo"] }

/** Adding cards: one after the other, or a whole list. */
export function AddView({ deck, how, decks, stamp, draft, team, tell, forAll, refresh, onReview, onHow, onDeck, onBack, onListAdded, onKeep }: {
  deck: string; how: "one" | "list"; decks: DeckRow[]; stamp: number; draft: MutableRef<Draft>; team?: TeamDecks; tell: Tell; /** Said of a deck whose new cards go to others as well. */ forAll: (deck: DeckRow) => string; refresh: () => Promise<void>;
  /** Straight on to the cards of the person's first deck. */ onReview?: () => void;
  onHow: (how: "one" | "list") => void; onDeck: (deck: string) => void; onBack: () => void; /** `left`: how many lines could not be read. They stay in the box, to be corrected. */ onListAdded: (r: Added, left: number) => void;
  /** The page the new cards are from is to be kept for everyone who has the deck. */ onKeep: (k: ToKeep) => void;
}) {
  const [d, setD] = useState<Draft>(draft.current);
  const set: SetDraft = (patch) => { const now = draft.current; draft.current = { ...now, ...(typeof patch === "function" ? patch(now) : patch) }; setD(draft.current); };
  const [nameError, setNameError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLDivElement>(null);
  useKeepFocus(root);
  const chosen = decks.find((x) => x.id === deck);
  /** The person has no deck yet, so a new one needs no name. */
  const none = !decks.some((x) => !isExample(x));
  const making = !chosen, note = chosen ? forAll(chosen) : "";
  const ways = useWays(team, chosen?.team);
  const mayKeepPage = !!chosen && !!ways?.mayWrite;
  /** For a card that the person can only write half of: whoever knows it writes the back (wanted.ts). */
  const ask: Ask | undefined = chosen && ways?.mayWrite ? { place: ways.place, fronts: async (fronts, back) => {
    if (fronts.some((f) => f.length > TEXT_MAX)) throw new Error(`Keep each side to ${grouped(TEXT_MAX)} characters.`);
    const { cards } = await call("flashcards.deck.get.v1", { deck: chosen.id });
    const { asked, undo } = await ways.want(fronts, cards.map((c) => c.front)), out = fronts.length - asked;
    tell(`${ways.place} is asked${fronts.length > 1 ? ` for ${counted(asked, "answer")}` : ""}. Whoever knows ${asked === 1 ? "it writes the answer" : "one writes it"}.${out ? ` ${counted(out, "line")} left out: already there.` : ""}`, async () => { await undo(); back?.(); });
  } } : undefined;
  const cards = useCards(chosen?.id ?? "", stamp, (how === "one" ? d.front : d.list).trim() !== "");
  const who = (c: CardRow) => (c.shared && chosen ? team?.of(chosen)?.who(c.shared.id) : undefined);
  const there: There = { who, note: (c) => (note ? editNote(chosen?.team?.where, who(c)) : undefined), save: async (card, changed, more) => {
    if (!chosen) return;
    const { undo } = await saveCard(chosen.id, card, changed, more);
    team?.did(chosen.team?.id, "changed a card");
    await refresh();
    tell(more.length ? gapsSaved(more.length) : note ? `Saved for everyone in ${chosen.team?.where}.` : "Card saved.", undo.length ? () => takeBack(undo) : undefined);
  } };
  useEffect(() => { set({ deck: chosen?.id ?? "" }); }, [chosen?.id]);
  // The first field takes the focus: the name of a new deck, else the front or the list. The very first
  // deck has a name already. Once it is drawn, since a pane that opens with a text from another app is not in sight yet.
  useEffect(() => { const frame = requestAnimationFrame(() => focusField(form.current, making && none ? 1 : 0)); return () => cancelAnimationFrame(frame); }, [how]);

  useEscape(onBack);
  useSettled(form, how);

  /** The deck to add to, or null after saying what is missing. A new deck without a name is only let through when it is the first. */
  const target = (): string | null => {
    if (chosen) return chosen.id;
    const name = tidyName(d.name) || (none ? FIRST_DECK : "");
    const problem = nameProblem(name) ?? (decks.some((x) => x.name.toLowerCase() === name.toLowerCase()) ? `You already have a deck called “${name}”. Choose it above, or use another name.` : null);
    setNameError(problem ?? "");
    if (problem) focusField(form.current, 0);
    return problem ? null : name;
  };
  async function add(pairs: GapPair[], done: (r: Added) => void) {
    const to = target();
    if (to === null || busy) return;
    setBusy(true); setError("");
    try {
      const r = await addAll(to, pairs, d.both, how === "one" ? draft.current.from : undefined);
      if (r.added) team?.did(chosen?.team?.id, "added cards");
      const { page, keep } = draft.current;
      if (how === "one" && page && keep && mayKeepPage) onKeep({ deck: r.deck.id, cards: r.undo.flatMap((u) => u.input.cards as string[]), page });
      set({ name: "" });
      onDeck(r.deck.id);
      // First the list of decks, so that a new deck is in it and its name field is gone when the focus is placed.
      await refresh();
      done(r);
    } catch (e) { setError(words(e)); await refresh(); }
    setBusy(false);
  }

  return (
    <div class="column" ref={root}>
      <Top title="Add cards" back={{ label: "Go back", go: onBack }} focus={false} />
      <Tabs label="How to add cards" value={how} onChange={onHow} items={[{ value: "one", label: "One by one" }, { value: "list", label: "Paste a list" }]} />
      <div class="form" ref={form}>
        <div class="deck-choice">
          {decks.length > 0 && <Select label="Deck" value={chosen ? chosen.id : NEW_DECK} onChange={(v) => { onDeck(v === NEW_DECK ? "" : v); setNameError(""); if (v === NEW_DECK) requestAnimationFrame(() => focusField(form.current, 0)); }}
            options={[...decks.map((x) => ({ value: x.id, label: x.name })), { value: NEW_DECK, label: "New deck" }]} />}
          {making && <Field label="Name of the deck" value={d.name} error={nameError} placeholder={none ? FIRST_DECK : ""} onInput={(v) => { set({ name: v.slice(0, NAME_MAX) }); setNameError(""); }} onEnter={() => focusField(form.current, 1)} />}
        </div>
        {note && <p class="muted">{note}</p>}
        {how === "one"
          ? <OneByOne d={d} now={() => draft.current} set={set} form={form} first={making ? 1 : 0} busy={busy} add={add} ask={ask} keepIn={mayKeepPage ? ways.place : undefined} cards={cards} there={there} refresh={refresh} onReview={onReview} />
          : <PasteList d={d} set={set} cards={cards} busy={busy} ask={ask && { ...ask, fronts: (fronts, back) => { setError(""); return ask.fronts(fronts, back).catch((e) => { setError(words(e)); throw e; }); } }} onAdd={(pairs, left) => add(pairs, (r) => { const list = left.join("\n"); set({ list, sent: list }); onListAdded(r, left.length); })} />}
        <ErrorNote error={error} />
      </div>
    </div>
  );
}

const BothWays = ({ on, set }: { on: boolean; set: SetDraft }) =>
  <Checkbox checked={on} onChange={(both) => set({ both })} label="Both ways" sub="Also makes a card with the sides swapped, so you learn it in both directions." />;

const NONE: CardRow[] = [];
/** What the deck has already, to say so before anything is added. Read once something is written. */
function useCards(deck: string, stamp: number, wanted: boolean): CardRow[] {
  const [read, setRead] = useState<{ deck: string; cards: CardRow[] }>({ deck: "", cards: NONE });
  useEffect(() => {
    let live = true;
    if (!deck || !wanted) return;
    call("flashcards.deck.get.v1", { deck }).then((r) => { if (live) setRead({ deck, cards: r.cards }); }, () => { /* the worker checks again when adding */ });
    return () => { live = false; };
  }, [deck, wanted, stamp]);
  return read.deck === deck ? read.cards : NONE;
}

function OneByOne({ d, now, set, form, first, busy, add, ask, keepIn, cards, there, refresh, onReview }: {
  d: Draft; /** What is in the boxes at this moment. */ now: () => Draft; set: SetDraft; form: RefObject<HTMLDivElement>; /** Which field of the form is the front. */ first: number; busy: boolean;
  add: (pairs: GapPair[], done: (r: Added) => void) => Promise<void>; /** In a deck that others fill too. */ ask?: Ask; /** Where the page a text is from can be kept for others. */ keepIn?: string; cards: CardRow[]; there: There; refresh: () => Promise<void>; onReview?: () => void;
}) {
  const [missing, setMissing] = useState<{ side: "front" | "back"; text: string } | null>(null);
  const [recent, setRecent] = useState<JustAdded[]>([]);
  const [count, setCount] = useState(0);
  const [said, setSaid] = useState("");
  /** For a screen reader only: a card added is seen in the list below. */
  const [justAdded, setAdded] = useState("");
  /** Goes up with every card added: the front, by then the first field, is ready for the next one. */
  const [turn, setTurn] = useState(0);
  const written = useMemo(() => readWritten(d), [d.front, d.back]), twins = useTwins(cards, written.cards[0]?.front ?? d.front), [open, setOpen] = useState<CardRow | null>(null);
  const added = useRef<HTMLDivElement>(null), asking = useRef(false);
  useListMotion(added, recent.map(pairKey));
  useEffect(() => { if (turn) focusField(form.current, 0); }, [turn]);

  async function save() {
    const pair = { front: tidy(d.front), back: tidy(d.back) };
    const { cards: made, gaps, problem, side } = readWritten(pair);
    if (problem) {
      setMissing({ side, text: problem });
      focusField(form.current, side === "front" ? first : first + 1);
      return;
    }
    setMissing(null);
    await add(made, (r) => {
      // The next card may have been begun while this one was being saved.
      const next = now();
      set({ front: next.front === d.front ? "" : next.front, back: next.back === d.back ? "" : next.back, sent: undefined, from: undefined, page: undefined, keep: undefined });
      if (r.added) { setRecent((list) => [{ ...(gaps ? { front: made.map((c) => c.front).join("\n"), back: made[0]?.back ?? "", typed: pair } : pair), undo: r.undo }, ...list].slice(0, 5)); setCount((n) => n + r.added); }
      setAdded(r.added ? `Added: ${pair.front}` : "");
      setSaid(r.added ? "" : `${r.deck.name} already has this card, so it was not added again.`);
      setTurn((n) => n + 1);
    });
  }
  const half = !!ask && tidy(d.front) !== "" && tidy(d.back) === "" && !written.gaps;
  async function leave() {
    if (!ask || asking.current) return;
    asking.current = true;
    setMissing(null);
    try { await ask.fronts([tidy(d.front)]); setSaid(""); set({ front: "", back: "", sent: undefined, from: undefined, page: undefined, keep: undefined }); setTurn((n) => n + 1); } catch (e) { setSaid(words(e)); }
    asking.current = false;
  }
  async function undo(card: JustAdded) {
    try {
      await takeBack(card.undo);
      setAdded("");
      // As a rule it is taken out to put something right, so its words are back in the boxes, unless another card is being written there.
      const { front, back } = now(), free = !front.trim() && !back.trim();
      if (free) { set({ front: (card.typed ?? card).front, back: (card.typed ?? card).back }); setTurn((n) => n + 1); }
      setSaid(free ? "Card taken back out. Its words are in the boxes, to change them." : "Card taken back out.");
    } catch (e) { setSaid(words(e)); }
    setRecent((list) => list.filter((c) => c !== card));
    setCount((n) => Math.max(0, n - (card.undo[0] ? (card.undo[0].input.cards as unknown[]).length : 0)));
    await refresh();
  }
  return (
    <>
      {d.sent && !d.list && d.back.trim() && <p class="muted" role="status">{`The text you sent is on the back. Write a question or a word for it on the front.${d.from ? ` The card leads back to the ${kindWord(d.from)}.` : ""}${tidy(d.back).length > TEXT_MAX ? ` It is long for a card: keep the part to learn, up to ${grouped(TEXT_MAX)} characters.` : ""}`}</p>}
      <FrontField value={d.front} onInput={(front) => { set({ front }); setMissing(null); setSaid(""); setAdded(""); }} error={missing?.side === "front" ? missing.text : undefined} onEnter={() => focusField(form.current, first + 1)} />
      <Twins cards={twins} who={there.who} onOpen={setOpen} />
      <SideField label="Back" rows={d.sent && !d.list ? 5 : undefined} value={d.back} onInput={(back) => { set({ back, ...(back.trim() ? {} : { from: undefined }) }); setMissing(null); }} error={missing?.side === "back" ? missing.text : undefined} onEnter={save} />
      <GapCards cards={written.cards} />
      {!written.gaps && <BothWays on={d.both} set={set} />}
      {d.page && keepIn && <Checkbox checked={!!d.keep} onChange={(keep) => set({ keep })} label="Keep the page it is from" sub={`${d.page.title ? `${d.page.title}, ` : ""}${siteOf(d.page.url)}. Everyone in ${keepIn} who has this deck can open it from the answer.`} />}
      <div class="do">
        <BusyButton kind="primary" busy={busy} onClick={save}>{written.cards.length > 1 ? `Add ${counted(written.cards.length, "card")}` : "Add card"}</BusyButton>
        {half ? <Button onClick={() => void leave()}>{`Ask ${ask.place} for the answer`}</Button> : <span class="muted hint-keys">Enter goes on, Shift and Enter starts a new line.</span>}
      </div>
      <p class="sr-only" role="status">{said || twinLine(twins, there.who) || justAdded}</p>
      <p class="said">{said}</p>
      <div ref={added} class="added">{recent.length > 0 && (
        <div class="block">
          <div class="list-head"><h2><Counted text={`Added just now: ${counted(count, "card")}`} /></h2>{onReview && <Button onClick={onReview}>Review now</Button>}</div>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="pairs">
            {recent.map((c) => (
              <li key={pairKey(c)} data-flip-key={pairKey(c)}><Words lines>{c.front}</Words><Words lines class="muted">{c.back}</Words><IconButton icon="x" size={14} label={`Take ${c.front} back out`} onClick={() => undo(c)} /></li>
            ))}
          </ul>
        </div>
      )}</div>
      {open && <EditTwin card={open} note={there.note(open)} typed={tidy(d.back)} onClose={() => setOpen(null)} onSave={async (changed, done, more) => {
        await there.save(open, changed, more);
        setOpen(null);
        // What was typed is on that card now. Something else that was typed stays to be added.
        if (done) { set({ front: "", back: "", sent: undefined, from: undefined, page: undefined, keep: undefined }); setSaid(""); setTurn((n) => n + 1); }
      }} />}
    </>
  );
}

/** Lines of a paste that are no cards as they stand. */
const Lines = ({ title, ask, rows }: { title: string; ask?: boolean; rows: readonly BadRow[] }) => (rows.length === 0 ? null : (
  <div class="unread" data-ask={ask ? "" : undefined}>
    <h2>{title}</h2>
    {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
    <ul role="list">{rows.slice(0, SHOWN_BAD).map((b) => <li key={b.line}><span class="muted num">{`Line ${b.line}`}</span><Words lines>{b.front ?? b.text}</Words>{!b.front && b.why !== NO_SIDES && <span class="muted">{b.why}</span>}</li>)}</ul>
    {rows.length > SHOWN_BAD && <p class="muted">{`And ${grouped(rows.length - SHOWN_BAD)} more.`}</p>}
  </div>
));

function PasteList({ d, set, cards: now, busy, ask, onAdd }: { ask?: Ask; d: Draft; set: SetDraft; cards: CardRow[]; busy: boolean; onAdd: (pairs: GapPair[], left: string[]) => void }) {
  const [mark, setMark] = useState<Mark | "auto">("auto");
  const wanted = d.list.trim() !== "";
  /** The list has the answer first. */
  const [swapped, setSwapped] = useState(false);
  const read: List = useMemo(() => parseList(d.list, mark === "auto" ? undefined : mark), [d.list, mark]);
  const list: List = useMemo(() => (swapped ? { ...read, rows: read.rows.map((r) => (r.gap ? r : { ...r, front: r.back, back: r.front })) } : read), [read, swapped]);
  // While a long list is being added it comes to the deck in parts, and those are not cards that were there before.
  const held = useRef(now);
  if (!busy) held.current = now;
  const cards = held.current;
  const have = useMemo(() => new Set(cards.map(pairKey)), [cards]);
  /** Lines whose front the deck has, with another answer. Two meanings of one word are as good as a second try at one card, so the person says. */
  const twins = useMemo(() => new Map(list.rows.flatMap((r) => { const there = have.has(pairKey(r)) ? [] : sameFront(cards, r.front); return there[0] ? [[r, there[0].back] as const] : []; })), [cards, have, list]);
  const [without, setWithout] = useState(false), out = without ? twins.size : 0;
  const lines = useMemo(() => (out ? list.rows.filter((r) => !twins.has(r)) : list.rows), [list, twins, out]);
  const plan = useMemo(() => planAdd(have, lines, d.both), [have, lines, d.both]);
  const skipped = useMemo(() => new Set(plan.skipped), [plan]);
  // In a deck that others fill too, a line that is only a front is not a mistake: somebody else may know its back.
  const halves = ask ? list.bad.filter((b) => b.front) : [], bad = ask ? list.bad.filter((b) => !b.front) : list.bad;
  const [asking, setAsking] = useState(false);
  async function leave() {
    if (!ask || asking) return;
    setAsking(true);
    const before = d.list, left = withoutLines(before, halves), rest = left.trim() ? left : "";
    // Taken back, the lines are in the box again, unless something else was written there since.
    try { await ask.fronts(halves.map((b) => b.front ?? ""), () => set((now) => (now.list === rest ? { list: before } : {}))); set((now) => (now.list === before ? { list: rest, sent: rest } : {})); } catch { /* said under the list */ }
    setAsking(false);
  }
  const counts = [
    plan.add.length ? `${counted(plan.add.length, "card")} to add.` : "",
    plan.skipped.length ? `${counted(plan.skipped.length, "line")} left out: the deck or the list already has ${plan.skipped.length === 1 ? "it" : "them"}.` : "",
    out ? `${counted(out, "line")} left out: there with another answer.` : "",
    halves.length ? `${counted(halves.length, "line")} without an answer.` : "",
    bad.length ? `${counted(bad.length, "line")} could not be read.` : "",
  ].filter(Boolean).join(" ");
  // The rows worth a look come first: the ones that will be added, as they will read.
  const rows = list.rows.slice(0, SHOWN_ROWS);

  return (
    <>
      <TextArea label="Your list, one card on each line" rows={wanted ? 6 : 9} value={d.list} onInput={(v) => { set({ list: v }); setMark("auto"); }} placeholder={"das Brot - bread\nder Käse - cheese\ndie Milch - milk"}
        hint="Put a dash, a colon, a semicolon, a comma or a tab between front and back. Two columns copied from a spreadsheet work too, and so does a question with its answer on the line under it. {{c1::Words like this}} in a sentence are asked for." />
      {wanted && (
        <>
          {list.marks.length > 1 && <Select label="Front and back are split at" value={mark} onChange={setMark} width="min(100%, 260px)"
            options={[{ value: "auto", label: list.mark && mark === "auto" ? `Found by itself: ${MARK_WORDS[list.mark]}` : "Find it by itself" }, ...list.marks.map((m) => ({ value: m, label: `At ${MARK_WORDS[m]}` }))]} />}
          <BothWays on={d.both} set={set} />
          {list.rows.length > 0 && !d.both && <Checkbox checked={swapped} onChange={setSwapped} label="Swap front and back" sub="For a list that has the answer first." />}
          {twins.size > 0 && <Checkbox checked={without} onChange={setWithout} label={twins.size === 1 ? "Leave out the card that is there with another answer" : `Leave out the ${twins.size} cards that are there with another answer`} sub={`${twins.size === 1 ? "It is" : "They are"} marked below, with the answer that the deck has.`} />}
          <p role="status">{counts}</p>
          <Lines title="Without an answer" ask rows={halves} />
          <Lines title="Lines that could not be read" rows={bad} />
          {rows.length > 0 && (
            <table class="preview" aria-label="Cards in your list">
              <thead><tr><th scope="col">Front</th><th scope="col">Back</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={`${r.line} ${pairKey(r)}`} data-out={skipped.has(r) || (without && twins.has(r)) ? "" : undefined}>
                  <td><Words lines>{r.front}</Words></td>
                  <td><Words lines>{r.back}</Words>{skipped.has(r) && <span class="tag">Already there</span>}{twins.has(r) && <span class="tag">The deck says: <Words>{twins.get(r) ?? ""}</Words></span>}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {list.rows.length > rows.length && <p class="muted">{`And ${grouped(list.rows.length - rows.length)} more.`}</p>}
          <div class="do sticky">
            {(plan.add.length > 0 || !halves.length) && <BusyButton kind="primary" busy={busy} busyLabel="Adding…" disabled={!plan.add.length} onClick={() => onAdd(lines, list.bad.map((b) => b.text))}>{plan.add.length ? `Add ${counted(plan.add.length, "card")}` : "Add cards"}</BusyButton>}
            {ask && halves.length > 0 && <BusyButton kind={plan.add.length ? undefined : "primary"} busy={asking} busyLabel="Asking…" onClick={leave}>{`Ask ${ask.place} for ${counted(halves.length, "answer")}`}</BusyButton>}
            <Button onClick={() => { set({ list: "" }); setSwapped(false); }}>Clear list</Button>
          </div>
        </>
      )}
    </>
  );
}
