// @vitest-environment happy-dom
// Bringing a blocker to a meeting, as each side sees it. With real people and a real Schedule: two-people.meet.integration.test.tsx.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askId } from "../src/askHelp";
import { clearedId, helpId, type RoomValue, wayKey } from "../src/openBlockers";
import { meetId, stillId } from "../src/meet";
import type { TalkValue } from "../src/replies";
import { body, button, cap, click, fake, local, LOCAL, mount, must, post, reset, root, saveLocal, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

// Monday noon.
const NOW = local(2026, 12, 14, 12), HOUR = 3_600_000, DAY = 24 * HOUR;
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" }, me = { id: "me1", name: "Me" };
const feed = [post("a1", NOW - 3 * HOUR, body("- Demo", "", "- API keys"), asha), post("m1", NOW - DAY, body("- Plan", "", "- Legal review"), me)];
const KEYS = wayKey("u1", "api keys"), LEGAL = wayKey("me1", "legal review");
const at = local(2026, 12, 17, 10), plan = { event: "plan", day: "2026-12-17", title: "Planning", start: at, end: at + HOUR };
const planned = { id: "plan", title: "Planning", start: "2026-12-17T10:00", end: "2026-12-17T11:00", day: "2026-12-17", people: ["Ben"], yours: true };
const clock = new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " "), WHEN = `Planning, Thursday ${clock}`;
const mini = fake as unknown as Record<string, unknown>;
const ordinary = must(cap.getMockImplementation(), "the stand-in host"), plainCall = mini.call, plainUi = mini.ui;
let way: ReturnType<typeof makeRoom<RoomValue>>, asked: unknown[], answer: (person: string) => unknown, schedule: boolean;
const openView = vi.fn();
const join = (viewer = false) => { way = makeRoom<RoomValue>("blockers", { viewer }); joinRooms([way, makeRoom<TalkValue>("replies", { viewer })]); };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  Object.assign(state, { context: SHARED, updates: feed, people: [me, asha, ben].map(p => ({ ...p, role: "member" })) });
  asked = []; schedule = true; answer = () => ({ own: true, events: [planned] });
  openView.mockReset();
  cap.mockImplementation(async (name, op, a) => name === "actions.invoke" ? { actions: [{ id: "teamboard.tasks.list.v1" }, ...(schedule ? [{ id: "schedule.events.list.v1" }] : [])] } : ordinary(name, op, a));
  mini.call = async (action: string, input: { person: string }) => { if (action !== "schedule.events.list.v1") return (plainCall as () => unknown)(); asked.push(input); return answer(input.person); };
  mini.ui = { setTitle() {}, openView };
  join();
});
afterEach(async () => { await reset(); cap.mockImplementation(ordinary); mini.call = plainCall; mini.ui = plainUi; delete mini.collab; vi.useRealTimers(); vi.restoreAllMocks(); });

const row = (words: string) => must([...root.querySelectorAll<HTMLElement>(".way .way-row:not(.need-row)")].find(r => r.textContent?.includes(words)), `the row of ${words}`);
const inRoom = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
const brings = (who: { id: string; name: string }, m = plan, of = me, words = "legal review") => way.put(meetId(wayKey(of.id, words), who.id), { kind: "meet", who: of.id, words, name: who.name, ...m }, who.id, NOW - HOUR);
const helps = () => way.put(helpId(KEYS, "me1"), { kind: "help", who: "u1", words: "api keys", name: "Me" }, "me1", NOW - HOUR);
const errors = () => [...root.querySelectorAll('[role="alert"]')].map(e => e.textContent).join(" ");
const links = (el: ParentNode) => [...el.querySelectorAll("button")].map(b => b.textContent);
const PICK = `Talk about “Legal review” in ${WHEN}`;

it("asks Schedule only when pressed for, tells everyone the one that is picked, and takes it back", async () => {
  await mount(App);
  expect(asked).toEqual([]);
  // The writer's row is as long as it was: the choice waits where they already look for help.
  expect(links(row("Legal review"))).toEqual(["Ask a teammate", "Mark cleared"]);
  await click("Ask a teammate about “Legal review”");
  // Choosing a teammate asks who is away, and for nobody's meetings.
  const daysAway = { from: "2026-12-07", to: "2027-01-06", limit: 1 };
  expect(asked).toEqual([daysAway]);
  await click("Talk about “Legal review” in a meeting");
  expect(asked).toEqual([daysAway, { from: "2026-12-14", to: "2027-01-10", limit: 100, person: "me1" }]);
  expect(row("Legal review").textContent).toContain("Everyone in Launch sees which meeting you pick, and it goes on what to talk about there.");
  expect(row("Legal review").textContent).toContain(`Thursday ${clock}, with you`);
  expect(document.activeElement).toBe(button(PICK));
  await click(PICK);
  expect(way.get(meetId(LEGAL, "me1"))?.value).toEqual({ kind: "meet", who: "me1", words: "legal review", name: "Me", ...plan });
  expect(row("Legal review").textContent).toContain(`To talk about in ${WHEN}`);
  expect(document.activeElement).toBe(button("Open Planning with “Legal review”"));
  expect(openView).not.toHaveBeenCalled();

  await click("Open Planning with “Legal review”");
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "plan", day: "2026-12-17", talk: "Legal review" } });
  // It is brought once: the choice is not offered again until it is taken back.
  await click("Ask a teammate about “Legal review”");
  expect(button("Talk about “Legal review” in a meeting")).toBeUndefined();
  await click("Cancel");
  await click("Take back that “Legal review” is talked about in Planning");
  expect(way.entries()).toEqual([]);
  expect(row("Legal review").textContent).not.toContain("Planning");
  expect(document.activeElement).toBe(button("Mark cleared: “Legal review”"));
});

it("lets whoever helps bring it, looks at the writer's meetings too, and says whose words they are", async () => {
  helps();
  answer = person => ({ own: true, events: person === "u1" ? [planned, { ...planned, id: "x", title: "Dentist", private: true }, { ...planned, id: "y", title: "A private event", busy: true }] : [] });
  await mount(App);
  expect(links(row("API keys"))).toEqual(["Talk about it in a meeting", "Stop helping"]);
  await click("Talk about “API keys” in a meeting");
  expect(asked.map(a => (a as { person: string }).person)).toEqual(["me1", "u1"]);
  expect(row("API keys").textContent).toContain("with Asha");
  for (const hidden of ["Dentist", "private event"]) expect(root.textContent).not.toContain(hidden);
  await click(`Talk about “API keys” in ${WHEN}`);
  expect(links(row("API keys"))).toEqual(["Open it with the words", "Take it back", "Stop helping"]);
  await click("Open Planning with “API keys”");
  expect(openView).toHaveBeenCalledWith(expect.objectContaining({ params: { eventId: "plan", day: "2026-12-17", talk: "Asha: API keys" } }));
});

it("puts it on the meeting's own list with the same press, and takes it off there too", async () => {
  const list: unknown[] = [];
  let points = (_: string): unknown => ({ added: true, id: "p~k~me1", version: 4 });
  cap.mockImplementation(async (name, op, a) => name === "actions.invoke" ? { actions: ["schedule.events.list.v1", "schedule.meeting.point.add.v1", "schedule.meeting.point.undo.v1"].map(id => ({ id })) } : ordinary(name, op, a));
  const events = mini.call as (action: string, input: unknown) => unknown;
  mini.call = async (action: string, input: unknown) => { if (!action.startsWith("schedule.meeting.point.")) return events(action, input); list.push([action.split(".")[3], input]); return points(action); };
  const pick = async () => { await click("Ask a teammate about “Legal review”"); await click("Talk about “Legal review” in a meeting"); await click(PICK); await settle(); };
  await mount(App);
  await pick();
  expect(list).toEqual([["add", { key: "plan", start: at, text: "Legal review", expectedWorkspace: SHARED.workspace }]]);
  expect(way.get(meetId(LEGAL, "me1"))?.value).toMatchObject({ event: "plan", point: { id: "p~k~me1", version: 4, added: true } });
  // It is there, so nothing is left to add by hand.
  expect(links(row("Legal review"))).toEqual(["Open it", "Take it back", "Ask a teammate", "Mark cleared"]);
  points = () => ({ removed: false, message: "Somebody did something with it since, so it stays on the list." });
  await click("Take back that “Legal review” is talked about in Planning"); await settle();
  expect(list[1]).toEqual(["undo", { id: "p~k~me1", version: 4, expectedWorkspace: SHARED.workspace }]);
  expect(way.entries()).toEqual([]);
  expect(errors()).toContain("Somebody did something with it since");
  // Refused: everyone still knows the meeting, and the words can be added by hand.
  points = () => ({ added: false, message: "That list is full, so nothing was added. Remove a point there first." });
  await pick();
  expect(errors()).toContain("That list is full");
  expect(links(row("Legal review"))).toContain("Open it with the words");
  // The same words were there before, from somebody else: taking this back leaves them.
  await click("Take back that “Legal review” is talked about in Planning"); await settle();
  points = () => ({ added: false, id: "p~k~u2" });
  await pick();
  expect(links(row("Legal review"))).toContain("Open it");
  const sent = list.length;
  await click("Take back that “Legal review” is talked about in Planning"); await settle();
  expect(list).toHaveLength(sent);
  expect(errors()).toBe("");
});

it("offers nothing to somebody who neither wrote it nor helps, nor where Schedule is not here", async () => {
  await mount(App);
  expect(links(row("API keys"))).toEqual(["I can help"]);
  await reset();
  Object.assign(state, { context: SHARED, updates: feed, people: [me, asha, ben].map(p => ({ ...p, role: "member" })) });
  schedule = false; helps(); brings(ben);
  await mount(App);
  expect(links(row("API keys"))).toEqual(["Stop helping"]);
  // Where it will be talked about is readable all the same.
  expect(row("Legal review").textContent).toContain(`Ben brings it to ${WHEN}`);
  expect(links(row("Legal review"))).toEqual(["Ask a teammate", "Mark cleared"]);
  await click("Ask a teammate about “Legal review”");
  expect(root.textContent).not.toContain("Needs more than an answer?");
});

it("shows a viewer where it will be talked about, to open and nothing else", async () => {
  join(true); brings(ben);
  await mount(App);
  expect(links(row("Legal review"))).toEqual(["Open it"]);
  await click("Open Planning: “Legal review”");
  expect(openView.mock.calls).toEqual([[{ app: "dev.mini.schedule", view: "main", params: { eventId: "plan", day: "2026-12-17" } }]]);
});

it("tells the writer when a teammate brings it, and asks what came of it once the meeting is over", async () => {
  await mount(App);
  await inRoom(() => { brings(ben); });
  expect(row("Legal review").textContent).toContain(`Ben brings it to ${WHEN}`);
  expect(root.querySelector(".way > .sr-only[role=status]")?.textContent).toBe(`Ben brings “Legal review” to ${WHEN}`);
  expect(button("Take back that “Legal review” is talked about in Planning")).toBeUndefined();
  // Taken back, it is not left in what a screen reader finds either.
  await inRoom(() => { void way.remove(meetId(LEGAL, "u2")); });
  expect(root.textContent).not.toContain("Planning");
  await inRoom(() => { brings(ben); });
  vi.setSystemTime(plan.end + 1000);
  await inRoom(() => way.say("change", {}));
  expect(row("Legal review").textContent).toContain("Was it sorted out in Planning?");
  expect(row("Legal review").textContent).not.toContain("brings it to");
  expect(links(row("Legal review"))).toEqual(["Still in the way", "Ask a teammate", "Mark cleared"]);
  await click("Still in the way after Planning: “Legal review”");
  expect(way.get(stillId(LEGAL))?.value).toMatchObject({ kind: "still", until: plan.end });
  expect(row("Legal review").textContent).not.toContain("Planning");
  expect(document.activeElement).toBe(button("Mark cleared: “Legal review”"));
});

it("is cleared with the button that was always there, and nobody else is asked", async () => {
  vi.setSystemTime(plan.end + HOUR);
  brings(ben); brings(ben, plan, asha, "api keys");
  await mount(App);
  expect(row("API keys").textContent).not.toContain("Planning");
  await click("Mark cleared: “Legal review”");
  expect(way.get(clearedId(LEGAL))).toBeDefined();
  expect(root.textContent).not.toContain("Was it sorted out");
});

it("says so when Schedule does not answer or has nothing, and tries again", async () => {
  helps();
  answer = () => { throw Object.assign(new Error("Denied"), { code: "request_denied" }); };
  await mount(App);
  await click("Talk about “API keys” in a meeting");
  expect(row("API keys").textContent).toContain("Schedule did not answer, or you did not let Check-ins read it.");
  expect(document.activeElement).toBe(button("Try again"));
  answer = () => ({ own: true, events: [] });
  await click("Try again");
  expect(row("API keys").textContent).toContain("No shared meeting in the next four weeks has you or Asha on it with somebody else.");
  await click("Open Schedule");
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main" });
  await act(async () => { must(button("Open Schedule"), "Open Schedule").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(root.querySelector(".meet-pick")).toBeNull();
  expect(document.activeElement).toBe(button("Talk about “API keys” in a meeting"));
});

it("says what did not go through, and never that words were copied when they were not", async () => {
  helps();
  await mount(App);
  await click("Talk about “API keys” in a meeting");
  way.fail = new Error("No.");
  await click(`Talk about “API keys” in ${WHEN}`);
  expect(errors()).toContain("The others were not told about the meeting.");
  expect(document.activeElement).toBe(button("Talk about “API keys” in a meeting"));
  way.fail = null;
  await click("Talk about “API keys” in a meeting");
  await click(`Talk about “API keys” in ${WHEN}`);
  openView.mockImplementation(() => { throw new Error("It is turned off."); });
  await click("Open Planning with “API keys”");
  expect(errors()).toContain("Could not open Schedule. It is turned off.");
});

it("tells whoever is asked about it that a meeting is coming", async () => {
  way.put(askId(KEYS, "me1"), { kind: "ask", who: "u1", words: "api keys", name: "Asha", to: "me1", toName: "Me", on: "a1" }, "u1", NOW - HOUR);
  brings(asha, plan, asha, "api keys");
  await mount(App);
  expect(root.querySelector(".needs")?.textContent).toContain(`to talk about in ${WHEN}`);
});

it("keeps long names whole and leaves out an entry that does not say all of it", async () => {
  const title = "Q".repeat(120);
  brings(ben, { ...plan, title });
  way.put(meetId(KEYS, "u2"), { kind: "meet", who: "u1", words: "api keys", name: "Ben", event: "e" } as unknown as RoomValue, "u2", NOW);
  await mount(App);
  expect(row("Legal review").textContent).toContain(title);
});

it("shows none of it in a personal workspace", async () => {
  Object.assign(state, { context: LOCAL });
  saveLocal(feed);
  await mount(App);
  expect(root.querySelector(".way")).toBeNull();
  expect(root.textContent).not.toContain("in a meeting");
});
