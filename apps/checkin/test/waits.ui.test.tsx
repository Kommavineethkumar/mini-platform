// @vitest-environment happy-dom
// From the widget to the very line, and "Was it sorted out?" above the form. The widget itself: waits.test.ts and worker.test.ts.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askId } from "../src/askHelp";
import type { DaysValue } from "../src/checkinDays";
import { answerId, handoverId, type HandValue } from "../src/handover";
import { meetId, stillId } from "../src/meet";
import { clearedId, helpId, type RoomValue, wayKey } from "../src/openBlockers";
import type { TalkValue } from "../src/replies";
import { key } from "../src/service";
import { box, button, body, cap, click, fake, local, LOCAL, mount, must, post, reset, root, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

// Wednesday noon.
const NOW = local(2026, 12, 16, 12), HOUR = 3_600_000, DAY = 24 * HOUR;
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" }, me = { id: "me1", name: "Me" };
const feed = [post("a1", NOW - 3 * HOUR, body("- Demo", "", "- API keys"), asha), post("m1", NOW - DAY, body("- Plan", "", "- Legal review"), me)];
const KEYS = wayKey("u1", "api keys"), LEGAL = wayKey("me1", "legal review");
const mini = fake as unknown as Record<string, unknown>, ordinary = must(cap.getMockImplementation(), "the stand-in host"), plainCall = mini.call;
type Listener = (p: Record<string, unknown>, h?: { resume: boolean }) => void;
let way: ReturnType<typeof makeRoom<RoomValue>>, hand: ReturnType<typeof makeRoom<HandValue>>, days: ReturnType<typeof makeRoom<DaysValue>>, told: Set<Listener>;
const join = (viewer = false) => {
  way = makeRoom<RoomValue>("blockers", { viewer }); hand = makeRoom<HandValue>("handover", { viewer }); days = makeRoom<DaysValue>("days", { viewer });
  joinRooms([way, hand, days, makeRoom<TalkValue>("replies", { viewer })]);
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  Object.assign(state, { context: SHARED, updates: feed, people: [me, asha, ben].map(p => ({ ...p, role: "member" })) });
  cap.mockImplementation(async (name, op, a) => op === "set" ? void state.store.set(a.key, a.value) : ordinary(name, op, a));
  told = new Set();
  mini.onViewParams = (go: Listener) => { told.add(go); return () => { told.delete(go); }; };
  join();
});
afterEach(async () => { await reset(); cap.mockImplementation(ordinary); mini.call = plainCall; for (const k of ["collab", "onViewParams", "widgets"]) delete mini[k]; vi.useRealTimers(); vi.restoreAllMocks(); });

const inRoom = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
/** A press on a line of the widget. Real time passes, as the line is looked for; the page's clock moves with it. */
const from = async (waits: string, resume = false, ms = 90) => {
  await act(async () => { for (const go of [...told]) go({ waits }, { resume }); });
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
  await settle();
};
const late = async () => { vi.setSystemTime(Date.now() + 3000); await act(async () => { await new Promise(r => setTimeout(r, 90)); }); await settle(); };
const asks = () => way.put(askId(KEYS, "me1"), { kind: "ask", who: "u1", words: "api keys", name: "Asha", to: "me1", toName: "Me", on: "a1" }, "u1", NOW - HOUR);
const met = (who = ben) => way.put(meetId(LEGAL, who.id), { kind: "meet", who: "me1", words: "legal review", name: who.name, event: "plan", day: "2026-12-16", title: "Planning", start: NOW - 2 * HOUR, end: NOW - HOUR }, who.id, NOW - 3 * HOUR);
const hands = (n: number) => hand.put(handoverId("u2"), { kind: "handover", name: "Ben", back: "2026-12-21", lines: Array.from({ length: n }, (_, i) => ({ id: `l${i}`, text: `Line ${i}`, to: { id: "me1", name: "Me" }, n: 1 })) }, "u2", NOW - HOUR);
const has = (i: number) => hand.put(answerId(`l${i}`, "me1"), { kind: "answer", who: "u2", line: `l${i}`, n: 1, name: "Me", say: "have" }, "me1", NOW - HOUR);
const focused = () => (document.activeElement as HTMLElement | null)?.getAttribute("aria-label") ?? document.activeElement?.textContent;

it("opens at a teammate's blocker with the answer one press away, also from another view", async () => {
  asks();
  await mount(App);
  await act(async () => { must([...root.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"], button')].find(b => b.textContent === "Milestones"), "the milestones").click(); });
  await settle();
  expect(root.querySelector(".composer")).toBeNull();
  await from(`need:${KEYS}`);
  expect(focused()).toBe("On it: “API keys”");
  await click("On it: “API keys”");
  expect(way.get(helpId(KEYS, "me1"))).toBeDefined();
});

it("brings a line that came while the person wrote above the form, and leaves what they wrote", async () => {
  await mount(App);
  const typing = box("Completed");
  typing.focus();
  await act(async () => { typing.value = "Half a line"; typing.dispatchEvent(new Event("input", { bubbles: true })); });
  await inRoom(() => { asks(); });
  expect(root.querySelector(".way .need-row")).not.toBeNull();
  await from(`need:${KEYS}`);
  expect(root.querySelector(".way .need-row")).toBeNull();
  expect(focused()).toBe("On it: “API keys”");
  expect(box("Completed").value).toBe("Half a line");
});

it("opens a handover that was closed, at the first line still to answer, however far down", async () => {
  hands(7);
  for (let i = 0; i < 6; i++) has(i);
  await mount(App);
  const title = must(root.querySelector<HTMLButtonElement>('[data-hand="u2"] .who-line'), "its title");
  await act(async () => { title.click(); });
  expect(title.getAttribute("aria-expanded")).toBe("false");
  await from("hand:u2");
  expect(focused()).toBe("I have it: “Line 6”");
});

it("asks the writer what came of a meeting above the form, and either answer is one press", async () => {
  met();
  await mount(App);
  const card = must(root.querySelector('[aria-label="After a meeting"]'), "the question");
  expect(card.textContent).toContain("Was it sorted out in Planning?Legal review");
  expect(card.compareDocumentPosition(must(root.querySelector(".composer"), "the form")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // It is asked once on the page.
  expect(root.textContent?.split("Was it sorted out").length).toBe(2);
  await from(`sorted:${LEGAL}`);
  expect(focused()).toBe("Yes, it was sorted out: “Legal review”");
  await click("Yes, it was sorted out: “Legal review”");
  expect(way.get(clearedId(LEGAL))).toBeDefined();
  expect(root.textContent).toContain("Cleared for everyone: “Legal review”");
  expect(focused()).toBe("Undo");
  await click("Undo");
  expect(way.get(clearedId(LEGAL))).toBeUndefined();
  await click("Still in the way after Planning: “Legal review”");
  expect(way.get(stillId(LEGAL))).toBeDefined();
  expect(root.textContent).not.toContain("Was it sorted out");
  expect(document.activeElement).not.toBe(document.body);
});

it("says what did not go through, and asks again", async () => {
  met();
  await mount(App);
  way.fail = Object.assign(new Error("no"), { collabCode: "collab_permission" });
  await click("Still in the way after Planning: “Legal review”");
  expect([...root.querySelectorAll('[role="alert"]')].map(e => e.textContent).join(" ")).toContain("That was not saved.");
  await click("Yes, it was sorted out: “Legal review”");
  expect([...root.querySelectorAll('[role="alert"]')].map(e => e.textContent).join(" ")).toContain("It is still on the list.");
  expect(root.textContent).toContain("Was it sorted out in Planning?");
});

it("says so when it does not wait any more, and takes no restored window anywhere", async () => {
  await mount(App);
  await from(`need:${KEYS}`);
  expect(root.textContent).not.toContain("does not wait for you");
  await late();
  expect(root.textContent).toContain("That does not wait for you any more. It was answered, or it is over.");
  await inRoom(() => { asks(); });
  must(root.querySelector<HTMLElement>("textarea"), "a box").focus();
  await from(`need:${KEYS}`, true);
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
});

it("takes a viewer to the line, with nothing to press and nothing untrue", async () => {
  join(true);
  asks(); met();
  await mount(App);
  expect(root.querySelector('[aria-label="After a meeting"]')).toBeNull();
  await from(`need:${KEYS}`);
  await late();
  expect(root.textContent).toContain("you cannot answer here");
  expect(root.textContent).not.toContain("does not wait for you");
  expect(state.store.get(key(SHARED, "looked"))).toMatchObject({ canWrite: false });
});

it("goes to the form on a check-in day with nothing written yet, and not once it has a check-in", async () => {
  days.put("days", { kind: "days", days: [3], time: "18:00", zone: Intl.DateTimeFormat().resolvedOptions().timeZone, name: "Ben" }, "u2", NOW - DAY);
  state.updates = [feed[0]];
  await mount(App);
  await from("day");
  expect(document.activeElement).toBe(root.querySelector(".composer textarea"));
  await reset();
  Object.assign(state, { context: SHARED, updates: [post("m2", NOW - HOUR, body("- Plan", "", ""), me), ...feed], people: [me, asha, ben].map(p => ({ ...p, role: "member" })) });
  await mount(App);
  await from("day");
  await late();
  expect(root.textContent).toContain("That does not wait for you any more.");
});

it("leaves the widget what it cannot know, and has it drawn again once something is answered", async () => {
  const update = vi.fn(async () => ({})), call = vi.fn(async (_: string) => ({ kind: "list" }));
  Object.assign(mini, { widgets: { update }, call });
  asks();
  await mount(App);
  expect(state.store.get(key(SHARED, "looked"))).toMatchObject({ who: "me1", at: NOW, canWrite: true });
  expect(update).not.toHaveBeenCalled();
  await click("Not me: “API keys”");
  await act(async () => { await new Promise(r => setTimeout(r, 900)); });
  expect(call).toHaveBeenCalledWith("checkin.widget.latest.v1", {});
  expect(update).toHaveBeenCalledWith("latest", { kind: "list" });
});

it("keeps and asks nothing of it in a personal workspace", async () => {
  Object.assign(state, { context: LOCAL });
  await mount(App);
  expect([...state.store.keys()].filter(k => k.endsWith(":looked"))).toEqual([]);
  await from("day");
  expect(button("Yes, it was sorted out: “Legal review”")).toBeUndefined();
});
