// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { goalId, saidId, tiedIn, type GoalsValue, type GoalValue, type SaidValue } from "../src/goals";
import { key } from "../src/service";
import { body, button, click, fake, local, LOCAL, mount, must, post, request, reset, root, saveLocal, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = local(2026, 12, 10, 16), DAY = 86_400_000;
const list = [post("2", NOW - 3_600_000, body("- Shipped the importer", "", "- Waiting on keys"), { id: "u1", name: "Asha" }), post("1", NOW - 7_200_000, body("- Ran interviews\n- Cut a step", "", ""), { id: "me1", name: "Me" })];
const people = [{ id: "u1", name: "Asha", role: "member" }, { id: "me1", name: "Me", role: "member" }];
const mini = fake as unknown as Record<string, unknown>;
const open = (viewer = false) => { const goals = makeRoom<GoalsValue>("goals", { viewer }), way = makeRoom("blockers", { viewer }); joinRooms([goals, way]); return goals; };
let room: ReturnType<typeof open>;
const goal = (more: Partial<GoalValue> = {}): GoalValue => ({ kind: "goal", title: "Finish the sign-up", done: "Six in ten get through", who: { id: "u1", name: "Asha" }, measure: { type: "percent", start: 40, target: 60 }, from: "2026-10-01", to: "2026-12-31", born: NOW - 60 * DAY, name: "Asha", ...more });
const put = (id = "a", more: Partial<GoalValue> = {}) => room.put(goalId(id), goal(more), "u1", NOW - 60 * DAY);
const say = (by: string, ago: number, value: number, more: Partial<SaidValue> = {}, id = "a") => room.put(saidId(id, more.on ?? `s${ago}`, by), { kind: "said", goal: id, at: NOW - ago * DAY, value, sure: "likely", note: "", lines: [], blockers: [], name: "", ...more }, by, NOW - ago * DAY);
const all = () => [...document.querySelectorAll<HTMLElement>("button, input, select, textarea")];
const field = (label: string) => { const l = [...document.querySelectorAll("label")].find(x => x.textContent?.trim().startsWith(label)); return must(l && document.getElementById(l.getAttribute("for") ?? ""), label) as HTMLInputElement; };
const fill = async (label: string, value: string) => { await act(async () => { const el = field(label); el.value = value; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); await settle(); };
const tap = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el, "it").click(); }); await settle(); };
const press = (name: string | RegExp) => tap(all().reverse().find(b => { const n = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""; return typeof name === "string" ? n === name : name.test(n); }));
const item = (name: string) => tap([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(m => m.textContent === name));
const postIt = async () => { await click("Post check-in"); await vi.waitFor(() => { expect(root.textContent).toContain("Check-in posted."); expect(button("Post check-in")?.disabled).toBe(false); }); await settle(); };
const entry = (id: string) => must(root.querySelector<HTMLElement>(`[data-row="${id}"]`), `check-in ${id}`);

// A Portal without receipts, so a check-in goes out in one step.
const answered = must(request.getMockImplementation(), "the stand-in Portal");
beforeEach(() => {
  request.mockImplementation(async (account, method, path, sent) => { if (path.includes("/check-in-operations/")) throw { code: "not_found", message: "No such endpoint." }; return answered(account, method, path, sent); });
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(state, { context: SHARED, updates: list, people });
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); }, delete: async (k: string) => { state.store.delete(k); } };
  room = open();
});
afterEach(async () => { await reset(); delete mini.collab; delete mini.kv; vi.useRealTimers(); });

it("adds a goal, asks for what is missing, and takes it back and brings it again", async () => {
  await mount(App);
  await click("Goals");
  expect(root.textContent).toContain("No goals yet");
  await press("Add a goal");
  await press("Add goal");
  expect(document.body.textContent).toContain("Say in a few words what you want to reach.");
  await fill("What do you want to reach?", "Ten shops");
  await fill("To", "10");
  await fill("Of what?", "shops");
  room.fail = new Error("Offline");
  await press("Add goal");
  expect(field("What do you want to reach?").value).toBe("Ten shops");
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("The goal was not added.");
  room.fail = null;
  await press("Add goal");
  expect(room.entries().map(e => e.value)).toEqual([expect.objectContaining({ title: "Ten shops", measure: { type: "number", start: 0, target: 10, unit: "shops" }, who: { id: "me1", name: "Me" }, from: "2026-10-01", to: "2026-12-31" })]);
  // It opens on its own page.
  expect(root.querySelector("h2")?.textContent).toBe("Ten shops");
  await click("Undo");
  expect(root.textContent).toContain("No goals yet");
});

it("says with a check-in how a goal moved, ties a line and a blocker to it, and shows it under the check-in and on the goal", async () => {
  put(); say("u1", 20, 45);
  await mount(App);
  await type("Completed", "- Cut a step\n- Wrote help");
  await type("Blockers", "- No tester");
  await press(/^Finish the sign-up/);
  expect(document.activeElement?.getAttribute("type")).toBe("number");
  await fill("Where is it now?", "52");
  await press("Not sure");
  await tap(field2("Cut a step")); await tap(field2("No tester"));
  expect(root.querySelector(".goal-say-words")?.textContent).toContain("45% to 52%. Not sure");
  await postIt();
  expect(room.get(saidId("a", "posted", "me1"))?.value).toMatchObject({ value: 52, sure: "maybe", on: "posted", lines: [{ line: "Cut a step" }], blockers: [{ line: "No tester" }] });
  // The form starts again without it.
  expect(root.querySelector(".goal-say[data-on]")).toBeNull();
  const chip = must(entry("posted").querySelector<HTMLElement>(".goal-chip"), "chip");
  expect(chip.textContent).toContain("45% to 52%");
  state.updates = [post("posted", NOW, body("- Cut a step\n- Wrote help", "", "- No tester"), { id: "me1", name: "Me" }), ...list];
  await tap(chip);
  expect(root.querySelector("h2")?.textContent).toBe("Finish the sign-up");
  expect(root.querySelector(".goal-big")?.textContent).toBe("52% of 60%");
  expect(root.querySelector('[aria-labelledby="goal-way"]')?.textContent).toContain("No testerYou, said today");
  expect(root.querySelector(".goal-chart")?.getAttribute("aria-label")).toBe("Finish the sign-up, from 40% to 52%. The goal is 60%.");
  await press("Open the check-in of Today");
  expect(entry("posted").classList.contains("entry-marked")).toBe(true);
});
const field2 = (words: string) => [...document.querySelectorAll<HTMLElement>(".goal-ties label")].find(l => l.textContent === words)?.querySelector("input");

it("leaves a goal out of the check-in unless it was pressed, and posts one that says nothing else", async () => {
  put();
  await mount(App);
  await press(/^Finish the sign-up/);
  await press("Leave this goal out");
  expect(document.activeElement?.classList.contains("goal-say-head")).toBe(true);
  await click("Post check-in");
  expect(root.textContent).toContain("Nothing was posted.");
  await press(/^Finish the sign-up/);
  await postIt();
  expect(room.get(saidId("a", "posted", "me1"))?.value).toMatchObject({ value: 40, sure: "likely" });
});

it("says where a goal is on its page, tied to my latest check-in, and takes it back with Undo", async () => {
  put();
  await mount(App);
  await click("Goals");
  await press("Finish the sign-up");
  await press("Say where it is");
  await fill("Where is it now?", "");
  expect(must(all().find(b => b.textContent === "Save") as HTMLButtonElement, "Save").disabled).toBe(true);
  await fill("Where is it now?", "58");
  await fill("A few words", "Nearly");
  await tap(field2("Ran interviews"));
  await press("Save");
  expect(room.get(saidId("a", "1", "me1"))?.value).toMatchObject({ value: 58, on: "1", note: "Nearly", lines: [{ line: "Ran interviews" }] });
  await click("Undo");
  expect(room.get(saidId("a", "1", "me1"))).toBeUndefined();
  expect(root.textContent).toContain("Nothing said yet.");
});

it("keeps what a teammate changed in a goal while my form for it was open, and asks where we changed the same part", async () => {
  put();
  await mount(App);
  await click("Goals");
  await press("Finish the sign-up");
  await press("More for “Finish the sign-up”"); await item("Change this goal");
  await fill("What do you want to reach?", "Finish the sign-up on phones");
  await act(async () => { put("a", { measure: { type: "percent", start: 40, target: 75 }, done: "Three in four" }); });
  await settle();
  await press("Save");
  expect(room.get(goalId("a"))?.value).toMatchObject({ title: "Finish the sign-up on phones", measure: { target: 75 }, done: "Three in four" });

  await press("More for “Finish the sign-up on phones”"); await item("Change this goal");
  await fill("What do you want to reach?", "Finish it on phones");
  await act(async () => { put("a", { title: "Sign up in a minute" }); });
  await settle();
  await press("Save");
  expect(room.get(goalId("a"))?.value).toMatchObject({ title: "Sign up in a minute" });
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("Somebody else changed the same part");
  expect(field("What do you want to reach?").value).toBe("Finish it on phones");
  await press("Save");
  expect(room.get(goalId("a"))?.value).toMatchObject({ title: "Finish it on phones" });
});

it("leaves a teammate's change of a goal alone when mine is taken back after it", async () => {
  put();
  await mount(App);
  await click("Goals");
  await press("Finish the sign-up");
  await press("More for “Finish the sign-up”"); await item("Delete this goal");
  await act(async () => { put("a", { title: "Finish the sign-up, on phones too" }); }); // Asha puts it back and rewords it
  await settle();
  await click("Undo");
  expect(room.get(goalId("a"))).toMatchObject({ by: "u1", value: { title: "Finish the sign-up, on phones too" } });
  expect(root.textContent).toContain("It was not put back. Somebody changed this goal since, so it stays as it is now.");
});

it("finishes a goal, carries one on from where it is, opens it again and deletes it, each with Undo", async () => {
  put(); say("u1", 1, 60);
  await mount(App);
  await click("Goals");
  await press("Finish the sign-up");
  await press("Finish or carry on");
  await fill("A few words to close it", "Worth it");
  await press("Finish it");
  expect(room.get(goalId("a"))?.value).toMatchObject({ end: { how: "reached", note: "Worth it", name: "Me" } });
  expect(root.querySelector(".goal-end")?.textContent).toContain("“Worth it”");
  expect(button("Say where it is")).toBeUndefined();
  await click("Undo");
  expect(room.get(goalId("a"))?.value).not.toHaveProperty("end");
  say("u1", 0.5, 52);
  await settle();
  await press("More for “Finish the sign-up”"); await item("Finish or carry on");
  await press("Carry it on");
  const next = must(room.entries().find(e => e.value.kind === "goal" && e.value.was === "a"), "the next one");
  expect(next.value).toMatchObject({ from: "2027-01-01", to: "2027-03-31", measure: { start: 52, target: 60 } });
  expect(root.textContent).toContain("It goes on here.");
  await press("October to December");
  expect(root.querySelector(".goal-end")?.textContent).toContain("Carried on");
  await press("More for “Finish the sign-up”"); await item("Open it again");
  await press("More for “Finish the sign-up”"); await item("Delete this goal");
  expect(room.get(goalId("a"))?.value).toMatchObject({ gone: NOW });
  expect(root.textContent).toContain("“Finish the sign-up” is deleted.");
  await click("Undo");
  expect(room.get(goalId("a"))?.value).not.toHaveProperty("gone");
  expect(root.querySelector("h2")?.textContent).toBe("Finish the sign-up");
});

it("does not write over what somebody else changed in the same moment", async () => {
  put();
  await mount(App);
  await click("Goals");
  await press("Finish the sign-up");
  await press("More for “Finish the sign-up”"); await item("Change this goal");
  await fill("What do you want to reach?", "Mine");
  put("a", { title: "Theirs" });
  const update = room.update.getMockImplementation();
  room.update.mockImplementationOnce(async () => { throw Object.assign(new Error("x"), { collabCode: "collab_conflict" }); });
  await press("Save");
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("Somebody changed this goal in the same moment.");
  expect(room.get(goalId("a"))?.value).toMatchObject({ title: "Theirs" });
  if (update) room.update.mockImplementation(update);
});

it("points out a quiet goal once, and leads to saying where it is", async () => {
  put(); say("u1", 20, 45);
  await mount(App);
  expect(root.querySelector(".goal-hush")?.textContent).toContain("Nobody has talked about this goal for 20 days");
  await click("Dismiss");
  expect(root.querySelector(".goal-hush")).toBeNull();
  const store = new Map(state.store);
  await reset();
  Object.assign(state, { context: SHARED, updates: list, people, store });
  await mount(App);
  expect(root.querySelector(".goal-hush")).toBeNull();
  // On the page it is still marked, calmly.
  await click("Goals");
  expect(root.querySelector(".goal-tile .goal-quiet")?.textContent).toBe("Nobody has talked about it for 20 days");
});

it("lets a viewer read all of it and change nothing, and says when it cannot be opened", async () => {
  room = open(true); put(); say("u1", 2, 50, { note: "Good week", blockers: tiedIn("- Waiting on keys") });
  await mount(App);
  expect(root.querySelector(".goal-says")).toBeNull();
  await click("Goals");
  expect(button("Add a goal")).toBeUndefined();
  await press("Finish the sign-up");
  expect(root.textContent).toContain("Good week");
  expect(root.querySelector('[aria-labelledby="goal-way"]')?.textContent).toContain("Waiting on keys");
  for (const no of ["Say where it is", "More for “Finish the sign-up”"]) expect(button(no)).toBeUndefined();
  await reset();
  Object.assign(state, { context: SHARED, updates: list, people });
  joinRooms([room]);
  (mini.collab as { room: unknown }).room = async (name: string) => { if (name === "goals") throw new Error("Not now"); return new Promise(() => {}); };
  await mount(App);
  await click("Goals");
  expect(root.textContent).toContain("Goals could not be opened. Not now");
  expect(button("Try again")).toBeDefined();
});

it("keeps one's own goals on this device, takes a check-in back with what it said, and leaves what it cannot read", async () => {
  Object.assign(state, { context: LOCAL });
  saveLocal([post("o1", NOW - DAY, body("- One", "", ""))]);
  state.store.set(key(LOCAL, "goals"), [{ id: goalId("a"), value: goal({ who: null }), at: NOW - 9 * DAY }]);
  await mount(App);
  await type("Completed", "- Two");
  await press(/^Finish the sign-up/);
  await fill("Where is it now?", "44");
  await click("Post check-in");
  const kept = () => (state.store.get(key(LOCAL, "goals")) as { value: GoalsValue }[]).filter(e => e.value.kind === "said");
  expect(kept()).toMatchObject([{ value: { value: 44 } }]);
  await click("Undo");
  expect(kept()).toEqual([]);
  expect(root.querySelector(".goal-say[data-on]")?.textContent).toContain("40% to 44%");
  await reset();
  state.store.set(key(LOCAL, "goals"), { odd: true });
  await mount(App);
  await click("Goals");
  expect(root.textContent).toContain("could not be read");
  expect(button("Add a goal")).toBeUndefined();
});

it("uses a goal the project has on the Dashboard, shows how it stands there, and lets it go again", async () => {
  const { cap, call } = mini as { cap: (n: string, op: string, a?: unknown) => Promise<unknown>; call: unknown };
  const board = { place: "Launch", goals: [{ goal: "d1", title: "Paying customers", at: "12 of 28 customers", percent: 42, due: "2027-01-15", reached: false }, { goal: "d2", title: "Win back Harbor", at: "Not done yet", reached: false }] };
  mini.cap = async (n: string, op: string, a?: unknown) => n === "actions.invoke" ? { actions: [{ id: "dashboard.team.list.v1" }] } : cap(n, op, a);
  mini.call = async (action: string) => action === "dashboard.team.list.v1" ? { ...board, place: room.scope.label.project } : {};
  try {
    await mount(App);
    await click("Goals"); await settle();
    await press("Add a goal");
    expect([...document.querySelectorAll(".goal-other")].map(b => b.textContent)).toEqual(["Paying customersOn the Dashboard. 12 of 28 customersUse it", "Win back HarborOn the Dashboard. Not done yetUse it"]);
    await press(/^Paying customers/);
    expect(field("What do you want to reach?").value).toBe("Paying customers");
    expect(document.querySelector(".goal-linked")?.textContent).toContain("Its number there is still moved there.");
    await press("Add goal");
    expect(room.entries().map(e => e.value)).toEqual([expect.objectContaining({ title: "Paying customers", link: { app: "dashboard", id: "d1", title: "Paying customers" }, measure: { type: "percent", start: 0, target: 100 }, from: "2026-12-10", to: "2027-01-15" })]);
    expect(root.querySelector(".goal-there")?.textContent).toContain("On the Dashboard: 12 of 28 customers.");
    await press("Say where it is"); await press("Take 42%");
    expect(field("Where is it now?").value).toBe("42");
    await press("Cancel");
    // It is not offered twice, and it can be let go.
    await press("All goals"); await press("Add a goal");
    expect(document.querySelectorAll(".goal-other")).toHaveLength(1);
    await press("Cancel"); await press("Paying customers"); await press(/^More for/); await item("Change this goal"); await press(/^Do not link it/); await press("Save");
    expect(room.entries()[0]?.value).not.toHaveProperty("link");
    expect(root.querySelector(".goal-there")).toBeNull();
  } finally { Object.assign(mini, { cap, call }); }
});

it("takes a goal handed over on Home into the form, and opens it when it is used here already", async () => {
  let hand: (p: unknown) => void = () => {};
  const was = mini.onViewParams;
  mini.onViewParams = (cb: typeof hand) => { const before = hand; hand = p => { before(p); cb(p); }; return () => {}; };
  const give = async (at: number) => { await act(async () => { hand({ goalFromHome: { id: "h1", title: "Open the beta", day: "2027-01-15" }, at }); }); await settle(); };
  try {
    await mount(App);
    await give(NOW);
    expect(document.querySelector(".goal-linked")?.textContent).toContain("Open the beta on Home");
    expect(room.entries()).toEqual([]);
    await press("Add goal");
    expect(room.entries()[0]?.value).toMatchObject({ link: { app: "home", id: "h1" }, to: "2027-01-15" });
    expect(root.querySelector(".goal-there")?.textContent).toContain("It is on Home too. Home counts the finished work. What is said here is shown beside it.");
    await click("Check-ins");
    await give(NOW + 1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(root.querySelector("h2")?.textContent).toBe("Open the beta");
    expect(room.entries()).toHaveLength(1);
  } finally { mini.onViewParams = was; }
});

it("keeps several goals to one row in the form, and opens it again for a check-in that says something of one", async () => {
  put(); put("b", { title: "Ten shops" });
  await mount(App);
  const form = () => must(root.querySelector<HTMLElement>(".goal-says"), "the step");
  expect(form().textContent).toBe("Goals2 on the way. Say how one moved, if you like.");
  await tap(form().querySelector("button"));
  expect(form().querySelectorAll(".goal-say")).toHaveLength(2);
  expect(form().contains(document.activeElement)).toBe(true);
  await press(/^Ten shops/); await fill("Where is it now?", "44");
  await type("Completed", "- One");
  await postIt();
  expect(room.entries().filter(e => e.value.kind === "said")).toHaveLength(1);
});

it("opens at the place a row of the launcher or of a widget names, and not again when a window is put back", async () => {
  put();
  let go: (p: unknown, h?: unknown) => void = () => {};
  const was = mini.onViewParams;
  mini.onViewParams = (cb: typeof go) => { const before = go; go = (p, h) => { before(p, h); cb(p, h); }; return () => {}; };
  const send = async (p: unknown, h?: unknown) => { await act(async () => { go(p, h); }); await settle(); };
  const tab = () => root.querySelector('.viewbar [aria-selected="true"]')?.textContent;
  try {
    await mount(App);
    await send({ place: "goals", goal: "a" });
    expect([tab(), root.querySelector("h2")?.textContent]).toEqual(["Goals", "Finish the sign-up"]);
    await send({ place: "highlights" }); expect(tab()).toBe("Highlights");
    await send({ place: "calendar" }); expect(tab()).toBe("Calendar");
    await send({ place: "page" }); expect(tab()).toBe("Page to share");
    await send({ place: "goals" }, { resume: true }); expect(tab()).toBe("Page to share");
    await send({ place: "write" }); await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("TEXTAREA"));
    expect(tab()).toBe("Check-ins");
  } finally { mini.onViewParams = was; }
});
