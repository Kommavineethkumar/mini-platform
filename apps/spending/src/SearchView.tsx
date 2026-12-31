// Search over all months, or over some days and one category: the same list as a month's, with how many entries were found and what they
// add up to.
import { Button, DateField, EmptyPanel, Field, IconButton, ListRow, Select } from "@mini/kit";
import { BY_KEY } from "@mini/kit/src/rowStops";
import { useEffect, useRef, useState } from "preact/hooks";
import { dayTitle, monthOf } from "./days";
import { EntryList } from "./EntryList";
import { entriesWord } from "./importPlan";
import type { EntryOut } from "./answers";
import { openInTables } from "./openInTables";
import { daysOf, type TimeId, TIMES } from "./searchTime";
import { type Desk, messageOf, minorOf, spending } from "./shared";
import type { Actions } from "./worker";

const WAIT_MS = 160;
const MOST = 300, ALL = 2500;

/** `version` changes when the entries did, so what was found is looked up again. `shown`: the month that was on screen, which stays until there is something to find. */
export function SearchView({ desk, version, shown, onClose }: { desk: Desk; version: number; shown: readonly EntryOut[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Actions["spending.search.v1"]["output"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  const field = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState<TimeId>("any"), [days, setDays] = useState({ from: "", to: "" }), [category, setCategory] = useState("");
  const q = query.trim(), when = daysOf(time, desk.today, days), wrong = typeof when === "string" ? when : "", span = typeof when === "string" ? {} : when;
  const narrowed = category !== "" || Object.keys(span).length > 0;
  /** What is looked for, or nothing. */
  const find = (q || narrowed) && !wrong ? { ...(q ? { query: q } : {}), ...span, ...(category ? { category } : {}) } : null, asked = find ? JSON.stringify(find) : "";
  // What all entries were asked for: anything else starts again from the newest.
  const [wholeOf, setWholeOf] = useState(""), most = asked && wholeOf === asked ? ALL : MOST;
  useEffect(() => { field.current?.querySelector("input")?.focus(); }, []);
  useEffect(() => {
    if (!find) { setFound(null); setError(null); return; }
    let on = true;
    const t = setTimeout(() => {
      spending.call("spending.search.v1", { ...find, limit: most }).then((r) => { if (on) { setFound(r); setError(null); } }, (e) => { if (on) setError(messageOf(e)); });
    }, WAIT_MS);
    return () => { on = false; clearTimeout(t); };
  }, [asked, version, most]);

  const sum = found && desk.money.say(minorOf(found.total, desk.money)), cameMore = found?.moneyIn ? found.moneyIn.count - found.moneyIn.entries.length : 0;
  const opening = useRef(false);
  /** All that was found, also what the list does not show yet, as far as one search reaches. */
  async function toTables(): Promise<void> {
    if (!find || opening.current) return;
    opening.current = true;
    try {
      const r = await spending.call("spending.search.v1", { ...find, limit: ALL }), { from, to } = span;
      const about = [q, category, from && to ? `${from} to ${to}` : from ? `from ${from}` : to ? `until ${to}` : ""].filter(Boolean).join(", ");
      if (r.entries.length) await openInTables(desk, about, r.entries, r.count, !!r.moneyIn); else setFound(r);
    } catch (e) { desk.fail(e); } finally { opening.current = false; }
  }
  /** Down goes from the box to the first entry that was found. */
  function down(e: KeyboardEvent): void {
    if (e.key !== "ArrowDown" || e.isComposing || (e.target as HTMLInputElement).type !== "search") return;
    const first = (e.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-entry] .mini-lr-main");
    if (first) { e.preventDefault(); first.focus(BY_KEY); }
  }
  return (
    <search class="search" onKeyDown={(e) => { down(e); if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}>
      <h2 class="sr-only">Search all months</h2>
      <div ref={field} class="search-bar">
        <Field icon="search" ariaLabel="Search all months" placeholder="Search all months" value={query} onInput={setQuery} />
        <IconButton icon="x" label="Close search" onClick={onClose} />
      </div>
      <div class="search-in">
        <Select ariaLabel="Time to search in" value={time} onChange={setTime} options={TIMES.map((t) => ({ value: t.id, label: t.title }))} />
        <Select ariaLabel="Category to search in" value={category} onChange={setCategory} options={[{ value: "", label: "All categories" }, ...[...desk.setup.categories].sort((a, b) => Number(a.hidden) - Number(b.hidden)).map((c) => ({ value: c.name, label: c.name }))]} />
        {time === "days" && <DateField label="From" value={days.from} onInput={(from) => setDays({ ...days, from })} />}
        {time === "days" && <DateField label="To" value={days.to} onInput={(to) => setDays({ ...days, to })} error={wrong || undefined} />}
      </div>
      <div class="found-head">
      <p class="found-line muted" role="status">{error ?? (find && found ? (found.count ? `${entriesWord(found.count)}, ${sum} in all${found.more ? `. Showing the newest ${found.entries.length}` : ""}` : "") : find || wrong ? "" : "Type a word, a category or an exact amount.")}</p>
      {find && !!found?.count && <div class="found-acts">
        <Button size="sm" kind="ghost" title="Choose several of these entries" onClick={() => setPick(pick + 1)}>Select</Button>
        <Button size="sm" kind="ghost" onClick={() => void toTables()}>Open in Tables</Button>
      </div>}
      </div>
      {!found && !error && <EntryList desk={desk} entries={shown} />}
      {find && found && (found.count > 0 || !found.moneyIn) && (found.count > 0
        ? <EntryList desk={desk} entries={found.entries} further={most === MOST ? found.more : 0} onFurther={() => setWholeOf(asked)} pick={pick} />
        : <EmptyPanel size="compact" icon="search" title={q ? `Nothing found for “${q}”` : "Nothing found"} body={narrowed ? undefined : "Try fewer words, a category or an exact amount."} announce action={narrowed && q ? { label: "Look at any time and in all categories", onClick: () => { setTime("any"); setCategory(""); } } : undefined} />)}
      {find && found?.moneyIn && (
        <section class="found-in day" aria-label="Money in">
          <h3 class="day-head mini-home-label"><span>Money in</span><span class="num">{desk.money.say(minorOf(found.moneyIn.total, desk.money))}</span></h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="mini-home-list">{found.moneyIn.entries.map((e) => <li key={e.id}><ListRow wrap title={e.what || "Money in"} sub={dayTitle(e.date, desk.today)} trail={<span class="num row-amount">{desk.money.say(minorOf(e.amount, desk.money))}</span>} onClick={() => desk.moneyIn(monthOf(e.date), e.id)} /></li>)}</ul>
          {cameMore > 0 && (most === MOST ? <Button kind="ghost" onClick={() => setWholeOf(asked)}>{`Show ${cameMore} more`}</Button> : <p class="muted">{`Showing the newest ${found.moneyIn.entries.length}.`}</p>)}
        </section>
      )}
    </search>
  );
}
