// One payment for more than one thing: its amount given out over categories. What is left stands under the rows, one press from the
// row it goes to, and nothing is saved until it is all given out.
import { BusyButton, Button, Dialog, ErrorNote, Field, IconButton, LinkButton, Select, useKeepFocus, toWrongField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { type EntryOut, nameOf } from "./answers";
import { readMoney, WHAT_MAX } from "./entryText";
import { decimalsToShow, toDecimal } from "./money";
import { type Desk, messageOf, minorOf, spending } from "./shared";
import { PARTS_MAX } from "./split";

/** `minor`: an amount this dialog filled in, which may have more decimals than the currency has now, so it is not read again. */
interface Row { key: number; category: string; amount: string; minor?: number; what: string }

export function SplitDialog({ desk, entry, onClose }: { desk: Desk; entry: EntryOut; onClose: () => void }) {
  const { money, setup } = desk, whole = minorOf(entry.amount, money), next = useRef(2);
  const [rows, setRows] = useState<Row[]>([{ key: 0, category: entry.category, amount: "", what: "" }, { key: 1, category: "", amount: "", what: "" }]);
  const [words, setWords] = useState(false), [problem, setProblem] = useState<string | null>(null), [wrong, setWrong] = useState<{ key: number; help: string; /** It has no category; the words stand on top. */ category?: true } | null>(null), [busy, setBusy] = useState(false);
  const list = useRef<HTMLUListElement>(null), added = useRef(false);
  useKeepFocus(list);
  // The part that is wrong has the keyboard: its number is in the name of its box.
  useEffect(() => { if (wrong) list.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [wrong]);
  // A new part begins with its category.
  useEffect(() => { if (added.current) { added.current = false; list.current?.querySelector<HTMLElement>("li:last-child select")?.focus(); } }, [rows.length]);

  const categories = setup.categories.filter((c) => !c.hidden || c.name === entry.category).map((c) => ({ value: c.name, label: c.name }));
  const amountIn = (r: Row): { minor: number } | { help: string } => (r.minor !== undefined ? { minor: r.minor } : readMoney(r.amount, money.cash));
  const given = rows.reduce((n, r) => { const a = r.amount.trim() ? amountIn(r) : null; return n + (a && "minor" in a ? a.minor : 0); }, 0), left = whole - given;
  const open = rows.find((r) => !r.amount.trim()) ?? rows[rows.length - 1], openName = open ? open.category || `part ${rows.indexOf(open) + 1}` : "";
  const change = (key: number, to: Partial<Row>): void => { setProblem(null); setWrong(null); setRows((all) => all.map((r) => (r.key === key ? { ...r, ...to } : r))); };

  function giveRest(): void {
    if (!open || left <= 0) return;
    const had = open.amount.trim() ? amountIn(open) : null, minor = left + (had && "minor" in had ? had.minor : 0);
    change(open.key, { minor, amount: toDecimal(minor, money.cash).toFixed(decimalsToShow(minor, money.cash, true)) });
    // The button goes once nothing is left: the keyboard goes to the amount it filled in.
    list.current?.querySelectorAll<HTMLElement>("li")[rows.indexOf(open)]?.querySelector<HTMLElement>(".split-amount input")?.focus();
  }

  async function save(): Promise<void> {
    if (busy) return;
    const parts: { amount: number; category: string; what?: string }[] = [];
    setProblem(null); setWrong(null);
    for (const [i, r] of rows.entries()) {
      const a = r.amount.trim() ? amountIn(r) : { help: "Give this part an amount, or take it out." };
      if ("help" in a) { setWrong({ key: r.key, help: a.help }); toWrongField(); return; }
      if (!r.category) { setProblem(`Choose a category for part ${i + 1}.`); setWrong({ key: r.key, help: "", category: true }); toWrongField(); return; }
      parts.push({ amount: toDecimal(a.minor, money.cash), category: r.category, ...(words && r.what.trim() ? { what: r.what } : {}) });
    }
    if (left) { setProblem(left > 0 ? `${money.say(left)} is left. Give it to one of the parts.` : `The parts come to ${money.say(-left)} more than ${money.say(whole)}.`); return; }
    setBusy(true);
    try {
      const r = await spending.call("spending.split.v1", { id: entry.id, parts });
      onClose();
      desk.tell(`Split ${money.say(whole)}${entry.what ? ` for ${entry.what}` : ""} into ${parts.length} parts.`, r.undo);
      await desk.refresh();
    } catch (e) { setProblem(messageOf(e)); setBusy(false); }
  }

  return (
    <Dialog title="Split entry" sub={`${nameOf(entry)}, ${money.say(whole)}${entry.moneyBack ? " back" : ""}`} width={440} typed={rows.map((r) => [r.category, r.amount, r.what])} first=".split-amount input" onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Splitting…" onClick={() => void save()}>Split</BusyButton>
      </>
    }>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <ErrorNote error={problem} />
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul ref={list} class="split-rows" role="list">
          {rows.map((r, i) => (
            <li key={r.key} data-more={rows.length > 2 || undefined}>
              <Select ariaLabel={`Category of part ${i + 1}`} value={r.category} options={r.category ? categories : [{ value: "", label: "Category" }, ...categories]} onChange={(category) => change(r.key, { category })} invalid={wrong?.key === r.key && !!wrong.category} />
              <div class="split-amount"><Field ariaLabel={`Amount of part ${i + 1} (${setup.currency.symbol})`} placeholder="Amount" value={r.amount} onInput={(amount) => change(r.key, { amount, minor: undefined })} error={wrong?.key === r.key && !wrong.category ? wrong.help : undefined} /></div>
              {rows.length > 2 && <IconButton icon="x" label={`Take out part ${i + 1}`} onClick={() => { setProblem(null); setWrong(null); setRows(rows.filter((x) => x !== r)); }} />}
              {words && <div class="split-words"><Field ariaLabel={`What part ${i + 1} was for`} placeholder={entry.what || "What it was for"} value={r.what} onInput={(v) => change(r.key, { what: v.slice(0, WHAT_MAX) })} /></div>}
            </li>
          ))}
        </ul>
        <div class="split-left" data-over={left < 0 || undefined}>
          <p class="num" role="status">{left > 0 ? `${money.say(left)} left` : left < 0 ? `${money.say(-left)} too much` : "All given out"}</p>
          {left > 0 && <Button size="sm" title={`Give the rest to ${openName}`} onClick={giveRest}><span class="split-to">{`Give the rest to ${openName}`}</span></Button>}
        </div>
        <div class="split-more">
          {rows.length < PARTS_MAX && <Button size="sm" kind="ghost" icon="plus" onClick={() => { added.current = true; setRows([...rows, { key: next.current++, category: "", amount: "", what: "" }]); }}>Add a part</Button>}
          {!words && <LinkButton size="inline" onClick={() => setWords(true)}>Add words to each part</LinkButton>}
        </div>
        <button type="submit" hidden>Split</button>
      </form>
    </Dialog>
  );
}
