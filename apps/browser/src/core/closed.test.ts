import { describe, expect, it } from "vitest";
import { CLOSED_CAP, closedEntry, popClosed, pushClosed, readClosed, type ClosedTab } from "./closed";
import { active, allowed, grant, prune, revoke, revokeAll, RUN_IDLE_MS, runKey, SESSION_RUN, touch } from "./access";

const tab = (over: Record<string, unknown> = {}) => ({ url: "https://a.example/x", title: "A", private: false, agent: false, pinned: false, group: null as string | null, ...over });
const groups = [{ id: "g1", name: "Research", color: "#123456" }];

describe("what is remembered when a tab closes", () => {
  it("address, title, group and scroll", () => {
    expect(closedEntry(tab({ group: "g1" }), groups, { x: 0, y: 812.4 }, 5)).toEqual({ url: "https://a.example/x", title: "A", closedAt: 5, group: { id: "g1", name: "Research", color: "#123456" }, scroll: { x: 0, y: 812 } });
  });
  it("leaves out an empty scroll and a missing group; keeps pinned", () => {
    expect(closedEntry(tab({ pinned: true, group: "gone" }), groups, { x: 0, y: 0 }, 1)).toEqual({ url: "https://a.example/x", title: "A", closedAt: 1, pinned: true });
  });
  it("never records private tabs, agent tabs, the start page or a blank page", () => {
    expect(closedEntry(tab({ private: true }), groups, undefined, 1)).toBeNull();
    expect(closedEntry(tab({ agent: true }), groups, undefined, 1)).toBeNull();
    expect(closedEntry(tab({ url: "mini://newtab" }), groups, undefined, 1)).toBeNull();
    expect(closedEntry(tab({ url: "about:blank" }), groups, undefined, 1)).toBeNull();
    expect(closedEntry(tab({ url: "" }), groups, undefined, 1)).toBeNull();
  });
  it("cuts a very long title", () => {
    expect(closedEntry(tab({ title: "t".repeat(500) }), groups, undefined, 1)!.title).toHaveLength(200);
  });
});

describe("the ring buffer", () => {
  const e = (i: number): ClosedTab => ({ url: `https://s.example/${i}`, title: `T${i}`, closedAt: i });
  it("is newest first and drops the oldest past its cap", () => {
    let l: ClosedTab[] = [];
    for (let i = 0; i < CLOSED_CAP + 5; i++) l = pushClosed(l, e(i));
    expect(l).toHaveLength(CLOSED_CAP);
    expect(l[0]!.closedAt).toBe(CLOSED_CAP + 4);
    expect(l.at(-1)!.closedAt).toBe(5);
  });
  it("closing the same address twice in a row keeps one entry", () => {
    const l = pushClosed(pushClosed([], e(1)), { ...e(1), closedAt: 9 });
    expect(l).toHaveLength(1);
    expect(l[0]!.closedAt).toBe(9);
  });
  it("can reopen two distinct tab copies of the same address in the same profile", () => {
    const first = { ...e(1), tabId: "tab-first", profile: "project-work", scroll: { x: 0, y: 400 } };
    const second = { ...first, tabId: "tab-second", closedAt: 2, scroll: { x: 0, y: 40 } };
    const recent = readClosed(pushClosed(pushClosed([], first), second));
    const latest = popClosed(recent);
    expect(latest.entry).toEqual(second);
    expect(popClosed(latest.rest).entry).toEqual(first);
  });

  it("still deduplicates repeated closes of the same identified tab and page", () => {
    const first = { ...e(1), tabId: "tab-first" };
    const again = { ...first, closedAt: 2 };
    expect(pushClosed(pushClosed([], first), again)).toEqual([again]);
  });

  it("reopens the same address from each originating profile", () => {
    const personal = e(1);
    const work = { ...personal, closedAt: 2, profile: "project-work" };
    const other = { ...personal, closedAt: 3, profile: "project-other" };
    const latestWork = { ...work, closedAt: 4 };
    const recent = [personal, work, other, latestWork].reduce<ClosedTab[]>(pushClosed, []);
    const { entry, rest } = popClosed(readClosed(recent));
    expect(entry).toEqual(latestWork);
    expect(rest).toEqual([other, work, personal]);
  });
  it("pop returns the newest and the rest; an empty list gives null", () => {
    const l = pushClosed(pushClosed([], e(1)), e(2));
    const { entry, rest } = popClosed(l);
    expect(entry!.closedAt).toBe(2);
    expect(rest.map((x) => x.closedAt)).toEqual([1]);
    expect(popClosed([])).toEqual({ entry: null, rest: [] });
  });
  it("reads stored data defensively", () => {
    expect(readClosed(undefined)).toEqual([]);
    expect(readClosed("x")).toEqual([]);
    const out = readClosed([
      null, { url: 3 }, { url: "javascript:alert(1)", title: "x" }, { url: "file:///etc/passwd" },
      { url: "https://ok.example/", title: 7, closedAt: "9", group: { id: "g", name: "N", color: 4 }, scroll: { x: "a", y: 1 } },
      { url: "https://ok2.example/", title: "Two", closedAt: 2, pinned: 1, scroll: { x: 1, y: 2 } },
    ]);
    expect(out).toEqual([
      { url: "https://ok.example/", title: "", closedAt: 9, group: { id: "g", name: "N", color: "#2f6fe4" } },
      { url: "https://ok2.example/", title: "Two", closedAt: 2, pinned: true, scroll: { x: 1, y: 2 } },
    ]);
    expect(readClosed(Array.from({ length: 50 }, (_, i) => ({ url: `https://x.example/${i}` })))).toHaveLength(CLOSED_CAP);
  });
});

describe("the person's yes to using their own tabs, per run", () => {
  it("run keys: the id given, trimmed and bounded, or one session-wide key", () => {
    expect(runKey(" run-7 ")).toBe("run-7");
    expect(runKey(undefined)).toBe(SESSION_RUN);
    expect(runKey("  ")).toBe(SESSION_RUN);
    expect(runKey(42)).toBe(SESSION_RUN);
    expect(runKey("x".repeat(200))).toHaveLength(80);
  });
  it("a yes covers its own run only, and goes stale after 15 idle minutes", () => {
    const g = grant({}, "r1", 1000);
    expect(allowed(g, "r1", 1001)).toBe(true);
    expect(allowed(g, "r2", 1001)).toBe(false);
    expect(allowed(g, "r1", 1000 + RUN_IDLE_MS)).toBe(false);
    expect(allowed(touch(g, "r1", 1000 + RUN_IDLE_MS - 1), "r1", 1000 + RUN_IDLE_MS + 5)).toBe(true); // use keeps it alive
    expect(touch(g, "r1", 1000 + RUN_IDLE_MS)).toBe(g); // too late to extend
  });
  it("revoke removes one run, revokeAll all; prune and active drop the stale", () => {
    const g = grant(grant({}, "r1", 1000), "r2", 1000);
    expect(Object.keys(revoke(g, "r1"))).toEqual(["r2"]);
    expect(revokeAll()).toEqual({});
    expect(active(g, 1000 + RUN_IDLE_MS + 1)).toEqual([]);
    expect(prune(g, 2000)).toEqual(g);
  });
});

it("stores only literal muted intent for an eligible closed tab", () => {
  const base = closedEntry(tab(), groups, undefined, 1);
  expect(base).not.toHaveProperty("muted");
  expect(closedEntry(tab({ muted: false }), groups, undefined, 1)).toEqual(base);
  expect(closedEntry(tab({ muted: true, private: true }), groups, undefined, 1)).toBeNull();
  expect(closedEntry(tab({ muted: true, agent: true }), groups, undefined, 1)).toBeNull();
  expect(closedEntry(tab({ muted: true }), groups, undefined, 1)).toEqual({ ...base, muted: true });
});

it("reads closed mute intent without treating legacy or malformed values as muted", () => {
  const base = { url: "https://quiet.fixture.invalid/", title: "Fixture", closedAt: 1 };
  expect(readClosed([base, { ...base, muted: false }, { ...base, muted: "true" }, { ...base, muted: 1 }]))
    .toEqual([base, base, base, base]);
  expect(readClosed([{ ...base, muted: true }])).toEqual([{ ...base, muted: true }]);
});
