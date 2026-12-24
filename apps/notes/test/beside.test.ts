// "Take notes beside this": which note a page or PDF writes into, what an add puts there, and who may ask (src/beside).
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/worker";
import { BESIDE_KEY, addPassage, captureFor, notebooksOf, readingOf, takeOut, withNotebook, withoutNotebook, type Reading } from "../src/beside/model";
import { fakeCtx } from "./fake-ctx";

const PAGE = { url: "https://example.org/tides?utm_source=x#top", title: "Tides" };
const PDF = { path: "papers/tides.pdf", page: 2, title: "Tides and harbours" };
const page = readingOf(PAGE) as Reading, pdf = readingOf(PDF) as Reading;

describe("what is being read", () => {
  it("is one page or one PDF, whatever its tracking fields and its page", () => {
    expect(page).toEqual({ key: "page:example.org/tides", title: "Tides", url: "https://example.org/tides" });
    expect(pdf.key).toBe(readingOf({ ...PDF, page: 9 })?.key);
    expect(readingOf({ path: "a.pdf", web: "https://h.org/a.pdf?token=1" })).toMatchObject({ title: "a.pdf", web: "https://h.org/a.pdf" });
  });
  it("is refused when it names no place", () => {
    for (const bad of [null, {}, { url: "javascript:alert(1)" }, { url: "about:blank" }, { path: "../../etc/passwd" }, { path: "" }, "x"]) expect(readingOf(bad)).toBeNull();
  });
});

describe("what an add writes", () => {
  it("quotes the words over their source, and the next words from there over the same line", () => {
    const one = addPassage("Tides\n\n", page, " high water\nat noon ", false);
    expect(one?.text).toBe("Tides\n\n> high water\n> at noon\n\n> — Source: [Tides](https://example.org/tides) · via Browser\n\n");
    const two = addPassage(one?.text ?? "", page, "low water", false);
    expect(two?.text).toBe("Tides\n\n> high water\n> at noon\n\n> low water\n\n> — Source: [Tides](https://example.org/tides) · via Browser\n\n");
    expect(addPassage(two?.text ?? "", page, "low  water", false)).toBeNull();
  });
  it("names a PDF by its path and page in a note of one's own, and never by its path where others read", () => {
    expect(addPassage("", pdf, "6.4 metres", false)?.text).toBe("> 6.4 metres\n\n> — Source: Tides and harbours · papers/tides.pdf, page 2 · via Reader\n\n");
    const shared = addPassage("Ours\n", pdf, "6.4 metres", true)?.text ?? "";
    expect(shared).toBe("Ours\n\n> 6.4 metres\n\n> — Source: Tides and harbours, page 2 · via Reader\n\n");
    expect(shared).not.toContain("papers/");
    expect(addPassage(shared, pdf, "6.4 metres", true)).toBeNull();
    // Untitled, only the file's name is left to say.
    expect(captureFor(readingOf({ path: "private/me/a.pdf", page: 3 }) as Reading, "x", true)?.title).toBe("a, page 3");
  });
  it("takes back exactly what it put in, also when the note went on, and leaves words that were changed", () => {
    const was = "Tides\n\n> old\n\n> — Source: [Tides](https://example.org/tides) · via Browser", put = addPassage(was, page, "new words", false);
    if (!put) throw new Error("not added");
    expect(takeOut(put.text, put.landed)).toBe(was);
    expect(takeOut(`Before. ${put.text}after`, put.landed)).toContain("after");
    expect(takeOut(`Before. ${put.text}after`, put.landed)).not.toContain("new words");
    expect(takeOut(put.text.replace("new words", "newer words"), put.landed)).toBeNull();
  });
  it("needs words", () => { expect(() => addPassage("a", page, "  ", false)).toThrow("Select some words first."); });
});

describe("the worker", () => {
  let h: ReturnType<typeof fakeCtx>, id: string;
  const as = (appId: string, more: object = {}) => ({ ...h.ctx, actor: { kind: "app", appId }, ...more }) as typeof h.ctx;
  const text = async () => (await worker["notes.get.v1"]({ id }, h.ctx)).note.text;
  beforeEach(async () => {
    h = fakeCtx();
    id = (await worker["notes.create.v1"]({ text: "Harbour notes" }, h.ctx)).id;
    h.store.set(BESIDE_KEY, [{ key: page.key, noteId: id, title: "Old name", at: 1 }, { key: pdf.key, noteId: id, title: "Old name", at: 1 }, { key: "page:team.org", noteId: "t1", title: "Ours", at: 1, room: true, team: "Design" }]);
  });

  it("answers the note as it is called now, to each app for its own places", async () => {
    const browser = as("dev.mini.browser");
    expect(await worker["notes.beside.find.v1"]({ key: page.key }, browser)).toEqual({ keys: [page.key, "page:team.org"], note: { id, title: "Harbour notes" } });
    expect(await worker["notes.beside.find.v1"]({ key: pdf.key }, browser)).toEqual({ keys: [page.key, "page:team.org"] });
    expect(await worker["notes.beside.find.v1"](undefined, as("dev.mini.reader"))).toEqual({ keys: [pdf.key] });
  });
  it("tells an agent and any other app nothing, and adds nothing for them", async () => {
    for (const c of [as("dev.mini.other"), as("dev.mini.browser", { task: "t_1" }), { ...h.ctx, actor: { kind: "agent", appId: "dev.mini.agent" } } as unknown as typeof h.ctx]) {
      expect(await worker["notes.beside.find.v1"]({ key: page.key }, c)).toEqual({ keys: [] });
      await expect(worker["notes.beside.add.v1"]({ reading: PAGE, text: "x" }, c)).rejects.toThrow("cannot be added from here");
    }
    await expect(worker["notes.beside.add.v1"]({ reading: PDF, text: "x" }, as("dev.mini.browser"))).rejects.toThrow("cannot be added from here");
    expect(await text()).toBe("Harbour notes");
  });
  it("adds, says when the words are there, and takes the last add back once", async () => {
    const browser = as("dev.mini.browser"), add = (t: string) => worker["notes.beside.add.v1"]({ reading: PAGE, text: t }, browser);
    const one = await add("high water");
    expect(one).toMatchObject({ status: "added", note: { id, title: "Harbour notes" } });
    expect((await add("high water")).status).toBe("there");
    const before = await text(), two = await add("low water");
    expect(await text()).toContain("> low water");
    expect(await worker["notes.beside.undo.v1"]({ id: one.undo ?? "" }, browser)).toEqual({ removed: false });
    expect(await worker["notes.beside.undo.v1"]({ id: two.undo ?? "" }, browser)).toEqual({ removed: true });
    expect(await text()).toBe(before);
    expect(await worker["notes.beside.undo.v1"]({ id: two.undo ?? "" }, browser)).toEqual({ removed: false });
  });
  it("leaves a team's note to the view, a marked note alone, and says none when the note is in Trash", async () => {
    const browser = as("dev.mini.browser");
    expect(await worker["notes.beside.add.v1"]({ reading: { url: "https://team.org", title: "T" }, text: "x" }, browser)).toEqual({ status: "view", note: { id: "t1", title: "Ours", team: "Design" } });
    expect(await worker["notes.beside.add.v1"]({ reading: { url: "https://nowhere.org" }, text: "x" }, browser)).toEqual({ status: "none" });
    await worker["notes.update.v1"]({ id, agentAccess: "read" }, h.ctx);
    expect((await worker["notes.beside.add.v1"]({ reading: PAGE, text: "x" }, browser)).status).toBe("closed");
    await worker["notes.delete.v1"]({ id }, h.ctx);
    expect(await worker["notes.beside.add.v1"]({ reading: PAGE, text: "x" }, browser)).toEqual({ status: "none" });
    expect((await worker["notes.beside.find.v1"]({ key: page.key }, browser)).note).toBeUndefined();
  });
  it("keeps a project's choice beside its workspace's", () => {
    const of = (noteId: string, project?: string) => ({ key: page.key, noteId, title: "", at: 1, room: true as const, ...(project ? { project } : {}) });
    const all = withNotebook(withNotebook(withNotebook([], of("w")), of("p", "proj")), of("p2", "proj"));
    expect(all.map((n) => n.noteId)).toEqual(["p2", "w"]);
    expect(withoutNotebook(all, page.key, { room: true }).map((n) => n.noteId)).toEqual(["p2"]);
  });
  it("reads only whole records back", () => { expect(notebooksOf([{ key: "a" }, 3, { key: "k", noteId: "n", room: "yes" }])).toEqual([{ key: "k", noteId: "n", title: "", at: 0 }]); });
});
