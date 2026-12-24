import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Empty, Spinner } from "@mini/kit";
import { findPage, newPage, untitled, type Page } from "../core/notebook";
import { PageBook } from "../pageBook";
import type { SurfaceProps } from "../services";
import { useFocusAfter } from "./hooks";
import { useNav } from "./nav";
import { NotebookPage } from "./NotebookPage";
import { PageList } from "./PageList";
import { Panel } from "./Panel";
import "./surfaces.css";

/** The page asked for. `id` null: none, the person closed it. `chosen`: the person picked, made or edited it in this view. */
interface Pick { id: string | null; chosen: boolean }

export function Notebook(p: SurfaceProps) {
  const { store, loadSample, openPages, onStored } = p.services;
  const [pages, setPages] = useState<Page[]>();
  const [pick, setPick] = useState<Pick>();
  const [query, setQuery] = useState("");
  const [missing, setMissing] = useState<string>();
  const [markdown, setMarkdown] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter();
  const asked = useRef<HTMLElement | null>(null);
  const titleField = () => root.current?.querySelector<HTMLElement>(".sf-page .sf-toolbar input");
  const [book] = useState(() => new PageBook(store, setPages));
  const loaded = useRef<Promise<void>>();
  /** The page on screen, as its row was last told. */
  const shown = useRef<string>();

  const load = async () => {
    const [, saved] = await Promise.all([book.load(), store.get<string>("nb:page")]);
    const last = openPages?.last;
    setPick((now) => now ?? { id: last === undefined ? saved ?? "" : last, chosen: false });
  };
  useEffect(() => {
    const unfollow = onStored?.((key) => book.changed(key));
    loaded.current = load();
    const detach = openPages?.attach("page", { flush: () => book.flush(), close: (id) => { if (shown.current === id) setPick({ id: null, chosen: false }); } });
    return () => { unfollow?.(); detach?.(); void book.flush(); };
  }, []);
  useNav("notebook", (r) => {
    setPick({ id: r.pageId, chosen: true });
    // Made or changed by another view a moment ago, the page may not be in this list yet.
    void loaded.current?.then(() => (r.fresh ? book.makeOnce(r.pageId) : book.has(r.pageId) ? undefined : book.reread(r.pageId)));
  });

  const page = !pick || pick.id === null ? undefined : (pages?.find((x) => x.id === pick.id) ?? pages?.[0]);
  const chosen = !!page && !!pick?.chosen && pick.id === page.id;
  useEffect(() => { if (page) void store.set("nb:page", page.id); }, [page?.id]);
  // The page's row in Mini's sidebar follows what is shown here, and goes when the page is deleted, here or in another view.
  useEffect(() => {
    if (!pages || !pick) return;
    if (shown.current && !pages.some((x) => x.id === shown.current)) openPages?.forgetPage(shown.current);
    shown.current = page?.id;
    if (openPages) openPages.last = page?.id ?? pick.id;
    openPages?.showPage(page ?? null, chosen);
  }, [pages, page, chosen, pick]);

  if (!pages || !pick) return <div class="sf sf-center"><Spinner /></div>;

  const select = (id: string) => { setPick({ id, chosen: true }); setMissing(undefined); };
  const add = (created: Page) => {
    book.add(created); select(created.id);
    // Import as new page and Duplicate page leave with the page they were on: the new page's title has the keyboard then. New
    // page in the list stays and keeps it, and an empty page takes it into its first text.
    focusAfter(titleField);
  };
  const change = (next: Page) => {
    book.edit({ ...next, updated: Date.now() });
    if (!chosen) setPick({ id: next.id, chosen: true });
  };
  const remove = (gone: Page) => {
    const rest = pages.filter((x) => x.id !== gone.id);
    book.remove(gone.id);
    setPick({ id: rest[Math.min(pages.indexOf(gone), rest.length - 1)]?.id ?? "", chosen: false });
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
          action={<><Button kind="primary" icon="plus" onClick={() => add(newPage(untitled(pages)))}>New page</Button><Button onClick={async () => { await loadSample(); await load(); }}>Load sample notebook</Button></>} />
      </div>
    );
  }
  return (
    <div ref={root} class="sf sf-nb">
      <PageList pages={pages} selectedId={page?.id} query={query} onQuery={setQuery} onSelect={select} onNew={() => add(newPage(untitled(pages)))} />
      <Panel id={page?.id}>
        {missing && (
          <Banner tone="warn" layout="bleed" role="alert" action={<>
            <Button size="sm" onClick={() => add(newPage(missing))}>Create page</Button>
            <Button size="sm" onClick={() => { focusAfter(() => (asked.current?.isConnected ? asked.current : titleField())); setMissing(undefined); }}>Not now</Button>
          </>}>Page '{missing}' does not exist. Create it?</Banner>
        )}
        {!page && <div class="sf-center"><Empty icon="book" title="No page open. Choose one from the list, or make a new one." /></div>}
        {page && (
          <NotebookPage key={page.id} page={page} pages={pages} services={p.services} inspect={p.inspect} markdown={markdown} onMarkdown={setMarkdown} onChange={change}
            onOpenTitle={openTitle} onOpenPage={(id) => { select(id); focusAfter(titleField); }} onAdd={add} onDelete={() => remove(page)} />
        )}
      </Panel>
    </div>
  );
}
