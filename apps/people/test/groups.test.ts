// Saved groups: who a rule takes in, what is kept of a group, and the worker that keeps them.
import { describe, expect, it } from "vitest";
import { cleanGroup, inGroup, nameFor, readGroup, rulesSaid } from "../src/core/groups";
import { LIMITS, type Rule } from "../src/types";
import worker from "../src/worker";
import { contact, fakeHost, thrown } from "./fake-ctx";

const DAY = "2026-12-24";
const people = [
  contact("asha", "Asha Rao", { tags: ["Choir"], company: "Northlight", addresses: [{ value: "12 Mill Lane, York, YO1 7AA", label: "home" }], phones: [{ value: "+44 20 7946 0000" }], starred: true }),
  contact("ben", "Ben Okafor", { tags: ["choir", "work"], company: "Northlight Ltd.", addresses: [{ value: "4 Jerome Avenue, New York" }], emails: [{ value: "ben@example.com" }], birthday: { month: 12, day: 3 } }),
  contact("mei", "Mei Chen", { addresses: [{ value: "東京都渋谷区神南1-2" }], emails: [{ value: " " }], birthday: { month: 6, day: 24, year: 1990 } }),
];
const ids = (rules: Rule[], any?: true, today = DAY) => inGroup(people, { rules, ...(any ? { any } : {}) }, today).map((c) => c.id);

describe("who is in a group", () => {
  it("reads each rule from the card, without case or the kind of company", () => {
    expect(ids([{ kind: "tag", value: "CHOIR" }])).toEqual(["asha", "ben"]);
    expect(ids([{ kind: "company", value: "northlight" }])).toEqual(["asha", "ben"]);
    expect(ids([{ kind: "starred" }])).toEqual(["asha"]);
    expect(ids([{ kind: "nophone" }])).toEqual(["ben", "mei"]);
    expect(ids([{ kind: "noemail" }])).toEqual(["asha", "mei"]);
  });

  it("looks for a place by whole words, and inside a script without spaces", () => {
    expect(ids([{ kind: "place", value: "york" }])).toEqual(["asha", "ben"]);
    expect(ids([{ kind: "place", value: "New  York" }])).toEqual(["ben"]);
    expect(ids([{ kind: "place", value: "Rome" }])).toEqual([]);
    expect(ids([{ kind: "place", value: "渋谷" }])).toEqual(["mei"]);
    expect(ids([{ kind: "place", value: ", " }])).toEqual([]);
  });

  it("follows the month it is, all rules or any of them, and is nobody without a rule", () => {
    expect(ids([{ kind: "birthday" }])).toEqual(["ben"]);
    expect(ids([{ kind: "birthday" }], undefined, "2027-06-01")).toEqual(["mei"]);
    expect(ids([{ kind: "tag", value: "choir" }, { kind: "starred" }])).toEqual(["asha"]);
    expect(ids([{ kind: "starred" }, { kind: "birthday" }], true)).toEqual(["asha", "ben"]);
    expect([ids([]), ids([], true)]).toEqual([[], []]);
  });
});

describe("what is kept", () => {
  it("is tidy, named after its rules when it has no name, and said in words", () => {
    const g = cleanGroup({ name: " ", any: true, rules: [{ kind: "starred", more: 1 }, { kind: "place", value: " York " }, { kind: "tag", value: "#choir" }, { kind: "tag", value: "Choir" }, { kind: "company", value: "" }] });
    expect(g).toEqual({ name: "Choir, York, Starred", any: true, rules: [{ kind: "tag", value: "Choir" }, { kind: "place", value: "York" }, { kind: "starred" }] });
    expect(rulesSaid(g)).toBe("Tagged Choir, address in York or starred");
    expect(cleanGroup({ name: "Stars", any: true, rules: [{ kind: "starred" }] })).toEqual({ name: "Stars", rules: [{ kind: "starred" }] });
    expect(nameFor([{ kind: "place", value: "x".repeat(200) }])).toHaveLength(LIMITS.groupName);
  });

  it("refuses a group without a rule, and one it cannot read", () => {
    for (const v of [null, "x", {}, { rules: [] }, { rules: [{ kind: "tag", value: "#" }] }, { rules: [{ kind: "shoes" }] }, { rules: [{ kind: "tag", value: 3 }] }, { name: "x".repeat(61), rules: [{ kind: "starred" }] }]) expect(() => cleanGroup(v)).toThrow();
  });

  it("leaves out a stored one with a rule it does not know, which would take in too many", () => {
    const g = { id: "g_1", name: "A", rules: [{ kind: "starred" }], createdAt: 1, updatedAt: 1 };
    expect(readGroup(g, "g_1")).toEqual(g);
    expect(readGroup({ ...g, rules: [...g.rules, { kind: "later" }] }, "g_1")).toBeNull();
    for (const v of [null, 3, [], { ...g, id: "g_2" }, { ...g, updatedAt: "1" }]) expect(readGroup(v, "g_1")).toBeNull();
  });
});

describe("the worker", () => {
  const draft = { name: "Choir", rules: [{ kind: "tag" as const, value: "choir" }] };

  it("keeps a group, changes it, deletes it and takes it back, and never keeps who is in it", async () => {
    const h = fakeHost(worker);
    const { group } = await h.run("people.groups.save.v1", { group: draft });
    expect(group.id).toMatch(/^g_[a-z0-9]{16}$/);
    expect([...h.store]).toEqual([[`group/${group.id}`, group]]);
    const { group: next } = await h.run("people.groups.save.v1", { group: { ...group, name: "Singers" } });
    expect(next).toMatchObject({ id: group.id, name: "Singers", createdAt: group.createdAt });
    expect(await h.run("people.groups.v1")).toEqual({ groups: [next] });
    await h.run("people.groups.remove.v1", { id: group.id });
    expect(await h.run("people.groups.v1")).toEqual({ groups: [] });
    expect((await h.run("people.groups.save.v1", { group: next })).group).toMatchObject({ id: group.id, createdAt: group.createdAt });
  });

  it("goes on past values it cannot read, and refuses what is no group, one too many, and an agent", async () => {
    const h = fakeHost(worker);
    const { group } = await h.run("people.groups.save.v1", { group: draft });
    h.store.set("group/g_bad", "?"); h.store.set("group/g_0000000000000001", { id: "g_0000000000000001", rules: 7 });
    expect(await h.run("people.groups.v1")).toEqual({ groups: [group] });
    expect((await thrown(h.run("people.groups.save.v1", { group: { name: "", rules: [] } }))).code).toBe("invalid_input");
    expect((await thrown(h.run("people.groups.save.v1", { group: { ...draft, id: "p/c_1" } }))).code).toBe("invalid_input");
    expect((await thrown(h.run("people.groups.remove.v1", { id: "me" }))).code).toBe("invalid_input");
    for (let i = h.store.size; i < LIMITS.groups; i++) h.store.set(`group/g_x${i}`, {});
    expect(await thrown(h.run("people.groups.save.v1", { group: draft }))).toMatchObject({ code: "conflict", detail: { reason: "too_many" } });
    expect((await h.run("people.groups.save.v1", { group })).group.id).toBe(group.id);
    expect((await thrown(h.run("people.groups.v1", undefined, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r" }, task: "r" } as never))).code).toBe("forbidden");
  });
});
