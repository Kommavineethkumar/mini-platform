// The shared pages as Sam last saw them on this device, with Kim changing them over the same portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newSnippet } from "../src/core/notebook";
import type { SeenPage } from "../src/core/pageSeen";
import { BACK_MS, BYTES_KEPT, GONE_MS, PAGES_KEPT, PageSeen, SeenStore } from "../src/seenPages";
import { FINISHED_MS } from "../src/teamDid";
import { openTeamBook, type Around, type TeamBook } from "../src/teamBook";
import { device, memoryKv, portal, teamScope } from "./teamNet";

let net: ReturnType<typeof portal>, kv: ReturnType<typeof memoryKv>;
const books: TeamBook[] = [], views: PageSeen[] = [];
const open = async (name: string, around: Around = {}) => { const b = await openTeamBook(device(teamScope("member", name), net), around); books.push(b); return b; };
const wait = (ms = 1500) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => { vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 0) }); net = portal(); kv = memoryKv(); });
afterEach(async () => { for (const v of views.splice(0)) v.leave(); for (const b of books.splice(0)) await b.close(); vi.useRealTimers(); });

const look = async (b: TeamBook, id: string) => {
  if (!b.seen) throw new Error("no storage");
  const v = new PageSeen(b, b.seen, id, () => {});
  views.push(v);
  await wait(10);
  return v;
};
const said = (v: PageSeen) => v.changes.map((c) => `${c.how} ${c.before ?? ""}`.trim());
const pagesKept = () => [...kv.data.keys()].filter((k) => k.startsWith("seen:"));
/** Sam has seen "one", "two", "three" and left; `sam` is still in the team's room. */
async function seen() {
  const kim = await open("Kim"), sam = await open("Sam", { kv });
  const id = await kim.share({ title: "Plan", snippets: ["one", "two", "three"].map((s) => newSnippet("text", s)) });
  await wait();
  const first = await look(sam, id);
  expect(said(first)).toEqual([]);
  first.leave();
  await wait();
  const ids = kim.page(id)?.snippets.map((s) => s.id) ?? [];
  return { kim, sam, id, a: ids[0] as string, b: ids[1] as string, c: ids[2] as string };
}

describe("a shared page since it was last seen", () => {
  it("tells what teammates changed meanwhile, until the person has looked", async () => {
    const { kim, sam, id, a, b } = await seen();
    kim.write(id, a, "ONE"); kim.removePart(id, b); kim.insert(id, "script", "4", 9);
    await wait();
    const again = await look(sam, id);
    expect(said(again)).toEqual(["changed one", "added", "removed two"]);
    expect(sam.nameOf(again.changes[0]?.by)).toBe("Kim");
    again.leave();
    await wait();
    // Opened and left without asking what changed: it is still told, since the same time.
    const third = await look(sam, id);
    expect([said(third).length, third.since]).toEqual([3, again.since]);
    third.showed();
    third.leave();
    await wait();
    expect(said(await look(sam, id))).toEqual([]);
  });

  it("does not make news of what changes in front of the person, or of their own words", async () => {
    const { kim, sam, id, a, b, c } = await seen();
    kim.write(id, a, "ONE");
    await wait();
    const v = await look(sam, id);
    await wait(BACK_MS);
    kim.write(id, b, "TWO"); kim.removePart(id, c); sam.insert(id, "text", "mine", 9);
    await wait();
    expect(said(v)).toEqual(["changed one"]);
    v.markSeen();
    expect(v.changes).toEqual([]);
    v.leave();
    await wait();
    expect(said(await look(sam, id))).toEqual([]);
  });

  it("does not tell of a snippet that this person removed, or that reads as it did again", async () => {
    const { kim, sam, id, a, b } = await seen();
    kim.write(id, a, "ONE"); kim.write(id, b, "TWO");
    await wait();
    const v = await look(sam, id);
    sam.removePart(id, a); v.deleted(a);
    expect(said(v)).toEqual(["changed two"]);
    kim.write(id, b, "two");
    await wait();
    expect(said(v)).toEqual([]);
  });

  it("takes what came while the page was out of view, or without a connection, for news", async () => {
    const { kim, sam, id, a, b } = await seen(), v = await look(sam, id);
    v.view(false);
    kim.write(id, a, "ONE");
    await wait(BACK_MS * 2);
    v.view(true);
    await wait(10);
    expect(said(v)).toEqual(["changed one"]);
    await wait(BACK_MS * 2);
    net.offline("sam");
    kim.write(id, b, "TWO");
    await wait(BACK_MS * 2);
    net.online("sam");
    await wait(10);
    expect(said(v)).toEqual(["changed one", "changed two"]);
  });

  it("tells of what the room brings only a moment after the page opened, and not on the very first look", async () => {
    const { kim, sam, id, a } = await seen(), v = await look(sam, id);
    kim.write(id, a, "ONE");
    await wait();
    expect(said(v)).toEqual(["changed one"]);
    const other = await kim.share({ title: "New", snippets: [newSnippet("text", "one")] });
    await wait();
    const first = await look(sam, other);
    kim.write(other, kim.page(other)?.snippets[0]?.id as string, "ONE");
    await wait();
    expect(said(first)).toEqual([]);
  });

  it("follows what another window of the same person marked as seen", async () => {
    const { kim, sam, id, a } = await seen();
    kim.write(id, a, "ONE");
    await wait();
    const here = await look(sam, id), other = await look(sam, id);
    here.view(false);
    await wait();
    other.markSeen();
    await wait();
    here.view(true);
    await wait(10);
    expect(said(here)).toEqual([]);
  });

  it("puts earlier words back only over what was shown", async () => {
    const { kim, sam, id, a } = await seen();
    kim.write(id, a, "ONE");
    await wait();
    const v = await look(sam, id);
    expect(await sam.putBack(id, a, "one", "something else")).toBe("Kim changed this snippet again, so nothing was put back.");
    expect(await sam.putBack(id, a, "one", "ONE")).toBeNull();
    await wait(10);
    expect([kim.page(id)?.snippets[0]?.source, said(v)]).toEqual(["one", []]);
    // Undone, it is a change again.
    expect(await sam.putBack(id, a, "ONE", "one", true)).toBeNull();
    await wait(10);
    expect([kim.page(id)?.snippets[0]?.source, said(v)]).toEqual(["ONE", ["changed one"]]);
  });

  it("says so when the words that waited for a connection were not put back, and loses nothing", async () => {
    const { kim, sam, id, a } = await seen();
    kim.write(id, a, "ONE");
    await wait();
    net.offline("sam");
    expect(await sam.putBack(id, a, "one", "ONE")).toBeNull();
    expect(sam.waiting(id)).toBe(true);
    kim.write(id, a, "ONE, and newer");
    await wait();
    net.online("sam");
    await wait();
    expect(kim.page(id)?.snippets.map((s) => s.source)).toEqual(["ONE, and newer", "two", "three"]);
    expect(sam.page(id)?.snippets[0]?.source).toBe("ONE, and newer");
    expect(sam.notes.get(a)).toBe("Kim changed this snippet again, so nothing was put back.");
    expect(sam.takeRescued()).toEqual([]);
  });
});

describe("what stays on the device", () => {
  it("never reaches the room, and goes with a page that is no longer shared", async () => {
    const { kim, id } = await seen();
    expect(pagesKept()).toHaveLength(1);
    expect(JSON.stringify([...net.entries.keys()])).not.toContain("seen");
    await kim.removePage(id);
    await wait(GONE_MS + 1500);
    expect(pagesKept()).toEqual([]);
  });

  it("goes with a page that went while Moldable was closed", async () => {
    const { kim, sam, id } = await seen();
    await sam.close();
    await kim.removePage(id);
    // A room that has only just opened may not know its pages yet, so nothing goes at once.
    const brief = await open("Sam", { kv });
    await brief.close();
    await wait(GONE_MS + 100);
    expect(pagesKept()).toHaveLength(1);
    await open("Sam", { kv });
    await wait(GONE_MS + 100);
    expect(pagesKept()).toEqual([]);
  });

  it("goes when access ends, names too, and nothing is kept after that", async () => {
    const { sam, id } = await seen();
    kv.data.set("page:p_1", "my own");
    const v = await look(sam, id);
    net.status("access-removed");
    await wait();
    v.leave();
    await wait();
    expect([...kv.data.keys()]).toEqual(["page:p_1"]);
  });

  it("holds a few pages and not more than fits, the oldest dropped first", async () => {
    const store = new SeenStore(kv, "team", "sam"), page = (at: number, source = "x"): SeenPage => ({ v: 1, at, parts: [{ id: "s", kind: "text", seq: 1, source }] });
    const ids = Array.from({ length: PAGES_KEPT + 5 }, (_, i) => `w_${i}`);
    store.only(ids.map((id) => ({ id })));
    ids.forEach((id, i) => { store.set(id, page(i + 1)); });
    await wait();
    expect(pagesKept()).toHaveLength(PAGES_KEPT);
    expect([await store.get("w_4"), (await store.get("w_5"))?.at]).toEqual([null, 6]);
    ids.forEach((id, i) => { store.set(id, page(100 + i, "x".repeat(200_000))); });
    await wait();
    const size = [...kv.data].filter(([k]) => k.startsWith("seen:")).reduce((n, [, v]) => n + JSON.stringify(v).length, 0);
    expect(size).toBeLessThanOrEqual(BYTES_KEPT);
    expect((await store.get(ids.at(-1) as string))?.at).toBe(100 + ids.length - 1);
  });

  it("says nothing and writes nothing over it when storage cannot be read", async () => {
    const { kim, sam, id, a } = await seen(), kept = [...kv.data];
    await sam.close();
    const failing = { ...kv, getPrefix: async () => { throw new Error("no"); } }, back = await open("Sam", { kv: failing });
    kim.write(id, a, "ONE");
    await wait();
    const v = await look(back, id);
    v.markSeen(); v.leave();
    await wait();
    expect([v.changes, [...kv.data]]).toEqual([[], kept]);
  });
});

describe("what the team is told of", () => {
  it("lets go of a page's name when who shared it takes it away, and not when a teammate does", async () => {
    const gone = vi.fn(), sam = await open("Sam", { gone }), kim = await open("Kim", { gone });
    const own = await sam.share({ title: "Plan", snippets: [newSnippet("text", "one")] }), other = await sam.share({ title: "Notes", snippets: [newSnippet("text", "two")] });
    await wait();
    await sam.removePage(own);
    expect(gone.mock.calls).toEqual([[own]]);
    await kim.removePage(other);
    expect(gone).toHaveBeenCalledTimes(1);
  });
  it("is a finished edit, in counts and never in words", async () => {
    const did = vi.fn(), sam = await open("Sam", { did });
    const id = await sam.share({ title: "Plan", snippets: [newSnippet("text", "one"), newSnippet("text", "two")] });
    expect(did.mock.calls).toEqual([["shared it", { key: id, title: "Plan" }]]);
    did.mockClear();
    const [a, b] = sam.page(id)?.snippets.map((s) => s.id) ?? [];
    for (const text of ["o", "on", "one more"]) { sam.write(id, a as string, text); await wait(600); }
    sam.write(id, b as string, "too");
    await wait(600);
    expect(did).not.toHaveBeenCalled();
    await wait(FINISHED_MS);
    expect(did.mock.calls).toEqual([["changed 2 snippets", { key: id, title: "Plan" }]]);
    did.mockClear();
    const added = sam.insert(id, "script", "", 9);
    await wait(100);
    sam.write(id, added, "1 + 1");
    await wait(600);
    sam.at(id); sam.at(null);
    expect(did.mock.calls).toEqual([["added a snippet", { key: id, title: "Plan" }]]);
    did.mockClear();
    sam.setTitle(id, "Launch");
    await wait(FINISHED_MS + 600);
    expect(did.mock.calls).toEqual([["renamed it", { key: id, title: "Launch" }]]);
  });

  it("is nothing that waits, was refused, or was done by a teammate", async () => {
    const did = vi.fn(), sam = await open("Sam", { did }), kim = await open("Kim");
    const id = await kim.share({ title: "Plan", snippets: [newSnippet("text", "one")] });
    await wait();
    const a = sam.page(id)?.snippets[0]?.id as string;
    kim.write(id, a, "one, by Kim");
    await wait(FINISHED_MS * 2);
    net.offline("sam");
    sam.write(id, a, "waits"); sam.insert(id, "text", "waits too", 9);
    await wait(FINISHED_MS * 2);
    net.online("sam");
    await wait(FINISHED_MS * 2);
    net.refuse(true);
    sam.write(id, a, "refused");
    await wait(FINISHED_MS * 2);
    net.refuse(false);
    expect(did).not.toHaveBeenCalled();
  });

  it("is that a snippet was put back, and not that this was undone", async () => {
    const did = vi.fn(), sam = await open("Sam", { did, kv });
    const id = await sam.share({ title: "Plan", snippets: [newSnippet("text", "one")] }), a = sam.page(id)?.snippets[0]?.id as string;
    did.mockClear();
    await sam.putBack(id, a, "zero", "one");
    await sam.putBack(id, a, "one", "zero", true);
    sam.insert(id, "text", "old", 1, "put back"); sam.insert(id, "text", "deleted by mistake", 1, "undone");
    await wait(FINISHED_MS * 2);
    expect(did.mock.calls.map(([w]) => w)).toEqual(["put a snippet back", "put a snippet back"]);
  });
});
