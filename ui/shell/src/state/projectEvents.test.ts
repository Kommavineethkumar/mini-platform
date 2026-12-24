// @vitest-environment happy-dom
// Events in a project (labs.projectEvents; docs/design/projects.md, "Events"), the pure part: what Schedule's answer says, in a row's few words
// and in the order of the shelf, and that the Agent is told of none of them.
import { describe, expect, it } from "vitest";
import { hitsFromEvents } from "./crossSources";
import { ASKED_MAX, byWhen, comingDays, eventsOf, type Known, readComing, readWhen, whenShort } from "./projectEvents";
import { briefingOf, namesFor } from "./projectNames";
import { eventWords, itemsOfHits } from "./projectSearch";
import { addRows, briefOf, emptyProjects, followNames, parseProjects, type Project, type ProjectItem, SCHEDULE_APP, serializeProjects, withoutEvents } from "./projects";

// Thursday 24 December 2026, 9:05.
const at = (month: number, day: number, h = 0, m = 0, year = 2026) => new Date(year, month - 1, day, h, m).getTime();
const NOW = at(12, 24, 9, 5), HOUR = 3_600_000;
const event = (id: string, x: Partial<ProjectItem> = {}): ProjectItem => ({ appId: SCHEDULE_APP, id, kind: "item", title: `Event ${id}`, addedAt: 1, ...x });
const page: ProjectItem = { appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Tram", url: "https://a.test/", addedAt: 1 };
const project = (items: ProjectItem[]): Project => ({ id: "pj_aaaaaaaa", name: "Trip", color: "blue", apps: [], items, openedAt: 0, createdAt: 0 });

describe("what Schedule says of an event", () => {
  it("is its times and its name, or that it is gone", () => {
    expect(readWhen({ found: true, start: 1, end: 2, title: " Launch\n review ", notes: "secret" })).toEqual({ start: 1, end: 2, title: "Launch review" });
    expect(readWhen({ found: true, start: 1, end: 2 })).toEqual({ start: 1, end: 2 });
    expect(readWhen({ found: false })).toBe("gone");
  });
  it("is nothing when it did not look at everything, or does not read", () => {
    for (const bad of [{ found: false, incomplete: true }, null, "x", {}, { found: true }, { found: true, start: 5, end: 2 }, { found: true, start: "1", end: 2 }, { found: "no" }]) expect(readWhen(bad)).toBeNull();
  });
});

describe("a row's words", () => {
  const say = (start: number, end = start + HOUR) => whenShort({ start, end }, NOW);
  it("say the nearest thing that is enough", () => {
    expect(say(at(12, 24, 9))).toBe("Now");
    expect(say(at(12, 24, 14))).toMatch(/^2\sPM$/);
    expect(say(at(12, 24, 14, 30))).toMatch(/^2:30\sPM$/);
    expect(say(at(12, 25, 14))).toMatch(/^Tomorrow 2\sPM$/);
    expect(say(at(12, 28, 14))).toMatch(/^Mon 2\sPM$/);
    expect(say(at(12, 31, 14))).toBe("Dec 31");
    expect(say(at(12, 22, 14))).toBe("Was Dec 22");
    expect(say(at(12, 22, 14, 0, 2025))).toBe("Was Dec 22, 2025");
  });
  it("leave the hour out of a whole day", () => {
    expect(say(at(12, 26), at(12, 27))).toBe("Sat");
    expect(say(at(12, 25), at(12, 26))).toBe("Tomorrow");
    expect(say(at(12, 24), at(12, 25))).toBe("Now");
  });
});

it("stands soonest first, then what has no answer, then the past, the latest of it first, then what is gone", () => {
  const known: Record<string, Known> = {
    old: { start: at(12, 1), end: at(12, 1, 1) }, late: { start: at(12, 30, 9), end: at(12, 30, 10) }, gone: "gone", quiet: null,
    now: { start: at(12, 24, 9), end: at(12, 24, 10) }, last: { start: at(12, 20), end: at(12, 20, 1) },
  };
  expect(byWhen(["old", "late", "gone", "quiet", "now", "last"], (k) => known[k] ?? null, NOW)).toEqual(["now", "late", "quiet", "last", "old", "gone"]);
});

it("asks about at most 40 events, the ones put in last, and about nothing else", () => {
  const many = eventsOf(project([page, ...Array.from({ length: 50 }, (_, n) => event(`e${n}`, { addedAt: n }))]));
  expect(many).toHaveLength(ASKED_MAX);
  expect(many[0]?.id).toBe("e49");
  expect(many.every((i) => i.appId === SCHEDULE_APP)).toBe(true);
});

describe("in a project", () => {
  it("keeps which schedule an event is on, through storage, and for no other app", () => {
    const s = { ...emptyProjects(), projects: [project([])] };
    const r = addRows(s, "pj_aaaaaaaa", [{ appId: SCHEDULE_APP, id: "e1", kind: "item", title: "Kickoff", place: "web" }, { appId: "dev.mini.notes", id: "n1", kind: "item", title: "Note", place: "web" }], 5);
    const back = parseProjects(serializeProjects(r.state)).state.projects[0]?.items;
    expect(back?.[0]).toEqual({ appId: SCHEDULE_APP, id: "e1", kind: "item", title: "Kickoff", place: "web", addedAt: 5 });
    expect(back?.[1]).not.toHaveProperty("place");
  });
  it("follows a new name in every project that has it, and changes nothing else", () => {
    const s = { ...emptyProjects(), projects: [project([event("a"), page]), { ...project([event("a"), event("b")]), id: "pj_bbbbbbbb" }] };
    const next = followNames(s, new Map([[`${SCHEDULE_APP}\u001fa`, "Launch day"]]));
    expect(next.projects.map((p) => p.items.map((i) => i.title))).toEqual([["Launch day", "Tram"], ["Launch day", "Event b"]]);
    expect(followNames(next, new Map([[`${SCHEDULE_APP}\u001fa`, "Launch day"]]))).toBe(next);
  });
});

it("an event found by the search goes in as Schedule itself would name it, and says when it is", () => {
  const rows = [{ id: "e1", title: "Launch review", start: "2026-12-25T14:00", end: "2026-12-25T15:00", day: "2026-12-25" }, { id: "e2", title: "Launch thoughts", start: "2026-12-26T14:00", end: "2026-12-26T15:00", private: true }];
  const hits = hitsFromEvents(rows, "launch", SCHEDULE_APP, NOW);
  const ids = (where: object) => itemsOfHits(hits, { items: [] }, 5, where).map((i) => [i.id, i.place]);
  expect(ids({ account: "a1", workspace: "a1/w2" })).toEqual([["e1", undefined], ["me:e2", undefined]]);
  expect(ids({ account: "a1", workspace: "a1/w2", project: "web" })).toEqual([["e1", "web"], ["me:e2", undefined]]);
  // All of a personal schedule is the person's own, so nothing there is marked.
  expect(ids({ workspace: "local:w1" })).toEqual([["e1", undefined], ["e2", undefined]]);
  const found = itemsOfHits(hits, { items: [] }, 5, { account: "a1" });
  expect(found[0]).toEqual({ appId: SCHEDULE_APP, id: "e1", kind: "item", title: "Launch review", addedAt: 5 });
  expect(found.map((i) => eventWords(i, hits))).toEqual([expect.stringMatching(/^Tomorrow at /), expect.stringMatching(/^Saturday at /)]);
  expect(eventWords(page, hits)).toBe("");
});

describe("what comes up on a team project's own schedule", () => {
  const ev = (id: string, day: number, x: object = {}) => ({ id, title: `Event ${id}`, day: `2026-12-${day}`, start: `2026-12-${day}T14:00`, end: `2026-12-${day}T15:00`, ...x });
  it("is asked for the next 14 days", () => { expect(comingDays(NOW)).toEqual({ from: "2026-12-24", to: "2027-01-06" }); });
  it("is titles and times, soonest first, a series once, without what is over or only the person's", () => {
    const events = [ev("b", 28, { notes: "secret", people: ["Asha"], link: "https://x.test" }), ev("a", 25), ev("a", 26), ev("me", 25, { private: true }), ev("over", 23), ev("busy", 27, { busy: true }), ev("bad", 27, { start: "soon" }), null];
    expect(readComing({ events }, NOW)).toEqual([
      { id: "a", day: "2026-12-25", title: "Event a", start: at(12, 25, 14), end: at(12, 25, 15) }, { id: "b", day: "2026-12-28", title: "Event b", start: at(12, 28, 14), end: at(12, 28, 15) },
    ]);
  });
  it("is nothing when Schedule could not read it", () => {
    for (const bad of [null, {}, { events: "x" }, { events: [ev("a", 25)], problem: "no" }]) expect(readComing(bad, NOW)).toEqual([]);
  });
});

it("the Agent is told of no event: not its name, not that there is one", () => {
  const p = project([page, event("a", { title: "Interview with Asha" }), event("me:b", { title: "Doctor" })]), name = (id: string) => id;
  const all = [namesFor([p], p.id, undefined, name), namesFor([p], p.id, "Trip", name), briefingOf(p, name), briefOf(p, name)];
  expect(JSON.stringify(all)).not.toMatch(/Interview|Doctor|schedule/i);
  expect(all[0]).toMatchObject({ projects: [{ name: "Trip", things: 1 }] });
  expect(all[1]).toMatchObject({ things: [{ name: "Tram" }] });
  expect(all[2]).not.toHaveProperty("more");
  const alone = project([event("a")]);
  expect(namesFor([alone], undefined, undefined, name)).toMatchObject({ projects: [{ things: 0 }] });
  expect(briefOf(alone, name)).toContain("Nothing is in it yet.");
  expect(withoutEvents(alone).items).toEqual([]);
  const none = project([page]);
  expect(withoutEvents(none)).toBe(none);
});
