// Notebook pages in storage.kv, one key per page. Shared by the UI and the worker.
import { SAMPLE_PAGES } from "./core/samples";
import type { Page } from "./core/notebook";
import type { Store } from "./services";

const key = (id: string) => `page:${id}`;

export async function listPages(store: Store): Promise<Page[]> {
  const pages = await Promise.all((await store.list("page:")).map((k) => store.get<Page>(k)));
  return pages.filter((p): p is Page => !!p).sort((a, b) => a.title.localeCompare(b.title));
}

export const savePage = (store: Store, page: Page): Promise<void> => store.set(key(page.id), page);
export const deletePage = (store: Store, id: string): Promise<void> => store.delete(key(id));

/** Adds the sample pages that are not there yet (matched by id), leaving anything the person has edited alone. */
export async function loadSamplePages(store: Store): Promise<void> {
  const have = new Set((await store.list("page:")));
  await Promise.all(SAMPLE_PAGES.filter((p) => !have.has(key(p.id))).map((p) => savePage(store, p)));
}
