// @vitest-environment happy-dom
// "Remind me to check in" on the page: the dialog, the one offer, and what a press on the card does.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonId, CARD_ID } from "../src/remind";
import { bookKey } from "../src/remindRun";
import { body, box, button, cap, click, LOCAL, mount, must, post, reset, root, saveLocal, settle, SHARED, state, type } from "./labsHarness";

const h = vi.hoisted(() => ({ calls: [] as unknown[][], opened: [] as unknown[], said: [] as string[], action: new Set<(e: { id: string; action: string }) => unknown>(), answer: { place: null } as unknown }));
vi.mock("@mini/sdk", async original => {
  const { fake } = await import("./labsHarness");
  return { ...await original<object>(), mini: new Proxy(fake, { get: (t, k) => k === "ui" ? { setTitle() {}, openView: (o: unknown) => { h.opened.push(o); }, toast: (s: string) => { h.said.push(s); } }
    : k === "kv" ? state.context === SHARED ? undefined : { get: async (key: string) => structuredClone(state.store.get(key)), set: async (key: string, v: unknown) => { state.store.set(key, v); }, delete: async (key: string) => { state.store.delete(key); } }
    : k === "activities" ? { onAction: (fn: never) => { h.action.add(fn); return () => h.action.delete(fn); }, onDismiss: () => () => {} }
    : k === "call" ? async (action: string, input: unknown, opts?: unknown) => {
      if (!action.startsWith("checkin.remind.")) return fake.call();
      h.calls.push([action, input, ...(opts ? [opts] : [])]);
      return action.includes(".set.") ? { words: "" } : action.includes(".answer.") ? h.answer : {};
    } : Reflect.get(t, k) }) };
});
const { App } = await import("../src/App"), { listenForCard } = await import("../src/remindCard");
const book = (value: unknown, workspace = LOCAL.workspace) => state.store.set(bookKey({ workspace }), value);
const reminder = (place: object, id = "own") => ({ id, place: { name: "", ...place }, days: [1, 2, 3, 4, 5], time: "17:30", offset: -new Date().getTimezoneOffset() || 0 });
const menu = async () => { await click("More"); return must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(m => m.textContent?.startsWith("Remind me to check in")), "the menu row"); };
// Posting takes a line: a blank form is not posted.
const write = async () => { await type("Completed", "- Wrote it"); await click("Post check-in"); };
const mine = { id: "me1", name: "Me" };
const press = async (action: string) => { await act(async () => { for (const fn of h.action) expect(fn({ id: CARD_ID, action })).toBeUndefined(); }); await settle(); };
beforeEach(() => { h.calls.length = h.opened.length = h.said.length = 0; h.answer = { place: null }; });
afterEach(reset);

describe("setting it", () => {
  // In a workspace of one's own the reminder is the line under Recent check-ins (own-reminder.ui.test.tsx): this one is a project's.
  it("says the choice in words, needs a day, and sets exactly that", async () => {
    state.context = SHARED;
    await mount(App);
    const row = await menu();
    await act(async () => { row.click(); });
    const dialog = must(document.querySelector('[role="dialog"]'), "the dialog");
    expect(dialog.textContent).toMatch(/Weekdays at (5:30 PM|17:30)/);
    const at = (name: string) => must([...dialog.querySelectorAll("button")].find(b => b.textContent?.endsWith(name)), name);
    await act(async () => { at("Pick days").click(); });
    for (const day of ["Tuesday", "Wednesday", "Thursday", "Friday"]) await act(async () => { at(day).click(); });
    expect(dialog.textContent).toContain("Mondays at ");
    await act(async () => { at("Monday").click(); });
    expect(dialog.textContent).toContain("Pick at least one day.");
    expect((at("Set reminder") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { at("Monday").click(); });
    await act(async () => { at("Set reminder").click(); });
    await settle();
    expect(h.calls).toEqual([["checkin.remind.set.v1", { days: [1], time: "17:30" }]]);
    expect(root.textContent).toMatch(/Reminder set on Mondays at /);
  });
  it("shows what is set on its menu row", async () => {
    state.context = SHARED;
    book({ list: [reminder(SHARED, "p1")] }, SHARED.workspace);
    await mount(App);
    expect((await menu()).textContent).toMatch(/Weekdays at /);
  });
  it("in a workspace of one's own, only the line under Recent check-ins offers it", async () => {
    saveLocal([post("c", Date.now() - 86_400_000, body("- C", "", "")), post("b", Date.now() - 2 * 86_400_000, body("- B", "", "")), post("a", Date.now() - 3 * 86_400_000, body("- A", "", ""))]);
    await mount(App);
    await click("More");
    expect([...document.querySelectorAll('[role="menuitem"]')].some(m => m.textContent?.startsWith("Remind me to check in"))).toBe(false);
    await click("More");
    await write();
    expect(root.textContent).toContain("Check-in posted.");
    expect(button("Pick a time")).toBeUndefined();
  });
});

describe("the offer", () => {
  const three = () => saveLocal([post("b", Date.now() - 2 * 86_400_000, body("- B", "", "")), post("a", Date.now() - 3 * 86_400_000, body("- A", "", ""))]);
  it("comes once, after the third check-in, and stays away once declined", async () => {
    state.context = SHARED;
    state.updates = [post("b", Date.now() - 2 * 86_400_000, body("- B", "", ""), mine), post("a", Date.now() - 3 * 86_400_000, body("- A", "", ""), mine)];
    await mount(App);
    expect(button("Pick a time")).toBeUndefined();
    await write();
    expect(root.textContent).toContain("Mini can remind you to check in");
    await click("No reminder");
    expect(button("Pick a time")).toBeUndefined();
    expect(state.store.get(bookKey(SHARED))).toMatchObject({ offered: true });
    await write();
    expect(button("Pick a time")).toBeUndefined();
  });
  it("counts only the person's own in a shared project, and never comes when one is set", async () => {
    state.context = SHARED;
    state.updates = [post("b", Date.now() - 1e8, body("- B", "", ""), { id: "other", name: "Ben" }), post("a", Date.now() - 2e8, body("- A", "", ""), { id: "other", name: "Ben" })];
    await mount(App);
    await write();
    expect(root.textContent).toContain("Check-in posted.");
    expect(button("Pick a time")).toBeUndefined();
    await reset();
    three();
    book({ list: [reminder(LOCAL)] });
    await mount(App);
    await write();
    expect(button("Pick a time")).toBeUndefined();
    expect(h.calls.at(-1)).toEqual(["checkin.remind.answer.v1", { answer: "posted" }]);
  });
});

describe("the card's buttons", () => {
  const FAR = { account: `acct_${"a1".repeat(16)}`, workspace: `acct_${"a1".repeat(16)}/ws_${"b2".repeat(16)}` };
  it("Write it here gathers the draft beside the words that were kept, and posts nothing", async () => {
    state.tasks = [{ id: "1", title: "Finished", column: "done", columnId: "done", updatedAt: Date.now() }];
    state.store.set("checkin:local:local%3Aone::draft", { done: "Lunch with Asha", next: "", blockers: "", health: "on_track", at: Date.now() });
    book({ list: [reminder(LOCAL)], write: { id: "own", at: Date.now() } });
    await mount(App);
    await settle();
    expect(box("Completed").value).toBe("Lunch with Asha\n- Finished");
    expect(state.store.get(bookKey(LOCAL))).not.toHaveProperty("write");
    expect(cap.mock.calls.some(c => String(c[2]?.key).endsWith(":updates") && c[1] === "compareExchange")).toBe(false);
  });
  it("an old press writes nothing", async () => {
    state.tasks = [{ id: "1", title: "Finished", column: "done", columnId: "done", updatedAt: Date.now() }];
    book({ list: [reminder(LOCAL)], write: { id: "own", at: Date.now() - 600_000 } });
    await mount(App);
    expect(box("Completed").value).toBe("");
  });
  it("from another workspace: asks there, then opens that project", async () => {
    await mount(App);
    h.answer = { place: { ...FAR, project: "prj_web", name: "Website" } };
    await press(buttonId("write", FAR));
    expect(h.calls).toEqual([["checkin.remind.answer.v1", { answer: "write" }, { context: FAR }]]);
    expect(h.opened).toEqual([{ view: "main", context: { ...FAR, project: "prj_web" } }]);
  });
  it("a press that came before the page was drawn is not lost", async () => {
    listenForCard();
    h.answer = { place: { ...FAR, project: "prj_web", name: "Website" } };
    await press(buttonId("write", FAR));
    expect(h.calls).toEqual([]);
    await mount(App);
    expect(h.opened).toHaveLength(1);
  });
  it("Later says when it asks again, and a card already answered says so", async () => {
    await mount(App);
    h.answer = { place: { ...LOCAL, name: "" }, again: new Date(2026, 11, 24, 18, 30).getTime() };
    await press("later");
    expect(h.said.at(-1)).toMatch(/^Mini asks again at (6:30 PM|18:30)\.$/);
    h.answer = { place: null };
    await press("write");
    expect(h.said.at(-1)).toBe("That reminder was already answered.");
    expect(h.opened).toEqual([]);
  });
});
