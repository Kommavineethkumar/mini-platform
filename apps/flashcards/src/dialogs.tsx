// The small questions: edit a card, move it, rename a deck, take a deck's text, how many new cards a day.
import { Button, Dialog, ErrorNote, Field, NumberField, Select, TextArea, useFieldId } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { copyText, words } from "./api";
import { counted } from "./days";
import { type Card, type DeckRow, NAME_MAX, nameProblem, NEW_PER_DAY_MAX, type Pair, tidy, tidyName } from "./decks";
import { FrontField, GapCards } from "./GapField";
import { type GapPair, ONE_GAP, readWritten } from "./gaps";
import { focusField, SideField } from "./parts";
import { deckText } from "./paste";

/** A dialog with one thing to do. `act` says a sentence when it cannot, or throws; the dialog then stays open with it. */
export function Ask({ title, sub, verb, typed, act, onClose, children }: { title: string; sub?: string; verb: string; /** What its form holds, if losing it would be a pity: the dialog then asks first. */ typed?: unknown[]; act: () => Promise<void> | string; onClose: () => void; children: (submit: () => void, /** For the field that the problem is about. */ wrong: { invalid: boolean; describedBy: string }) => ComponentChildren }) {
  const [error, setError] = useState(""), errorId = useFieldId("ask");
  const busy = useRef(false);
  const submit = async () => {
    if (busy.current) return;
    busy.current = true;
    try { const r = act(); if (typeof r === "string") setError(r); else await r; } catch (e) { setError(words(e)); } finally { busy.current = false; }
  };
  return (
    <Dialog title={title} sub={sub} width={420} typed={typed} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={submit}>{verb}</Button></>}>
      <div class="form">{children(submit, { invalid: !!error, describedBy: errorId })}<ErrorNote id={errorId} error={error} /></div>
    </Dialog>
  );
}

/** Under the title, for a card that others have too. `who` wrote it last. */
export const editNote = (where: string | undefined, who: string | undefined) => `Changes for everyone in ${where}.${who ? ` ${who} wrote it last.` : ""}`;

export function EditCard({ card, sub, below, onSave, single, onClose }: { card: Pair; sub?: string; /** Under the two sides, with a way to fill them in. */ below?: (use: (p: Pair) => void) => ComponentChildren; /** `changed`: only the sides that are other words now. The rest may have been changed elsewhere since. `more`: the cards of the other gaps in a sentence. */ onSave: (p: Pair, changed: Partial<Pair>, more: readonly GapPair[]) => Promise<void>; /** It stays one card, whatever its gaps. */ single?: boolean; onClose: () => void }) {
  const [front, setFront] = useState(card.front), [back, setBack] = useState(card.back), [was] = useState(card);
  const form = useRef<HTMLDivElement>(null), written = readWritten({ front, back }), unfit = (side: "front" | "back") => written.side === side || !tidy(side === "front" ? front : back);
  const save = () => {
    const [pair, ...more] = written.cards;
    if (!pair) return written.problem ?? "";
    if (single && more.length) return ONE_GAP;
    const { front, back } = pair;
    return onSave({ front, back }, { ...(front === was.front ? {} : { front }), ...(back === was.back ? {} : { back }) }, more);
  };
  return (
    <Ask title="Edit card" sub={sub} verb="Save card" typed={[front, back]} onClose={onClose} act={save}>
      {(submit, wrong) => (
        <div class="form" ref={form}>
          <FrontField {...wrong} invalid={wrong.invalid && unfit("front")} value={front} onInput={setFront} rows={3} onEnter={() => focusField(form.current, 1)} />
          <SideField label="Back" {...wrong} invalid={wrong.invalid && unfit("back")} value={back} onInput={setBack} rows={3} onEnter={submit} />
          <GapCards cards={written.cards} />
          {below?.((p) => { setFront(p.front); setBack(p.back); focusField(form.current, 0); })}
        </div>
      )}
    </Ask>
  );
}

const NEW_DECK = "new";
/** `create`: `to` is the name of a deck that is to be made. */
export function MoveCards({ cards, decks, all, onMove, onClose }: { cards: readonly Card[]; /** Where they can go. */ decks: DeckRow[]; /** Also the deck they are in: its name is taken. */ all: readonly DeckRow[]; onMove: (to: string, create: boolean) => Promise<void>; onClose: () => void }) {
  const [to, setTo] = useState(decks[0]?.id ?? NEW_DECK), [name, setName] = useState(""), making = to === NEW_DECK;
  const what = cards.length === 1 ? "card" : counted(cards.length, "card"), form = useRef<HTMLDivElement>(null);
  const act = () => {
    if (!making) return onMove(to, false);
    const wanted = tidyName(name), problem = nameProblem(wanted) ?? (all.some((d) => d.name.toLowerCase() === wanted.toLowerCase()) ? `You already have a deck called “${wanted}”.` : null);
    if (problem) focusField(form.current, 0);
    return problem ?? onMove(wanted, true);
  };
  return (
    <Ask title={`Move ${what}`} sub={cards.length === 1 ? cards[0]?.front : undefined} verb={`Move ${what}`} typed={[name]} onClose={onClose} act={act}>
      {(submit, wrong) => (
        <div class="form" ref={form}>
          {decks.length > 0 && <Select label="To" value={to} options={[...decks.map((d) => ({ value: d.id, label: d.team ? `${d.name}, shared with ${d.team.where}` : d.name })), { value: NEW_DECK, label: "New deck" }]} onChange={(v) => { setTo(v); if (v === NEW_DECK) requestAnimationFrame(() => focusField(form.current, 0)); }} />}
          {making && <Field label="Name of the new deck" {...wrong} value={name} onInput={(v) => setName(v.slice(0, NAME_MAX))} onEnter={submit} />}
        </div>
      )}
    </Ask>
  );
}

export function RenameDeck({ name, onSave, onClose }: { name: string; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [value, setValue] = useState(name);
  return (
    <Ask title="Rename deck" verb="Rename deck" typed={[value]} onClose={onClose} act={() => nameProblem(tidyName(value)) ?? onSave(tidyName(value))}>
      {(submit, wrong) => <Field label="Name" {...wrong} value={value} onInput={(v) => setValue(v.slice(0, NAME_MAX))} onEnter={submit} />}
    </Ask>
  );
}

export function NewPerDay({ value, onSave, onClose }: { value: number; onSave: (n: number) => Promise<void>; onClose: () => void }) {
  const [n, setN] = useState<number | null>(value);
  return (
    <Ask title="New cards a day" sub="Each new card comes back a few times in the days after, so a small number keeps your reviews short." verb="Save" onClose={onClose}
      act={() => (n === null || !Number.isInteger(n) || n < 0 || n > NEW_PER_DAY_MAX ? `Choose a whole number from 0 to ${NEW_PER_DAY_MAX}.` : onSave(n))}>
      {(submit, wrong) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: it hears the Enter key of the box inside it, which the kit's NumberField does not report
        <div onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); submit(); } }}>
          <NumberField {...wrong} label="New cards a day, in each deck" value={n} onInput={setN} min={0} max={NEW_PER_DAY_MAX} steppers />
        </div>
      )}
    </Ask>
  );
}

export function ExportDeck({ name, cards, onCopied, onClose }: { name: string; cards: Card[]; onCopied: () => void; onClose: () => void }) {
  const text = useMemo(() => deckText(cards), [cards]);
  const box = useRef<HTMLDivElement>(null);
  return (
    <Ask title={`${name} as text`} sub="One card on each line, with a tab between front and back. It fits a spreadsheet, or Paste a list." verb="Copy text" onClose={onClose}
      act={async () => {
        if (await copyText(text)) return onCopied();
        box.current?.querySelector("textarea")?.select();
        throw new Error("Mini could not copy it. The text is selected: copy it from here.");
      }}>
      {() => <div ref={box}><TextArea ariaLabel="The deck as text" value={text} rows={8} mono /></div>}
    </Ask>
  );
}
