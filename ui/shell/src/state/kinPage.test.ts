// @vitest-environment happy-dom
// Kin in the Browser's Highlights rail (labs.kin, sidebar.html#kin): which Agent chats found the page in front and which notes
// cite it, as the shell tells the Browser. Wiring: frame/kinBrowser.ui.test.ts.
import { describe, expect, it } from "vitest";
import { KIN_PAGE_MAX, KIN_PAGE_TITLE, NOTES_APP, kinPageLinks, kinPageRows, kinPageSig, kinPageWire } from "./kinPage";
import type { Room } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

const BROWSER = "dev.mini.browser";
const AGENT = "dev.mini.agent";
const off = { customs: false, room: null };

const tab = (id: string, url: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, url, state: { active: true }, ...extra });
const chat = (id: string, title: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id, kind: "chat", title, ...extra });
const found = (run: string, n: number, url: string, chatId: string, extra: Partial<SbEntry> = {}): SbEntry =>
  ({ appId: AGENT, id: `found:${run}:p${n}`, kind: "item", title: "Bulk API", url, parentId: chatId, from: [{ rel: "found", id: chatId }], ...extra });
const note = (id: string, title: string, tabId: string, extra: Partial<SbEntry> = {}): SbEntry =>
  ({ appId: NOTES_APP, id, kind: "item", title, from: [{ rel: "cites", id: tabId, appId: BROWSER }], ...extra });
const roomWith = (id: string, members: SbEntry[]): Room => ({
  id, name: id, layout: { id: `l_${id}`, name: id, kind: "bundle", pinned: false, createdAt: 0, updatedAt: 0 } as unknown as Room["layout"],
  tabs: {}, members: members.map((e) => ({ appId: e.appId, id: e.id })), focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0,
});

describe("Found in: the Agent chats whose newest run cited the page in front", () => {
  it("are matched by address, ignoring www., a trailing slash, the query and the fragment", () => {
    const t = tab("t1", "https://www.elastic.co/guide/bulk/?tab=1#top");
    const all = [t, chat("c1", "Ring buffers"), found("r1", 0, "https://elastic.co/guide/bulk", "c1"), chat("c2", "Other"), found("r2", 0, "https://elastic.co/guide/other", "c2")];
    expect(kinPageLinks(t, all, [], off)).toEqual([{ rel: "found", title: "Ring buffers", key: keyOf({ appId: AGENT, id: "c1" }) }]);
    expect(kinPageRows(t, all, [], off)).toEqual([{ ref: "k1", rel: "found", title: "Ring buffers" }]);
  });

  it("names each chat once, the newest run first, at most three", () => {
    const t = tab("t1", "https://elastic.co/guide/bulk");
    const all: SbEntry[] = [t];
    for (let i = 1; i <= 5; i++) all.push(chat(`c${i}`, `Chat ${i}`), found(`r${i}`, 0, t.url ?? "", `c${i}`, { lastActiveAt: i }), found(`r${i}`, 1, `${t.url}/`, `c${i}`, { lastActiveAt: i }));
    const rows = kinPageRows(t, all, [], off);
    expect(rows.map((r) => r.title)).toEqual(["Chat 5", "Chat 4", "Chat 3"]);
    expect(rows).toHaveLength(KIN_PAGE_MAX);
  });

  it("skips a private or closed chat, and a private found row", () => {
    const t = tab("t1", "https://elastic.co/guide/bulk");
    const all = [t, chat("c1", "Secret", { private: true }), found("r1", 0, "https://elastic.co/guide/bulk", "c1"),
      found("r2", 0, "https://elastic.co/guide/bulk", "gone"),
      chat("c3", "Hidden row"), found("r3", 0, "https://elastic.co/guide/bulk", "c3", { private: true }),
      chat("c4", "Redacted", { redacted: true }), found("r4", 0, "https://elastic.co/guide/bulk", "c4"),
      chat("c5", "Declared private"), found("r5", 0, "https://elastic.co/guide/bulk", "c5")];
    expect(kinPageRows(t, all, [], { ...off, isPrivate: (e) => e.id === "c5" })).toEqual([]);
  });
});

describe("Cited in: notes saved from the page in front", () => {
  const cited = (id: string, title: string, tabId: string, page: string | undefined, extra: Partial<SbEntry> = {}): SbEntry =>
    note(id, title, tabId, { from: [{ rel: "cites", id: tabId, appId: BROWSER, ...(page ? { page } : {}) }], ...extra });

  it("is claimed when the note's cites link names this tab and the page it showed is this page", () => {
    const t = tab("t1", "https://www.elastic.co/guide/bulk/?tab=1#top");
    // Matched as Found is: no www., no trailing slash, no query or fragment, on either side.
    expect(kinPageRows(t, [t, cited("n1", "Queue notes", "t1", "https://elastic.co/guide/bulk")], [], off)).toEqual([{ ref: "k1", rel: "cites", title: "Queue notes" }]);
    expect(kinPageRows(t, [t, cited("n1", "Queue notes", "t1", "https://www.elastic.co/guide/bulk/")], [], off)).toEqual([{ ref: "k1", rel: "cites", title: "Queue notes" }]);
  });

  it("is not claimed once the tab moved to another page, nor for a link with no page", () => {
    const saved = cited("n1", "Queue notes", "t1", "https://elastic.co/guide/bulk");
    const moved = tab("t1", "https://elastic.co/guide/other");
    expect(kinPageRows(moved, [moved, saved], [], off)).toEqual([]);
    // Back on the page it was saved from, the line is back.
    const back = tab("t1", "https://elastic.co/guide/bulk");
    expect(kinPageRows(back, [back, saved], [], off)).toHaveLength(1);
    // A note that names the tab but no page (saved before Notes kept one) may have come from any page the tab showed.
    expect(kinPageRows(back, [back, note("n2", "Older notes", "t1")], [], off)).toEqual([]);
    // The row's own address is not the page it cites.
    expect(kinPageRows(back, [back, note("n2", "Older notes", "t1", { url: back.url })], [], off)).toEqual([]);
  });

  it("is not claimed for this page cited from another tab, a page on another relation, or another app's cites link", () => {
    const t = tab("t1", "https://elastic.co/guide/bulk");
    expect(kinPageRows(t, [t, cited("n1", "Queue notes", "t9", t.url)], [], off)).toEqual([]);
    expect(kinPageRows(t, [t, note("n1", "Queue notes", "t1", { from: [{ rel: "opened", id: "t1", appId: BROWSER, page: t.url }] })], [], off)).toEqual([]);
    expect(kinPageRows(t, [t, cited("n1", "Queue notes", "t1", t.url, { appId: "dev.mini.reader" })], [], off)).toEqual([]);
  });

  it("skips a private, redacted or untitled note, and comes after the chats", () => {
    const t = tab("t1", "https://elastic.co/guide/bulk");
    const all = [
      t,
      cited("n1", "Private", "t1", t.url, { private: true }),
      cited("n3", "Redacted", "t1", t.url, { redacted: true }),
      cited("n4", "   ", "t1", t.url),
      cited("n2", "Queue notes", "t1", t.url),
      chat("c1", "Ring buffers"),
      found("r1", 0, t.url ?? "", "c1"),
    ];
    expect(kinPageRows(t, all, [], off).map((r) => [r.rel, r.title])).toEqual([["found", "Ring buffers"], ["cites", "Queue notes"]]);
    expect(kinPageRows(t, all, [], { ...off, isPrivate: (e) => e.appId === NOTES_APP }).map((r) => r.rel)).toEqual(["found"]);
  });

  it("names each note once, the newest first, at most three", () => {
    const t = tab("t1", "https://elastic.co/guide/bulk");
    const all: SbEntry[] = [t];
    for (let i = 1; i <= 5; i++) all.push(cited(`n${i}`, `Note ${i}`, "t1", t.url, { lastActiveAt: i }));
    expect(kinPageRows(t, all, [], off).map((r) => r.title)).toEqual(["Note 5", "Note 4", "Note 3"]);
  });
});

describe("nothing for a page Kin should not speak of", () => {
  const all = (t: SbEntry) => [t, chat("c1", "Ring buffers"), found("r1", 0, "https://elastic.co/guide/bulk", "c1")];
  it("a private, redacted or agent-driven tab, a page that is not on the web, another app's row, or no row", () => {
    const url = "https://elastic.co/guide/bulk";
    expect(kinPageRows(tab("t1", url), all(tab("t1", url)), [], off)).toHaveLength(1);
    for (const t of [tab("t1", url, { private: true }), tab("t1", url, { redacted: true }), tab("t1", url, { state: { active: true, agent: true } }), tab("t1", "about:blank"), tab("t1", "file:///tmp/a"), tab("t1", url, { appId: AGENT })]) {
      expect(kinPageRows(t, all(t), [], off)).toEqual([]);
    }
    expect(kinPageRows(tab("t1", url), all(tab("t1", url)), [], { ...off, isPrivate: (e) => e.appId === BROWSER })).toEqual([]);
    expect(kinPageRows(null, all(tab("t1", url)), [], off)).toEqual([]);
  });
});

describe("Rooms", () => {
  it("a chat in another Room is left out only with Customs on", () => {
    const t = tab("t1", "https://elastic.co/guide/bulk");
    const c1 = chat("c1", "In there"), c2 = chat("c2", "In here"), c3 = chat("c3", "Hallway");
    const all = [t, c1, found("r1", 0, t.url ?? "", "c1", { lastActiveAt: 3 }), c2, found("r2", 0, t.url ?? "", "c2", { lastActiveAt: 2 }), c3, found("r3", 0, t.url ?? "", "c3", { lastActiveAt: 1 })];
    const there = roomWith("rm_there001", [c1]), here = roomWith("rm_here0001", [c2, t]);
    const titles = (o: Parameters<typeof kinPageRows>[3]) => kinPageRows(t, all, [there, here], o).map((r) => r.title);
    expect(titles(off)).toEqual(["In there", "In here", "Hallway"]);
    expect(titles({ customs: false, room: here })).toEqual(["In there", "In here", "Hallway"]);
    expect(titles({ customs: true, room: null })).toEqual(["In there", "In here", "Hallway"]);
    expect(titles({ customs: true, room: here })).toEqual(["In here", "Hallway"]);
  });
});

describe("what the Browser is told", () => {
  it("titles are cut to 120 characters and cleaned; tokens carry no ids", () => {
    const t = tab("t1", "https://elastic.co/guide/bulk");
    const long = `A\u0007 ${"x".repeat(300)}`;
    const rows = kinPageRows(t, [t, chat("c-secret-id", long), found("run-secret", 0, t.url ?? "", "c-secret-id")], [], off);
    expect(rows[0]?.title).toHaveLength(KIN_PAGE_TITLE);
    expect(rows[0]?.title.startsWith("A x")).toBe(true);
    expect(rows[0]?.title.endsWith("…")).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/secret|t1|dev\.mini/);
  });

  it("each token stands for one row; the signature leaves the tokens out", () => {
    const links = [{ rel: "found" as const, title: "A", key: "agent\u001fc1" }, { rel: "cites" as const, title: "B", key: "notes\u001fn1" }];
    let n = 40;
    const { rows, refs } = kinPageWire(links, () => `k${++n}`);
    expect(rows).toEqual([{ ref: "k41", rel: "found", title: "A" }, { ref: "k42", rel: "cites", title: "B" }]);
    expect([...refs]).toEqual([["k41", "agent\u001fc1"], ["k42", "notes\u001fn1"]]);
    expect(kinPageSig("t1", links)).toBe(kinPageSig("t1", [...links]));
    expect(kinPageSig("t1", links)).not.toBe(kinPageSig("t2", links));
  });
});
