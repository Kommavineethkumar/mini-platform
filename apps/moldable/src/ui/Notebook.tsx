import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Empty, Spinner } from "@mini/kit";
import { findPage, newPage, type Page } from "../core/notebook";
import { deletePage, listPages, savePage } from "../pages";
import type { Store, SurfaceProps } from "../services";
import { useFocusAfter } from "./hooks";
import { useNav } from "./nav";
import { NotebookPage } from "./NotebookPage";
import { PageList } from "./PageList";
import "./surfaces.css";

const SAVE_DELAY = 400;

/** Saves edited pages 400 ms after the last change, and on the way out. */
function useAutosave(store: Store) {
  const waiting = useRef(new Map<string, Page>());
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const flush = () => {
    clearTimeout(timer.current);
    for (const page of waiting.current.values()) void savePage(store, page);
    waiting.current.clear();
  };
  useEffect(() => flush, []);
  return {
    save(page: Page) { waiting.current.set(page.id, page); clearTimeout(timer.current); timer.current = setTimeout(flush, SAVE_DELAY); },
    drop(id: string) { waiting.current.delete(id); },
  };
}

export function Notebook(p: SurfaceProps) {
  const { store, loadSample } = p.services;
  const [pages, setPages] = useState<Page[]>();
  const [selected, setSelected] = useState<string>();
  const [query, setQuery] = useState("");
  const [missing, setMissing] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter();
  const asked = useRef<HTMLElement | null>(null);
  const titleField = () => root.current?.querySelector<HTMLElement>(".sf-page .sf-toolbar input");
  const autosave = useAutosave(store);

  const load = async () => {
    const [list, saved] = await Promise.all([listPages(store), store.get<string>("nb:page")]);
    setPages(list);
    setSelected((now) => now ?? saved);
  };
  useEffect(() => { void load(); }, []);
  useNav("notebook", (r) => setSelected(r.pageId));

  const page = pages?.find((x) => x.id === selected) ?? pages?.[0];
  useEffect(() => { if (page) void store.set("nb:page", page.id); }, [page?.id]);

  if (!pages) return <div class="sf sf-center"><Spinner /></div>;

  const select = (id: string) => { setSelected(id); setMissing(undefined); };
  const add = (created: Page) => {
    void savePage(store, created);
    setPages([...pages, created]);
    select(created.id);
  };
  const change = (next: Page) => {
    const stamped = { ...next, updated: Date.now() };
    setPages(pages.map((x) => (x.id === stamped.id ? stamped : x)));
    autosave.save(stamped);
  };
  const remove = (gone: Page) => {
    autosave.drop(gone.id);
    void deletePage(store, gone.id);
    const rest = pages.filter((x) => x.id !== gone.id);
    setPages(rest);
    setSelected(rest[Math.min(pages.indexOf(gone), rest.length - 1)]?.id);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.focus());
  };
  const openTitle = (title: string) => {
    const found = findPage(pages, title);
    if (found) { select(found.id); focusAfter(titleField); return; }
    // The link that asked: "Not now" gives the keyboard back to it.
    asked.current = document.activeElement as HTMLElement | null;
    setMissing(title);
  };

  if (!pages.length) {
    return (
      <div class="sf sf-center">
        <Empty icon="book" title="No pages yet. Create one or load the sample."
          action={<><Button kind="primary" icon="plus" onClick={() => add(newPage("Untitled"))}>New page</Button><Button onClick={async () => { await loadSample(); await load(); }}>Load sample notebook</Button></>} />
      </div>
    );
  }
  return (
    <div ref={root} class="sf sf-nb">
      <PageList pages={pages} selectedId={page?.id} query={query} onQuery={setQuery} onSelect={select} onNew={() => add(newPage("Untitled"))} />
      <main class="sf-main">
        {missing && (
          <Banner tone="warn" layout="bleed" role="alert" action={<>
            <Button size="sm" onClick={() => add(newPage(missing))}>Create page</Button>
            <Button size="sm" onClick={() => { focusAfter(() => (asked.current?.isConnected ? asked.current : titleField())); setMissing(undefined); }}>Not now</Button>
          </>}>Page '{missing}' does not exist. Create it?</Banner>
        )}
        {page && (
          <NotebookPage key={page.id} page={page} pages={pages} services={p.services} inspect={p.inspect} onChange={change}
            onOpenTitle={openTitle} onOpenPage={(id) => { select(id); focusAfter(titleField); }} onImport={add} onDelete={() => remove(page)} />
        )}
      </main>
    </div>
  );
}
