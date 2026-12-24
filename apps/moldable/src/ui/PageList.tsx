import type { ComponentChildren } from "preact";
import { useMemo, useRef } from "preact/hooks";
import { Button, Field, Icon, IconButton, useListMotion } from "@mini/kit";
import { searchPages, type Page } from "../core/notebook";
import { useDebounced } from "./hooks";
import { press, useLimit, useRoving } from "./lists";

/** The pages a team shares, as a second group under the person's own. */
export interface SharedPages {
  team: string;
  pages: Page[];
  /** A few words under a page: who is on it, what waits. */
  about(id: string): string | undefined;
  /** Absent for a person who may only look. */
  onNew?(): void;
  /** The state of the whole group, when there is something to say. */
  status?: ComponentChildren;
  /** Under the heading while there are no pages to list. */
  empty?: ComponentChildren;
}
interface Props { pages: Page[]; selectedId?: string; query: string; onQuery(q: string): void; onSelect(id: string): void; onNew(): void; shared?: SharedPages }

const rowsFor = (pages: Page[], hits: ReturnType<typeof searchPages> | null, about?: (id: string) => string | undefined) => (hits
  ? hits.map((h) => ({ key: `${h.page.id}/${h.snippetId ?? ""}`, page: h.page, sub: h.snippetId ? h.excerpt : undefined }))
  : [...pages.filter((p) => p.pinned), ...pages.filter((p) => !p.pinned)].map((page) => ({ key: page.id, page, sub: about?.(page.id) })));

function Rows({ label, rows, view, selectedId, onSelect }: { label: string; rows: ReturnType<typeof rowsFor>; view: string; selectedId?: string; onSelect(id: string): void }) {
  const { limit, more } = useLimit();
  const list = useRef<HTMLDivElement>(null);
  useListMotion(list, rows.slice(0, limit).map((r) => r.key), { view });
  const roving = useRoving(rows.length, '[role="option"]');
  return (
    <>
      <div ref={list} role="listbox" aria-label={label} onKeyDown={roving.onKeyDown}>
        {rows.slice(0, limit).map((r, i) => (
          <div key={r.key} data-flip-key={r.key} role="option" class="sf-opt" aria-selected={r.page.id === selectedId} {...roving.item(i)} {...press(() => onSelect(r.page.id))}>
            <span class="sf-opt-title">{r.page.pinned && <span class="sf-opt-pin"><Icon name="pin" size={12} /><span class="sr-only">Pinned: </span></span>}{r.page.title || "Untitled"}</span>
            {r.sub && <span class="sf-opt-sub">{r.sub}</span>}
          </div>
        ))}
      </div>
      {more(rows.length)}
    </>
  );
}

export function PageList({ pages, selectedId, query, onQuery, onSelect, onNew, shared }: Props) {
  const q = useDebounced(query, 200);
  const view = q.trim();
  const hits = useMemo(() => (view ? searchPages(pages, view) : null), [pages, view]);
  const sharedHits = useMemo(() => (view && shared ? searchPages(shared.pages, view) : null), [shared?.pages, view]);
  const found = (hits?.length ?? 0) + (sharedHits?.length ?? 0);
  const own = <Rows label="Page list" rows={rowsFor(pages, hits)} view={view} selectedId={selectedId} onSelect={onSelect} />;
  return (
    <nav class="sf-pages" aria-label="Pages">
      <Button kind="primary" icon="plus" onClick={onNew}>New page</Button>
      {(pages.length + (shared?.pages.length ?? 0) > 1 || query) && <Field placeholder="Search pages" icon="search" value={query} onInput={onQuery} />}
      {!shared ? own : (
        <>
          <section class="sf-group">
            <header class="sf-group-head"><h3>Only you</h3></header>
            {pages.length ? own : <p class="sf-muted">No pages yet.</p>}
          </section>
          <section class="sf-group" aria-label={`Shared with ${shared.team}`}>
            <header class="sf-group-head">
              <h3 title={`Shared with ${shared.team}`}>Shared with {shared.team}</h3>
              {shared.onNew && <IconButton icon="plus" size={14} label="New shared page" onClick={shared.onNew} />}
            </header>
            {shared.status}
            {shared.pages.length ? <Rows label={`Shared with ${shared.team}`} rows={rowsFor(shared.pages, sharedHits, shared.about)} view={view} selectedId={selectedId} onSelect={onSelect} /> : shared.empty}
          </section>
        </>
      )}
      {view && <p class="sf-muted" role="status">{found === 0 ? "No matches." : found === 1 ? "1 match" : `${found} matches`}</p>}
    </nav>
  );
}
