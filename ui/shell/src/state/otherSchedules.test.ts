// Your events from other workspaces, the pure part: which places are "other", and what of an answer may cross.
import { describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { PLACES_MAX, dayParts, momentOf, otherPlaces, placeKey, shapeAnswer, toldPlace, type OtherPlace } from "./otherSchedules";

const org = (id: string, name: string, workspaces: object[], color?: string) => ({ id, name, role: "member", workspaces, ...(color ? { color } : {}) });
const ws = (id: string, name: string, projects: string[] = []) => ({ id: `acc/${id}`, name, role: "member", projects: projects.map((p) => ({ id: p, name: p, role: "member" })) });
const tree = (orgs: object[], local = [{ id: "local:me", name: "Personal" }]) => ({ local, active: { workspace: "local:me" },
  accounts: [{ id: "acc", portalUrl: "https://p.example", user: { id: "u1", name: "Asha", email: "a@x.test" }, orgs }] }) as unknown as ContextsTree;
const TREE = tree([org("o1", "Acme", [ws("w1", "Atlas", ["Website", "Launch"]), ws("w2", "Studio")], "#2C9F6B"), org("o2", "Club", [ws("w3", "Rowing")])]);
const atlas = { account: "acc", org: "o1", workspace: "acc/w1" };
const names = (own: object, t = TREE) => otherPlaces(t, own as never).map((p) => p.name);

describe("the other places", () => {
  it("are every workspace and project but this one, with this workspace's own first", () => {
    expect(names({ workspace: "local:me" })).toEqual(["Atlas", "Website · Atlas", "Launch · Atlas", "Studio", "Rowing"]);
    expect(names(atlas)).toEqual(["Website · Atlas", "Launch · Atlas", "Studio", "Personal", "Rowing"]);
    expect(names({ ...atlas, project: "Launch" })).toEqual(["Atlas", "Website · Atlas", "Studio", "Personal", "Rowing"]);
  });
  it("are none for a workspace that is not the person's", () => {
    expect(names({ workspace: "local:someone" })).toEqual([]);
    expect(names({ ...atlas, workspace: "acc/gone" })).toEqual([]);
    expect(otherPlaces(null, atlas)).toEqual([]);
    expect(otherPlaces(TREE, undefined)).toEqual([]);
  });
  it("have a colour as hex, the organisation's when it chose one, and a key that says nothing of the address", () => {
    const [website, , , personal, rowing] = otherPlaces(TREE, atlas);
    expect(website).toMatchObject({ color: "#2c9f6b", kind: "team" });
    expect(personal).toMatchObject({ kind: "personal", color: expect.stringMatching(/^#[0-9a-f]{6}$/) });
    expect(rowing?.color).toMatch(/^#[0-9a-f]{6}$/);
    const keys = otherPlaces(TREE, atlas).map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^p[0-9a-f]{16}$/);
    expect(placeKey(atlas)).toBe(placeKey({ ...atlas }));
  });
  it("count a workspace's Only me events once: not for its projects, and not beside the workspace itself", () => {
    const mine = (own: object) => otherPlaces(TREE, own as never).filter((p) => p.onlyMe).map((p) => p.name);
    expect(mine({ workspace: "local:me" })).toEqual(["Atlas", "Studio", "Rowing"]);
    expect(mine(atlas)).toEqual(["Studio", "Personal", "Rowing"]);
    expect(mine({ ...atlas, project: "Launch" })).toEqual(["Studio", "Personal", "Rowing"]);
  });
  it("stop at the cap, and two of the same name say their organisation", () => {
    expect(otherPlaces(tree([org("o1", "Acme", Array.from({ length: 40 }, (_, i) => ws(`w${i}`, `Team ${i}`)))]), { workspace: "local:me" })).toHaveLength(PLACES_MAX);
    expect(names({ workspace: "local:me" }, tree([org("o1", "Acme", [ws("a", "General")]), org("o2", "Club", [ws("b", "General")])]))).toEqual(["General (Acme)", "General (Club)"]);
  });
});

const team = { kind: "team", onlyMe: true } as const, personal = { kind: "personal", onlyMe: true } as const;
const e = (o: object) => ({ id: "e1", title: "Review", start: "2026-12-24T15:00", end: "2026-12-24T16:00", day: "2026-12-24", ...o });

describe("what crosses", () => {
  it("is a title and times, and no notes, people, links or answers", () => {
    const got = shapeAnswer({ events: [e({ yours: true, notes: "Salary talk", people: ["Ben"], host: "Ben", link: "https://call.example/x", answers: { cannot: ["Ben"] }, kind: "review" })] }, team);
    expect(got?.events).toEqual([{ id: "e1", title: "Review", start: new Date(2026, 11, 24, 15).getTime(), end: new Date(2026, 11, 24, 16).getTime(), day: "2026-12-24" }]);
    expect(JSON.stringify(got)).not.toMatch(/Salary|Ben|example/);
  });
  it("is only what is the person's", () => {
    const got = shapeAnswer({ events: [e({ yours: false }), e({ id: "b", busy: true }), e({ id: "c" }), e({ id: "d", yours: true, private: true }), e({ id: "f", yours: true })], othersBusy: [{ person: "Ben" }] }, team);
    expect(got?.events.map((x) => [x.id, x.onlyMe])).toEqual([["d", true], ["f", undefined]]);
    expect(got?.unknown).toBe(true);
    // In a personal workspace everything is theirs, and Only me says nothing there.
    expect(shapeAnswer({ events: [e({ private: true, yours: true })] }, personal)?.events).toEqual([expect.not.objectContaining({ onlyMe: true })]);
    // The same Only me events are read through another place already.
    expect(shapeAnswer({ events: [e({ private: true, yours: true }), e({ id: "f", yours: true })] }, { kind: "team", onlyMe: false })?.events.map((x) => x.id)).toEqual(["f"]);
  });
  it("is one line of at most 120, and nothing that has no real time", () => {
    const got = shapeAnswer({ events: [e({ yours: true, title: `A\n\tb  ${"x".repeat(200)}` }), e({ yours: true, title: " " }), e({ yours: true, start: "2026-12-24T17:00" }), e({ yours: true, end: "soon" }), e({ yours: true, day: "24" }), e({ yours: true, id: "" }), null, 4] }, team);
    expect(got?.events.map((x) => x.title)).toEqual([expect.stringMatching(/^A b x{116}$/), "An event"]);
  });
  it("is nothing from an answer that is none", () => {
    for (const bad of [null, undefined, "x", {}, { events: {} }, { events: [], problem: "Mini is locked." }]) expect(shapeAnswer(bad, team)).toBeNull();
  });
  it("says how a place stands, and has an event that runs over two parts once", () => {
    const p = { key: "p1", name: "Atlas", color: "#123456", kind: "team", context: atlas, onlyMe: true } as OtherPlace;
    const one = shapeAnswer({ events: [e({ yours: true })] }, team), unsure = shapeAnswer({ events: [e({ id: "z" })] }, team);
    expect(toldPlace(p, [one, one])).toEqual({ key: "p1", name: "Atlas", color: "#123456", kind: "team", state: "ok", events: one?.events });
    expect(toldPlace(p, [one, unsure])).toMatchObject({ state: "unopened", events: [{ id: "e1" }] });
    expect(toldPlace(p, [one, null])).toMatchObject({ state: "unavailable", events: [] });
  });
});

it("splits a month's grid into calls of at most 31 days", () => {
  expect(dayParts("2026-11-30", "2027-01-10")).toEqual([{ from: "2026-11-30", to: "2026-12-30" }, { from: "2026-12-31", to: "2027-01-10" }]);
  expect(dayParts("2026-12-21", "2026-12-27")).toEqual([{ from: "2026-12-21", to: "2026-12-27" }]);
  expect(dayParts("2026-12-27", "2026-12-21")).toEqual([]);
  expect(momentOf("2026-12-24T25:00")).toBeNull();
});
