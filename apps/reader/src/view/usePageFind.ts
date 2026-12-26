import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { PageHit } from "../session";
import type { FindOptions } from "./find";

/** What a page search answers: the shape of `ReaderSession.findInPages`, taken as a function so this needs no session. */
export interface PageSearch { hits: PageHit[]; searched: number; total: number; truncated: boolean }
export type SearchPages = (query: string, opts: FindOptions) => PageSearch;

export interface PageFindInput {
  search: SearchPages;
  /** Find is open in page view: off, nothing is searched and nothing is current. */
  on: boolean;
  query: string;
  matchCase: boolean;
  wholeWord: boolean;
  /** Pages whose text has been read so far, and the document's page count: reading has ended once they meet. */
  extracted: number;
  pages: number;
  /** The document's generation: a new one starts the choice of the current hit afresh. */
  generation: number;
  /** The page being read, where the first hit of a new search is looked for. */
  page: number;
  /** While true, the first hit of a new search is chosen without going to it: the words came back by themselves, and nobody has moved on. */
  stay?: { readonly current: boolean };
}

/** A request to bring a hit into view; `seq` differs each time, so going to the same hit again is a new request. */
export interface FindGo { page: number; ordinal: number; seq: number }
/** What a step or a pick landed on, for the announcement: hit `n` of `of` (`of` a lower bound when `atLeast`). */
export interface FindStep { hit: PageHit; n: number; of: number; atLeast: boolean }

export interface PageFind {
  hits: PageHit[];
  truncated: boolean;
  /** The current hit, or null with none. */
  current: PageHit | null;
  /** Match count, or a completed result with no hits; reports incomplete page coverage if reading ended early. */
  count: string;
  /** `Searching n of N pages` while pages are still being read and searched, otherwise empty. */
  searching: string;
  /** Completed partial-search status for the results list, otherwise empty. */
  incompleteResults: string;
  /** The last request to bring a hit into view, or null before any. */
  go: FindGo | null;
  step(dir: 1 | -1): FindStep | null;
  pick(hit: PageHit): FindStep | null;
}

/** Re-searches as pages arrive run at most this often; a query or options change, and the end of reading, run at once. */
export const FIND_THROTTLE_MS = 250;

const NOTHING: PageSearch = { hits: [], searched: 0, total: 0, truncated: false };
interface Chosen { key: string; page: number; ordinal: number }

const same = (h: PageHit, c: { page: number; ordinal: number }) => h.page === c.page && h.ordinal === c.ordinal;
const firstFrom = (hits: PageHit[], page: number) => hits.findIndex((h) => h.page >= page);

/**
 * Page-view find: runs `search` on a query or options change and again as pages arrive (throttled), keeps the current
 * hit by `(page, ordinal)` so it stays the same hit while earlier ones arrive, and says where to go.
 *
 * A new query or options take as current the first hit on or after the page being read (else the first hit) as soon as
 * any hit exists, and ask to go there. A current hit that drops out of the list (the cap can push it out) gives way to
 * the first hit on or after its page, else the last hit, without a request to go.
 */
export function usePageFind(input: PageFindInput): PageFind {
  const { search, on, matchCase, wholeWord, extracted, pages, generation, page } = input;
  const asked = input.query.trim() ? input.query : "";
  const query = on ? asked : "";
  const searchRef = useRef(search);
  searchRef.current = search;

  // Pages arriving bump `tick`, throttled; `ran` records when the last search ran and how many pages it saw.
  const [tick, setTick] = useState(0);
  const ran = useRef({ at: -Infinity, extracted: -1 });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopTimer = () => { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; } };

  const answer = useMemo(() => {
    stopTimer();
    if (!query) return NOTHING;
    ran.current = { at: Date.now(), extracted };
    return searchRef.current(query, { matchCase, wholeWord });
    // `extracted` is read, not a trigger: pages arriving re-run the search through `tick`, throttled.
  }, [query, matchCase, wholeWord, generation, tick]);

  useEffect(() => {
    if (!query || extracted === ran.current.extracted) return;
    if (extracted >= pages) { stopTimer(); setTick((t) => t + 1); return; } // the last run, as reading ends
    if (timer.current !== null) return;
    const wait = ran.current.at + FIND_THROTTLE_MS - Date.now();
    if (wait <= 0) { setTick((t) => t + 1); return; }
    timer.current = setTimeout(() => { timer.current = null; setTick((t) => t + 1); }, wait);
  }, [query, extracted, pages]);
  useEffect(() => stopTimer, []);

  const key = `${generation}\n${matchCase}\n${wholeWord}\n${asked}`;
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [go, setGo] = useState<FindGo | null>(null);
  const seq = useRef(0);

  const { hits, truncated } = answer;
  const mine = chosen && chosen.key === key ? chosen : null;
  let index = -1;
  if (hits.length > 0) {
    if (!mine) {
      const i = firstFrom(hits, page);
      index = Math.max(0, i);
    } else {
      index = hits.findIndex((h) => same(h, mine));
      if (index < 0) { const i = firstFrom(hits, mine.page); index = i >= 0 ? i : hits.length - 1; }
    }
  }
  const current = index >= 0 ? hits[index] : null;
  // More than one navigation can arrive before the next render.
  const cursor = useRef(index);
  cursor.current = index;

  // Settle what render worked out: a new search's first hit is chosen and gone to; a fall-back is kept, staying put.
  useEffect(() => {
    if (!current) {
      // Pausing the view keeps its choice; replacing or clearing the search does not.
      if (chosen && chosen.key !== key) { setChosen(null); setGo(null); }
      return;
    }
    if (!mine) {
      setChosen({ key, page: current.page, ordinal: current.ordinal });
      setGo(input.stay?.current ? null : { page: current.page, ordinal: current.ordinal, seq: ++seq.current });
    } else if (!same(current, mine)) {
      setChosen({ key, page: current.page, ordinal: current.ordinal });
    }
  }, [key, current, mine, chosen]);

  const choose = (i: number): FindStep => {
    const hit = hits[i];
    cursor.current = i;
    setChosen({ key, page: hit.page, ordinal: hit.ordinal });
    setGo({ page: hit.page, ordinal: hit.ordinal, seq: ++seq.current });
    return { hit, n: i + 1, of: hits.length, atLeast: truncated };
  };
  const step = (dir: 1 | -1) => {
    const n = hits.length;
    if (n === 0) return null;
    const i = cursor.current;
    return choose(i < 0 ? (dir > 0 ? 0 : n - 1) : (i + dir + n) % n);
  };
  const pick = (hit: PageHit) => {
    const i = hits.findIndex((h) => same(h, hit));
    return i < 0 ? null : choose(i);
  };

  const reading = extracted < pages || extracted !== ran.current.extracted;
  const { searched, total } = answer;
  let incompleteResults = "";
  if (query && !reading && searched < total) {
    const coverage = `${searched} of ${total} pages searched`;
    incompleteResults = current ? coverage : searched ? `No matches in the ${coverage}` : "No pages could be searched";
  }
  let count = "";
  if (query && current) count = `${index + 1} of ${hits.length}${truncated ? "+" : ""}${incompleteResults ? ` · ${incompleteResults}` : ""}`;
  else if (query && !reading) count = incompleteResults || "No matches";
  const searching = query && reading && searched < total ? `Searching ${searched} of ${total} pages` : "";
  return { hits, truncated, current, count, searching, incompleteResults, go, step, pick };
}
