// Search over all months: the same list as a month's, with how many entries were found and what they add up to.
import { Button, EmptyPanel, Field, IconButton } from "@mini/kit";
import { BY_KEY } from "@mini/kit/src/rowStops";
import { useEffect, useRef, useState } from "preact/hooks";
import { EntryList } from "./EntryList";
import { entriesWord } from "./importPlan";
import type { EntryOut } from "./answers";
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
  const q = query.trim();
  // The words all entries were asked for: other words start again from the newest.
  const [wholeOf, setWholeOf] = useState(""), most = q && wholeOf === q ? ALL : MOST;
  useEffect(() => { field.current?.querySelector("input")?.focus(); }, []);
  useEffect(() => {
    if (!q) { setFound(null); return; }
    let on = true;
    const t = setTimeout(() => {
      spending.call("spending.search.v1", { query: q, limit: most }).then((r) => { if (on) { setFound(r); setError(null); } }, (e) => { if (on) setError(messageOf(e)); });
    }, WAIT_MS);
    return () => { on = false; clearTimeout(t); };
  }, [q, version, most]);

  const sum = found && desk.money.say(minorOf(found.total, desk.money));
  /** Down goes from the box to the first entry that was found. */
  function down(e: KeyboardEvent): void {
    if (e.key !== "ArrowDown" || e.isComposing || (e.target as HTMLElement).tagName !== "INPUT") return;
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
      <div class="found-head">
      <p class="found-line muted" role="status">{error ?? (q && found ? (found.count ? `${entriesWord(found.count)}, ${sum} in all${found.more ? `. Showing the newest ${found.entries.length}` : ""}` : "") : q ? "" : "Type a word, a category or an exact amount.")}</p>
      {q && !!found?.count && <Button size="sm" kind="ghost" title="Choose several of these entries" onClick={() => setPick(pick + 1)}>Select</Button>}
      </div>
      {!found && !error && <EntryList desk={desk} entries={shown} />}
      {q && found && (found.count > 0
        ? <EntryList desk={desk} entries={found.entries} further={most === MOST ? found.more : 0} onFurther={() => setWholeOf(q)} pick={pick} />
        : <EmptyPanel size="compact" icon="search" title={`Nothing found for “${q}”`} body="Try fewer words, a category or an exact amount." announce />)}
    </search>
  );
}
