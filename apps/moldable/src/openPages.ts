// The notebook pages the person has open, one row each in Mini's sidebar (@mini/sdk/openItems), each in a Moldable view of its own.
// A page the person chose, made or edited has a row. One that only came up by itself (the last page, when the notebook opens) has
// none, unless it already had one. No DOM: the notebook on screen gives its two answers through `attach`.
import { openItems, type OpenItem, type OpenItems, type OpenItemsHost } from "@mini/sdk/openItems";
import type { Page } from "./core/notebook";
import { readPage } from "./pages";
import type { Store } from "./services";
import { requestNav } from "./ui/nav";
import { describePage } from "./widgets";

export const PREFIX = "page:";

/** What the view params ask of the notebook: show a page, or make an empty one with this id. */
export interface PageRequest { page: string; fresh?: boolean }

/** An id for a page still to be made. It goes in the params of the view that makes it, so a reload of that view makes no second one. */
export const freshId = (): string => `p_${Math.random().toString(36).slice(2, 10)}`;

const idIn = (v: unknown): string | undefined => (typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : undefined);

/** Reads `{ page }` or `{ newPage }` out of view params. */
export function pageRequest(params: unknown): PageRequest | undefined {
  const p = params as { page?: unknown; newPage?: unknown } | null | undefined;
  const page = idIn(p?.page), made = idIn(p?.newPage);
  return page ? { page } : made ? { page: made, fresh: true } : undefined;
}

export const pageItem = (page: Page): OpenItem => ({ key: page.id, title: page.title.trim() || "Untitled", subtitle: describePage(page) });

/** The notebook on screen. */
export interface OpenNotebook {
  /** Save what waits; false when it could not be saved. */
  flush(): Promise<boolean>;
  /** Show the list with no page open. */
  closePage(id: string): void;
}

export class OpenPages {
  /**
   * The page this view's notebook showed last, for coming back to it from another tab of the app: `nb:page` in storage is shared by
   * all views. Null: the person closed it. Undefined: none yet.
   */
  last: string | null | undefined;
  private items: OpenItems;
  private notebook: OpenNotebook | undefined;
  private toNotebook: (() => void) | undefined;
  private asked = false;
  private showing: string | null = null;

  constructor(private host: OpenItemsHost, store: Store) {
    this.items = openItems(host, {
      prefix: PREFIX,
      open: async (id) => {
        if (!(await readPage(store, id))) return false;
        this.go({ page: id });
        return true;
      },
      params: (id) => ({ page: id }),
      close: async (id) => {
        if (this.notebook && !(await this.notebook.flush())) return false;
        this.notebook?.closePage(id);
        return true;
      },
      create: () => this.go({ page: freshId(), fresh: true }),
      // Read at each press, so every new view gets an id of its own.
      get createParams() { return { newPage: freshId() }; },
    });
  }

  private go(r: PageRequest): void {
    requestNav({ surface: "notebook", pageId: r.page, fresh: r.fresh });
    if (this.toNotebook) this.toNotebook(); else this.asked = true;
  }

  /** The app's way to its Notebook tab. A press that came before it is answered at once. */
  onOpen(toNotebook: () => void): () => void {
    this.toNotebook = toNotebook;
    if (this.asked) { this.asked = false; toNotebook(); }
    return () => { this.toNotebook = undefined; };
  }

  attach(notebook: OpenNotebook): () => void {
    this.notebook = notebook;
    return () => { if (this.notebook === notebook) { this.notebook = undefined; this.show(null); } };
  }

  /** This view shows `page` now. `chosen`: the person picked, made or edited it here. */
  show(page: Page | null, chosen = false): void {
    this.showing = page?.id ?? null;
    if (!page) { this.items.show(null); return; }
    if (chosen || this.items.shown() === page.id) { this.items.show(pageItem(page)); return; }
    this.items.show(null);
    void this.takeUp(page);
  }

  /** A page that came up by itself keeps the row it already had, unless another view shows it. */
  private async takeUp(page: Page): Promise<void> {
    try {
      const row = (await this.host.sidebar.list()).find((r) => r.id === PREFIX + page.id);
      if (!row || (row.ownerInstance && row.ownerInstance !== this.host.instance)) return;
      if (this.showing === page.id && this.items.shown() === null) this.items.show(pageItem(page));
    } catch { /* no sidebar to ask: no row */ }
  }

  /** The page was deleted. */
  forget(id: string): void { this.items.forget(id); }

  /** The view is on screen again, or about to go. */
  lifecycle(state: string): void {
    if (state === "active") this.items.again();
    else void this.notebook?.flush();
  }

  settled(): Promise<void> { return this.items.settled(); }
}
