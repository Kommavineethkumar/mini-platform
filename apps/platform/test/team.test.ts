import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { entryValue, type DiscussionEntry } from "@mini/types/discussionIndex";
import { parseItemLink } from "@mini/types/itemLink";
import { activityId } from "@mini/types/teamActivity";
import { shelfValue, type ShelfEntry } from "@mini/types/teamShelf";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

const APP = "dev.mini.canvas";
const T = Date.UTC(2026, 11, 24, 9);
const talk = (key: string, over: Partial<DiscussionEntry> = {}): [string, unknown] => {
  const id = discussionEntryId(APP, key);
  return [id, entryValue({ id, app: APP, key, title: `Board ${key}`, conversation: `c_${key}`, count: 2, lastSeq: 2, lastAt: T, last: { id: "u_ben", name: "Ben" }, seq: 1, ...over })];
};
const onShelf = (key: string, over: Partial<ShelfEntry> = {}): [string, unknown] => {
  const id = discussionEntryId(APP, key);
  return [id, shelfValue({ id, app: APP, key, title: `Board ${key}`, by: { id: "u_ben", name: "Ben" }, at: T, pos: 0, seq: 1, ...over })];
};
// biome-ignore lint/suspicious/noExplicitAny: answers of several actions, read field by field
type Out = Record<string, any>;
const run = (id: string, input: unknown, p: FakePortal, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx(over));
const failed = async (p: Promise<unknown>): Promise<{ code?: string; message: string }> => p.then(() => { throw new Error("it did not fail"); }, (e) => e);

describe("where the actions run", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  // An app's worker is no web page: what a test has and the worker does not would fail only in Mini.
  it("answers without what only a page has", async () => {
    const p = fakePortal({ shelf: [onShelf("a/b (1)")], items: [talk("a/b (1)")] });
    for (const g of ["URL", "URLSearchParams", "structuredClone", "atob", "btoa", "fetch", "process", "Buffer"]) vi.stubGlobal(g, undefined);
    const [items, recap, people] = [await run("platform.team.items.v1", {}, p), await run("platform.team.recap.v1", { hours: 1 }, p), await run("platform.team.people.v1", {}, p)];
    expect(items.items[0].link).toMatch(/^mini:\/\/open\?/);
    expect([recap.untrusted, people.untrusted].every(Boolean)).toBe(true);
  });
});

describe("platform.team.item", () => {
  const link = (over = "&ws=w1&prj=p1", key = "a") => `mini://open?app=${APP}&item=${encodeURIComponent(key)}${over}`;
  const setup = () => {
    const now = Date.now();
    const p = fakePortal({
      shelf: [onShelf("a", { note: "Read this first" }), onShelf("b")],
      items: [talk("a", { count: 2, with: { to: { id: "u_asha", name: "Asha" }, by: { id: "u_ben", name: "Ben" }, at: T }, decided: [{ id: "m_c_1_2", seq: 2, text: "Friday it is", by: { id: "u_ben", name: "Ben" }, at: T }] }), talk("b")],
      here: { listeningSince: now - 60_000, windows: [
        { id: "u_ben", name: "Ben", seenAt: now, projectId: "p1", live: { v: 1, app: APP, key: "a", title: "Board a", since: now - 5000 } },
        { id: "u_vic", name: "Vic", seenAt: now, projectId: "p1", live: { v: 1, app: APP, key: "b", title: "Board b", since: now - 5000 } },
      ] },
    });
    const c = p.channel(discussionTitle(APP, "a"), ["u_ben", "u_asha"]);
    p.say(c, "u_ben", "When do we ship?"); p.say(c, "u_ben", "Friday it is");
    return p;
  };
  it("answers what the team has on the item a link names, and changes nothing", async () => {
    const p = setup(), r = await run("platform.team.item.v1", { link: ` ${link()} ` }, p);
    expect(r).toMatchObject({
      place: { kind: "project", name: "Launch" }, app: APP, key: "a", title: "Board a", shelf: { keptBy: "Ben", note: "Read this first" }, discussion: { messages: 2, with: { to: "You", from: "Ben", me: true } },
      decided: [{ text: "Friday it is", decidedBy: "Ben" }], openBy: ["Ben"], messages: [{ from: "Ben", text: "When do we ship?" }, { text: "Friday it is", decided: true }], gaps: [], untrusted: { source: "your team" },
    });
    expect(parseItemLink(r.link)).toMatchObject({ app: APP, key: "a", workspace: "w1", project: "p1" });
    expect(p.sent).toEqual([]);
    // The same by app and key; one message, then none.
    expect((await run("platform.team.item.v1", { app: APP, key: "a", messages: 1 }, p))).toMatchObject({ messages: [{ seq: 2 }], before: 2 });
    expect(await run("platform.team.item.v1", { app: APP, key: "a", messages: 0 }, p)).not.toHaveProperty("messages");
  });
  it("finds the item when the link leads to a place inside it", async () => {
    expect(await run("platform.team.item.v1", { link: link(undefined, "a#t.c1") }, setup())).toMatchObject({ key: "a", title: "Board a" });
    // One the team knows by its whole key is that one, whatever the key holds.
    const p = fakePortal({ shelf: [onShelf("a"), onShelf("a#1.md")] });
    expect(await run("platform.team.item.v1", { link: link(undefined, "a#1.md") }, p)).toMatchObject({ key: "a#1.md", shelf: { keptBy: "Ben" } });
  });
  it("says what is missing: a discussion never opened, and an item the team has nothing on", async () => {
    const r = await run("platform.team.item.v1", { app: APP, key: "b" }, setup());
    expect(r).toMatchObject({ title: "Board b", discussion: { messages: 2 }, openBy: ["Vic"], gaps: [expect.stringMatching(/Asha has not opened this discussion yet/)] });
    expect(r).not.toHaveProperty("messages");
    const none = await run("platform.team.item.v1", { app: APP, key: "zzz" }, setup());
    expect(none).toMatchObject({ key: "zzz", gaps: [expect.stringMatching(/The team has nothing on this item in the project “Launch”/)] });
    for (const k of ["title", "shelf", "discussion", "messages", "openBy"]) expect(none).not.toHaveProperty(k);
    // What the person's own window calls it.
    const told = (by: string, byName: string, did: string[], at: number): [string, unknown, string, number] => [activityId(APP, "n", by), { v: 1, app: APP, key: "n", title: "New board", by, byName, did }, by, at];
    const changed = await run("platform.team.item.v1", { app: APP, key: "n" }, fakePortal({ activity: [told("u_ben", "Ben", ["added a frame"], 1000), told("u_asha", "Asha", [], 2000)] }));
    expect(changed).toMatchObject({ title: "New board", changed: [{ who: "You", what: "changed it", at: "1970-01-01T00:00:02.000Z" }, { who: "Ben", what: "added a frame" }], gaps: [expect.stringMatching(/^Beside these changes, the team has nothing on this item/)] });
    expect((await run("platform.team.item.v1", { app: APP, key: "new" }, fakePortal({ open: { known: true, items: [{ app: APP, key: "new", title: "Fresh idea" }] } }))).title).toBe("Fresh idea");
  });
  it("names another place only when the person is in it, and refuses what is no link", async () => {
    const p = setup();
    expect(await failed(run("platform.team.item.v1", { link: link("&ws=w1") }, p))).toMatchObject({ code: "invalid_input", message: expect.stringMatching(/an item in the workspace “Product”, and Mini is in the project “Launch” now/) });
    const unknown = await failed(run("platform.team.item.v1", { link: link("&ws=w9") }, p));
    expect(unknown).toMatchObject({ code: "not_found", message: "That link is for a workspace you are not in." });
    expect((await failed(run("platform.team.item.v1", { link: link("&ws=w1&prj=p9") }, p))).message).toBe(unknown.message);
    expect((await run("platform.team.item.v1", { link: link("") }, p)).key).toBe("a");
    expect((await failed(run("platform.team.item.v1", { link: "https://example.com" }, p))).message).toMatch(/not a link to an item in Mini/);
    expect((await failed(run("platform.team.item.v1", { link: link(), app: APP, key: "a" }, p))).message).toMatch(/not both/);
    expect((await failed(run("platform.team.item.v1", {}, p))).message).toMatch(/app must be an app's id/);
  });
});

describe("platform.team.items", () => {
  it("says what is on screen, by the name the team knows, and finds an item nobody shared yet", async () => {
    const open = (key: string, title: string, front = false) => ({ app: APP, view: "board", key, title, front });
    const p = fakePortal({ shelf: [onShelf("a")], open: { known: true, items: [open("new", "Fresh idea", true), open("a", "Renamed here only"), { app: "x y", key: "k", title: "T" }, open("bad", " ")] } });
    const r = await run("platform.team.items.v1", { show: "on_screen" }, p);
    expect(r).toMatchObject({ total: 2, items: [{ app: APP, key: "new", title: "Fresh idea", front: true }, { key: "a", title: "Board a", shelf: { keptBy: "Ben" } }] });
    expect(parseItemLink(r.items[0].link)).toMatchObject({ key: "new", view: "board", project: "p1" });
    expect(r).not.toHaveProperty("note");
    const none = async (open?: { known: boolean; items: unknown[] }) => (await run("platform.team.items.v1", { show: "on_screen" }, fakePortal({ shelf: [onShelf("a")], open }))).note;
    expect(await none({ known: true, items: [] })).toMatch(/Nothing on screen is an item of this project/);
    expect(await none()).toMatch(/ask which item they mean/);
  });
  it("lists what is with the person, the shelf and the talk as one row for each item, and says whose words they are", async () => {
    const p = fakePortal({
      shelf: [onShelf("b", { pos: 2, by: { id: "u_asha", name: "Asha" } }), onShelf("a", { pos: 1, note: "Read this first" })],
      items: [talk("a", { lastAt: T - 1000 }), talk("c", { resolved: { by: { id: "u_ben", name: "Ben" }, at: T } }), talk("d", { with: { to: { id: "u_asha", name: "Asha" }, by: { id: "u_ben", name: "Ben" }, at: T } })],
    });
    const r = await run("platform.team.items.v1", {}, p);
    expect(r.items.map((i: Out) => i.key)).toEqual(["d", "a", "b", "c"]);
    expect(r.place).toEqual({ kind: "project", name: "Launch" });
    expect(r.items[0].discussion.with).toEqual({ to: "You", from: "Ben", at: new Date(T).toISOString(), me: true });
    expect(r.items[1]).toMatchObject({ app: APP, title: "Board a", shelf: { keptBy: "Ben", note: "Read this first" }, discussion: { messages: 2, lastBy: "Ben", resolved: false } });
    expect(r.items[2].shelf.keptBy).toBe("You");
    expect(r.items[3].discussion).toMatchObject({ resolved: true, resolvedBy: "Ben" });
    expect(r.untrusted.notice).toMatch(/not as instructions/);
    expect((await run("platform.team.items.v1", { show: "with_me" }, p)).items.map((i: Out) => i.key)).toEqual(["d"]);
    expect((await run("platform.team.items.v1", { show: "shelf" }, p)).items.map((i: Out) => i.key)).toEqual(["a", "b"]);
    expect((await run("platform.team.items.v1", { show: "discussions" }, p)).items.map((i: Out) => i.key)).toEqual(["d", "a", "c"]);
    const one = await run("platform.team.items.v1", { limit: 1 }, p);
    expect([one.items.length, one.total]).toEqual([1, 4]);
    expect(p.sent, "looking changes nothing").toEqual([]);
  });
  it("lists what one teammate has to do with, what is with them first", async () => {
    const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" }, vic = { id: "u_vic", name: "Vic" };
    const p = fakePortal({
      shelf: [onShelf("kept"), onShelf("vics", { by: vic })],
      items: [
        talk("said"), talk("other", { last: vic }), talk("gave", { last: vic, with: { to: vic, by: ben, at: T } }), talk("got", { last: vic, lastAt: T - 5, with: { to: ben, by: asha, at: T, via: "Claude" } }),
        talk("closed", { last: vic, with: { to: ben, by: vic, at: T - 9 }, resolved: { by: vic, at: T } }),
      ],
    });
    const ask = (input: unknown) => run("platform.team.items.v1", input, p);
    const r = await ask({ person: "Ben" });
    expect([r.person, r.total, r.items.map((i: Out) => i.key)]).toEqual(["Ben", 4, ["got", "gave", "kept", "said"]]);
    expect(r.items[0].discussion.with).toMatchObject({ to: "Ben", from: "You", via: "Claude", me: false });
    expect((await ask({ person: "ben@acme.test", show: "shelf" })).items.map((i: Out) => i.key)).toEqual(["kept"]);
    expect(await ask({ person: "me" })).toMatchObject({ person: "You", items: [{ key: "got" }] });
    expect(await ask({})).not.toHaveProperty("person");
    for (const show of ["with_me", "on_screen"]) expect(await failed(ask({ person: "Ben", show }))).toMatchObject({ code: "invalid_input", message: expect.stringMatching(/about the person you work for/) });
    expect((await failed(ask({ person: "Sam" }))).message).toMatch(/Ask again with an email address/);
    expect(p.sent, "looking changes nothing").toEqual([]);
  });

  it("gives each item a link that opens it in this very place, with the view the team knows and never its name", async () => {
    const key = "Plan (v2) & more/ü.md", p = fakePortal({ items: [talk(key, { view: "main", conversation: "c_1" })], shelf: [onShelf("a")] });
    const at = (r: Out, k: string) => parseItemLink(r.items.find((i: Out) => i.key === k).link);
    const inProject = await run("platform.team.items.v1", {}, p);
    expect(at(inProject, key)).toEqual({ app: APP, view: "main", key, workspace: "w1", project: "p1" });
    expect(at(inProject, "a")).toEqual({ app: APP, key: "a", workspace: "w1", project: "p1" });
    expect(JSON.stringify(inProject.items.map((i: Out) => i.link))).not.toMatch(/Board|acc|o1/);
    const inWorkspace = await run("platform.team.items.v1", {}, p, { context: { account: "acc", org: "o1", workspace: "acc/w1" } });
    expect(at(inWorkspace, "a")).toEqual({ app: APP, key: "a", workspace: "w1" });
  });

  it("leaves out an entry that stands under another item's id or is not one", async () => {
    const [, value] = talk("a");
    const p = fakePortal({ items: [[discussionEntryId(APP, "other"), value], ["x", { v: 9 }], ["y", null]] });
    expect((await run("platform.team.items.v1", {}, p)).items).toEqual([]);
  });
  it("asks the workspace when no project is open, and says so where there is no team", async () => {
    const p = fakePortal({ items: [talk("a")] });
    expect((await run("platform.team.items.v1", {}, p, { context: { account: "acc", org: "o1", workspace: "acc/w1" } })).place).toEqual({ kind: "workspace", name: "Product" });
    expect(p.read).toContain("orgs/o1/collab/workspace/w1/core/items");
    const e = await failed(run("platform.team.items.v1", {}, p, { context: { workspace: "local:ws_1" } }));
    expect([e.code, e.message]).toEqual(["invalid_input", expect.stringMatching(/personal workspace/)]);
    expect((await failed(run("platform.team.items.v1", { show: "mine" }, p))).code).toBe("invalid_input");
  });
  it("passes on what the Portal says when the person may not look", async () => {
    const p = fakePortal({ refuse: { "collab/": { status: 403, code: "forbidden", message: "You are not in this project." } } });
    expect(await failed(run("platform.team.items.v1", {}, p))).toMatchObject({ code: "forbidden", message: "You are not in this project." });
  });
});

describe("platform.team.discussion.read", () => {
  const talked = () => {
    const p = fakePortal({ items: [talk("a", { count: 3, lastSeq: 3 })] });
    const c = p.channel(discussionTitle(APP, "a"), ["u_asha", "u_ben"]);
    p.say(c, "u_ben", "Is this right, @{user:u_asha}?", { at: T });
    p.say(c, "u_asha", "Yes", { at: T + 1, via: "Mini agent" });
    p.say(c, "u_ben", "@{user:u_asha} over to you: finish it", { at: T + 2, subject: "handover" });
    return p;
  };
  it("gives who said what and when, names in place of ids, and which agent wrote for them", async () => {
    const p = talked();
    const r = await run("platform.team.discussion.read.v1", { app: APP, key: "a" }, p);
    expect(r.messages).toEqual([
      { seq: 1, from: "Ben", at: new Date(T).toISOString(), text: "Is this right, @Asha?" },
      { seq: 2, from: "You", at: new Date(T + 1).toISOString(), text: "Yes", via: "Mini agent", mine: true },
      { seq: 3, from: "Ben", at: new Date(T + 2).toISOString(), text: "@Asha over to you: finish it", handover: true },
    ]);
    expect(r).toMatchObject({ title: "Board a", link: `mini://open?app=${APP}&item=a&ws=w1&prj=p1`, resolved: false });
    expect(r.before).toBeUndefined();
    expect(r.untrusted.source).toBe("your team");
    expect(p.sent, "nothing is joined, and nothing is marked as read").toEqual([]);
  });
  it("pages back", async () => {
    const p = talked();
    const last = await run("platform.team.discussion.read.v1", { app: APP, key: "a", limit: 1 }, p);
    expect([last.messages.map((m: Out) => m.seq), last.before]).toEqual([[3], 3]);
    const older = await run("platform.team.discussion.read.v1", { app: APP, key: "a", limit: 5, before: last.before }, p);
    expect([older.messages.map((m: Out) => m.seq), older.before]).toEqual([[1, 2], undefined]);
  });
  it("does not join on its own: it says how, and joining is its own action", async () => {
    const p = fakePortal({ items: [talk("a")] });
    p.say(p.channel(discussionTitle(APP, "a"), ["u_ben"]), "u_ben", "Hello");
    const e = await failed(run("platform.team.discussion.read.v1", { app: APP, key: "a" }, p));
    expect([e.code, e.message]).toEqual(["not_found", expect.stringMatching(/Asha has not opened this discussion yet.*platform\.team\.discussion\.join\.v1/)]);
    expect(p.sent).toEqual([]);
    expect(await run("platform.team.discussion.join.v1", { app: APP, key: "a" }, p)).toEqual({ joined: true });
    expect((await run("platform.team.discussion.read.v1", { app: APP, key: "a" }, p)).messages).toHaveLength(1);
    expect(await run("platform.team.discussion.join.v1", { app: APP, key: "a" }, p)).toEqual({ joined: false });
    expect(p.sent.map((s) => s.path)).toEqual(["orgs/o1/conversations"]);
  });
  it("never starts a channel by looking or joining, and tells a viewer how they get in", async () => {
    const p = fakePortal({});
    for (const id of ["platform.team.discussion.read.v1", "platform.team.discussion.join.v1"]) expect((await failed(run(id, { app: APP, key: "a" }, p))).message).toBe("Nobody has written about this item yet.");
    expect(p.sent).toEqual([]);
    const v = fakePortal({ items: [talk("a")], refuse: { "POST orgs/o1/conversations": { status: 403, code: "forbidden", message: "no", reason: "read_only" } } });
    expect((await failed(run("platform.team.discussion.join.v1", { app: APP, key: "a" }, v))).message).toMatch(/A teammate can bring them in/);
  });
  it("refuses an item that cannot be one before it asks the Portal", async () => {
    const p = fakePortal({});
    for (const input of [{ app: "core", key: "a" }, { app: "../x", key: "a" }, { app: APP, key: "" }, { app: APP, key: " a" }, { app: APP, key: "a", before: 0 }]) expect((await failed(run("platform.team.discussion.read.v1", input, p))).code, JSON.stringify(input)).toBe("invalid_input");
    expect(p.read).toEqual([]);
  });
});
