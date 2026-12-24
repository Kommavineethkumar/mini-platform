// @vitest-environment happy-dom
// Since you last looked, as one person sees it. With real people: two-people.integration.test.tsx.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Look } from "../src/catchUp";
import { clearedId, wayKey, type WayValue } from "../src/openBlockers";
import type { TalkValue } from "../src/replies";
import { key } from "../src/service";
import { body, button, click, fake, local, LOCAL, mount, must, post, reset, root, saveLocal, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = local(2026, 12, 18, 15), HOUR = 3_600_000, TUESDAY = local(2026, 12, 15, 9);
const ben = { id: "u2", name: "Ben" }, cy = { id: "u3", name: "Cy" }, me = { id: "me1", name: "Me" };
const feed = [post("c1", NOW - HOUR, body("- Copy", "", "- Budget"), cy), post("m1", NOW - 2 * HOUR, body("- Plan", "", ""), me), post("b1", NOW - 3 * HOUR, body("- Demo", "", ""), ben), post("b0", TUESDAY - HOUR, body("", "", "- API keys"), ben)];
const KEPT = key(SHARED, "last-look:me1"), kept = () => state.store.get(KEPT) as Look | undefined;
const looked = (at = TUESDAY) => { state.store.set(KEPT, { v: 1, at, to: at, cleared: at }); };
let way: ReturnType<typeof makeRoom<WayValue>>;
const mini = fake as unknown as Record<string, unknown>;
const join = (viewer = false) => { way = makeRoom<WayValue>("blockers", { viewer }); joinRooms([way, makeRoom<TalkValue>("replies", { viewer })]); };
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  Object.assign(state, { context: SHARED, updates: feed, people: [ben, cy, me].map(p => ({ ...p, role: "member" })) });
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); } };
  join();
});
afterEach(async () => { await reset(); delete mini.collab; delete mini.kv; vi.useRealTimers(); vi.restoreAllMocks(); });
/** Whether the line is on the part of the page that shows. */
let inView = true;
class Watch { constructor(private told: (all: { isIntersecting: boolean }[]) => void) {} observe() { this.told([{ isIntersecting: inView }]); } disconnect() {} }
beforeEach(() => { inView = true; vi.stubGlobal("IntersectionObserver", Watch); });
afterEach(() => vi.unstubAllGlobals());
const line = () => root.querySelector(".since-line [role=status]")?.textContent;
const steps = () => root.querySelector<HTMLElement>(".since-steps");
const at = () => root.querySelector<HTMLElement>(".entry-marked")?.dataset.row;
const marks = () => [...root.querySelectorAll<HTMLElement>(".entry")].filter(e => e.querySelector(".since-new")).map(e => e.dataset.row);
const pass = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await settle(); };
const leave = async () => { await act(async () => { render(null, root); }); await settle(); };

it("says nothing on a first visit and remembers where it was, and nothing again when nothing came", async () => {
  await mount(App);
  expect(line()).toBeUndefined();
  expect(marks()).toEqual([]);
  expect(kept()).toMatchObject({ to: NOW - HOUR, cleared: 0 });
  await leave();
  await mount(App);
  expect(line()).toBeUndefined();
});

it("one line above the check-ins says what came, and what is new is marked for this visit", async () => {
  looked();
  way.put(clearedId(wayKey("u2", "api keys")), { kind: "cleared", who: "u2", words: "api keys", name: "Ben" }, "u2", TUESDAY + HOUR);
  await mount(App);
  expect(line()).toBe("Since Tuesday: Cy and Ben checked in, 1 thing is in the way, 1 was cleared.");
  expect(marks()).toEqual(["c1", "b1"]);
  expect(root.querySelector('[data-row="c1"] .since-new')?.textContent).toBe("New since you looked");
  await click("Dismiss what is new");
  expect(line()).toBeUndefined();
  expect(marks()).toEqual(["c1", "b1"]);
  expect(kept()?.to).toBe(NOW - HOUR);
});

it("goes through what is new one after the other with one key, and ends on the check-in it was at", async () => {
  looked();
  await mount(App);
  await type("Completed", "Half written");
  await click("Show me");
  expect([at(), steps()?.querySelector(".since-count")?.textContent, steps()?.querySelector("strong")?.textContent]).toEqual(["c1", "1 of 2", "Cy"]);
  expect(document.activeElement).toBe(button("Next"));
  const next = document.activeElement as HTMLButtonElement;
  await act(async () => { next.click(); }); await settle();
  expect([at(), document.activeElement === next, next.textContent]).toEqual(["b1", true, "Done"]);
  await click("Back");
  expect(at()).toBe("c1");
  await act(async () => { next.click(); }); await act(async () => { next.click(); }); await settle();
  expect(steps()).toBeNull();
  expect((document.activeElement as HTMLElement).dataset.row).toBe("b1");
  expect(root.querySelector<HTMLTextAreaElement>(".composer textarea")?.value).toBe("Half written");
  expect(line()).toBeUndefined();
});

it("Escape ends it, but not from a box that is being written in", async () => {
  looked();
  await mount(App);
  await click("Show me");
  const press = async (el: Element) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };
  await press(must(root.querySelector(".composer textarea"), "box"));
  expect(steps()).not.toBeNull();
  await press(must(button("Next"), "Next"));
  expect(steps()).toBeNull();
});

it("a check-in that is deleted while they go through it is left out, and the walk is over when none is left", async () => {
  looked();
  await mount(App);
  await click("Show me");
  await click("Next");
  state.updates = feed.filter(u => u.id !== "b1");
  await send("portal.invalidate", {});
  expect([at(), steps()?.textContent?.includes("1 of")]).toEqual(["c1", false]);
  state.updates = feed.filter(u => u.id === "m1");
  await send("portal.invalidate", {});
  expect(steps()).toBeNull();
});

it("a line nobody had time to see is said again, and one that was seen is not", async () => {
  looked();
  await mount(App);
  await pass(300);
  await leave();
  expect(kept()?.to).toBe(TUESDAY);
  await mount(App);
  expect(line()).toContain("Cy and Ben checked in");
  await pass(2000);
  await leave();
  expect(kept()?.to).toBe(NOW - HOUR);
  await mount(App);
  expect(line()).toBeUndefined();
});

it("a line that was never scrolled into view was not seen", async () => {
  looked(); inView = false;
  await mount(App);
  await pass(5000);
  await leave();
  expect(kept()?.to).toBe(TUESDAY);
});

it("coming back later is a new visit, once the check-ins were read again", async () => {
  looked(NOW);
  await mount(App);
  expect(line()).toBeUndefined();
  await send("visibility", false);
  vi.setSystemTime(NOW + 2 * HOUR);
  state.updates = [post("b9", NOW + HOUR, body("- More", "", ""), ben), ...feed];
  await send("visibility", true);
  expect(line()).toMatch(/^Since .*: Ben checked in\.$/);
  expect(marks()).toEqual(["b9"]);
});

it("another window that looked further is not taken back", async () => {
  looked(NOW);
  await mount(App);
  state.store.set(KEPT, { v: 1, at: NOW + 5, to: NOW + 5, cleared: 7 });
  await leave();
  expect(kept()).toMatchObject({ to: NOW + 5, cleared: 7 });
});

it("a viewer has it too, and it is not there in a personal workspace or while it is not known who is signed in", async () => {
  looked(); join(true);
  await mount(App);
  expect(line()).toContain("checked in");
  await reset();
  Object.assign(state, { context: SHARED, updates: feed, me: new Error("no") }); looked(); join();
  await mount(App); await pass(6000);
  expect(line()).toBeUndefined();
  await reset();
  Object.assign(state, { context: LOCAL }); saveLocal(feed); join();
  await mount(App); await pass(6000);
  expect(line()).toBeUndefined();
  expect([...state.store.keys()].some(k => k.includes("last-look"))).toBe(false);
});

it("without the list of what is in the way it says only who checked in, after a moment", async () => {
  looked(); way.status = "loading";
  await mount(App);
  expect(line()).toBeUndefined();
  await pass(5100);
  expect(line()).toBe("Since Tuesday: Cy and Ben checked in.");
  // What was cleared comes too late to be told, so it is told on the next visit.
  await act(async () => { way.put(clearedId(wayKey("u2", "api keys")), { kind: "cleared", who: "u2", words: "api keys", name: "Ben" }, "u2", TUESDAY + HOUR); way.go("live"); });
  await click("Dismiss what is new");
  await leave();
  expect(kept()).toMatchObject({ to: NOW - HOUR, cleared: TUESDAY });
  await mount(App);
  expect(line()).toMatch(/^Since .*: 1 thing was cleared\.$/);
});
