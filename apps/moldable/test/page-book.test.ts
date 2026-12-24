// Two views of the notebook over one storage (src/pageBook.ts): neither puts back an older copy of a page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "../src/core/notebook";
import { PageBook } from "../src/pageBook";
import type { Store } from "../src/services";
import { memoryStore } from "./ui-helpers";

const page = (id: string, text = "", title = id): Page => ({ id, title, updated: 1, snippets: [{ id: `s_${id}`, kind: "text", source: text }] });
const text = (p: unknown) => (p as Page | undefined)?.snippets[0]?.source;

/** One storage that tells every view of each change, as the host does. `slow` holds writes back until `release()`. */
function shared(...pages: Page[]) {
  const base = memoryStore();
  for (const p of pages) base.data.set(`page:${p.id}`, p);
  const books: PageBook[] = [];
  const writes: string[] = [];
  let held: (() => void)[] | undefined;
  let fails = false;
  const tell = (key: string) => { for (const b of books) b.changed(key); };
  const store: Store = {
    ...base,
    set: async (key, value) => {
      if (held) await new Promise<void>((ok) => held?.push(ok));
      if (fails) throw new Error("storage is away");
      writes.push(key); base.data.set(key, value); tell(key);
    },
    delete: async (key) => { base.data.delete(key); tell(key); },
  };
  return {
    data: base.data, writes, store,
    slow() { held = []; },
    release() { const all = held ?? []; held = undefined; for (const go of all) go(); },
    fail(on: boolean) { fails = on; },
    async view() { const b = new PageBook(store, () => {}); books.push(b); await b.load(); return b; },
  };
}
const inBook = (b: PageBook, id: string) => b.pages?.find((p) => p.id === id);
const tick = () => vi.advanceTimersByTimeAsync(0);

describe("two views of the notebook", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("shows what the other view saved, and leaves alone a page it only shows", async () => {
    const s = shared(page("a", "one"), page("b", "two"));
    const v1 = await s.view(), v2 = await s.view();
    v1.edit(page("a", "one, changed"));
    await vi.advanceTimersByTimeAsync(450);
    expect(text(inBook(v2, "a"))).toBe("one, changed");
    v2.edit(page("b", "two, changed"));
    await v2.flush();
    await v1.flush();
    await tick();
    expect(s.writes).toEqual(["page:a", "page:b"]);
    expect(text(s.data.get("page:a"))).toBe("one, changed");
    expect(text(inBook(v1, "b"))).toBe("two, changed");
  });

  it("keeps an edit made here over a change made elsewhere: the last typed wins", async () => {
    const s = shared(page("a", "one"));
    const v1 = await s.view(), v2 = await s.view();
    v2.edit(page("a", "typed in two"));
    v1.edit(page("a", "saved by one"));
    await v1.flush();
    await tick();
    expect(text(inBook(v2, "a"))).toBe("typed in two");
    await vi.advanceTimersByTimeAsync(450);
    expect(text(s.data.get("page:a"))).toBe("typed in two");
    expect(text(inBook(v1, "a"))).toBe("typed in two");
  });

  it("does not go back to its own older save while the person goes on typing", async () => {
    const s = shared(page("a", "one"));
    const v = await s.view();
    s.slow();
    v.edit(page("a", "first"));
    const saved = v.flush();
    v.edit(page("a", "first, second"));
    s.release();
    await saved;
    await tick();
    expect(text(inBook(v, "a"))).toBe("first, second");
    await vi.advanceTimersByTimeAsync(450);
    expect(text(s.data.get("page:a"))).toBe("first, second");
  });

  it("adds a page made elsewhere, and drops one deleted elsewhere", async () => {
    const s = shared(page("a"));
    const v1 = await s.view(), v2 = await s.view();
    v1.add(page("b"));
    await tick();
    expect(v2.has("b")).toBe(true);
    v1.remove("a");
    await tick();
    expect(v2.has("a")).toBe(false);
    expect(v1.has("a")).toBe(false);
    await v2.flush();
    expect(s.data.has("page:a")).toBe(false);
  });

  it("does not bring a page back when it is deleted while its save is on its way", async () => {
    const s = shared(page("a", "one"));
    const v = await s.view();
    s.slow();
    v.edit(page("a", "two"));
    void v.flush();
    v.remove("a");
    s.release();
    await tick();
    expect(s.data.has("page:a")).toBe(false);
    expect(v.has("a")).toBe(false);
  });

  it("says when a save failed, and keeps the edit to save again", async () => {
    const s = shared(page("a", "one"));
    const v = await s.view();
    v.edit(page("a", "two"));
    s.fail(true);
    expect(await v.flush()).toBe(false);
    s.fail(false);
    expect(await v.flush()).toBe(true);
    expect(text(s.data.get("page:a"))).toBe("two");
  });

  it("keeps an edit through a full read, which takes everything else", async () => {
    const s = shared(page("a", "one"), page("b", "two"));
    const v = await s.view();
    v.edit(page("a", "typed"));
    s.data.set("page:b", page("b", "missed word"));
    v.changed();
    await tick();
    expect([text(inBook(v, "a")), text(inBook(v, "b"))]).toEqual(["typed", "missed word"]);
  });

  it("makes the page of a view's params once, and not again after it was deleted", async () => {
    const s = shared();
    const v = await s.view();
    await Promise.all([v.makeOnce("p_new"), v.makeOnce("p_new")]);
    await tick();
    expect(v.pages?.map((p) => p.id)).toEqual(["p_new"]);
    v.edit(page("p_new", "written"));
    await v.flush();
    const again = await s.view();
    await again.makeOnce("p_new");
    expect(again.pages).toHaveLength(1);
    expect(text(s.data.get("page:p_new"))).toBe("written");
    again.remove("p_new");
    await tick();
    const third = await s.view();
    await third.makeOnce("p_new");
    expect(third.pages).toEqual([]);
  });
});
