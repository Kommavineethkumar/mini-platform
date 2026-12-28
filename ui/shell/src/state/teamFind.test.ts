// A team's shared items in Mini's search, as rules: one row for an item, the one reason it says, decisions by their words, what
// another list has of the same item, and that a key pressed costs a ranking and nothing else.
import { describe, expect, it } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { DecidedThing } from "../../../../apps/schedule/src/decidedHere";
import type { DiscussionEntry } from "./itemDiscussionsLogic";
import { calmRows } from "./calmRows";
import type { Person } from "./peopleHereLogic";
import { rankItems, type PaletteItem } from "./rank";
import type { ActivityEntry } from "./teamActivityLogic";
import { TEAM_ROWS, foldFound, rankTeam, sameItem, teamIndex, teamRows, type TeamRowData, type TeamSources } from "./teamFind";
import type { ShelfEntry } from "./teamShelfLogic";

const CANVAS = "dev.mini.canvas", BOARD = "dev.mini.teamboard", GONE = "dev.mini.gone", OFF = "dev.mini.off";
const NOW = Date.UTC(2026, 11, 24, 12), HOUR = 3_600_000;
const priya = { id: "u_priya", name: "Priya" }, sara = { id: "u_sara", name: "Sara" }, me = { id: "u_me", name: "Me" };
const shelf = (key: string, title: string, app = CANVAS): ShelfEntry => ({ id: discussionEntryId(app, key), app, key, title, by: priya, at: 1, pos: 0, seq: 1 }) as ShelfEntry;
const talk = (key: string, title: string, over: Partial<DiscussionEntry> = {}): DiscussionEntry =>
  ({ id: discussionEntryId(over.app ?? CANVAS, key), app: CANVAS, key, title, conversation: `c_${key}`, count: 2, lastSeq: 2, lastAt: NOW - 2 * HOUR, last: priya, seq: 1, ...over });
const decided = (...texts: string[]) => ({ decided: texts.map((text, i) => ({ id: `m${i}`, seq: i + 1, text, by: priya, at: 1 })) });
const did = (key: string, title: string, by = priya, at = NOW - HOUR, app = CANVAS): ActivityEntry => ({ id: `${key}-${by.id}`, app, key, title, by, at, did: ["added a card"], seq: 1 });
const at = (p: { id: string; name: string }, key: string, title: string, app = CANVAS): Person => ({ ...p, seenAt: NOW, led: false, app: { id: app, name: "Canvas" }, item: { key, title } }) as Person;
const APPS: Record<string, { name?: string; blocked?: string }> = { [CANVAS]: { name: "Canvas" }, [BOARD]: { name: "Board" }, [OFF]: { name: "Notes", blocked: "Notes is turned off here." } };
const from = (over: Partial<TeamSources> = {}): TeamSources => ({ shelf: [], discussions: [], activity: [], people: [], views: [], me: me.id, app: (id) => APPS[id] ?? { blocked: "Its app is not installed here." }, ...over });
const find = (over: Partial<TeamSources>, q: string, skip?: Parameters<typeof teamRows>[3]) => { const i = teamIndex(from(over)); return teamRows(i, rankTeam(i, q), NOW, skip); };
const said = (rows: PaletteItem[]) => rows.map((r) => `${r.title} | ${r.sub}`);

describe("an item of the team's, by its name", () => {
  it("is found from any one of the four sources", () => {
    expect(said(find({ shelf: [shelf("a", "Launch plan")] }, "lau"))).toEqual(["Launch plan | Canvas · on the team shelf"]);
    expect(said(find({ discussions: [talk("a", "Launch plan")] }, "lau"))).toEqual(["Launch plan | Canvas · discussed 2 h ago"]);
    expect(said(find({ activity: [did("a", "Launch plan")] }, "lau"))).toEqual(["Launch plan | Canvas · Priya changed it 1 h ago"]);
    expect(said(find({ people: [at(priya, "a", "Launch plan")] }, "lau"))).toEqual(["Launch plan | Canvas · Priya has it open"]);
  });

  it("is one row when every source has it, with the most useful reason", () => {
    const all = { shelf: [shelf("a", "Launch plan")], discussions: [talk("a", "Launch plan")], activity: [did("a", "Launch plan"), did("a", "Launch plan", sara)] };
    expect(said(find({ ...all, people: [at(priya, "a", "Launch plan"), at(sara, "a", "Launch plan")] }, "launch plan"))).toEqual(["Launch plan | Canvas · Priya and Sara have it open"]);
    expect(said(find(all, "launch plan"))).toEqual(["Launch plan | Canvas · on the team shelf"]);
    expect(said(find({ ...all, shelf: [] }, "launch plan"))).toEqual(["Launch plan | Canvas · Priya changed it 1 h ago"]);
    expect(said(find({ discussions: [talk("a", "Launch plan", { lastAt: NOW - 60_000 })], activity: all.activity }, "launch plan"))).toEqual(["Launch plan | Canvas · discussed 1 min ago"]);
    expect(said(find({ discussions: [talk("a", "Launch plan", { lastAt: NOW })] }, "launch"))).toEqual(["Launch plan | Canvas · discussed just now"]);
  });

  it("has the name its view shows, and is not found by an old one, its app's name or its reason", () => {
    const over = { shelf: [shelf("a", "Old name")], views: [{ appId: CANVAS, key: "a", title: "Launch plan" }] };
    expect(find(over, "launch")).toHaveLength(1);
    for (const q of ["old name", "canvas", "shelf", "priya", ""]) expect(find(over, q)).toEqual([]);
  });

  it("leaves out what only this person changed, and anything that says it is Mini's own", () => {
    expect(find({ activity: [did("a", "Launch plan", me)] }, "launch")).toEqual([]);
    expect(find({ shelf: [shelf("a", "Launch plan", "core")] }, "launch")).toEqual([]);
  });

  it("says why it cannot be opened when its app is not here or turned off", () => {
    expect(said(find({ shelf: [shelf("a", "Launch plan", GONE)], discussions: [talk("b", "Launch notes", { app: OFF })] }, "launch")).sort())
      .toEqual(["Launch notes | Notes is turned off here", "Launch plan | Its app is not installed here"]);
  });

  it("stays a handful, the best named first", () => {
    const rows = find({ shelf: [...Array.from({ length: 20 }, (_, i) => shelf(`k${i}`, `Plan for launch ${i}`)), shelf("x", "Launch")] }, "launch");
    expect(rows).toHaveLength(TEAM_ROWS);
    expect(rows[0]?.title).toBe("Launch");
  });

  it("two items of one name are two rows, and one with a row of its own already is none", () => {
    const over = { shelf: [shelf("a", "Untitled"), shelf("b", "Untitled")] };
    expect(find(over, "untitled").map((r) => (r.data as TeamRowData).ref)).toEqual(["a", "b"]);
    expect(find(over, "untitled", (i) => i.key === "a").map((r) => (r.data as TeamRowData).ref)).toEqual(["b"]);
  });
});

describe("a decision, by its words", () => {
  const over = { discussions: [talk("a", "Launch plan", decided("Ship on Friday", "Blue logo")), talk("b", "Shipping list")] };
  it("reads as what was decided, and says in which item", () => {
    const [r] = find(over, "ship on friday");
    expect(r).toMatchObject({ title: "Ship on Friday", sub: "Canvas · decided in Launch plan", data: { ref: "a", title: "Launch plan", decision: true } });
  });
  it("gives way to its item's own row when both are named, and is one row for two decisions", () => {
    expect(said(find({ discussions: [talk("a", "Ship plan", decided("Ship on Friday"))] }, "ship"))).toEqual(["Ship plan | Canvas · discussed 2 h ago"]);
    expect(find({ discussions: [talk("a", "Launch plan", decided("Ship on Friday", "Ship to Oslo"))] }, "ship")).toHaveLength(1);
  });
  it("can still be read when the app is not here", () => {
    expect(said(find({ discussions: [talk("a", "Launch plan", { app: GONE, ...decided("Ship on Friday") })] }, "friday"))).toEqual(["Ship on Friday | Decided in Launch plan. Its app is not installed here"]);
  });
});

describe("what a meeting or a poll decided", () => {
  const SCHEDULE = "dev.mini.schedule";
  const meeting = (text: string, over: Partial<DecidedThing> = {}): DecidedThing => ({ id: `meeting:${text}`, from: "meeting", at: NOW - HOUR, text, about: "Design review", who: priya, opens: { by: "view", app: SCHEDULE, view: "main", params: { eventId: "e1", day: "2026-12-22" } }, ...over });
  const poll: DecidedThing = { id: "poll:p1", from: "poll", at: NOW, text: "Tuesday", about: "Which day for the demo?", who: sara, opens: { by: "poll", key: "poll:p1:u_sara" } };
  const app = (id: string) => (id === SCHEDULE ? { name: "Schedule" } : { blocked: "Its app is not installed here." });
  it("is found by its words, says where, and carries its own id to open there", () => {
    const rows = [...find({ decided: [meeting("Ship on Tuesday"), poll], app }, "tuesday")];
    expect(said(rows).sort()).toEqual(["Ship on Tuesday | Schedule · decided in Design review", "Tuesday | Poll · decided in Which day for the demo?"]);
    expect(rows.map((r) => (r.data as TeamRowData).decided).sort()).toEqual(["meeting:Ship on Tuesday", "poll:p1"]);
  });
  it("lists no meeting and no poll by its name for that, and keeps both decisions of one meeting for a phrase about them", () => {
    const over = { decided: [meeting("Ship on Tuesday"), meeting("Blue logo"), poll], app };
    expect(find(over, "design review")).toEqual([]);
    expect(find(over, "which day")).toEqual([]);
    expect(teamIndex(from(over)).events.map((e) => [e.did, e.decision?.text, e.decision?.in])).toEqual([["decided", "Tuesday", "poll"], ["decided", "Ship on Tuesday", "meeting"], ["decided", "Blue logo", "meeting"]]);
  });
  it("leaves the meeting's own row where Schedule found it", () => {
    const rows = find({ decided: [meeting("Review on Friday")], app }, "review on friday");
    const hit = { id: "h", kind: "event", title: "Design review", appId: SCHEDULE, ref: "e1" };
    expect(foldFound(rows, [hit], () => []).hits).toEqual([hit]);
  });
  it("says why it cannot be opened when Schedule is not here", () => {
    expect(said(find({ decided: [meeting("Ship on Tuesday")] }, "ship"))).toEqual(["Ship on Tuesday | Decided in Design review. Its app is not installed here"]);
  });
});

describe("the same item in another list", () => {
  const hit = (over: object) => ({ id: "h", kind: "task", title: "Fix login", appId: BOARD, ref: "42", ...over });
  const asRows = (hits: { id: string; kind: string; title: string }[]) => hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, data: h }) as PaletteItem);
  it("is told by app and key, also when the app puts the kind before it", () => {
    expect(sameItem(hit({}), { appId: BOARD, key: "42" })).toBe(true);
    expect(sameItem(hit({}), { appId: BOARD, key: "task:42" })).toBe(true);
    expect(sameItem(hit({}), { appId: CANVAS, key: "42" })).toBe(false);
    expect(sameItem(hit({ ref: undefined }), { appId: BOARD, key: "" })).toBe(false);
  });
  it("stands behind the team's row, and other things of that name stay", () => {
    const rows = find({ shelf: [shelf("task:42", "Fix login", BOARD)] }, "fix login");
    const out = foldFound(rows, [hit({}), hit({ id: "h2", ref: "43" })], asRows);
    expect(out.hits.map((h) => h.id)).toEqual(["h2"]);
    expect(out.rows[0]?.data).toMatchObject({ ref: "task:42", found: { id: "h" } });
  });
  it("counts as named when lists are read together, so a guess elsewhere is not shown", () => {
    const i = teamIndex(from({ shelf: [shelf("a", "Launch plan")] }));
    expect(calmRows([rankItems([{ id: "x", kind: "view", title: "Lunch" }], "launch"), rankTeam(i, "launch")], "launch", []).lists.map((l) => l.length)).toEqual([0, 1]);
  });
});

describe("the work a search does", () => {
  /** A full team: 24 on the shelf, 200 discussions with a decision each, 200 changes. Every read of an entry is counted. */
  function full() {
    let reads = 0;
    const watched = <T extends object>(x: T): T => new Proxy(x, { get: (o, k, me) => { if (k === "title") reads++; return Reflect.get(o, k, me); } });
    const over = {
      shelf: Array.from({ length: 24 }, (_, i) => watched(shelf(`s${i}`, `Shelf thing ${i}`))),
      discussions: Array.from({ length: 200 }, (_, i) => watched(talk(`d${i}`, `Plan ${i} for the spring`, decided(`Ship part ${i} on Friday`)))),
      activity: Array.from({ length: 200 }, (_, i) => watched(did(`a${i}`, `Changed board ${i}`))),
    };
    return { over, reads: () => reads };
  }

  it("reads each entry once to make the list, and none of them for a key pressed", () => {
    const { over, reads } = full();
    const index = teamIndex(from(over));
    expect(reads()).toBe(424);
    expect(index.rows).toHaveLength(624);
    for (const q of ["pl", "pla", "plan", "plan 1", "ship part 12", "nothing like it"]) teamRows(index, rankTeam(index, q), NOW);
    expect(reads()).toBe(424);
  });

  it("a change to one item makes one new row, and leaves the rest as they were", () => {
    const { over } = full();
    const was = teamIndex(from(over));
    const now = teamIndex(from({ ...over, activity: [...over.activity.slice(1), did("a0", "Another name")], people: [at(priya, "s1", "Shelf thing 1")] }), was);
    const kept = new Set(was.rows);
    expect(now.rows.filter((r) => !kept.has(r)).map((r) => r.title)).toEqual(["Another name"]);
  });

  it("looks through a bounded number of entries however many a room holds", () => {
    const many = Array.from({ length: 5000 }, (_, i) => talk(`d${i}`, `Plan ${i}`, { lastAt: i }));
    const index = teamIndex(from({ discussions: many }));
    expect(index.items.size).toBe(400);
    expect(find({ discussions: many }, "plan 4999")).toHaveLength(1);
  });
});
