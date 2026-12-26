// @vitest-environment happy-dom
// Going round the check-ins as one person sees it. With real people: two-people.integration.test.tsx.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TalkValue } from "../src/replies";
import { dayStart, type RoundValue } from "../src/round";
import { body, box, button, click, fake, local, LOCAL, mount, must, post, reset, root, saveLocal, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom, type FakePeer } from "./roomHarness";

const NOW = local(2026, 12, 10, 9, 45), MIN = 60_000, since = dayStart(NOW);
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" }, me = { id: "me1", name: "Me" };
const today = [
  post("b1", NOW - 10 * MIN, body("- Pricing copy", "- Launch post", ""), ben),
  post("a1", NOW - 30 * MIN, body("- Login page", "- Sign up", "- Waiting on API keys"), asha, "at_risk"),
];
let round: ReturnType<typeof makeRoom<RoundValue>>, replies: ReturnType<typeof makeRoom<TalkValue>>, opened: string[];
const mini = fake as unknown as Record<string, unknown>;
const join = (viewer = false) => {
  round = makeRoom<RoundValue>("round", { viewer }); replies = makeRoom<TalkValue>("replies", { viewer }); opened = [];
  joinRooms([round, replies], name => opened.push(name));
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(state, { context: SHARED, updates: today, people: [] });
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); } };
  join();
});
afterEach(async () => { await reset(); delete mini.collab; delete mini.kv; document.documentElement.removeAttribute("dir"); vi.useRealTimers(); vi.unstubAllGlobals(); });

const theirs = (more: Partial<RoundValue> = {}): RoundValue => ({ kind: "round", id: "r1", since, stops: [asha, ben], at: 0, far: 0, name: "Asha", ...more });
const peer = (p: typeof asha, live: Record<string, unknown> | undefined = { round: "r1" }, role = "member"): FakePeer => ({ client: `w-${p.id}`, ...p, role, ...(live ? { live } : {}) });
const inRoom = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
/** Asha goes round, at the person given. */
const goes = (more: Partial<RoundValue> = {}, by = "u1") => inRoom(() => { round.put("round", theirs(more), by, NOW); round.meet(peer(asha)); });
const page = () => root.querySelector<HTMLElement>(".round");
const name = () => page()?.querySelector(".round-name")?.textContent ?? "";
const where = () => page()?.querySelector(".round-where")?.textContent;
const line = () => root.querySelector(".round-line")?.textContent?.trim();
const inPage = (want: string) => [...must(page(), "the round").querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === want);
const tap = async (el: HTMLElement | undefined) => { await act(async () => { must(el, "a button").click(); }); await settle(); };
const press = async (key: string, on: Element | null = document.activeElement, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
  await act(async () => { must(on, "focus").dispatchEvent(e); }); await settle();
  return e;
};
const saved = () => round.get("round")?.value;

it("starts with today's check-ins in the order they came, and says so to the others", async () => {
  await mount(App);
  expect(line()).toBeUndefined();
  await click("Go round together");
  // I have not checked in, so I come last. Nothing on the feed says so.
  expect(saved()).toMatchObject({ since, stops: [asha, ben, me], at: 0, far: 0, name: "Me" });
  expect(name()).toBe("Asha");
  expect(where()).toBe("1 of 3");
  expect(page()?.textContent).toContain("Login page");
  expect(page()?.textContent).toContain("Waiting on API keys");
  expect(page()?.textContent).toContain("At risk");
  expect(page()?.textContent).toContain("Next: Ben");
  expect(page()?.getAttribute("role")).toBe("dialog");
  expect(document.activeElement).toBe(inPage("Next"));
  expect(round.setPresence).toHaveBeenLastCalledWith({ live: { round: saved()?.id, newest: "b1" } });
  // What there is for a blocker is right there.
  expect(inPage("Reply to Asha")).toBeDefined();
});

it("moves nobody's page: one quiet line, then joining and leaving are one press each and the form keeps its words", async () => {
  await mount(App);
  await type("Completed", "Half a sentence");
  const field = box("Completed");
  field.focus();
  await goes();
  expect(page()).toBeNull();
  expect(document.activeElement).toBe(field);
  expect(line()).toBe("Asha is going round the check-ins. Join");
  expect(button("Go round together")).toBeUndefined();
  await click("Join the round");
  expect(name()).toBe("Asha");
  expect(page()?.textContent).toContain("Asha is leading");
  expect(inPage("Next")).toBeUndefined();
  await press("Escape");
  expect(page()).toBeNull();
  expect(box("Completed").value).toBe("Half a sentence");
  expect(line()).toBe("Asha is going round the check-ins. Join");
  expect(round.setPresence).toHaveBeenLastCalledWith({ live: null });
  expect(round.update).not.toHaveBeenCalled();
});

it("one thing above the form at a time: while a round goes on, what my last check-in left waits", async () => {
  state.updates = [post("m1", NOW - 60_000, body("", "- Plan the launch", ""), me), ...state.updates];
  await mount(App, { labsLeftOff: true });
  expect(root.textContent).toContain("Pick up where you left off");
  await goes();
  expect(line()).toBe("Asha is going round the check-ins. Join");
  expect(root.textContent).not.toContain("Pick up where you left off");
});

it("is led from the keyboard, and only by whoever leads", async () => {
  await mount(App);
  await goes();
  await click("Join the round");
  await press("ArrowRight"); await press(" ", page());
  expect(round.update).not.toHaveBeenCalled();
  await tap(inPage("Lead from here"));
  expect(round.get("round")).toMatchObject({ by: "me1", value: { at: 0, began: NOW } });
  // I am the third to be asked, as I joined.
  expect(saved()?.stops).toEqual([asha, ben, me]);
  await press("ArrowRight");
  expect(name()).toBe("Ben");
  await press("ArrowLeft");
  expect(name()).toBe("Asha");
  await press("ArrowLeft");
  expect(name()).toBe("Asha");
  await press(" ", must(page()?.querySelector(".round-name"), "name"));
  expect(name()).toBe("Ben");
  // Space on a button is that button's, a key held down is one step, and shortcuts stay the shell's.
  expect((await press(" ", inPage("Back"))).defaultPrevented).toBe(false);
  await press("ArrowRight", page(), { repeat: true });
  await press("ArrowRight", page(), { metaKey: true });
  expect(name()).toBe("Ben");
  await press("ArrowRight");
  expect(name()).toBe("Me (you)");
  // The arrows stop at the last one. Only the button ends it.
  await press("ArrowRight");
  expect(saved()).toMatchObject({ at: 2 });
  expect(saved()?.over).toBeUndefined();
  await tap(inPage("End the round"));
  expect(name()).toBe("The round is over");
});

it("turns the arrows round where the page reads from right to left", async () => {
  const real = getComputedStyle;
  vi.stubGlobal("getComputedStyle", (el: Element, p?: string) => el === document.documentElement ? { ...real(el, p), direction: "rtl" } : real(el, p));
  await mount(App);
  await click("Go round together");
  await press("ArrowLeft");
  expect(name()).toBe("Ben");
  await press("ArrowRight");
  expect(name()).toBe("Asha");
});

it("one press is one step, however fast the second comes", async () => {
  await mount(App);
  await click("Go round together");
  const next = must(inPage("Next"), "Next");
  await act(async () => { next.click(); next.click(); });
  await settle();
  expect(name()).toBe("Ben");
});

it("does not write over somebody who was first", async () => {
  await mount(App);
  await click("Go round together");
  // Ben took over and moved in the same moment: the write is refused and the page shows his step, with no complaint.
  round.update.mockImplementationOnce(async () => { round.put("round", { ...must(saved(), "round"), at: 1, far: 1, name: "Ben" }, "u2", NOW); throw Object.assign(new Error("Changed"), { collabCode: "collab_conflict" }); });
  await tap(inPage("Next"));
  expect(name()).toBe("Ben");
  expect(page()?.querySelector('[role="alert"]')).toBeNull();
  expect(inPage("Next")).toBeUndefined();
  expect(inPage("Lead from here")).toBeDefined();
});

it("the keyboard goes back to the button the round was started from", async () => {
  await mount(App);
  const start = must(button("Go round together"), "the button");
  start.focus();
  await tap(start);
  expect(document.activeElement).toBe(inPage("Next"));
  await press("Escape");
  expect(page()).toBeNull();
  expect(document.activeElement).toBe(button("Go round together"));
});

it("two who start in the same moment are in one round", async () => {
  await mount(App);
  round.update.mockImplementationOnce(async () => { round.put("round", theirs(), "u1", NOW); throw Object.assign(new Error("Changed"), { collabCode: "collab_conflict" }); });
  await click("Go round together");
  expect(page()?.textContent).toContain("Asha is");
  expect(saved()?.id).toBe("r1");
});

it("a start that is refused before the other round is here goes into that round once it comes", async () => {
  await mount(App);
  round.update.mockImplementationOnce(async () => { throw Object.assign(new Error("Changed"), { collabCode: "collab_conflict" }); });
  await click("Go round together");
  expect(page()).toBeNull();
  await inRoom(() => round.put("round", theirs(), "u1", NOW));
  expect(page()?.textContent).toContain("Asha is");
  expect(round.update).toHaveBeenCalledTimes(1);
});

it("a start while the end of the last round is still on its way is not lost", async () => {
  await mount(App);
  await click("Go round together");
  const first = must(saved(), "round").id;
  let done: () => void = () => {};
  const real = must(round.update.getMockImplementation(), "update");
  round.update.mockImplementationOnce(async (...a) => { const went = await real(...a); await new Promise<void>(r => { done = r; }); return went; });
  await tap(inPage("End the round"));
  await tap(inPage("Back to check-ins"));
  await click("Go round together");
  expect(saved()?.id).toBe(first);
  await act(async () => { done(); }); await settle();
  expect(saved()?.id).not.toBe(first);
  expect(page()?.textContent).toContain("You are leading");
});

it("a start in the moment the last round is ended is a new round", async () => {
  round.put("round", theirs({ over: true }), "u1", NOW);
  await mount(App);
  round.update.mockImplementationOnce(async () => { round.put("round", theirs({ over: true, name: "Ben" }), "u2", NOW); throw Object.assign(new Error("Changed"), { collabCode: "collab_conflict" }); });
  await click("Go round together");
  expect(page()?.textContent).toContain("You are leading");
  expect(saved()?.over).toBeUndefined();
  expect(saved()?.id).not.toBe("r1");
});

it("a viewer follows, and is asked to lead or write nothing", async () => {
  join(true);
  await mount(App);
  expect(button("Go round together")).toBeUndefined();
  await goes({ stops: [asha, ben, me], at: 2, far: 2 });
  await click("Join the round");
  expect(name()).toBe("Me (you)");
  for (const no of ["Lead from here", "Write it now", "Next", "End the round"]) expect(inPage(no)).toBeUndefined();
  await inRoom(() => round.put("round", theirs({ at: 1, far: 1 }), "u1", NOW));
  expect(name()).toBe("Ben");
  await press("ArrowRight");
  await tap(inPage("Leave"));
  expect(round.update).not.toHaveBeenCalled();
});

it("has nothing in a personal workspace, and leaves with the project", async () => {
  await mount(App);
  await click("Go round together");
  await send("context", { ...LOCAL });
  expect(page()).toBeNull();
  expect(round.setPresence).toHaveBeenLastCalledWith({ live: null });
  expect(round.closed).toBe(1);
  await reset();
  state.context = LOCAL;
  saveLocal(today);
  join();
  await mount(App);
  expect(root.querySelectorAll("article").length).toBeGreaterThan(0);
  expect(button("Go round together")).toBeUndefined();
  expect(opened).toEqual([]);
});

it("is not offered before anybody has checked in today", async () => {
  state.updates = [post("a0", NOW - 26 * 60 * MIN, body("- Old", "", ""), asha)];
  await mount(App);
  expect(button("Go round together")).toBeUndefined();
  expect(root.textContent).not.toContain("has not checked in");
});

it("a round nobody is in is not shown, nor what is no round", async () => {
  await mount(App);
  await inRoom(() => round.put("round", theirs(), "u1", NOW - 2 * MIN));
  expect(line()).toBeUndefined();
  expect(button("Go round together")).toBeDefined();
  await inRoom(() => round.meet(peer(asha)));
  expect(line()).toContain("Asha is going round");
  // She closed her laptop. Ben is still in it.
  await inRoom(() => round.meet(peer(ben)));
  expect(line()).toBe("Ben is going round the check-ins. Join");
  await click("Join the round");
  expect(page()?.textContent).toContain("Asha is away. Ben is here");
  expect(inPage("Lead from here")?.className).toContain("primary");
  // A new round can be started over the old one.
  await inRoom(() => round.meet());
  await tap(inPage("Leave"));
  expect(line()).toBeUndefined();
  await click("Go round together");
  expect(saved()?.id).not.toBe("r1");
});

it("whoever has not checked in is named plainly, and only they may write it now", async () => {
  await mount(App);
  await goes({ stops: [asha, { id: "u3", name: "Cara" }, me], at: 1, far: 1 });
  expect(root.textContent).not.toContain("has not checked in");
  await click("Join the round");
  expect(page()?.querySelector(".round-none")?.textContent).toBe("Cara has not checked in yet.");
  expect(inPage("Write it now")).toBeUndefined();
  await inRoom(() => round.put("round", theirs({ stops: [asha, { id: "u3", name: "Cara" }, me], at: 2, far: 2 }), "u1", NOW));
  expect(page()?.querySelector(".round-none")?.textContent).toBe("You have not checked in yet.");
  await tap(inPage("Write it now"));
  expect(page()).toBeNull();
  expect(document.activeElement).toBe(box("Completed"));
  expect(line()).toContain("You are still in the round.");
  expect(round.setPresence).toHaveBeenLastCalledWith({ live: { round: "r1", newest: "b1" } });
  // Posted (really so in the two-people test), and back in the round it is there.
  state.updates = [post("posted", NOW, body("- Fixed search", "", ""), me), ...today];
  await send("portal.invalidate", {});
  await click("Back to the round");
  expect(page()?.textContent).toContain("Fixed search");
});

it("reads the list again when somebody in the round knows a newer check-in, once", async () => {
  await mount(App);
  await goes({ stops: [{ id: "u3", name: "Cara" }, asha] });
  await click("Join the round");
  expect(page()?.textContent).toContain("Cara has not checked in yet.");
  state.updates = [post("c1", NOW, body("- Invoices", "", ""), { id: "u3", name: "Cara" }), ...today];
  await inRoom(() => round.meet(peer(asha, { round: "r1", newest: "c1" })));
  expect(page()?.textContent).toContain("Invoices");
  expect(name()).toBe("Cara");
});

it("the leader's page asks whoever joins later last, and never a viewer", async () => {
  await mount(App);
  await click("Go round together");
  const id = must(saved(), "round").id;
  await inRoom(() => round.meet(peer({ id: "u4", name: "Dev" }, { round: id }), peer({ id: "u5", name: "Vic" }, { round: id }, "viewer"), peer({ id: "u6", name: "Eli" }, undefined)));
  expect(saved()).toMatchObject({ stops: [asha, ben, me, { id: "u4", name: "Dev" }], at: 0 });
  expect(page()?.textContent).toContain("You are leading. Dev and Vic are here");
});

it("whoever is writing a reply keeps the check-in until they ask for the next", async () => {
  await mount(App);
  await goes();
  await click("Join the round");
  await tap(inPage("Reply to Asha"));
  const area = must(page()?.querySelector<HTMLTextAreaElement>(".talk-box textarea"), "reply box");
  area.focus();
  await inRoom(() => round.put("round", theirs({ at: 1, far: 1 }), "u1", NOW));
  expect(name()).toBe("Asha");
  expect(document.activeElement).toBe(area);
  expect(page()?.textContent).toContain("The round is at Ben now.");
  await press("ArrowRight", area);
  expect(name()).toBe("Asha");
  await tap(inPage("Catch up"));
  expect(name()).toBe("Ben");
  expect(page()?.textContent).not.toContain("The round is at");
});

it("closes with what was raised, for everybody, and says only what is known", async () => {
  await mount(App);
  await inRoom(() => {
    const said = (id: string, at: number, text: string) => replies.put(`r:${id}`, { kind: "reply", on: "a1", text, name: "Ben" }, "u2", at);
    said("x1", NOW - 5 * MIN, "Before we met"); said("x2", NOW + MIN, "Dana has the keys");
  });
  await goes();
  await click("Join the round");
  await inRoom(() => round.put("round", theirs({ began: NOW, over: true, far: 1, at: 1 }), "u1", NOW + 2 * MIN));
  expect(name()).toBe("The round is over");
  expect(document.activeElement?.textContent).toBe("The round is over");
  expect(page()?.textContent).toContain("Asha Waiting on API keys");
  expect(page()?.textContent).toContain("Ben to Asha Dana has the keys");
  expect(page()?.textContent).not.toContain("Before we met");
  expect(page()?.textContent).not.toMatch(/not checked in/);
  await tap(inPage("Back to check-ins"));
  expect(page()).toBeNull();
  expect(line()).toBeUndefined();
});

it("says when a step did not go, and offline when the round cannot be moved", async () => {
  await mount(App);
  round.fail = new Error("No answer");
  await click("Go round together");
  expect(page()).toBeNull();
  expect(root.textContent).toContain("The round did not start.");
  round.fail = null;
  await click("Go round together");
  round.fail = new Error("No answer");
  await tap(inPage("Next"));
  expect(name()).toBe("Asha");
  expect(page()?.querySelector('[role="alert"]')?.textContent).toContain("The round did not move.");
  round.fail = null;
  await inRoom(() => round.go("offline"));
  expect(name()).toBe("Asha");
  expect(page()?.textContent).toContain("You are offline.");
  expect(inPage("Next")?.disabled).toBe(true);
  await press("ArrowRight", page());
  expect(name()).toBe("Asha");
  await inRoom(() => round.go("live"));
  await tap(inPage("Next"));
  expect(name()).toBe("Ben");
});

it("the round ends a moment after its last person leaves, and not for one who has just joined", async () => {
  await mount(App);
  await click("Go round together");
  const id = must(saved(), "round").id;
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  const later = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await settle(); };
  await tap(inPage("Leave"));
  expect(line()).toBeUndefined();
  await later(1000);
  await inRoom(() => round.meet(peer(ben, { round: id })));
  await later(10_000);
  expect(saved()?.over).toBeUndefined();
  expect(line()).toBe("Ben is going round the check-ins. Join");
  await inRoom(() => round.meet());
  await later(5000);
  expect(saved()?.over).toBe(true);
});

it("holds long check-ins and names, and says the name to a screen reader", async () => {
  const long = `Bartholomäus-${"x".repeat(120)}`, words = "word ".repeat(700).trim();
  state.updates = [post("l1", NOW - MIN, body(`- ${words}`, "", ""), { id: "u9", name: long }), post("p1", NOW - 2 * MIN, "Just a plain line", asha)];
  await mount(App);
  await click("Go round together");
  expect(page()?.querySelector('[role="status"]')?.textContent).toBe("Asha, 1 of 3");
  expect(page()?.textContent).toContain("Just a plain line");
  await tap(inPage("Next"));
  expect(name()).toBe(long);
  expect(page()?.querySelector('[role="status"]')?.textContent).toBe(`${long}, 2 of 3`);
  expect(page()?.textContent).toContain(words);
  expect(must(saved(), "round").stops[1]?.name.length).toBeLessThanOrEqual(80);
});
