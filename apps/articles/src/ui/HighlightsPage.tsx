// Highlights, under Saved: every passage the person marked, by article. Pressing one opens its article there.
import { Button, MenuItem } from "@mini/kit";
import { useState } from "preact/hooks";
import { openAddress } from "../api";
import { wordsOf, type Highlight, type MarkedArticle } from "../core/highlights";
import { highlightsFile } from "../core/highlightsFile";
import { Filter, focusFilter, has, LONG } from "./Filter";
import { copyWords, saveHighlights, toNotes } from "./highlightActs";
import { HighlightItems, NoteDialog } from "./HighlightMenu";
import { MoreMenu } from "./Menu";
import { Rows } from "./Rows";
import type { State, Store } from "./store";
import { plural } from "./words";

export const howMany = (marked: readonly MarkedArticle[]): string => `${plural(marked.reduce((n, a) => n + a.items.length, 0), "highlight")} in ${plural(marked.length, "article")}`;

/** The way in, at the top of Saved, once there is a highlight. */
export function HighlightsLink({ marked, onOpen }: { marked: readonly MarkedArticle[]; onOpen: () => void }) {
  if (!marked.length) return null;
  return (
    <div class="to-marks" data-to="marks">
      <Button kind="ghost" icon="edit" onClick={onOpen}>Highlights</Button>
      <span>{`${marked.reduce((n, a) => n + a.items.length, 0)} in ${plural(marked.length, "article")}`}</span>
    </div>
  );
}

export function HighlightsPage({ store, state, current, onOpen, onBack }: { store: Store; state: State; /** The article that is open. */ current: string | null; onOpen: (a: MarkedArticle, h: Highlight) => void; onBack: () => void }) {
  const [query, setQuery] = useState("");
  const [noting, setNoting] = useState<{ article: string; id: string } | null>(null);
  const all = state.marked.reduce((n, a) => n + a.items.length, 0);
  const found = query.trim() ? state.marked.flatMap((a) => { const items = a.items.filter((h) => has(query, h.text, h.note, a.title, a.site)); return items.length ? [{ ...a, items }] : []; }) : state.marked;
  const shown = found.reduce((n, a) => n + a.items.length, 0);
  const note = noting && state.marked.find((a) => a.id === noting.article)?.items.find((h) => h.id === noting.id);
  return (
    <div class="marks mini-settle-sm">
      <div class="site-bar"><Button kind="ghost" size="sm" icon="left" onClick={onBack}>Back to saved</Button></div>
      <div class="marks-head">
        <h2 class="site-title" tabIndex={-1}>Highlights</h2>
        {all > 0 && <p class="row-facts">{howMany(state.marked)}</p>}
        {shown > 0 && <div><Button size="sm" icon="download" title="By article, with your notes, as a Markdown file" onClick={() => saveHighlights(store, highlightsFile(found, Date.now()))}>{shown === all ? "Save all as a file" : shown === 1 ? "Save this one as a file" : `Save these ${shown.toLocaleString()} as a file`}</Button></div>}
      </div>
      {!all && <div class="end blank"><p class="end-title">No highlights yet</p><p class="end-sub">Choose words in an article and press Highlight. They are kept here, also when the article is gone.</p></div>}
      {all > LONG && <Filter value={query} onChange={setQuery} label="Search highlights" />}
      <Rows keys={found.flatMap((a) => a.items.map((h) => `mark:${h.id}`))}>
        {found.map((a) => (
          <section key={a.id} class="group" aria-labelledby={`marks-${a.id}`}>
            <div class="marks-of">
              <div><h3 id={`marks-${a.id}`} class="marks-title" dir="auto">{a.title}</h3><p class="row-facts">{a.site}</p></div>
              <MoreMenu label={`More for ${a.title}`}>{(close) => <>
                <MenuItem icon="note" onClick={() => { close(); void toNotes(store, a); }}>Save to Notes</MenuItem>
                <MenuItem icon="copy" onClick={() => { close(); void copyWords(store, `${wordsOf(a.items).text}\n\n${a.title}\n${a.url}`, "Highlights"); }}>Copy all</MenuItem>
                <MenuItem icon="globe" onClick={() => { close(); void openAddress(a.url).catch((e) => store.failed("Could not open the page.", e)); }}>Open page</MenuItem>
              </>}</MoreMenu>
            </div>
            {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
            <ul role="list">
              {a.items.map((h) => (
                <li key={h.id} data-flip-key={`mark:${h.id}`} class="row mark-row" data-color={h.color}>
                  <div class="row-main">
                    <button type="button" class="row-hit" data-row={`mark:${h.id}`} onClick={() => onOpen(a, h)}><span class="mark-text" dir="auto">{h.text}</span></button>
                    {h.note && <p class="mark-said" dir="auto">{h.note}</p>}
                    {a.id === current && state.lost.has(h.id) && <p class="row-where">Not in the article any more</p>}
                  </div>
                  <div class="row-end"><MoreMenu label="More for this highlight">{(close) => <HighlightItems store={store} article={a.id} h={h} close={close} onNote={() => setNoting({ article: a.id, id: h.id })} />}</MoreMenu></div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </Rows>
      {all > 0 && !found.length && <div class="end blank" role="status"><p class="end-title">No highlight matches</p><Button onClick={() => { focusFilter(); setQuery(""); }}>Clear search</Button></div>}
      {note && noting && <NoteDialog store={store} article={noting.article} h={note} onClose={() => setNoting(null)} />}
    </div>
  );
}
