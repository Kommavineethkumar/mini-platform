// The line at the top: an amount and what it was for, typed as one text. While the person types, a panel under it says how it
// is understood, with the category one press away from another. Enter saves exactly what the panel shows.
import { Button, Chip, ChipGroup, Icon } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { dayInWords, monthName, monthOf } from "./days";
import { readEntry } from "./entryText";
import { guessCategory } from "./guess";
import { starters, toDecimal } from "./money";
import { type Desk, messageOf, spending } from "./shared";

/** How many categories show before "More". */
const CHIPS = 11;
/** How long the person pauses before the reading is said aloud. */
const SAY_MS = 700;

export function EntryLine({ desk, text, setText, inputRef, shown, showMonth, onAdded }: {
  desk: Desk; text: string; setText: (t: string) => void; inputRef: { current: HTMLInputElement | null };
  /** The month on screen, and how to show another one. */
  shown: string; showMonth: (month: string) => void; onAdded: (id: string) => void;
}) {
  const { setup, money, today } = desk;
  const [chosen, setChosen] = useState<string | null>(null);
  /** The person said that it is no money back after all. */
  const [spent, setSpent] = useState(false);
  const [all, setAll] = useState(false);
  const [near, setNear] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const busy = useRef(false);
  const form = useRef<HTMLFormElement>(null);

  const typed = text.trim() !== "";
  const reading = typed ? readEntry(text, money.cash, today) : null;
  const categories = setup.categories.filter((c) => !c.hidden);
  // The guess works on ids; in the view a category's name is what tells it apart.
  const guessed = reading?.ok ? guessCategory(reading.what, setup.learned, categories.map((c) => ({ id: c.id, name: c.name }))) : null;
  const category = categories.find((c) => c.name === chosen) ?? categories.find((c) => c.id === guessed);
  const shownChips = all || categories.length <= CHIPS + 1 ? categories : [...new Set([...categories.slice(0, CHIPS), ...(category ? [category] : [])])];
  const back = !!reading?.ok && reading.back && !spent, sum = reading?.ok ? `${money.say(reading.minor)}${back ? " back" : ""}` : "";
  const sentence = reading?.ok ? [sum, reading.what, category?.name, dayInWords(reading.date, today)].filter(Boolean).join(", ") : "";

  useEffect(() => { if (!typed) { setChosen(null); setSpent(false); setAll(false); setError(null); } }, [typed]);
  useEffect(() => {
    const t = setTimeout(() => setSaid(sentence), sentence ? SAY_MS : 0);
    return () => clearTimeout(t);
  }, [sentence]);

  // "More" goes once it is pressed: the keyboard goes on to the first category it brought.
  useEffect(() => { if (all) form.current?.querySelectorAll<HTMLElement>(".entry-panel .mini-chip")[CHIPS]?.focus(); }, [all]);

  async function save(): Promise<void> {
    if (busy.current) return;
    if (!reading?.ok) { setError(reading ? reading.help : `Type an amount and what it was for, like ${starters(money.cash.code)[0]}.`); inputRef.current?.focus(); return; }
    busy.current = true;
    try {
      const r = await spending.call("spending.add.v1", { amount: toDecimal(reading.minor, money.cash), what: reading.what, date: reading.date, moneyBack: back, ...(category ? { category: category.name } : {}) });
      setText("");
      const month = monthOf(r.entry.date);
      const line = `Added ${sum}${r.entry.what ? ` for ${r.entry.what}` : ""} to ${r.entry.category}${r.entry.date === today ? "" : `, ${dayInWords(r.entry.date, today)}`}.`;
      desk.tell(line, r.undo, month === shown ? undefined : { label: `Show ${monthName(month, today)}`, run: () => showMonth(month) });
      onAdded(r.entry.id);
      await desk.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      busy.current = false;
      inputRef.current?.focus();
    }
  }

  return (
    <form ref={form} class="entry" aria-label="Write down spending" onSubmit={(e) => { e.preventDefault(); void save(); }} onFocusIn={() => setNear(true)}
      onFocusOut={(e) => { if (!form.current?.contains(e.relatedTarget as Node | null)) { setNear(false); if (!typed) setError(null); } }}>
      <div class="entry-line">
        <input ref={inputRef} class="inp entry-inp" type="text" autocomplete="off" enterkeyhint="done" aria-label="Amount and what it was for" placeholder={`For example, ${starters(money.cash.code)[0]}`} value={text}
          aria-invalid={error ? true : undefined} aria-describedby={error || (near && reading?.ok === false) ? "entry-help" : undefined} onInput={(e) => { setError(null); setText(e.currentTarget.value); }} />
        <Button kind="primary" size="lg" type="submit">Add</Button>
      </div>
      {typed && (near || error) && (
        <div class="entry-panel">
          {reading?.ok && !error ? (
            <>
              <p class="entry-read"><b class="num">{sum}</b> {reading.what && <span class="entry-what">{reading.what}</span>} <span class="muted entry-day">{dayInWords(reading.date, today)}</span></p>
              {reading.back && <p><Chip pressed={back} onClick={() => { setSpent(back); inputRef.current?.focus(); }}>Money back</Chip></p>}
              <ChipGroup label="Category">
                {shownChips.map((c) => <Chip key={c.id} pressed={c === category} onClick={() => { setChosen(c.name); inputRef.current?.focus(); }}>{c.name}</Chip>)}
                {shownChips.length < categories.length && <Chip label="More categories" onClick={() => setAll(true)}>More</Chip>}
              </ChipGroup>
            </>
          ) : <p id="entry-help" class="entry-help" role={error ? "alert" : undefined}><Icon name="info" size={14} /> {error ?? (reading?.ok === false ? reading.help : "")}</p>}
        </div>
      )}
      {!typed && error && <p id="entry-help" class="entry-help" role="alert"><Icon name="info" size={14} /> {error}</p>}
      <span class="sr-only" role="status">{said}</span>
    </form>
  );
}
