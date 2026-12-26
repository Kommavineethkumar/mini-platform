// Search: one field over everything Articles keeps, and one list of what it found. It stands in the place of the lists until it is closed.
import { Button, ErrorNote, Field, IconButton, Spinner, useDelayed } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { marksIn } from "../core/match";
import { KIND } from "../core/plays";
import type { Found } from "../core/types";
import { Sun } from "./marks";
import { keyOf, type Reading } from "./params";
import { Row } from "./Row";
import { Rows } from "./Rows";
import { readingOf, useSearchRun, type SearchRun } from "./searchRun";
import type { State, Store } from "./store";
import { type Topic, topicsOfPage, topicsOfPost } from "./topics/model";
import { fullDate, iso, plural, shortAge } from "./words";

const inTopic = (s: State, id: string, f: Found): boolean => {
  if (f.kind === "post") return topicsOfPost(s.topics, f, s.sites).includes(id);
  const page = s.saved.find((p) => p.id === f.id);
  return !!page && topicsOfPage(s.topics, page, s.sites).includes(id);
};

/** Words with what was looked for marked in them. Text nodes only: the words are a stranger's. */
export function Marked({ text, words }: { text: string; words: string }) {
  const marks = marksIn(text, words);
  let at = 0;
  return <>{marks.map((m) => { const before = text.slice(at, m.from); at = m.to; return <>{before}<mark>{text.slice(m.from, m.to)}</mark></>; })}{text.slice(at)}</>;
}

/** Fewer than this, and it is worth saying why there may not be more. */
const FEW = 5;

/** What is still here: a page removed or a site unfollowed since is not. */
export const stillHere = (found: readonly Found[], state: Pick<State, "saved" | "sites">): Found[] => {
  const pages = new Set(state.saved.map((p) => p.id)), sites = new Set(state.sites.map((s) => s.id));
  return found.filter((f) => (f.kind === "page" ? pages.has(f.id) : sites.has(f.siteId ?? "")));
};

export function SearchBar({ run, asked, onClose, onOpen }: { run: SearchRun; /** Counts up each time the field is asked for. */ asked: number; onClose: () => void; onOpen: (f: Found) => void }) {
  const now = useSearchRun(run), box = useRef<HTMLDivElement>(null);
  const field = () => box.current?.querySelector("input");
  useLayoutEffect(() => { field()?.focus({ preventScroll: true }); field()?.select(); }, [asked]);
  const go = () => {
    // Enter before the last letters were looked for asks for them now; with the results there it opens the best one.
    if (!run.settled) { run.now(); return; }
    const best = document.querySelector<HTMLElement>(".found-list [data-row]");
    const f = best && now.found.find((x) => keyOf(readingOf(x)) === best.dataset.row);
    if (f) onOpen(f);
  };
  return (
    <header class="top search-top">
      <IconButton icon="left" label="Close search" shortcut="Escape" onClick={onClose} />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only reads the keys on their way out of the field inside */}
      <div class="search-field" ref={box} onKeyDown={(e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
        else if (e.key === "ArrowDown") { const row = document.querySelector<HTMLElement>(".found-list [data-row]"); if (row) { e.preventDefault(); row.focus(); } }
      }}>
        <Field value={now.typed} onInput={(v) => run.type(v)} onEnter={go} placeholder="Words you remember" ariaLabel="Search saved pages and posts" icon="search" type="search"
          trailing={now.typed ? <IconButton icon="x" label="Clear search" size={13} onClick={() => { run.type(""); field()?.focus(); }} /> : undefined} />
      </div>
    </header>
  );
}

export function SearchResults({ store, state, topic, onAll, run, reading, onOpen }: { store: Store; state: State; /** Only what is in this topic is shown. */ topic?: Topic | undefined; /** Back to every topic. */ onAll: () => void; run: SearchRun; reading: Reading | null; onOpen: (f: Found) => void }) {
  const now = useSearchRun(run), slow = useDelayed(now.looking);
  const every = stillHere(now.found, state), here = topic ? every.filter((f) => inTopic(state, topic.id, f)) : every, rows = here.slice(0, now.rows), open = reading && keyOf(reading);
  const done = now.of !== "" && !now.looking && !now.failed;
  useEffect(() => { if (done) store.say(here.length ? `${plural(here.length, "article")} found${now.more ? " so far" : ""}` : "Nothing found"); }, [done, now.of, here.length]);

  if (!now.typed.trim() || (!now.of && !now.looking && !now.failed)) return (
    <div class="end blank">
      <Sun done={0.5} size={56} />
      <h2 class="end-title">What do you remember?</h2>
      <p class="end-sub">A few words are enough. Mini looks for them in the pages you saved and in the posts of the sites you follow.</p>
    </div>
  );
  if (now.failed) return <div class="trouble"><ErrorNote error={now.failed} /><Button onClick={() => run.now()}>Try again</Button></div>;
  const only = now.short && <p class="end-sub">Some sites send only the first lines of their posts, so only those can be found here.</p>;
  if (!here.length) return now.looking
    ? <div class="end blank" role="status">{slow && <><Spinner label="" /><p class="end-sub">Looking…</p></>}</div>
    : topic && (every.length || now.more) ? (
      <div class="end blank">
        <h2 class="end-title">{`Nothing found in ${topic.name}`}</h2>
        <p class="end-sub">{every.length ? `${plural(every.length, "article")} outside this topic ${every.length === 1 ? "has" : "have"} these words.` : "There is more to look through."}</p>
        <Button onClick={onAll}>Search everything</Button>
      </div>
    ) : (
      <div class="end blank">
        <h2 class="end-title">Nothing found</h2>
        <p class="end-sub">Every word has to be there. Try fewer words, or only the start of one.</p>
        {only}
      </div>
    );
  return (
    <div class="found-list">
      <Rows keys={rows.map((f) => keyOf(readingOf(f)))}>
        {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
        <ul role="list" class="group">
          {rows.map((f) => {
            const key = keyOf(readingOf(f)), page = f.kind === "page" ? state.saved.find((p) => p.id === f.id) : undefined;
            return (
              <Row key={key} id={key} title={<Marked text={f.title} words={now.of} />} current={open === key} onOpen={() => onOpen(f)}
                side={<time dateTime={iso(f.at)} title={page ? `Saved ${fullDate(f.at)}` : fullDate(f.at)}>{shortAge(f.at)}</time>}>
                {f.line && <p class="row-sum found-line" dir="auto"><Marked text={f.line} words={now.of} /></p>}
                <p class="row-facts">
                  <span dir="auto"><Marked text={(page ? page.site : state.sites.find((s) => s.id === f.siteId)?.title) ?? ""} words={now.of} /></span>
                  {f.by && <span dir="auto"><Marked text={f.by} words={now.of} /></span>}
                  {f.plays && <span>{KIND[f.plays]}</span>}
                  {page && <span>{f.plays ? "Saved" : "Saved page"}</span>}
                  {f.short && <span>First lines only</span>}
                </p>
              </Row>
            );
          })}
        </ul>
      </Rows>
      <div class="end found-end">
        {now.looking ? (slow && <p class="end-sub" role="status"><Spinner color="currentColor" label="" /> Still looking…</p>)
          : here.length > rows.length || now.more ? <Button onClick={() => run.showMore()}>Show more</Button>
          : <><p class="end-sub">{now.over ? "There is more. Add a word to find less." : "That's everything found."}</p>{rows.length < FEW && only}</>}
      </div>
    </div>
  );
}
