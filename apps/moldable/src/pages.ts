// Notebook pages in storage.kv, one key per page. Shared by the UI and the worker.
import { SAMPLE_PAGES } from "./core/samples";
import type { Page } from "./core/notebook";
import type { Store } from "./services";
import { readPrefix } from "./store";

const key = (id: string) => `page:${id}`;

const canRead = (p: Partial<Page>): boolean =>
  typeof p.id === "string" && typeof p.title === "string" && Array.isArray(p.snippets) && p.snippets.every((s) => typeof s?.id === "string" && typeof s.source === "string");

/** The pages, by title. One that cannot be read is left out and stays as it is stored: it must not keep the others from opening. */
export async function listPages(store: Store): Promise<Page[]> {
  const pages = (await readPrefix<Page>(store, "page:")).filter(canRead);
  return pages.sort((a, b) => a.title.localeCompare(b.title));
}

/** The page id of a storage key, or null for a key that is not a page. */
export const pageIdOf = (k: string): string | null => (k.startsWith("page:") && k.length > 5 ? k.slice(5) : null);

export const readPage = async (store: Store, id: string): Promise<Page | undefined> => (await store.get<Page>(key(id))) ?? undefined;
export const savePage = (store: Store, page: Page): Promise<void> => store.set(key(page.id), page);
export const deletePage = (store: Store, id: string): Promise<void> => store.delete(key(id));

/** Adds the sample pages that are not there yet (matched by id), leaving anything the person has edited alone. */
export async function loadSamplePages(store: Store): Promise<void> {
  const have = new Set((await store.list("page:")));
  await Promise.all(SAMPLE_PAGES.filter((p) => !have.has(key(p.id))).map((p) => savePage(store, p)));
}
