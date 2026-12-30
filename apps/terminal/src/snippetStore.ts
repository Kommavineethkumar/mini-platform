// Where the person's snippets are kept (storage.kv), shared by every Terminal on screen. A change is put onto the list as it is stored
// now, never the whole list over it: another Terminal may have added one since, and this one may not have read the list at all.
import { readSnippets, type Snippet } from "./profiles";
import { mergeRows, withUnread } from "./unread";

export const SNIPPETS_KEY = "snippets/v1";
const REFUSED = "Your snippets could not be saved. Try again.";

export class SnippetStore {
  /** As this Terminal shows them. */
  list: Snippet[] = [];
  /** One change at a time, each on top of the one before. */
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  constructor(private readonly kv: { get(key: string): Promise<unknown>; set(key: string, v: unknown): Promise<unknown> }, private readonly changed: (list: Snippet[]) => void, private readonly failed: (words: string) => void) {}

  private show(list: Snippet[]): void { this.list = list; this.changed(list); }

  /** Read them again: at the start, and when another Terminal saved. What is being saved here is shown by its save. */
  async read(): Promise<void> {
    try { const list = readSnippets(await this.kv.get(SNIPPETS_KEY)); if (!this.waiting) this.show(list); } catch { /* the next save reads them again */ }
  }

  /** `next` is what this Terminal shows after a change. False when it was not kept: the list shows again what is. */
  save(next: Snippet[]): Promise<boolean> {
    const was = this.list;
    this.show(next);
    this.waiting++;
    const work = this.queue.then(async () => {
      try {
        const stored = await this.kv.get(SNIPPETS_KEY), merged = mergeRows(next, was, readSnippets(stored));
        await this.kv.set(SNIPPETS_KEY, withUnread(merged, stored, (row) => readSnippets([row]).length > 0, "Your snippets"));
        if (this.waiting === 1) this.show(merged);
        return true;
      } catch (e) {
        const words = (e as Error | null)?.message ?? "";
        this.failed(words.includes("could not be read") ? words : REFUSED);
        const kept = await this.kv.get(SNIPPETS_KEY).then(readSnippets, () => was);
        if (this.waiting === 1) this.show(kept.length ? kept : was);
        return false;
      } finally { this.waiting--; }
    });
    this.queue = work;
    return work;
  }
}
