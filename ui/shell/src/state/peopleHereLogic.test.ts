import { describe, expect, it } from "vitest";
import { must } from "../testSupport";
import { PRESENCE_TTL_MS, type PresenceEvent } from "./inboxLogic";
import { FOLLOW_IDLE_MS, NAME_MAX, PEOPLE_TARGET, SESSIONS_MAX, applyPeople, followFront, followNext, followNote, followSays, idleWait, liveOf, mayName, openSays, parseLive, peopleAt, peopleIn, placeOf, prunePeople, reachedIn, startFollowing, wasLed, type Following, type Mine, type PeopleBook, type Person } from "./peopleHereLogic";

const CANVAS = "dev.mini.canvas", NOW = 1_000_000;
const NAMES: Record<string, string> = { [CANVAS]: "Canvas", "dev.mini.terminal": "Terminal", "dev.mini.off": "Off" };
const appOf = (id: string) => (NAMES[id] ? { name: NAMES[id], enabled: id !== "dev.mini.off" } : undefined);
const active = { account: "acc", org: "org", workspace: "acc/ws" };
const live = (over: object = {}) => ({ v: 1, app: CANVAS, view: "main", key: "plan", title: "Sprint plan", since: NOW - 100, ...over });
const beat = (over: { id?: string; name?: unknown; session?: unknown; live?: unknown; bye?: true; ws?: string; project?: string; account?: string; org?: string; mine?: boolean; target?: string } = {}) => ({
  account: over.account ?? "acc", orgId: over.org ?? "org", mine: over.mine ?? false, scope: { kind: "workspace", workspaceId: over.ws ?? "acc/ws", projectId: over.project ?? null },
  target: { kind: "collab", id: over.target ?? PEOPLE_TARGET },
  data: { session: over.session ?? "s1", ...(over.bye ? { bye: true } : {}), peer: { session: "s1", id: over.id ?? "priya", name: over.name ?? "Priya", role: "member", at: "x", live: over.live } },
}) as unknown as PresenceEvent;
const bookOf = (...evs: PresenceEvent[]): PeopleBook => evs.reduce((b, e) => applyPeople(b, e, NOW), new Map() as PeopleBook);
const here = (b: PeopleBook, at = NOW, ctx: object = active) => peopleIn(b, ctx as never, at, appOf);

describe("what this window says", () => {
  const mine = (over: Partial<Mine> = {}): Mine => ({ app: { id: CANVAS }, personalCopy: false, since: 5, followed: false, ...over });
  const item = { appId: CANVAS, viewId: "main", key: "plan", title: "Sprint plan" };
  it("sends an item only as the app shared it, and nothing else about the pane", () => {
    expect(liveOf(mine({ item: { ...item, params: { path: "/home/me" }, url: "https://x" } as never }))).toEqual({ v: 1, since: 5, app: CANVAS, view: "main", key: "plan", title: "Sprint plan" });
    expect(liveOf(mine())).toEqual({ v: 1, since: 5, app: CANVAS });
  });
  it("sends nothing of who draws the faces", () => {
    expect(Object.keys(liveOf(mine({ item: { appId: CANVAS, viewId: "main", key: "plan", title: "Sprint plan", ownPresence: true } as Mine["item"] })))).toEqual(["v", "since", "app", "view", "key", "title"]);
  });
  it("names no app that is private, personal, or not the team's", () => {
    for (const id of ["core", "dev.mini.vault", "dev.mini.capital", "dev.mini.spending", "dev.mini.keepintouch", "dev.mini.sysmon",
      "dev.mini.people", "dev.mini.invoices", "dev.mini.workouts", "dev.mini.vehicles", "dev.mini.countdowns", "dev.mini.watchread"]) expect(liveOf(mine({ app: { id } }))).toEqual({ v: 1, since: 5 });
    expect(liveOf(mine({ personalCopy: true }))).toEqual({ v: 1, since: 5 });
    expect(liveOf(mine({ app: undefined }))).toEqual({ v: 1, since: 5 });
    expect(mayName({ id: "com.me.diary", scope: { kind: "user" } })).toBe(false);
    expect(mayName({ id: "com.me.diary" })).toBe(false);
    expect(mayName({ id: "com.team.board", scope: { kind: "workspace" } })).toBe(true);
  });
  it("says that following brought it there", () => { expect(liveOf(mine({ followed: true })).via).toBe("follow"); });
});

describe("what a teammate says", () => {
  it("is checked field by field", () => {
    expect(parseLive(live(), NOW)).toEqual({ v: 1, app: CANVAS, view: "main", key: "plan", title: "Sprint plan", since: NOW - 100 });
    for (const bad of [null, "x", [], 1, { app: CANVAS }, live({ v: 2 })]) expect(parseLive(bad, NOW)).toBeNull();
    expect(parseLive(live({ app: "../etc" }), NOW)).toEqual({ v: 1, since: NOW - 100 });
    expect(parseLive(live({ app: "core" }), NOW)).toEqual({ v: 1, since: NOW - 100 });
    expect(parseLive(live({ key: 4 }), NOW)).toEqual({ v: 1, app: CANVAS, since: NOW - 100 });
    expect(parseLive(live({ view: "a b", via: "me" }), NOW)).toEqual({ v: 1, app: CANVAS, key: "plan", title: "Sprint plan", since: NOW - 100 });
  });
  it("cannot claim a time to come", () => {
    expect(parseLive(live({ since: NOW * 9 }), NOW)?.since).toBe(NOW);
    for (const since of [NaN, -1, "9", undefined]) expect(parseLive(live({ since }), NOW)?.since).toBe(0);
  });
});

describe("the book", () => {
  it("ignores our own beats, other rooms and events without a sender", () => {
    expect(bookOf(beat({ mine: true }), beat({ target: "dev.mini.canvas/x" }), beat({ id: "" }), beat({ session: 7 }), beat({ account: "" }), beat({ org: "" })).size).toBe(0);
  });
  it("takes one window away on a goodbye, not the person", () => {
    const b = bookOf(beat({ live: live({ since: NOW - 50 }) }), beat({ session: "s2", live: live({ app: "dev.mini.terminal", key: undefined, since: NOW - 10 }) }));
    expect(here(b).map(placeOf)).toEqual(["In Terminal"]);
    const one = applyPeople(b, beat({ session: "s2", bye: true }), NOW);
    expect(here(one).map(placeOf)).toEqual(["Sprint plan in Canvas"]);
    expect(here(applyPeople(one, beat({ bye: true }), NOW))).toEqual([]);
  });
  it("ignores a late goodbye to the place a window has left", () => {
    const b = bookOf(beat({ ws: "acc/other" }), beat({ live: live() }));
    expect(applyPeople(b, beat({ ws: "acc/other", bye: true }), NOW)).toBe(b);
  });
  it("forgets a window not heard from", () => {
    const b = bookOf(beat());
    expect(prunePeople(b, NOW + PRESENCE_TTL_MS)).toBe(b);
    expect(prunePeople(b, NOW + PRESENCE_TTL_MS + 1).size).toBe(0);
    expect(here(b, NOW + PRESENCE_TTL_MS + 1)).toEqual([]);
  });
  it("counts one heard before this window was open from when it was heard, and never over a newer one", () => {
    const ago = (ms: unknown, over: Parameters<typeof beat>[0] = {}): PresenceEvent => { const e = beat(over); (e.data as { ago?: unknown }).ago = ms; return e; };
    const seen = (b: PeopleBook) => [...b.values()].map((s) => s.seenAt);
    expect(seen(bookOf(ago(12_000)))).toEqual([NOW - 12_000]);
    expect(seen(bookOf(ago(1e12)))).toEqual([NOW - PRESENCE_TTL_MS]);
    for (const odd of [-5, "9", NaN, null]) expect(seen(bookOf(ago(odd)))).toEqual([NOW]);
    const b = bookOf(beat({ live: live() }));
    expect(applyPeople(b, ago(12_000, { ws: "acc/other" }), NOW)).toBe(b);
  });
  it("keeps a few windows for one person, the ones heard last", () => {
    let b: PeopleBook = new Map();
    for (let i = 0; i < SESSIONS_MAX + 5; i++) b = applyPeople(b, beat({ session: `s${i}` }), NOW + i);
    expect(b.size).toBe(SESSIONS_MAX);
    expect([...b.values()].some((s) => s.session === "s0")).toBe(false);
  });
});

describe("who is here", () => {
  it("is this account, organisation and workspace only", () => {
    expect(here(bookOf(beat({ account: "acc2" }), beat({ org: "org2" }), beat({ ws: "acc/other" })))).toEqual([]);
    expect(peopleIn(bookOf(beat()), undefined, NOW, appOf)).toEqual([]);
    expect(peopleIn(bookOf(beat()), { workspace: "personal" } as never, NOW, appOf)).toEqual([]);
  });
  it("offers an item only where it opens: the same workspace and project", () => {
    const inProject = bookOf(beat({ project: "acc/p1", live: live() }));
    expect(here(inProject)[0]).toMatchObject({ app: { name: "Canvas" } });
    expect(here(inProject)[0]?.item).toBeUndefined();
    expect(here(inProject, NOW, { ...active, project: "acc/p1" })[0]?.item).toEqual({ key: "plan", title: "Sprint plan", viewId: "main" });
    expect(here(inProject, NOW, { ...active, project: "acc/p2" })).toEqual([]);
    expect(here(bookOf(beat({ live: live() })), NOW, { ...active, project: "acc/p1" })[0]?.item).toBeUndefined();
  });
  it("says only Online for an app that is not here, is off, or was not said", () => {
    for (const l of [live({ app: "com.their.own" }), live({ app: "dev.mini.off" }), undefined, { v: 1, since: 3 }]) {
      expect(here(bookOf(beat({ live: l })))).toEqual([{ id: "priya", name: "Priya", seenAt: NOW, led: false }]);
    }
    expect(placeOf({})).toBe("Online");
  });
  it("reaches only those in exactly this place, and only while they are heard from", () => {
    const b = bookOf(beat({}), beat({ id: "bo", project: "acc/p1" }), beat({ id: "cy", ws: "acc/ws2" }), beat({ id: "di", org: "org2" }));
    const reached = (ctx: object | undefined, at = NOW) => [...reachedIn(b, ctx as never, at)];
    expect(reached(active)).toEqual(["priya"]);
    expect(reached({ ...active, project: "acc/p1" })).toEqual(["bo"]);
    expect(reached(active, NOW + PRESENCE_TTL_MS + 1)).toEqual([]);
    for (const none of [undefined, { workspace: "personal" }]) expect(reached(none)).toEqual([]);
  });
  it("adds teammates heard from elsewhere once, by name", () => {
    const got = peopleIn(bookOf(beat({ live: live() })), active as never, NOW, appOf, [{ id: "priya", name: "Priya", seenAt: 1 }, { id: "bo", name: "Bo", seenAt: 1 }]);
    expect(got.map((p) => [p.name, placeOf(p)])).toEqual([["Bo", "Online"], ["Priya", "Sprint plan in Canvas"]]);
  });
  it("gives a person without a name a plain one, and cuts one without end", () => {
    expect(here(bookOf(beat({ name: "  " })))[0]?.name).toBe("A teammate");
    expect(here(bookOf(beat({ name: "x".repeat(5000) })))[0]?.name).toHaveLength(NAME_MAX);
  });
});

describe("a name that hides or reorders text", () => {
  it("is shown as plain words, from a heartbeat and from another room", () => {
    const evil = "\u202eevil\u2066 \u200bPriya\u061c\u3164\n";
    expect(here(bookOf(beat({ name: evil })))[0]?.name).toBe("evil Priya");
    expect(peopleIn(new Map(), active as never, NOW, appOf, [{ id: "bo", name: evil, seenAt: 1 }])[0]?.name).toBe("evil Priya");
    expect(here(bookOf(beat({ name: "\u3164\u2800" })))[0]?.name).toBe("A teammate");
    expect(here(bookOf(beat({ name: "O'Néill-பிரியா 🚀" })))[0]?.name).toBe("O'Néill-பிரியா 🚀");
  });
});

describe("who is at an item", () => {
  const plan = { appId: CANVAS, key: "plan" };
  const all = () => here(bookOf(beat({ live: live() }), beat({ id: "leo", name: "Leo", live: live() }), beat({ id: "bo", name: "Bo", live: live({ key: "budget" }) }), beat({ id: "cy", name: "Cy", live: { v: 1, since: 1 } })));
  it("is whoever has that key open in that app, and nobody whose heartbeat does not say", () => {
    expect(peopleAt(all(), plan).map((p) => p.name)).toEqual(["Leo", "Priya"]);
    expect(peopleAt(all(), { ...plan, appId: "dev.mini.terminal" })).toEqual([]);
  });
  it("is the last answer again while the same people are there", () => {
    const first = peopleAt(all(), plan);
    expect(peopleAt(all(), plan, first)).toBe(first);
    expect(peopleAt(all().slice(0, 2), plan, first)).not.toBe(first);
  });
  it("reads as a sentence, with three names at most", () => {
    const say = (...names: string[]) => openSays(names.map((name) => ({ name })));
    expect([say("Priya"), say("Priya", "Leo"), say("Priya", "Leo", "Ana"), say("Priya", "Leo", "Ana", "Bo"), say("Priya", "Leo", "Ana", "Bo", "Cy")]).toEqual([
      "Priya has this open", "Priya and Leo have this open", "Priya, Leo and Ana have this open", "Priya, Leo, Ana and 1 other have this open", "Priya, Leo, Ana and 2 others have this open",
    ]);
  });
});

describe("following", () => {
  const at = (key: string | null, over: Partial<Person> = {}): Person => ({ id: "priya", name: "Priya", seenAt: NOW, led: false, app: { id: CANVAS, name: "Canvas" }, ...(key ? { item: { key, title: `The ${key}` } } : {}), ...over });
  const f = (over: Partial<Following> = {}): Following => ({ ...startFollowing(at("a"), { pane: "p1", appId: CANVAS, key: null }), ...over });
  it("opens a new item once, and never where they were led themselves", () => {
    expect(followNext(f(), at("a"), null)).toBe("open");
    expect(followNext(f({ seen: JSON.stringify([CANVAS, "a"]) }), at("a"), null)).toBe("stay");
    expect(followNext(f(), at("a", { led: true }), null)).toBe("stay");
    expect(followNext(f(), at(null), null)).toBe("stay");
    expect(followNext(f(), at("a"), { pane: "p1", appId: CANVAS, key: "a" })).toBe("here");
  });
  it("ends when the person goes to another pane or item by hand, not while its own item is still opening", () => {
    const opened = f({ pane: "p2", key: "a", jumped: true });
    expect(followFront(opened, { pane: "p2", appId: CANVAS, key: null })).toBe(opened);
    expect(followFront(opened, { pane: "p2", appId: CANVAS, key: "old" })).toBe(opened);
    const landed = must(followFront(opened, { pane: "p2", appId: CANVAS, key: "a" }));
    expect(landed.landed).toBe(true);
    expect(followFront(landed, { pane: "p2", appId: CANVAS, key: "b" })).toBeNull();
    expect(followFront(landed, { pane: "p1", appId: CANVAS, key: null })).toBeNull();
    expect(followFront(landed, null)).toBeNull();
  });
  it("marks a place as followed only after a jump and only there", () => {
    expect(wasLed(f(), { pane: "p1", appId: CANVAS, key: "a" })).toBe(false);
    expect(wasLed(f({ key: "a", jumped: true }), { pane: "p1", appId: CANVAS, key: "a" })).toBe(true);
    expect(wasLed(f({ key: "a", jumped: true }), { pane: "p9", appId: CANVAS, key: "a" })).toBe(false);
    expect(wasLed(null, null)).toBe(false);
  });
  it("waits out typing", () => {
    expect(idleWait(NOW - FOLLOW_IDLE_MS, NOW)).toBe(0);
    expect(idleWait(NOW - 1000, NOW)).toBe(FOLLOW_IDLE_MS - 1000);
  });
  it("says where they are in plain words", () => {
    expect([at("a"), at(null), at(null, { app: undefined }), at("a", { led: true })].map(followNote)).toEqual(["", "In Canvas", "Nothing shared open", "Following someone else"]);
    expect([at("a"), at(null), at(null, { app: undefined }), at("a", { led: true })].map(followSays)).toEqual(["Priya is in The a in Canvas.", "Priya is in Canvas.", "Priya has nothing shared open.", "Priya is following someone else."]);
  });
});
