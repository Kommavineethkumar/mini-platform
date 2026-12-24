// @vitest-environment happy-dom
// A check-in day, a round and a question while somebody is away by Schedule, as one person sees it. With real people:
// two-people.away.integration.test.tsx.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askId } from "../src/askHelp";
import { KEY, type DaysValue } from "../src/checkinDays";
import { type RoomValue, wayKey } from "../src/openBlockers";
import type { TalkValue } from "../src/replies";
import { dayStart, type RoundValue } from "../src/round";
import { body, button, cap, click, fake, mount, must, post, reset, root, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

// 14 December 2026 is a Monday.
const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime(), NOW = at(14, 9), zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const asha = { id: "u1", name: "Asha" }, rico = { id: "u2", name: "Rico" }, sam = { id: "u3", name: "Sam" }, me = { id: "me1", name: "Me" };
const feed = [post("a1", at(14, 8), body("- Demo", "", ""), asha), post("m1", at(14, 7), body("- Plan", "", "- Legal review"), me), post("r0", at(9, 8), body("- Old", "", ""), rico), post("s0", at(9, 7), body("- Old", "", ""), sam)];
const RICO = { person: "Rico", from: "2026-12-10", to: "2026-12-15", cover: "Sam" }, WED = new Date(at(16, 9)).toLocaleDateString(undefined, { weekday: "long" });
const mini = fake as unknown as Record<string, unknown>, call = mini.call;
let answer: unknown, asked: unknown[], days: ReturnType<typeof makeRoom<DaysValue>>, round: ReturnType<typeof makeRoom<RoundValue>>, way: ReturnType<typeof makeRoom<RoomValue>>;
const join = (viewer = false) => {
  days = makeRoom<DaysValue>("days", { viewer }); round = makeRoom<RoundValue>("round", { viewer }); way = makeRoom<RoomValue>("blockers", { viewer });
  joinRooms([days, round, way, makeRoom<TalkValue>("replies", { viewer })], () => {});
  days.put(KEY, { kind: "days", days: [1], time: "11:00", zone, name: "Asha" }, "u1", at(7, 9));
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  Object.assign(state, { context: SHARED, updates: feed, people: [me, asha, rico, sam].map(p => ({ ...p, role: "member" })) });
  answer = { events: [], away: [RICO] }; asked = [];
  mini.cap = async (name: string, op: string, a: never) => name === "actions.invoke" && op === "list" ? { actions: [{ id: "schedule.events.list.v1" }] } : cap(name, op, a);
  mini.call = async (action: string, input: unknown) => { if (action !== "schedule.events.list.v1") throw new Error("no"); asked.push(input); if (answer instanceof Error) throw answer; return structuredClone(answer); };
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); }, delete: async () => {} };
  join();
});
afterEach(async () => { await reset(); mini.cap = cap; mini.call = call; delete mini.collab; delete mini.kv; vi.useRealTimers(); vi.restoreAllMocks(); });

const line = () => root.querySelector(".days .who-line")?.textContent;
const inRoom = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
const page = () => must(root.querySelector<HTMLElement>(".round"), "the round");
const chip = async (name: string) => { await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>(".pick button")].find(b => b.textContent === name), `chip ${name}`).click(); }); await settle(); };

it("the day's line names who is away and does not wait for them, and the lists say who covers", async () => {
  await mount(App);
  expect(line()).toBe(`You and Asha have checked in, 1 to go. Rico is away until ${WED}.`);
  await act(async () => { must(root.querySelector<HTMLElement>(".days .who-line"), "line").click(); });
  const lists = Object.fromEntries([...root.querySelectorAll(".days .who-lists > div")].map(d => [d.querySelector("dt")?.textContent, d.querySelector("dd")?.textContent]));
  expect(lists).toEqual({ "Checked in": "You, Asha", "Not yet": "Sam", Away: `Rico (until ${WED}, Sam covers)` });
  // Only who is away is asked for, and as few events as Schedule can give.
  expect(asked).toEqual([{ from: "2026-12-07", to: "2027-01-06", limit: 1 }]);
});

it.each<[string, () => void, string]>([
  ["a refused read", () => { answer = new Error("no"); }, "2 to go."],
  ["an older Schedule", () => { answer = { events: [] }; }, "2 to go."],
  ["a locked Mini", () => { answer = { away: [RICO], problem: "Mini is locked." }; }, "2 to go."],
  ["no Schedule", () => { mini.cap = cap; }, "2 to go."],
  ["two people of one name", () => { state.people = [...state.people as object[], { id: "u9", name: "Rico", role: "member" }]; }, "3 to go."],
  ["people who cannot be read", () => { state.people = new Error("no"); }, "2 to go of those who checked in lately."],
])("is as it was with %s", async (_, set, left) => {
  set();
  await mount(App);
  expect(line()).toBe(`You and Asha have checked in, ${left}`);
  await click("Ask a teammate about “Legal review”");
  await chip("Rico");
  expect(root.textContent).not.toMatch(/ is away|· away/);
});

it("hears of days that are taken back when the page is shown again", async () => {
  await mount(App);
  answer = { events: [] };
  await send("visibility", false); await send("visibility", true);
  expect(line()).toBe("You and Asha have checked in, 2 to go.");
});

it("asks nothing of me while I am away, and I can write one all the same", async () => {
  state.updates = feed.filter(u => u.id !== "m1");
  answer = { events: [], away: [{ person: "Me", from: "2026-12-14", to: "2026-12-15", yours: true }] };
  await mount(App);
  expect(line()).toBe(`You are away until ${WED}. Asha has checked in, 2 to go.`);
  expect(button("Not today")).toBeUndefined();
  await click("Write one anyway");
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
});

it("says in one line what happened meanwhile when I am back", async () => {
  state.updates = feed.filter(u => u.id !== "m1");
  answer = { events: [], away: [{ person: "Me", from: "2026-12-08", to: "2026-12-11", yours: true }] };
  await mount(App);
  expect(root.querySelector(".days")?.textContent).toContain("While you were away, Sam and Rico checked in.");
});

it("a round passes over who is away, says so, and takes them when they are here after all", async () => {
  await mount(App);
  await click("Go round together");
  const v = () => must(round.get("round")?.value, "the round");
  expect(v().stops.map(s => s.name)).toEqual(["Me", "Asha", "Rico", "Sam"]);
  expect(page().textContent).toContain("Next: Asha");
  expect(page().textContent).not.toContain("is away until");
  await click("Next");
  expect(page().textContent).toContain(`Rico is away until ${WED}. The round passes over their turn.`);
  expect(page().textContent).toContain("Next: Sam");
  await click("Next");
  expect(v()).toMatchObject({ at: 3, passed: ["u2"] });
  // The leader's page keeps it in reach, and says when they have come.
  await inRoom(() => { round.meet({ client: "w-u2", ...rico, role: "member", live: { round: v().id } }); });
  expect(page().textContent).toContain("Rico is here after all.");
  await click("Take Rico’s turn now");
  expect(v().stops.map(s => s.name)).toEqual(["Me", "Asha", "Sam", "Rico"]);
  expect(v()).toMatchObject({ at: 3, far: 3 });
  expect(v().passed).toBeUndefined();
  expect(page().querySelector(".round-name")?.textContent).toBe("Rico");
  expect(page().textContent).not.toContain("after all");
  expect(document.activeElement?.closest(".round")).toBe(page());
});

it("who only follows reads why, with nothing to press", async () => {
  join(true);
  await mount(App);
  await inRoom(() => { round.put("round", { kind: "round", id: "r1", since: dayStart(NOW), stops: [asha, rico, sam], at: 0, far: 0, name: "Asha" }, "u1", NOW); round.meet({ client: "w-u1", ...asha, role: "member", live: { round: "r1" } }); });
  await click("Join the round");
  expect(page().textContent).toContain(`Rico is away until ${WED}.`);
  expect(button("Take Rico’s turn now")).toBeUndefined();
});

it("asking about an open blocker says who is away before it is sent, and offers who covers", async () => {
  await mount(App);
  await click("Ask a teammate about “Legal review”");
  await chip("Rico · away");
  const box = () => must(root.querySelector(".way .way-choose"), "the choice");
  expect(box().querySelector('.ask-line [role="status"]')?.textContent).toBe(`Rico is away until ${WED}. Sam covers.`);
  await click("Ask Sam instead of Rico about “Legal review”");
  expect(box().querySelector(".ask-line")).toBeNull();
  expect(document.activeElement).toBe(button("Ask Sam"));
  await click("Ask Sam");
  expect(way.get(askId(wayKey("me1", "legal review"), "u3"))).toBeDefined();
  expect(way.get(askId(wayKey("me1", "legal review"), "u2"))).toBeUndefined();
});

it("they can still be asked, and the line under the form says it too before the check-in is posted", async () => {
  await mount(App);
  await type("Blockers", "API keys");
  await click("Ask a teammate about this");
  await chip("Rico · away");
  const form = () => must(root.querySelector(".ask-for"), "the line under the form").textContent;
  expect(form()).toContain("Rico is asked about “API keys” when you post.");
  expect(form()).toContain(`Rico is away until ${WED}. Sam covers.`);
  await click("Ask Sam instead of Rico about “API keys”");
  expect(form()).toContain("Sam is asked about “API keys” when you post.");
  expect(form()).not.toContain("is away");
});
