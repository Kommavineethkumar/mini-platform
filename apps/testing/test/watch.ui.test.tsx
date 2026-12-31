// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { newCollection, newReq } from "../src/core/request";
import { saveWatch } from "../src/core/store";
import type { Collection } from "../src/core/types";
import { json } from "./fakeHost";
import { type Drawn, draw, settle } from "./uiHarness";

let d: Drawn | undefined;
afterEach(() => { d?.end(); d = undefined; document.body.replaceChildren(); });
const opened = async (c: Collection, labs = { watch: true }) => { d = await draw(() => json({ said: "PRIVATE" }, 200, { elapsedMs: 1 }), { labs, before: (m) => { m.addSet(c); m.showRun(c.id); } }); return d; };
const health = () => newCollection("Health", [newReq({ name: "Up", url: "https://api.x.test/up" })]);

describe("Run by itself", () => {
  it("is nowhere while its switch is off, and no time is set", async () => {
    const v = await opened(health(), { watch: false });
    expect(v.text()).not.toMatch(/by itself/i);
    expect(v.times.size).toBe(0);
  });
  it("is tried once, turned on with its time, slowed down and turned off", async () => {
    const c = health(), v = await opened(c);
    await v.press(v.button("Run by itself"));
    await v.press(v.button("Try it and turn on"));
    expect(v.sent).toHaveLength(1);
    expect(v.text()).toMatch(/By itself: Passed .* Next about /);
    expect([...v.times.values()].map((t) => [t.id, t.spec.minutes])).toEqual([[`watch:${c.id}`, 60]]);
    expect(v.writes.join()).not.toContain("PRIVATE");
    await v.press(v.button("Run by itselfEvery hour"));
    await v.pick("How often", "1440");
    expect([...v.times.values()].map((t) => t.spec.minutes)).toEqual([1440]);
    await v.press(v.button("Turn off"));
    expect([v.times.size, v.kv.has(`watch:${c.id}`)]).toEqual([0, false]);
  });
  it("names what changes data, and offers a copy without it", async () => {
    const c = newCollection("Shop", [newReq({ name: "Read", url: "https://a.test" }), newReq({ name: "Buy", method: "POST", url: "https://a.test" })]), v = await opened(c);
    await v.press(v.button("Run by itself"));
    expect(v.text()).toContain("Buy changes data on the server (POST).");
    await v.press(v.button("Make a copy without it"));
    expect(v.sent).toEqual([]);
    expect(v.m.setOf()).toMatchObject({ name: "Shop, only reading", requests: [{ name: "Read" }] });
  });
  it("says why it stopped, puts back a time that is missing, and lets go of a deleted collection", async () => {
    const c = health(), v = await opened(c), last = { at: Date.now(), ok: true, passed: 1, total: 1 };
    await act(async () => { await saveWatch(v.host.cap, c.id, { every: 15, quiet: [], last }); await v.m.refreshBooks(); }); await settle();
    expect([...v.times.values()].map((t) => t.spec.minutes)).toEqual([15]);
    await act(async () => { await saveWatch(v.host.cap, c.id, { every: 15, quiet: [], last, stopped: { at: Date.now(), why: "Its set of values is gone" } }); await v.m.refreshBooks(); }); await settle();
    expect(v.times.size).toBe(0);
    expect(v.text()).toMatch(/By itself: Stopped .*\. Its set of values is gone\./);
    await act(async () => { v.m.removeSet(c.id); }); await settle();
    expect(v.kv.has(`watch:${c.id}`)).toBe(false);
  });
  it("comes back with the Undo of a deleted collection", async () => {
    const c = health(), v = await opened(c);
    await v.press(v.button("Run by itself"));
    await v.press(v.button("Try it and turn on"));
    await v.press(v.button("Run by itselfEvery hour")); await v.pick("How often", "15"); await v.press(v.button("Close"));
    const was = structuredClone(v.kv.get(`watch:${c.id}`));
    await act(async () => { v.m.removeSet(c.id); }); await settle();
    expect(v.times.size).toBe(0);
    await v.press(v.button("Undo"));
    await act(async () => { await v.m.flush(); }); await settle();
    expect([v.kv.get(`watch:${c.id}`), [...v.times.values()].map((t) => t.spec.minutes)]).toEqual([was, [15]]);
    await act(async () => { v.m.showRun(c.id); }); await settle();
    expect(v.text()).toMatch(/By itself: Passed .* Next about /);
  });
});
