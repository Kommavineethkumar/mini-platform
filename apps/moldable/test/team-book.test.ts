// Two people in the same shared pages: two books over one portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRole } from "@mini/types";
import { newSnippet } from "../src/core/notebook";
import { ENTRY_MOST, PARTS_MOST, pageKey, partKey } from "../src/core/teamPages";
import { openTeamBook, type TeamBook } from "../src/teamBook";
import { device, portal, teamScope } from "./teamNet";

let net: ReturnType<typeof portal>;
const books: TeamBook[] = [];
async function open(name: string, role: CollabRole = "member") {
  const book = await openTeamBook(device(teamScope(role, name), net));
  books.push(book);
  return book;
}
/** Everything typed has been sent, and has arrived. */
const saved = async () => { await vi.advanceTimersByTimeAsync(1500); };
const page = (b: TeamBook, id: string) => { const p = b.page(id); if (!p) throw new Error(`no page ${id}`); return p; };
const words = (b: TeamBook, id: string) => page(b, id).snippets.map((s) => s.source);

beforeEach(() => { vi.useFakeTimers(); net = portal(); });
afterEach(async () => { for (const b of books.splice(0)) await b.close(); vi.useRealTimers(); });

/** Sam and Kim with one page: "one", "two\nthree\nfour". */
async function pair() {
  const sam = await open("Sam"), kim = await open("Kim");
  const id = await sam.share({ title: "Plan", snippets: [newSnippet("text", "one"), newSnippet("script", "two\nthree\nfour")] });
  await saved();
  const [a, b] = page(kim, id).snippets.map((s) => s.id);
  return { sam, kim, id, a, b };
}

describe("shared notebook pages", () => {
  it("shows a shared copy to everyone, and nobody's own ids", async () => {
    const { kim, id } = await pair();
    expect(kim.page(id)).toMatchObject({ title: "Plan", by: "Sam" });
    expect(words(kim, id)).toEqual(["one", "two\nthree\nfour"]);
  });

  it("loses no words when two people write in different snippets at once", async () => {
    const { sam, kim, id, a, b } = await pair();
    sam.write(id, a, "one, by Sam");
    kim.write(id, b, "by Kim");
    expect(words(sam, id)[0]).toBe("one, by Sam");
    await saved();
    for (const book of [sam, kim]) expect(words(book, id)).toEqual(["one, by Sam", "by Kim"]);
    expect(sam.notes.size + kim.notes.size).toBe(0);
  });

  it("joins changes to different lines of one snippet", async () => {
    const { sam, kim, id, b } = await pair();
    sam.write(id, b, "TWO\nthree\nfour");
    kim.write(id, b, "two\nthree\nFOUR");
    await saved();
    for (const book of [sam, kim]) expect(words(book, id)[1]).toBe("TWO\nthree\nFOUR");
    expect(words(sam, id)).toHaveLength(2);
  });

  it("keeps both when two people change the same words, and says so to the one whose words moved", async () => {
    const { sam, kim, id, a } = await pair();
    const moved = vi.fn();
    sam.onMoved(moved); kim.onMoved(moved);
    sam.write(id, a, "one from Sam");
    kim.write(id, a, "one from Kim");
    await saved();
    const both = words(sam, id);
    expect(both).toHaveLength(3);
    expect(both.slice(0, 2).sort()).toEqual(["one from Kim", "one from Sam"]);
    expect(words(kim, id)).toEqual(both);
    expect(moved).toHaveBeenCalledTimes(1);
    expect(moved.mock.calls[0][0]).toBe(a);
    expect([...sam.notes.values(), ...kim.notes.values()]).toEqual([expect.stringMatching(/^(Sam|Kim|Someone) changed the same words while you wrote, so both are kept\. This is yours\.$/)]);
  });

  it("keeps typing after a teammate's change arrives, on top of it", async () => {
    const { sam, kim, id, b } = await pair();
    sam.write(id, b, "two\nthree\nfour\nfive");
    kim.write(id, b, "zero\nthree\nfour");
    await kim.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(words(sam, id)[1]).toBe("zero\nthree\nfour\nfive");
    await saved();
    expect(words(kim, id)[1]).toBe("zero\nthree\nfour\nfive");
  });

  it("adds, moves and deletes snippets for everyone", async () => {
    const { sam, kim, id, a, b } = await pair();
    const c = kim.insert(id, "example", "", 9);
    expect(page(kim, id).snippets.at(-1)).toMatchObject({ id: c, kind: "example" });
    await saved();
    sam.move(id, c, -1);
    await saved();
    expect(page(kim, id).snippets.map((s) => s.id)).toEqual([a, c, b]);
    kim.removePart(id, b);
    await saved();
    expect(page(sam, id).snippets.map((s) => s.id)).toEqual([a, c]);
  });

  it("puts a snippet at its place under an id of its own", async () => {
    const { sam, kim, id, a, b } = await pair();
    const c = sam.insert(id, "script", "copy", 1);
    await saved();
    expect(page(kim, id).snippets.map((s) => s.id)).toEqual([a, c, b]);
    const d = kim.insert(id, "text", "last", 3);
    await saved();
    expect(page(sam, id).snippets.map((s) => s.id)).toEqual([a, c, b, d]);
    expect(words(sam, id)).toEqual(["one", "copy", "two\nthree\nfour", "last"]);
  });

  it("loses no snippet and settles on one order when two people move and add at once", async () => {
    const { sam, kim, id, a, b } = await pair();
    const c = sam.insert(id, "text", "three", 9);
    await saved();
    sam.move(id, a, 1);
    kim.move(id, c, -1);
    const d = kim.insert(id, "text", "new", 1), e = sam.insert(id, "text", "newer", 0);
    await saved();
    const order = page(sam, id).snippets.map((s) => s.id);
    expect(page(kim, id).snippets.map((s) => s.id)).toEqual(order);
    expect([...order].sort()).toEqual([a, b, c, d, e].sort());
  });

  it("does not delete words that a teammate wrote and that had not arrived yet", async () => {
    const { sam, kim, id, a } = await pair();
    net.offline("sam");
    kim.write(id, a, "one, by Kim");
    await saved();
    sam.removePart(id, a);
    expect(words(sam, id)).toHaveLength(1);
    net.online("sam");
    await saved();
    for (const book of [sam, kim]) expect(words(book, id)).toEqual(["one, by Kim", "two\nthree\nfour"]);
    expect(sam.notes.get(id)).toBe("Kim changed that snippet just before you deleted it, so it is still here.");
    // Two people who delete the same one agree: nothing to say.
    sam.removePart(id, a); kim.removePart(id, a);
    await saved();
    expect(words(kim, id)).toHaveLength(1);
    expect([sam.notes.get(id), kim.notes.get(id)]).toEqual([undefined, undefined]);
  });

  it("joins what a field held back while a word was composed, or keeps both", async () => {
    const { sam, kim, id, a, b } = await pair();
    kim.write(id, b, "two\nthree\nFOUR"); kim.write(id, a, "one, by Kim");
    await saved();
    // Sam's fields still read as before Kim's words came.
    sam.write(id, b, "TWO\nthree\nfour", "two\nthree\nfour");
    sam.write(id, a, "one, by Sam", "one");
    sam.write(id, a, "one, by Sam", "one, by Sam");
    await saved();
    for (const book of [sam, kim]) expect(words(book, id)).toEqual(["one, by Kim", "one, by Sam", "TWO\nthree\nFOUR"]);
  });

  it("stops at the most snippets a page may hold", async () => {
    const sam = await open("Sam");
    const id = await sam.share({ title: "Full", snippets: Array.from({ length: PARTS_MOST }, () => newSnippet("text", "a")) });
    sam.insert(id, "text", "", 0);
    await saved();
    expect(page(sam, id).snippets).toHaveLength(PARTS_MOST);
    expect(sam.notes.get(id)).toBe("A shared page holds at most 300 snippets.");
  });

  it("keeps the words of someone writing in a snippet that is deleted", async () => {
    const { sam, kim, id, a } = await pair();
    kim.at(id, a);
    kim.write(id, a, "one, and more");
    sam.removePart(id, a);
    await saved();
    for (const book of [sam, kim]) expect(words(book, id)).toEqual(["one, and more", "two\nthree\nfour"]);
    expect([...kim.notes.values()]).toEqual(["Sam deleted this snippet while you were writing in it, so your version stays."]);
  });

  it("keeps the first name of two at once and tells the other person what they had written", async () => {
    const { sam, kim, id } = await pair();
    sam.setTitle(id, "Plan A");
    kim.setTitle(id, "Plan B");
    await saved();
    expect(page(sam, id).title).toBe(page(kim, id).title);
    const notes = [sam.notes.get(id), kim.notes.get(id)].filter(Boolean);
    expect(notes).toEqual([expect.stringMatching(/renamed this page at the same time\. You had written “Plan [AB]”\./)]);
  });

  it("keeps what is typed without a connection and sends it afterwards", async () => {
    const { sam, kim, id, a, b } = await pair();
    net.offline("sam");
    sam.write(id, a, "one, offline");
    kim.write(id, b, "by Kim");
    await saved();
    expect(sam.status).toBe("offline");
    expect(sam.waiting(id)).toBe(true);
    expect(words(kim, id)[0]).toBe("one");
    net.online("sam");
    await saved();
    for (const book of [sam, kim]) expect(words(book, id)).toEqual(["one, offline", "by Kim"]);
    expect(sam.waiting(id)).toBe(false);
  });

  it("keeps both when the same words were changed while one was offline", async () => {
    const { sam, kim, id, a } = await pair();
    net.offline("sam");
    sam.write(id, a, "one, offline");
    kim.write(id, a, "one, by Kim");
    await saved();
    net.online("sam");
    await saved();
    for (const book of [sam, kim]) expect(words(book, id)).toEqual(["one, by Kim", "one, offline", "two\nthree\nfour"]);
  });

  it("tells who has the page open that it was removed, and keeps it for a copy", async () => {
    const { sam, kim, id, a } = await pair();
    kim.at(id, a);
    kim.write(id, a, "one, and Kim's last words");
    await sam.removePage(id);
    await saved();
    expect(net.live()).toEqual({});
    expect(sam.gone.has(id)).toBe(false);
    expect(kim.page(id)).toBeUndefined();
    expect(kim.gone.get(id)).toMatchObject({ open: true, who: "Sam", page: { title: "Plan" } });
    expect(kim.gone.get(id)?.page.snippets.map((s) => s.source)).toEqual(["one, and Kim's last words", "two\nthree\nfour"]);
    expect(kim.takeRescued()).toEqual([]);
  });

  it("keeps a page on the screen, and what is typed in it, when the room misses it for a moment", async () => {
    const { sam, kim, id, a, b } = await pair();
    sam.at(id, a);
    sam.write(id, a, "one, half");
    net.loadEarly("sam");
    await vi.advanceTimersByTimeAsync(100);
    expect(sam.page(id)?.snippets.map((s) => s.source)).toEqual(["one, half", "two\nthree\nfour"]);
    sam.write(id, b, "typed meanwhile");
    await vi.advanceTimersByTimeAsync(500);
    expect(words(sam, id)).toEqual(["one, half", "typed meanwhile"]);
    // What teammates change meanwhile says nothing about the page.
    kim.insert(id, "text", "by Kim", 2);
    await vi.advanceTimersByTimeAsync(100);
    expect(sam.gone.size).toBe(0);
    net.catchUp("sam");
    await saved();
    for (const book of [sam, kim]) expect(words(book, id)).toEqual(["one, half", "typed meanwhile", "by Kim"]);
    expect([sam.gone.size, sam.notes.size, sam.takeRescued().length]).toEqual([0, 0, 0]);
  });

  it("says a page is gone, without a name, when it stays missing and nobody was heard to remove it", async () => {
    const { sam, id, a } = await pair();
    sam.at(id);
    net.loadEarly("sam");
    await vi.advanceTimersByTimeAsync(500);
    sam.write(id, a, "last words");
    await saved();
    expect(sam.page(id)).toBeUndefined();
    expect(sam.gone.get(id)?.who).toBeUndefined();
    expect(sam.gone.get(id)?.page.snippets.map((s) => s.source)).toEqual(["last words", "two\nthree\nfour"]);
  });

  it("hands back words whose page went while nobody here looked at it", async () => {
    const { sam, kim, id, a } = await pair();
    net.offline("kim");
    kim.write(id, a, "one, from Kim's train");
    await saved();
    await sam.removePage(id);
    net.online("kim");
    await saved();
    expect(kim.takeRescued()).toEqual([{ title: "Plan", kind: "text", source: "one, from Kim's train" }]);
    expect(kim.takeRescued()).toEqual([]);
    expect(sam.pages).toEqual([]);
  });

  it("sends what waits when it is left at once", async () => {
    const { sam, kim, id, a } = await pair();
    kim.write(id, a, "typed, then left");
    expect(await kim.close()).toEqual([]);
    await saved();
    expect(words(sam, id)[0]).toBe("typed, then left");
    expect(sam.others).toEqual([]);
  });

  it("knows who is where, by name, and tells Mini's own bar a title and never an id", async () => {
    const { sam, kim, id, a } = await pair();
    // Reading a page is Mini's to tell, by its own rules; the room says only where someone writes.
    kim.at(id);
    await saved();
    expect(sam.others).toMatchObject([{ name: "Kim", selection: [] }]);
    expect(sam.others[0].editing).toBeFalsy();
    kim.at(id, a);
    await saved();
    expect(sam.writer(id, a)).toMatchObject({ name: "Kim", editing: "Plan" });
    kim.at(id);
    await saved();
    expect(sam.writer(id, a)).toBeUndefined();
  });

  it("lets a viewer read, and nothing more", async () => {
    const { id, a } = await pair();
    const lee = await open("Lee", "viewer");
    expect(lee.canWrite).toBe(false);
    expect(words(lee, id)).toHaveLength(2);
    await expect(lee.share({ title: "Mine", snippets: [] })).rejects.toThrow("you can look at shared pages, but not change them");
    await expect(lee.removePage(id)).rejects.toThrow("Not saved");
    lee.write(id, a, "sneaky");
    await saved();
    expect(net.live()[partKey(id, a)].source).toBe("one");
  });

  it("says why a page cannot be shared, and leaves nothing of it behind", async () => {
    const sam = await open("Sam");
    await expect(sam.share({ title: "Long", snippets: [newSnippet("text", "a"), newSnippet("text", "x".repeat(ENTRY_MOST))] })).rejects.toThrow("Snippet 2 is too long to share.");
    await expect(sam.share({ title: "Many", snippets: Array.from({ length: PARTS_MOST + 1 }, () => newSnippet("text", "a")) })).rejects.toThrow("too many to share");
    net.refuse(true);
    await expect(sam.share({ title: "Refused", snippets: [newSnippet("text", "a")] })).rejects.toThrow("Not saved. Check your connection, then try again.");
    net.refuse(false);
    expect(net.live()).toEqual({});
    expect(sam.pages).toEqual([]);
  });

  it("keeps words that are too long on the screen, and says so", async () => {
    const { sam, kim, id, a } = await pair();
    const long = "x".repeat(ENTRY_MOST);
    sam.write(id, a, long);
    await saved();
    expect(sam.problem(id, a)).toContain("too long for a shared page");
    expect(words(sam, id)[0]).toBe(long);
    expect(words(kim, id)[0]).toBe("one");
    sam.write(id, a, "short again");
    await saved();
    expect(sam.problem(id, a)).toBeUndefined();
    expect(words(kim, id)[0]).toBe("short again");
  });

  it("shows nothing that is not a page of this app, and cleans what is", async () => {
    const { sam, id, a } = await pair();
    net.plant("junk", { v: 1 });
    net.plant(pageKey("w_evil"), { v: 1, title: 7, by: "x" });
    // An id like those of a person's own pages would open theirs in its place.
    net.plant("p/p_mine", { v: 1, title: "Yours", by: "Sam" });
    net.plant("p/__proto__", { v: 1, title: "Proto", by: "Sam" });
    net.arrangement.set(id, { value: [a, a, "__proto__", { a: 1 }, null], seq: 99, by: "x", at: 1 });
    net.plant(partKey(id, "s_bad"), { v: 1, kind: "html", source: "<b>", made: 1 });
    net.plant(partKey(id, a), { v: 1, kind: "script", source: "ok\u202e//\u0000", made: 1 });
    await saved();
    expect(sam.pages).toHaveLength(1);
    expect(page(sam, id).snippets.map((s) => s.source).sort()).toEqual(["ok//", "two\nthree\nfour"]);
  });

  it("offers no copy of pages that were taken out of reach", async () => {
    const { kim, id, a } = await pair();
    kim.at(id, a);
    kim.write(id, a, "not to keep");
    net.status("access-removed");
    await saved();
    expect(kim.canWrite).toBe(false);
    expect(kim.gone.size).toBe(0);
    expect(kim.takeRescued()).toEqual([]);
  });
});
