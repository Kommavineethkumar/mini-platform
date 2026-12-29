// Links any app may hand over: what is read and refused, which are shared and which stay here, and how the private ones are kept.
import { describe, expect, it } from "vitest";
import { FULL_TASK, WORK_PER_TASK, forTeam, linkOf, readLink, stored, type Work } from "../src/linkedWork";
import type { KvStore } from "../src/personal";
import { FULL_PRIVATE, PRIVATE_PER_BOARD, allLinks, appNames, changePrivate, faceOf, insidePath, isPrivate, keyOf, openAny, privateKey, privateLinkOf, readPrivate, sharedToo, withPrivate, type PrivateLink, type PrivateWork } from "../src/privateWork";
import { UNREADABLE, readTaskLink, taskLinkParams, thingIn, thingSent } from "../src/taskLinks";
import { readArrival } from "../src/arrive";
import { readRecords, recordAsks, recordSaid } from "../src/recordsNow";

// biome-ignore lint/suspicious/noTemplateCurlyInString: Mini's name for the workspace folder
const WS = "${workspace}";
const send = (from: unknown, params: unknown, o: Record<string, unknown> = {}) => readTaskLink({ intent: "task.link", from, data: { title: "Thing", back: { view: "main", params }, ...o } });
const FILE: PrivateWork = { app: "dev.mini.files", title: "plan.md", back: { view: "main", params: { path: "docs/plan.md" } } };
const PAGE: Work = { from: "browser", title: "A page", back: { url: "https://example.com/a" } };
const link = (task: string, w: PrivateWork, at = 1): PrivateLink => { const l = privateLinkOf(task, w, at); if (!l) throw new Error("no link"); return l; };
const store = (): KvStore & { raw: Map<string, unknown> } => {
  const raw = new Map<string, unknown>();
  return { raw, get: async (k) => structuredClone(raw.get(k)) as never, set: async (k, v) => { raw.set(k, structuredClone(v)); },
    compareExchange: async (k, was, next) => { if (JSON.stringify(raw.get(k)) !== JSON.stringify(was)) return false; raw.set(k, structuredClone(next)); return true; } };
};

describe("what arrives", () => {
  it("reads what each known app opens, exactly, and keeps it private", () => {
    const good: [string, Record<string, unknown>][] = [
      ["files", { path: "docs/plan.md" }], ["files", { folder: "docs" }], ["files", { ref: "f_0123456789abcdef" }], ["editor", { path: "src/a.ts" }], ["editor", { path: "src/a.ts", line: 12 }],
      ["reader", { path: "papers/One Two.PDF", page: 3 }], ["agent", { conversationId: "c_1" }], ["builder", { project: "p1" }], ["schedule", { eventId: "ev1", day: "2026-12-28" }],
    ];
    for (const [app, params] of good) expect(send(`dev.mini.${app}`, params), app).toEqual({ ok: true, work: { app: `dev.mini.${app}`, title: "Thing", back: { view: "main", params } } });
    expect(send("dev.mini.files", { path: `${WS}/docs/plan.md` })).toMatchObject({ work: { back: { params: { path: "docs/plan.md" } } } });
  });
  it("shares what a team can open: a note, a board, a session and a page", () => {
    expect(send("dev.mini.notes", { noteId: "n1" })).toEqual({ ok: true, work: { from: "notes", title: "Thing", back: { noteId: "n1" } } });
    expect(send("dev.mini.browser", { url: "https://user:pw@example.com/a?utm_source=x&token=t&v=2#top", quote: "some words" }))
      .toEqual({ ok: true, work: { from: "browser", title: "Thing", back: { url: "https://example.com/a?v=2", quote: "some words" } } });
    expect(forTeam({ ...PAGE, back: { url: "https://example.com/a", quote: "some words" } })).toEqual(PAGE);
  });
  it("never shares an event sent this way, however it comes: nothing here can tell whether it is an Only me event", () => {
    const back = { view: "main", params: { eventId: "e1", day: "2026-12-28" } }, mine = { app: "dev.mini.schedule", title: "Dentist", back };
    const read = readTaskLink({ intent: "task.link", from: "dev.mini.schedule", data: { title: "Dentist", back } });
    expect(read).toEqual({ ok: true, work: mine });
    expect(thingIn("dev.mini.schedule", back)).toEqual({ app: mine.app, back });
    // The same when it came as words for a new task and the person puts it on one that is there.
    expect(thingSent({ title: "Dentist", from: { app: "dev.mini.schedule", title: "Dentist", back } } as never)).toEqual(mine);
    // A sender cannot make it shared by saying so.
    expect(readTaskLink({ intent: "task.link", from: "dev.mini.schedule", data: { title: "Dentist", back, from: "schedule", shared: true } })).toEqual({ ok: true, work: mine });
    expect(read.ok && isPrivate(read.work) && keyOf("t1", read.work)).toMatch(/^p:t1:/);
  });
  it("refuses anything else from an app it knows", () => {
    const bad: [string, unknown][] = [
      ["files", {}], ["files", { path: "a", folder: "b" }], ["files", { path: "a", tidy: true }], ["files", { folder: "" }], ["files", { ref: "docs/plan.md" }], ["files", { ref: "f_0123456789abcdef", path: "docs/plan.md" }],
      ["editor", { path: "a.ts", line: 0 }], ["editor", { path: "a.ts", line: 1.5 }], ["editor", { path: "a.ts", review: {} }], ["editor", { draft: "x" }],
      ["reader", { path: "a.txt" }], ["reader", { path: "a.pdf", page: "2" }],
      ["agent", { conversationId: "c1", prompt: "do it", send: true }], ["agent", { prompt: "do it" }], ["agent", { conversationId: "a b" }],
      ["builder", { project: "../p" }], ["builder", { start: true }], ["schedule", { eventId: "ev1" }], ["schedule", { eventId: "ev1", day: "soon" }],
      ["notes", { noteId: "n1", text: "body" }], ["browser", { url: "javascript:alert(1)" }], ["browser", { url: "file:///etc/passwd" }], ["browser", { url: "https://a.test", tabId: "t" }], ["browser", { quote: "x" }],
    ];
    for (const [app, params] of bad) expect(send(`dev.mini.${app}`, params), `${app} ${JSON.stringify(params)}`).toEqual({ ok: false, message: UNREADABLE });
    for (const app of ["files", "notes"]) expect(send(`dev.mini.${app}`, {}, { back: { view: "other", params: app === "files" ? { path: "a" } : { noteId: "n1" } } })).toMatchObject({ ok: false });
  });
  it("takes only a place inside the workspace", () => {
    for (const bad of ["", "/etc/passwd", "../a", "a/../../b", "a/..", "./a", "a//b", "a/", "C:/a", "c:a", "a\\..\\b", "~/a", " a", "a ", "a\nb", `${WS.replace("workspace", "home")}/a`, `${WS}/`, `${WS}/../a`, "x".repeat(1025), 4, null]) expect(insidePath(bad), String(bad)).toBeNull();
    for (const ok of ["a", "a b/c.md", "..a/b..", "~$draft.docx", ".github/x", "données/é.md"]) expect(insidePath(ok)).toBe(ok);
  });
  it("keeps any other app's own view and small plain params, under the app Mini named", () => {
    expect(send("com.acme.tables", { row: 4, tags: ["a"] }, { back: { view: "row", params: { row: 4, tags: ["a"] } }, from: "dev.mini.notes", app: "Notes" }))
      .toEqual({ ok: true, work: { app: "com.acme.tables", title: "Thing", back: { view: "row", params: { row: 4, tags: ["a"] } } } });
    for (const back of [undefined, "x", { view: "a b", params: {} }, { view: "main", params: { t: "x".repeat(1100) } }, { view: "main", params: [] }, { view: "main", params: JSON.parse('{"__proto__":1}') }])
      expect(send("com.acme.tables", {}, { back }), JSON.stringify(back)).toMatchObject({ ok: false });
    for (const from of [undefined, "", "core", "Acme", "dev.mini.teamboard", { id: "x" }]) expect(send(from, { a: 1 })).toMatchObject({ ok: false });
  });
  it("makes the title one line, and refuses one without words", () => {
    expect(send("dev.mini.files", { path: "a" }, { title: `two\nlines ${"x".repeat(300)}` })).toMatchObject({ work: { title: expect.stringMatching(/^two lines x+…$/) } });
    for (const title of [undefined, "", " \n", 4]) expect(send("dev.mini.files", { path: "a" }, { title })).toMatchObject({ ok: false });
  });
  it("makes a link of what was sent as a new task: its page, or the thing its app opens again", () => {
    const sent = (intent: string, data: unknown, from = "dev.mini.browser") => { const a = readArrival({ intent, data, from }, "2026-12-24"); return a && thingSent(a); };
    expect(sent("share.url", { url: "https://www.example.com/a?gclid=1", title: "A page", excerpt: "long words" })).toEqual({ from: "browser", title: "A page", back: { url: "https://www.example.com/a" } });
    expect(sent("share.text", { text: "Ask Priya\nand Sam", title: "Launch notes", back: { view: "main", params: { noteId: "n1" } } }, "dev.mini.notes")).toEqual({ from: "notes", title: "Launch notes", back: { noteId: "n1" } });
    expect(sent("share.text", { text: "Row 4", back: { view: "row", params: { row: 4 } } }, "com.acme.tables")).toEqual({ app: "com.acme.tables", title: "Row 4", back: { view: "row", params: { row: 4 } } });
    // Words with no way back are words: there is nothing to link to.
    expect(sent("share.text", { text: "Ask Priya" }, "dev.mini.notes")).toBeNull();
    expect(sent("share.text", { text: "Ask Priya", back: { view: "main", params: { noteId: "n1", extra: 1 } } }, "dev.mini.notes")).toBeNull();
    expect([taskLinkParams({ intent: "share.url", data: {} }), taskLinkParams({ addWork: {} }), taskLinkParams(null)]).toEqual([null, null, null]);
  });
});

describe("what a teammate can put in the room", () => {
  it("is one of the four shared kinds and nothing else", () => {
    const page = linkOf("t1", PAGE, 5);
    if (!page) throw new Error("no link");
    expect(readLink(page.key, stored(page))).toEqual(page);
    const value = stored(page);
    for (const v of [
      { ...value, back: { url: "javascript:alert(1)" } }, { ...value, back: { url: "https://u:p@example.com/a" } }, { ...value, back: { url: "https://example.com/a", tabId: "t" } }, { ...value, back: { url: "https://example.com/a?token=x" } },
      { ...value, from: "files", back: { path: "docs/plan.md" } }, { ...value, from: "dev.mini.files", back: FILE.back }, { ...value, app: "dev.mini.files", from: undefined, back: FILE.back },
    ]) for (const key of [page.key, keyOf("t1", FILE)]) expect(readLink(key, v), JSON.stringify(v)).toBeNull();
    // What else is in an entry is dropped, so it can not pass for a private one.
    const read = readLink(page.key, { ...value, app: "dev.mini.files" });
    expect(read && isPrivate(read)).toBe(false);
  });
});

describe("the private ones", () => {
  it("are one link for one thing: a file at any line, a PDF at any page, params in any order", () => {
    const at = (app: string, params: Record<string, unknown>, view = "main"): PrivateWork => ({ app, title: "x", back: { view, params } });
    expect(keyOf("t1", at("dev.mini.editor", { path: "a", line: 1 }))).toBe(keyOf("t1", at("dev.mini.editor", { path: "a" })));
    expect(keyOf("t1", at("dev.mini.reader", { path: "a.pdf", page: 1 }))).toBe(keyOf("t1", at("dev.mini.reader", { path: "a.pdf", page: 9 })));
    expect(keyOf("t1", at("com.a.b", { x: 1, y: { p: 1, q: 2 } }))).toBe(keyOf("t1", at("com.a.b", { y: { q: 2, p: 1 }, x: 1 })));
    const all = [at("dev.mini.files", { path: "a" }), at("dev.mini.files", { folder: "a" }), at("dev.mini.editor", { path: "a" }), at("com.a.b", { path: "a" }), at("com.a.c", { path: "a" }), at("com.a.b", { path: "a" }, "row")];
    expect(new Set(all.flatMap((w) => [keyOf("t1", w), keyOf("t2", w)])).size).toBe(12);
  });
  it("are kept by account and board, and read back strictly", async () => {
    const ctx = { account: "acct", workspace: "acct/ws_1", project: "acct/prj_1" };
    expect(privateKey(ctx)).toBe("teamboard.links.v1:acct:ws_1:prj_1");
    expect(new Set([ctx, { ...ctx, account: "other" }, { ...ctx, project: undefined }, { ...ctx, workspace: "acct/ws_2" }].map(privateKey)).size).toBe(4);
    const kv = store();
    await changePrivate(kv, "k", (l) => withPrivate(l, link("t1", FILE)));
    expect(kv.raw.get("k")).toEqual({ v: 1, links: [{ task: "t1", at: 1, ...FILE }] });
    expect(readPrivate(kv.raw.get("k"))).toEqual([link("t1", FILE)]);
    const one = { task: "t1", at: 1, ...FILE };
    for (const bad of [null, {}, { ...one, app: "core" }, { ...one, title: "a\nb" }, { ...one, at: "1" }, { ...one, task: "a:b" }, { ...one, back: { view: "main", params: { path: "../x" } } }]) expect(readPrivate({ v: 1, links: [bad] })).toEqual([]);
    expect([readPrivate(undefined), readPrivate({ v: 2, links: [one] }), readPrivate({ v: 1, links: "x" })]).toEqual([[], [], []]);
  });
  it("are held to twenty a task and two hundred a board, in words", () => {
    const n = (task: string, i: number) => link(task, { ...FILE, back: { view: "main", params: { path: `f${i}` } } });
    const full = Array.from({ length: WORK_PER_TASK }, (_, i) => n("t1", i));
    expect(() => withPrivate(full, n("t1", 99))).toThrow(FULL_TASK);
    expect(withPrivate(full, n("t1", 3))).toBe(full);
    const board = Array.from({ length: PRIVATE_PER_BOARD }, (_, i) => n(`t${i}`, i));
    expect(() => withPrivate(board, n("new", 1))).toThrow(FULL_PRIVATE);
  });
  it("add up when two windows change them at once", async () => {
    const kv = store();
    await Promise.all(["a", "b", "c"].map((path) => changePrivate(kv, "k", (l) => withPrivate(l, link("t1", { ...FILE, back: { view: "main", params: { path } } })))));
    expect(readPrivate(kv.raw.get("k"))).toHaveLength(3);
  });
});

it("shows both kinds oldest first, with each app's name as it is now and a page's site", async () => {
  const page = linkOf("t1", PAGE, 2);
  if (!page) throw new Error("no link");
  const both = allLinks(new Map([["t1", [page]]]), [link("t1", FILE, 3), link("t1", { ...FILE, app: "com.acme.tables" }, 1), link("t2", FILE)]);
  expect([...both].map(([t, l]) => [t, l.map((x) => x.at)])).toEqual([["t1", [1, 2, 3]], ["t2", [1]]]);
  const names = appNames([{ id: "com.acme.tables", name: "Acme Tables" }, { id: "dev.mini.files", name: 4 }, null]);
  expect(both.get("t1")?.map((l) => faceOf(l, names))).toMatchObject([{ name: "Acme Tables", icon: "box" }, { name: "Browser", site: "example.com" }, { name: "Files", icon: "folder" }]);
  expect(faceOf({ ...FILE, app: "com.gone.app" }, names).name).toBe("Another app");
  const opened: unknown[] = [], host = (rows: unknown) => ({ request: async () => rows, openView: (o: unknown) => { opened.push(o); } });
  expect(await openAny(FILE, host([{ id: "dev.mini.files", enabled: true }]))).toBeNull();
  expect(opened).toEqual([{ app: "dev.mini.files", view: "main", params: { path: "docs/plan.md" } }]);
  expect(await openAny({ ...FILE, app: "com.acme.tables" }, host([]))).toBe("The app this is in is not installed here. Install it from the Library, then try again.");
  expect(await openAny({ ...FILE, app: "com.acme.tables" }, host([{ id: "com.acme.tables", name: "Acme Tables", enabled: false }]))).toContain("Acme Tables is turned off.");
});

describe("an event that is on a task both ways", () => {
  const shared = (task: string, eventId: string, at = 5) => { const l = linkOf(task, { from: "schedule", title: "Design review", back: { eventId, day: "2026-12-28" } }, at); if (!l) throw new Error("no link"); return l; };
  const mine = (task: string, eventId: string, day = "2026-12-29") => link(task, { app: "dev.mini.schedule", title: "Design review", back: { view: "main", params: { eventId, day } } });
  it("is one row, the shared one, on that task alone", () => {
    const team = shared("t1", "e1"), other = mine("t1", "e2"), elsewhere = mine("t2", "e1");
    expect([...allLinks(new Map([["t1", [team]]]), [mine("t1", "e1"), other, elsewhere])]).toEqual([["t1", [other, team]], ["t2", [elsewhere]]]);
    expect(sharedToo(mine("t1", "e1"), [team])).toBe(true);
    for (const [w, there] of [[mine("t1", "e2"), [team]], [mine("t1", "e1"), [mine("t1", "e1")]], [mine("t1", "e1"), undefined], [link("t1", { ...FILE, back: { view: "main", params: { path: "e1" } } }), [team]]] as const) expect(sharedToo(w, there)).toBe(false);
  });
});

describe("a record of a made app", () => {
  const RECORD: Work = { from: "made", title: "Acme", back: { app: "local.leads", key: "record:leads:r1" } };
  const MINE: PrivateWork = { app: "local.leads", title: "Acme", back: { view: "main", params: { sharedItem: "record:leads:r1" } } };
  it("that its app shares is everyone's; anything else of that app stays with the person", () => {
    expect(send("local.leads", { sharedItem: "record:leads:r1" })).toEqual({ ok: true, work: { ...RECORD, title: "Thing" } });
    for (const params of [{ table: "leads", record: "r1" }, { sharedItem: "mine:r1" }, { sharedItem: "record:leads:r1", more: 1 }]) {
      const read = send("local.leads", params);
      expect(read.ok && isPrivate(read.work), JSON.stringify(params)).toBe(true);
    }
    const other = readTaskLink({ intent: "task.link", from: "local.leads", data: { title: "Thing", back: { view: "list", params: { sharedItem: "record:leads:r1" } } } });
    expect(other.ok && isPrivate(other.work)).toBe(true);
  });
  it("is one row when the board shares it and the person linked it too, and shows its app by the name it has now", () => {
    const shared = linkOf("t1", RECORD, 5);
    if (!shared) throw new Error("no link");
    expect(sharedToo(MINE, [shared])).toBe(true);
    expect(sharedToo({ ...MINE, app: "local.crm" }, [shared])).toBe(false);
    expect(allLinks(new Map([["t1", [shared]]]), [link("t1", MINE)]).get("t1")).toEqual([shared]);
    expect(faceOf(RECORD, appNames([{ id: "local.leads", name: "Sales leads" }]))).toEqual({ app: "local.leads", icon: "box", name: "Sales leads" });
  });
  it("says what its app says of it, and that it is gone only when the workspace itself was read", () => {
    const shared = linkOf("t1", RECORD, 5), mine = link("t1", { ...MINE, app: "local.crm" }), file = link("t1", FILE);
    if (!shared) throw new Error("no link");
    const links = [shared, mine, file], item = { key: "record:leads:r1", title: "Acme Ltd", kind: "Lead", state: { label: "Won", tone: "ok" } };
    expect(recordAsks(links)).toEqual([{ app: "local.leads", keys: ["record:leads:r1"] }, { app: "local.crm", keys: ["record:leads:r1"] }]);
    const now = readRecords(new Map<string, unknown>([["local.leads", { items: [item], live: true }], ["local.crm", { items: [], live: true }]]), links);
    expect([...now]).toEqual([[shared.key, { title: "Acme Ltd", stands: "Won", done: true }], [mine.key, "gone"]]);
    expect([...now.values()].map((n) => recordSaid(n, { name: "Leads" }))).toEqual(["Won · Leads", "No longer in Leads"]);
    // Not for this person: that is said, and not that it is gone.
    const closed = readRecords(new Map([["local.leads", { items: [], live: false, closed: true }]]), links);
    expect([...closed]).toEqual([[shared.key, "closed"]]);
    expect(recordSaid("closed", { name: "Leads" })).toBe("You can't see it in Leads");
    // From a copy, from nobody, or in no shape Board knows: nothing is said.
    for (const answer of [{ items: [], live: false }, { items: [] }, { items: "x", live: true }, null]) expect(readRecords(new Map([["local.leads", answer]]), links).size, JSON.stringify(answer)).toBe(0);
  });
});
