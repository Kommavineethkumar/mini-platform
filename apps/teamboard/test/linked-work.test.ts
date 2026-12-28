// Linked work, the reading and the words: what a sender may hand over, what is refused, and what makes two links one.
import { describe, expect, it, vi } from "vitest";
import { ADD_WORK_MAX_AGE_MS, linkOf, linksByTask, openWork, readAddWork, readBack, readLink, readSeen, stored, withSeen, workKey, type Work } from "../src/linkedWork";

const NOW = 1_800_000_000_000;
const ID = "abcdefgh12345678";
const LEAD: Work = { from: "made", title: "Acme", back: { app: "local.leads", key: "record:leads:r1" } };
const NOTE: Work = { from: "notes", title: "Launch notes", back: { noteId: "n1" } };
const sent = (o: Record<string, unknown> = {}) => ({ addWork: { v: 1, id: ID, at: NOW, ...NOTE, ...o } });
const read = (o: Record<string, unknown> = {}) => readAddWork(sent(o), NOW);

describe("what arrives", () => {
  it("reads each app's way back exactly, and nothing when nothing was sent", () => {
    expect(read()).toEqual({ ok: true, id: ID, work: NOTE });
    expect(read({ from: "canvas", back: {} })).toMatchObject({ ok: true, work: { from: "canvas", back: {} } });
    expect(read({ from: "canvas", back: { go: "a1:2,b:3", board: "copy.1" } })).toMatchObject({ ok: true, work: { back: { go: "a1:2,b:3", board: "copy.1" } } });
    expect(read({ from: "creative", back: { session: "c1", title: "Retro", kind: "review" } })).toMatchObject({ ok: true });
    expect(read({ from: "creative", back: { session: "c1", title: "Retro", kind: "review", card: "0f8fad5b-d9cb-469f-a165-70867728950e" } })).toMatchObject({ ok: true, work: { back: { card: "0f8fad5b-d9cb-469f-a165-70867728950e" } } });
    expect(read({ from: "creative", back: { session: "c1", title: "Retro", kind: "review", card: "l:n0123456789abcdef" } })).toMatchObject({ ok: true });
    expect(read({ from: "schedule", back: { eventId: "e1", day: "2028-02-29" } })).toMatchObject({ ok: true, work: { from: "schedule", back: { eventId: "e1", day: "2028-02-29" } } });
    expect(read(LEAD as never)).toEqual({ ok: true, id: ID, work: LEAD });
    for (const none of [undefined, null, "x", {}, { taskId: "t1" }, { addWork: undefined }]) expect(readAddWork(none, NOW)).toBeNull();
  });
  it("refuses anything else in words that name the app when it is known", () => {
    const bad: Record<string, unknown>[] = [
      { v: 2 }, { id: "short" }, { id: `${ID}x` }, { id: "ABCDEFGH12345678" }, { at: "now" }, { at: Number.NaN },
      { title: "" }, { title: "  " }, { title: "x".repeat(121) }, { title: "two\nlines" }, { title: 4 },
      { back: undefined }, { back: [] }, { back: { noteId: "n1", text: "body" } }, { back: { noteId: "../n1" } }, { back: { noteId: `n${"1".repeat(80)}` } },
      { from: "canvas", back: { go: "a1:2,", board: "b" } }, { from: "canvas", back: { go: Array.from({ length: 25 }, (_, i) => `a:${i}`).join(",") } }, { from: "canvas", back: { board: "a/b" } },
      { from: "creative", back: { session: "c1", title: "Retro", kind: "party" } }, { from: "creative", back: { session: "c1", kind: "review" } }, { from: "creative", back: { session: "c1", title: "x".repeat(121), kind: "review" } },
      // Only a card's own id: not a vote's or an answer's, and nothing longer than one is.
      ...["", "v:c1:me", "a:c1:me", "../c1", "c 1", 7, null, "x".repeat(81)].map((card) => ({ from: "creative", back: { session: "c1", title: "Retro", kind: "review", card } })),
      { from: "notes", back: { noteId: "n1", card: "c1" } },
      ...[{ eventId: "e1" }, { day: "2027-01-15" }, { eventId: "e1", day: "2027-01-15", title: "Design review" }, { eventId: "e1", day: "2027-01-15", start: 5 }, { eventId: "e 1", day: "2027-01-15" }, { eventId: "", day: "2027-01-15" },
        { eventId: "e".repeat(257), day: "2027-01-15" }, { eventId: 4, day: "2027-01-15" }, { eventId: "e1", day: "2027-02-29" }, { eventId: "e1", day: "2027-13-01" }, { eventId: "e1", day: "15 Jan" }, { eventId: "e1", day: 20270115 }].map((back) => ({ from: "schedule", back })),
    ];
    for (const o of bad) {
      const r = read(o);
      expect(r, JSON.stringify(o)).toMatchObject({ ok: false });
      expect(r && !r.ok && r.message, JSON.stringify(o)).toMatch(/could not read what was sent.*Try again from (Notes|Canvas|Creative|Schedule)\.$/);
    }
    expect(read({ from: "toString" })).toMatchObject({ ok: false, message: expect.stringContaining("Try again from the app you came from.") });
    expect(readAddWork({ addWork: "x" }, NOW)).toMatchObject({ ok: false });
  });
  it("takes only a record's key of an app that is not Mini's own, and nothing beside it", () => {
    const back = LEAD.back;
    for (const bad of [{}, { app: "local.leads" }, { key: "record:leads:r1" }, { ...back, text: "x" }, { ...back, app: "dev.mini.notes" }, { ...back, app: "Leads" }, { ...back, app: "../x" }, { ...back, key: "leads:r1" }, { ...back, key: "record:leads:" },
      { ...back, key: "record:leads:a b" }, { ...back, key: "mine:r1" }, { ...back, key: `record:leads:${"x".repeat(120)}` }, { ...back, key: 4 }, { noteId: "n1" }]) {
      const r = read({ from: "made", back: bad } as never);
      expect(r, JSON.stringify(bad)).toMatchObject({ ok: false, message: expect.stringContaining("Try again from the app you came from.") });
    }
    expect(read({ from: "notes", back } as never)).toMatchObject({ ok: false });
  });
  it("refuses what is older than ten minutes, or from a clock that far ahead", () => {
    expect(read({ at: NOW - ADD_WORK_MAX_AGE_MS })).toMatchObject({ ok: true });
    for (const at of [NOW - ADD_WORK_MAX_AGE_MS - 1, NOW + ADD_WORK_MAX_AGE_MS + 1]) expect(read({ at })).toMatchObject({ ok: false, id: ID, message: expect.stringContaining("more than 10 minutes ago") });
  });
  it("remembers the last twenty that were offered", () => {
    const ids = Array.from({ length: 25 }, (_, i) => `abcdefgh123456${String(i).padStart(2, "0")}`);
    const seen = ids.reduce<unknown>((was, id) => withSeen(was, id), "damaged");
    expect(seen).toEqual(ids.slice(5));
    expect([readSeen({}), readSeen([1, "no", ID])]).toEqual([[], [ID]]);
  });
});

describe("what is kept", () => {
  it("is one link for one thing: a session under a new name, or the same shapes in another order", () => {
    const session = (title: string): Work => ({ from: "creative", title, back: { session: "c1", title, kind: "review" } });
    const shapes = (go: string, board?: string): Work => ({ from: "canvas", title: "Frame", back: { go, ...(board ? { board } : {}) } });
    expect(workKey("t1", session("Retro"))).toBe(workKey("t1", session("Retro, May")));
    expect(workKey("t1", shapes("a:1,b:2"))).toBe(workKey("t1", shapes("b:2,a:1")));
    const all = [NOTE, session("Retro"), shapes("a:1"), shapes("a:1", "copy"), { from: "canvas", title: "Board", back: {} } as Work].flatMap((w) => [workKey("t1", w), workKey("t2", w)]);
    expect(new Set(all).size).toBe(10);
    expect(workKey("t1", NOTE)).toMatch(/^w:t1:[0-9a-f]{16}$/);
  });
  it("tells the cards of a session apart from each other and from the session, and leaves the keys kept before as they were", () => {
    const at = (card?: string): Work => ({ from: "creative", title: "Retro", back: { session: "s1", title: "Retro", kind: "review", ...(card ? { card } : {}) } });
    expect(new Set([at(), at("c1"), at("c2")].map((w) => workKey("t1", w))).size).toBe(3);
    // Links in rooms today were kept under these.
    expect([workKey("t1", at()), workKey("t1", NOTE)]).toEqual(["w:t1:95553ccdc2e48f21", "w:t1:80852e7cc0765dd5"]);
    const link = linkOf("t1", at("c1"), 5);
    if (!link) throw new Error("no link");
    expect(readLink(link.key, stored(link))).toEqual(link);
  });
  it("is one link for a record, whatever it is called now, and another for one of the same id in another table or app", () => {
    const at = (back: { app: string; key: string }, title = "Acme"): Work => ({ from: "made", title, back });
    const one = { app: "local.leads", key: "record:leads:r1" };
    expect(workKey("t1", at(one))).toBe(workKey("t1", at(one, "Acme Ltd")));
    expect(new Set([one, { ...one, app: "local.crm" }, { ...one, key: "record:deals:r1" }, { ...one, key: "record:leads:r2" }].map((b) => workKey("t1", at(b)))).size).toBe(4);
    const link = linkOf("t1", at(one), 5);
    if (!link) throw new Error("no link");
    expect(stored(link)).toEqual({ t: "work", v: 1, task: "t1", from: "made", title: "Acme", back: one, at: 5 });
    expect(readLink(link.key, stored(link))).toEqual(link);
  });
  it("is one link for an event, whichever of its dates it was added from", () => {
    const meeting = (eventId: string, day: string): Work => ({ from: "schedule", title: "Standup", back: { eventId, day } });
    expect(workKey("t1", meeting("e1", "2027-01-15"))).toBe(workKey("t1", meeting("e1", "2027-01-22")));
    expect(workKey("t1", meeting("e1", "2027-01-15"))).not.toBe(workKey("t1", meeting("e2", "2027-01-15")));
  });
  it("is read back strictly: an entry that is not what its key says is no link", () => {
    const link = linkOf("t1", NOTE, 5);
    if (!link) throw new Error("no link");
    const value = stored(link);
    expect(value).toEqual({ t: "work", v: 1, task: "t1", at: 5, ...NOTE });
    expect(readLink(link.key, value)).toEqual(link);
    for (const v of [null, {}, { ...value, task: "t2" }, { ...value, back: { noteId: "n2" } }, { ...value, v: 2 }, { ...value, from: "mail" }, { ...value, title: "a\nb" }, { ...value, at: "5" }]) expect(readLink(link.key, v)).toBeNull();
    expect(linkOf("a:b", NOTE, 5)).toBeNull();
    const other = linkOf("t1", { ...NOTE, back: { noteId: "n0" } }, 4);
    if (!other) throw new Error("no link");
    expect([...linksByTask([{ id: link.key, value }, { id: "w:t1:junk", value }, { id: other.key, value: stored(other) }])].map(([t, l]) => [t, l.map((x) => x.at)])).toEqual([["t1", [4, 5]]]);
  });
});

it("opens the thing in its app, or says why not", async () => {
  const openView = vi.fn();
  const to = (apps: unknown) => openWork(NOTE, { openView, request: async () => { if (apps instanceof Error) throw apps; return apps; } });
  expect(await to([{ id: "dev.mini.canvas" }])).toBe("Notes is not installed here. Install it from the Library, then try again.");
  expect(await to([{ id: "dev.mini.notes", enabled: false }])).toBe("Notes is turned off. Turn it on in the Library, then try again.");
  expect(openView).not.toHaveBeenCalled();
  expect(await to([{ id: "dev.mini.notes", enabled: true }])).toBeNull();
  expect(await to(new Error("offline"))).toBeNull();
  expect(openView.mock.calls).toEqual([[{ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }], [{ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }]]);
  // A record: its app gets the key alone, as it does from a teammate's link.
  openView.mockClear();
  expect(await openWork(LEAD, { openView, request: async () => [{ id: "local.leads", name: "Leads", enabled: true }] })).toBeNull();
  expect(openView.mock.calls).toEqual([[{ app: "local.leads", view: "main", params: { sharedItem: "record:leads:r1" } }]]);
  expect(await openWork(LEAD, { openView, request: async () => [{ id: "local.leads", name: "Leads", enabled: false }] })).toBe("Leads is turned off. Turn it on in the Library, then try again.");
  expect(await openWork(LEAD, { openView, request: async () => [] })).toContain("is not installed here.");
  // One card of a session: Creative gets the card beside the session.
  openView.mockClear();
  const back = { session: "s1", title: "Retro", kind: "review", card: "c1" };
  await openWork({ from: "creative", title: "Book the room", back }, { openView, request: async () => [{ id: "dev.mini.creative", enabled: true }] });
  expect(openView.mock.calls).toEqual([[{ app: "dev.mini.creative", view: "main", params: back }]]);
  expect(readBack("notes", { noteId: "n1" })).toEqual({ noteId: "n1" });
});
