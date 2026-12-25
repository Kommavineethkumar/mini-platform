// What Articles keeps of the person's own may be cut short, or written by a newer Articles: highlights, words and what they let go of
// are never written over or deleted because of it, and what can be read is still shown.
import { expect, it } from "vitest";
import { articleId } from "../src/core/highlights";
import { KEYS, type Word } from "../src/core/types";
import { fake } from "./fake";

const DAY = 86_400_000, URL = "https://river.example/p/1", ID = articleId(URL) ?? "";
const h = (text: string) => ({ text, before: "", after: "", place: 0 });
const add = (f: ReturnType<typeof fake>, text: string, url = URL) => f.worker["articles.highlight.add.v1"]({ url, title: "Post 1", site: "River", highlight: h(text) }, f.ctx);
const unread = { code: "conflict", message: expect.stringContaining("could not be read. Nothing was changed") };

it("highlights that cannot be read are not written over by a new one", async () => {
  const f = fake({}), kept = { v: 2, id: ID, url: URL, title: "Post 1", marks: { a: "the water rose" } };
  f.store.set(KEYS.marks(ID), kept);
  await expect(add(f, "the bridge held")).rejects.toMatchObject(unread);
  expect(f.store.get(KEYS.marks(ID))).toEqual(kept);
  await add(f, "elsewhere", "https://a.example/");
  expect((await f.worker["articles.highlights.list.v1"]({}, f.ctx)).articles.map((a) => a.items.map((i) => i.text))).toEqual([["elsewhere"]]);
});

it("one highlight that cannot be read hides no other, and stays in its record through a change and a tidy up", async () => {
  const f = fake({}), odd = [null, { id: "n", ink: [[1, 2]] }];
  const { id, article } = await add(f, "the water rose");
  const record = f.store.get(KEYS.marks(ID)) as { items: unknown[] };
  f.store.set(KEYS.marks(ID), { ...record, items: [...odd, ...record.items] });
  expect((await f.worker["articles.highlights.list.v1"]({}, f.ctx)).articles[0]?.items).toHaveLength(1);
  await f.worker["articles.highlight.update.v1"]({ article: article.id, id, note: "flood" }, f.ctx);
  await add(f, "the bridge held");
  await f.worker["articles.refresh.v1"]({}, f.ctx);
  const items = (f.store.get(KEYS.marks(ID)) as { items: unknown[] }).items;
  expect(items.slice(0, 2)).toEqual(odd);
  expect(items).toHaveLength(4);
});

it("words that cannot be read are not written over, and one of them stays with the rest", async () => {
  const f = fake({}), newer = { id: "z", any: ["flood", "rain"] }, kept = { v: 2, words: [newer] };
  f.store.set(KEYS.chosen, kept);
  await expect(f.worker["articles.words.add.v1"]({ kind: "watched", text: "bridge" }, f.ctx)).rejects.toMatchObject(unread);
  expect(f.store.get(KEYS.chosen)).toEqual(kept);
  f.store.set(KEYS.chosen, [null, newer]);
  expect(await f.worker["articles.posts.list.v1"]({ scope: "new" }, f.ctx)).toMatchObject({ posts: [] });
  const { word } = await f.worker["articles.words.add.v1"]({ kind: "watched", text: "bridge" }, f.ctx);
  expect((f.store.get(KEYS.chosen) as Word[]).slice(0, 2)).toEqual([null, newer]);
  await f.worker["articles.words.remove.v1"]({ id: word.id }, f.ctx);
  expect(f.store.get(KEYS.chosen)).toEqual([null, newer]);
});

it("a page that was removed is deleted for good after its 30 days, never because its day cannot be read", async () => {
  const f = fake({}), at = (id: string) => `keptpage:${id}`;
  for (const [id, keptAt] of [["odd", undefined], ["old", Date.now() - 31 * DAY], ["new", Date.now()]] as const) {
    f.store.set(at(id), { it: { id }, ...(keptAt === undefined ? { day: "2026-12-20" } : { keptAt }) });
    f.store.set(KEYS.savedBody(id), { blocks: [] });
  }
  await f.worker["articles.refresh.v1"]({}, f.ctx);
  expect(["odd", "old", "new"].filter((id) => f.store.has(at(id)) && f.store.has(KEYS.savedBody(id)))).toEqual(["odd", "new"]);
});
