import { useMemo, useRef } from "preact/hooks";
import { Button, Field, Icon, useListMotion } from "@mini/kit";
import { searchPages, type Page } from "../core/notebook";
import { useDebounced } from "./hooks";
import { press, useLimit, useRoving } from "./lists";

interface Props { pages: Page[]; selectedId?: string; query: string; onQuery(q: string): void; onSelect(id: string): void; onNew(): void }

export function PageList({ pages, selectedId, query, onQuery, onSelect, onNew }: Props) {
  const q = useDebounced(query, 200);
  const hits = useMemo(() => searchPages(pages, q), [pages, q]);
  const rows = q.trim()
    ? hits.map((h) => ({ key: `${h.page.id}/${h.snippetId ?? ""}`, page: h.page, excerpt: h.snippetId ? h.excerpt : undefined }))
    : [...pages.filter((p) => p.pinned), ...pages.filter((p) => !p.pinned)].map((page) => ({ key: page.id, page, excerpt: undefined }));
  const { limit, more } = useLimit();
  const list = useRef<HTMLDivElement>(null);
  useListMotion(list, rows.slice(0, limit).map((r) => r.key), { view: q.trim() });
  const roving = useRoving(rows.length, '[role="option"]');
  return (
    <nav class="sf-pages" aria-label="Pages">
      <Button kind="primary" icon="plus" onClick={onNew}>New page</Button>
      {(pages.length > 1 || query) && <Field placeholder="Search pages" icon="search" value={query} onInput={onQuery} />}
      <div ref={list} role="listbox" aria-label="Page list" onKeyDown={roving.onKeyDown}>
        {rows.slice(0, limit).map((r, i) => (
          <div key={r.key} data-flip-key={r.key} role="option" class="sf-opt" aria-selected={r.page.id === selectedId} {...roving.item(i)} {...press(() => onSelect(r.page.id))}>
            <span class="sf-opt-title">{r.page.pinned && <span class="sf-opt-pin"><Icon name="pin" size={12} /><span class="sr-only">Pinned: </span></span>}{r.page.title || "Untitled"}</span>
            {r.excerpt && <span class="sf-opt-sub">{r.excerpt}</span>}
          </div>
        ))}
      </div>
      {q.trim() && <p class="sf-muted" role="status">{hits.length === 0 ? "No matches." : hits.length === 1 ? "1 match" : `${hits.length} matches`}</p>}
      {more(rows.length)}
    </nav>
  );
}
