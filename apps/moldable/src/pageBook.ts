// The notebook's pages as one view holds them, over storage.kv (pages.ts). It owns the saves (400 ms after the last change) and
// follows the changes other views and the worker make. The rule for two views at once: a page is written only when it was edited
// here, so a view never puts back an older copy of a page it only shows; with edits in two views, the last one typed wins.
import { newPage, untitled, type Page } from "./core/notebook";
import { deletePage, listPages, pageIdOf, readPage, savePage } from "./pages";
import type { Store } from "./services";

const SAVE_DELAY = 400;
/** Ids of the pages made for a view's `newPage` param (`makeOnce`), newest first. */
const MADE_KEY = "nb:made";
const MADE_KEPT = 50;

const bump = (counts: Map<string, number>, id: string): number => {
  const n = (counts.get(id) ?? 0) + 1;
  counts.set(id, n);
  return n;
};

export class PageBook {
  /** Undefined until the first read. */
  pages: Page[] | undefined;
  private waiting = new Map<string, Page>();
  private saving = new Map<string, Promise<boolean>>();
  /** Pages another view may have changed while a save of ours was on its way: read again after it. */
  private late = new Set<string>();
  /** Deleted here, with the delete still on its way. */
  private gone = new Set<string>();
  /** Edits made here, and reads asked, per page: an answer older than either is dropped. */
  private edits = new Map<string, number>();
  private reads = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private making = new Map<string, Promise<void>>();

  /** Pages whose last save did not go through. */
  private failed = new Set<string>();

  /**
   * `onUnsaved`: which pages here are newer than what is stored, because a save did not go through. Told when that changes.
   * `onKept`: a page that could not be deleted, which is shown again.
   */
  constructor(private store: Store, private onChange: (pages: Page[]) => void, private onUnsaved?: (pages: Page[]) => void, private onKept?: (page: Page) => void) {}

  private tell(id: string, ok: boolean): void {
    if (ok ? !this.failed.delete(id) : this.failed.has(id)) return;
    if (!ok) this.failed.add(id);
    this.onUnsaved?.((this.pages ?? []).filter((p) => this.failed.has(p.id)));
  }

  has(id: string): boolean { return !!this.pages?.some((p) => p.id === id); }

  /** Read every page. One with edits on their way, or changed here while reading, stays as it is here. */
  async load(): Promise<void> {
    const edits = new Map(this.edits), reads = new Map(this.reads);
    const read = await listPages(this.store);
    const mine = (id: string) => this.busy(id) || this.edits.get(id) !== edits.get(id);
    const now = new Map((this.pages ?? []).map((p) => [p.id, p]));
    const stored = new Map(read.map((p) => [p.id, p]));
    const kept = [...now.values()].flatMap((p) => { const s = mine(p.id) ? p : stored.get(p.id); return s ? [s] : []; });
    const added = read.filter((p) => !now.has(p.id) && !mine(p.id));
    this.set(this.pages ? [...kept, ...added] : read.filter((p) => !mine(p.id)));
    // Changed elsewhere while this read was on its way: it may hold the older copy.
    for (const [id, n] of [...this.reads]) if (reads.get(id) !== n) void this.reread(id);
  }

  /** Storage says `key` changed (another view, the worker, or our own save coming back); no key: anything may have. */
  changed(key?: string): void {
    if (key === undefined) { void this.load().catch(() => { /* the next word reads again */ }); return; }
    const id = pageIdOf(key);
    if (id) void this.reread(id);
  }

  async reread(id: string): Promise<void> {
    if (this.busy(id)) { this.late.add(id); return; }
    const read = bump(this.reads, id), edit = this.edits.get(id);
    let page: Page | undefined;
    try { page = await readPage(this.store, id); } catch { return; }
    if (!this.pages || this.reads.get(id) !== read || this.edits.get(id) !== edit) return;
    const was = this.pages.find((p) => p.id === id);
    if (JSON.stringify(was) === JSON.stringify(page)) return;
    if (!page) this.set(this.pages.filter((p) => p.id !== id));
    else this.put(page);
  }

  edit(page: Page): void {
    bump(this.edits, page.id);
    this.put(page);
    this.waiting.set(page.id, page);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, SAVE_DELAY);
  }

  add(page: Page): void {
    bump(this.edits, page.id);
    this.put(page);
    this.waiting.set(page.id, page);
    void this.write(page.id);
  }

  /**
   * Make an empty page with this id, once: a view that loads again with the same params finds the page it made, and does not make it
   * again after the person deleted it.
   */
  makeOnce(id: string): Promise<void> {
    const going = this.making.get(id);
    if (going) return going;
    const run = (async () => {
      const [made, there] = await Promise.all([this.store.get<string[]>(MADE_KEY), readPage(this.store, id)]);
      const ids = Array.isArray(made) ? made : [];
      if (there) { if (!this.has(id)) this.put(there); return; }
      if (ids.includes(id) || this.has(id)) return;
      this.add({ ...newPage(untitled(this.pages ?? [])), id });
      await this.store.set(MADE_KEY, [id, ...ids].slice(0, MADE_KEPT));
    })().finally(() => { this.making.delete(id); });
    this.making.set(id, run);
    return run;
  }

  remove(id: string): void {
    bump(this.edits, id);
    this.gone.add(id);
    this.waiting.delete(id);
    const page = this.pages?.find((p) => p.id === id);
    this.set((this.pages ?? []).filter((p) => p.id !== id));
    this.tell(id, true);
    // A save already on its way would bring the page back: delete after it.
    void (async () => {
      await this.saving.get(id);
      this.waiting.delete(id);
      let kept = false;
      try { await deletePage(this.store, id); } catch { kept = true; }
      this.gone.delete(id);
      // One that is still stored shows again.
      await this.reread(id);
      if (kept && page && this.has(id)) this.onKept?.(page);
    })();
  }

  /** Save what waits, now. False when something could not be saved; it keeps waiting. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    const ids = new Set([...this.waiting.keys(), ...this.saving.keys()]);
    return (await Promise.all([...ids].map((id) => this.write(id)))).every(Boolean);
  }

  private busy(id: string): boolean { return this.waiting.has(id) || this.saving.has(id) || this.gone.has(id); }
  private set(pages: Page[]): void { this.pages = pages; this.onChange(pages); }
  private put(page: Page): void {
    const pages = this.pages ?? [];
    this.set(pages.some((p) => p.id === page.id) ? pages.map((p) => (p.id === page.id ? page : p)) : [...pages, page]);
  }

  /** One save at a time per page, so an older one never lands after a newer. */
  private async write(id: string): Promise<boolean> {
    const going = this.saving.get(id);
    if (going) { const ok = await going; return this.waiting.has(id) ? this.write(id) : ok; }
    const page = this.waiting.get(id);
    if (!page) return true;
    this.waiting.delete(id);
    const run = savePage(this.store, page).then(() => true, () => {
      if (!this.waiting.has(id)) this.waiting.set(id, page);
      return false;
    });
    this.saving.set(id, run);
    const ok = await run;
    this.saving.delete(id);
    this.tell(id, ok || this.gone.has(id));
    if (ok && this.late.delete(id)) void this.reread(id);
    return ok;
  }
}
