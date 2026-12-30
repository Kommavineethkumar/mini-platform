// `linked.items` (developer/linked-items.md): who a provider answers, what it answers, and how its answer is read.
import { describe, expect, it } from "vitest";
import { PLATFORM_APP_ID } from "@mini/types/capabilityGuide";
import { LINKED_GONE, LINKS_APP, parseLinkedRows } from "@mini/types/linkedItem";
import { SHARED_KEY_MAX } from "@mini/types/sharedItem";
import { findLinkedProviders, linkedItems, meansKey, mineId, mineKey, parseLinkedAnswer, parseLinkedAsk, whoAsksLinked } from "../src/linked";
import { readyMini, tick } from "./harness";

const items = [{ key: mineKey("a"), title: "Café rent", kind: "Bill", detail: "Next payment today" }, { key: "t1", title: "Rent plan", kind: "Note" }];
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return (e as { code?: string }).code; } };

describe("a provider", () => {
  it("answers the person and assistants, and no other app", () => {
    expect(LINKS_APP).toBe(PLATFORM_APP_ID);
    expect(whoAsksLinked({ kind: "user" }, undefined)).toBe("person");
    expect(whoAsksLinked({ kind: "app", appId: LINKS_APP }, undefined)).toBe("person");
    expect(whoAsksLinked({ kind: "agent", appId: "dev.mini.agent" }, "run_1")).toBe("assistant");
    expect(whoAsksLinked({ kind: "external" }, undefined)).toBe("assistant");
    expect(whoAsksLinked({ kind: "user" }, "run_1")).toBe("assistant");
    for (const a of [{ kind: "app", appId: "dev.acme.spy" }, { kind: "app", appId: "dev.mini.recipes" }, { kind: "system" }, undefined]) expect(code(() => whoAsksLinked(a, undefined))).toBe("forbidden");
    expect(code(() => whoAsksLinked({ kind: "app", appId: LINKS_APP }, "run_1"))).toBe("forbidden");
  });
  it("names the keys it has and is silent about the others", () => {
    expect(linkedItems({ keys: ["mine:a", "mine:gone", "t1", 4] }, items).items.map((i) => i.title)).toEqual(["Café rent", "Rent plan"]);
    expect(linkedItems({ keys: [] }, items)).toEqual({ items: [] });
  });
  it("finds by every word, whatever the accents and capitals, up to the limit", () => {
    expect(linkedItems({ query: "RENT cafe" }, items).items.map((i) => i.key)).toEqual(["mine:a"]);
    expect(linkedItems({ query: "rent", limit: 1 }, items).items).toHaveLength(1);
    for (const bad of [{}, { query: " " }, { keys: ["a"], query: "b" }, { keys: Array(101).fill("a") }, null]) expect(code(() => parseLinkedAsk(bad)), JSON.stringify(bad)).toBe("invalid_input");
  });
  it("keeps the person's own ids apart from the team's keys", () => {
    expect(mineId(mineKey("x"))).toBe("x");
    for (const other of ["x", "mine:", "task:1"]) expect(mineId(other)).toBeNull();
  });
});

describe("reading what an app or Platform tools says", () => {
  it("drops what is not an item and cuts what is too long", () => {
    expect(parseLinkedAnswer({ items: [{ key: "a", title: " A\nb ", kind: "Note", secret: 1 }, { key: "a", title: "again", kind: "Note" }, { key: "k".repeat(SHARED_KEY_MAX + 1), title: "x", kind: "Note" }, { key: "c", title: "no kind" }, 5] })).toEqual([{ key: "a", title: "A b", kind: "Note" }]);
    expect(parseLinkedAnswer({ items: [{ key: "a", title: "t".repeat(500), kind: "Note" }] })?.[0]?.title.length).toBeLessThanOrEqual(120);
    for (const bad of [null, [], {}, { items: 1 }]) expect(parseLinkedAnswer(bad)).toBeNull();
  });
  it("takes only a read that a worker answers as a provider", () => {
    const a = (over: object) => ({ appId: "dev.x.y", appName: "Y", id: "y.linked.items.v1", sideEffect: "none", handler: "worker", ...over });
    expect(findLinkedProviders({ actions: [a({}), a({ appId: "dev.x.z", appName: "A" , id: "z.linked.items.v1" }), a({ appId: "b", sideEffect: "local" }), a({ appId: "c", handler: "ui" }), a({ appId: "d", id: "y.linked.items.v2" }), null] }).map((p) => p.appName)).toEqual(["A", "Y"]);
    expect(findLinkedProviders("x")).toEqual([]);
  });
  it("says of a row that can't be shown its app and why, whatever else came with it", () => {
    expect(parseLinkedRows([{ id: "l1", app: "dev.mini.bills", appName: "Bills", there: false, title: "Rent", key: "mine:a" }, { app: "dev.mini.notes", there: true }, { there: true }]))
      .toEqual([{ id: "l1", app: "dev.mini.bills", appName: "Bills", there: false, why: LINKED_GONE }, { app: "dev.mini.notes", appName: "Notes", there: false, why: LINKED_GONE }]);
  });
});

describe("mini.shared.linkable over the bridge", () => {
  it("says what the view shows once per change, and nothing to the team", async () => {
    const { mini, shell } = await readyMini();
    mini.shared.linkable({ key: mineKey("a"), title: "Rent" });
    mini.shared.linkable({ key: mineKey("a"), title: "Rent" });
    mini.shared.linkable(null);
    await tick(5);
    expect(shell.fromApp.filter((m: { type?: string }) => m.type === "shared.linkable").map((m: { item?: unknown }) => m.item)).toEqual([{ key: "mine:a", title: "Rent" }, null]);
    expect(shell.fromApp.some((m: { type?: string }) => m.type === "shared.show")).toBe(false);
  });
});

describe("an item that had another key", () => {
  const items = [{ key: "t1", title: "Bins", kind: "Chore", was: ["mine:c1"] }, { key: "mine:c2", title: "Plants", kind: "Chore" }];
  it("answers under the key that was asked, and says which it has now", () => {
    expect(linkedItems({ keys: ["mine:c1", "mine:c2"] }, items).items).toEqual([{ key: "mine:c2", title: "Plants", kind: "Chore" }, { key: "mine:c1", title: "Bins", kind: "Chore", was: ["mine:c1"], now: "t1" }]);
    expect(linkedItems({ keys: ["t1"] }, items).items).toEqual([{ key: "t1", title: "Bins", kind: "Chore", was: ["mine:c1"] }]);
  });
  it("gives way to the item that has the key now", () => {
    expect(linkedItems({ keys: ["mine:c1"] }, [...items, { key: "mine:c1", title: "Bins again", kind: "Chore" }]).items.map((x) => x.title)).toEqual(["Bins again"]);
  });
});

describe("a team's item by the id that its app's actions give", () => {
  const items = [{ key: "task:9", title: "Paint", kind: "Task" }, { key: "mine:9", title: "Mine", kind: "Task" }, { key: "9", title: "Whole", kind: "Task" }];
  it("means the key without the word in front, and never something of the person's own", () => {
    expect([meansKey("9", "task:9"), meansKey("9", "mine:9"), meansKey("9", "9"), meansKey("task:9", "task:9"), meansKey("k:9", "task:9"), meansKey("", "task:")]).toEqual([true, false, true, true, false, true]);
    expect(linkedItems({ keys: ["9"] }, items.slice(0, 2)).items.map((x) => x.key)).toEqual(["task:9"]);
    expect(linkedItems({ keys: ["mine:9"] }, items).items.map((x) => x.key)).toEqual(["mine:9"]);
  });
});
