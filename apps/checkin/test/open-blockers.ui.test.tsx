// @vitest-environment happy-dom
// The project's open blockers as one person sees them. With real people: two-people.integration.test.tsx.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearedId, helpId, wayKey, type WayValue } from "../src/openBlockers";
import { taskKey, type TalkValue } from "../src/replies";
import { body, button, click, fake, local, LOCAL, mount, must, post, reset, root, saveLocal, send, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = local(2026, 12, 10, 16), HOUR = 3_600_000, DAY = 24 * HOUR;
const asha = { id: "u1", name: "Asha" }, me = { id: "me1", name: "Me" };
const feed = [post("a1", NOW - 3 * HOUR, body("- Demo", "", "- API keys"), asha), post("m1", NOW - 2 * DAY, body("- Plan", "", "- Legal review\n- Budget"), me)];
let way: ReturnType<typeof makeRoom<WayValue>>, replies: ReturnType<typeof makeRoom<TalkValue>>, opened: string[];
const mini = fake as unknown as Record<string, unknown>, ui = fake.ui, openView = vi.fn();
const join = (viewer = false) => {
  way = makeRoom<WayValue>("blockers", { viewer }); replies = makeRoom<TalkValue>("replies", { viewer }); opened = [];
  joinRooms([way, replies], name => opened.push(name));
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  Object.assign(state, { context: SHARED, updates: feed, people: [{ ...asha, name: "Asha Rao", role: "member" }] });
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); } };
  mini.ui = { ...ui, openView: openView.mockReset() };
  join();
});
afterEach(async () => { await reset(); mini.ui = ui; delete mini.collab; delete mini.kv; vi.useRealTimers(); vi.restoreAllMocks(); });

const card = () => root.querySelector<HTMLElement>(".way");
const rows = () => [...root.querySelectorAll<HTMLElement>(".way-row")];
const row = (words: string) => must(rows().find(r => r.textContent?.includes(words)), `the row of ${words}`);
const said = (words: string) => row(words).querySelector(".lab-small")?.textContent;
const act1 = (words: string) => must(row(words).querySelector<HTMLButtonElement>(".way-act"), `the button of ${words}`);
const inRoom = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
const helps = (who: string, words: string, by: string, name = by) => way.put(helpId(wayKey(who, words), by), { kind: "help", who, words, name }, by, NOW);
const clears = (who: string, words: string, by = who) => way.put(clearedId(wayKey(who, words)), { kind: "cleared", who, words, name: by }, by, NOW);
const reload = async (updates: unknown[]) => { state.updates = updates; await send("portal.invalidate", {}); };

it("lists the open blockers above the check-ins: the words, whose, how long ago, and one thing to press", async () => {
  await mount(App);
  expect(card()?.querySelector("h2")?.textContent).toBe("What is in the way");
  expect(rows().map(r => r.textContent)).toEqual(["BudgetYou · 2 days agoAsk a teammateMark cleared", "Legal reviewYou · 2 days agoAsk a teammateMark cleared", "API keysAsha · 3 hours agoI can help"]);
  expect(card()?.compareDocumentPosition(must(root.querySelector(".feed-head"), "feed"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(card()?.textContent).toContain("Everyone in Launch sees who is helping.");
  expect(button("Show all")).toBeUndefined();
  expect(act1("API keys").getAttribute("aria-label")).toBe("I can help with “API keys”");
});

it("lists what somebody wrote two days ago in a team whose newest fifty are from today", async () => {
  state.updates = [...Array.from({ length: 60 }, (_, i) => post(`n${i}`, NOW - (i + 1) * 60_000, body("- Demo", "", ""), { id: `t${i % 30}`, name: `Person ${i % 30}` })), ...feed];
  await mount(App);
  await settle();
  expect(rows().map(r => r.textContent)).toEqual([expect.stringContaining("Budget"), expect.stringContaining("Legal review"), expect.stringContaining("API keys")]);
});

it("has nothing when nobody is blocked, in a personal workspace, or before it is known what was cleared", async () => {
  state.updates = [post("a1", NOW, body("- Demo", "", ""), asha)];
  await mount(App);
  expect(card()).toBeNull();
  await reset();
  state.context = LOCAL; saveLocal(feed); join();
  await mount(App);
  expect(card()).toBeNull();
  expect(opened).toEqual([]);
  await reset();
  Object.assign(state, { context: SHARED, updates: feed }); join(); way.status = "loading";
  await mount(App);
  expect(card()).toBeNull();
  await inRoom(() => { clears("me1", "budget"); way.go("live"); });
  expect(rows()).toHaveLength(2);
});

it("one press says I can help and one takes it back, both kept as mine alone", async () => {
  await mount(App);
  const b = act1("API keys");
  b.focus();
  await click("I can help with “API keys”");
  const id = helpId(wayKey("u1", "api keys"), "me1");
  expect(way.get(id)?.value).toEqual({ kind: "help", who: "u1", words: "api keys", name: "Me" });
  expect(said("API keys")).toBe("Asha · 3 hours ago · You are helping");
  expect(document.activeElement).toBe(act1("API keys"));
  await inRoom(() => { helps("u1", "api keys", "u3", "Cara"); });
  expect(said("API keys")).toBe("Asha · 3 hours ago · You and Cara are helping");
  await click("Stop helping with “API keys”");
  expect(way.get(id)).toBeUndefined();
  expect(said("API keys")).toBe("Asha · 3 hours ago · Cara is helping");
});

it("loses no press while an earlier one is on its way, and takes a double click for one", async () => {
  // Like the real room: what is pressed shows at once, and the answer comes later.
  const answers: (() => void)[] = [];
  way.update.mockImplementation(async (id, value) => { const e = way.put(id, value, "me1", Date.now()); await new Promise<void>(ok => answers.push(ok)); return e; });
  await mount(App);
  await click("I can help with “API keys”");
  expect(answers).toHaveLength(1);
  await click("Stop helping with “API keys”");
  await inRoom(() => { for (const ok of answers) ok(); });
  expect(way.entries()).toEqual([]);
  expect(said("API keys")).toBe("Asha · 3 hours ago");
  // Undo, pressed before the Portal has answered.
  await click("Mark cleared: “Budget”");
  await click("Undo");
  await inRoom(() => { for (const ok of answers) ok(); });
  expect(rows()).toHaveLength(3);
  expect(way.entries()).toEqual([]);
  for (const detail of [1, 2]) await act(async () => { act1("API keys").dispatchEvent(new MouseEvent("click", { bubbles: true, detail })); });
  await settle();
  expect(said("API keys")).toContain("You are helping");
});

it("whoever wrote it clears it: focus goes to Undo and back to its row", async () => {
  await mount(App);
  act1("Budget").focus();
  await click("Mark cleared: “Budget”");
  expect(way.get(clearedId(wayKey("me1", "budget")))?.value).toEqual({ kind: "cleared", who: "me1", words: "budget", name: "Me" });
  expect(rows()).toHaveLength(2);
  expect(card()?.querySelector('.way-undo [role="status"]')?.textContent).toBe("Cleared for everyone: “Budget”");
  expect(document.activeElement).toBe(button("Undo"));
  await click("Undo");
  expect(way.entries()).toEqual([]);
  expect(document.activeElement).toBe(act1("Budget"));
  expect(button("Undo")).toBeUndefined();
  // Written again later it is open again, and the offer to undo is over.
  await click("Mark cleared: “Budget”");
  vi.setSystemTime(NOW + HOUR);
  await reload([post("m2", NOW + HOUR, body("", "", "- budget"), me), ...feed]);
  expect(said("budget")).toBe("You · Just now");
  expect(button("Undo")).toBeUndefined();
});

it("another window of mine that was first is no failure, and a refusal says why and gives the row back", async () => {
  await mount(App);
  way.update.mockImplementationOnce(async (id, value) => { way.put(id, value, "me1", NOW); throw Object.assign(new Error("Changed"), { collabCode: "collab_conflict" }); });
  await click("I can help with “API keys”");
  expect(said("API keys")).toContain("You are helping");
  expect(card()?.querySelector('[role="alert"]')).toBeNull();
  way.fail = Object.assign(new Error("No"), { collabCode: "collab_forbidden" });
  act1("Budget").focus();
  await click("Mark cleared: “Budget”");
  expect(card()?.querySelector('[role="alert"]')?.textContent).toContain("It is still on the list. Your access to this project is view only.");
  expect(rows()).toHaveLength(3);
  expect(button("Undo")).toBeUndefined();
  expect(document.activeElement).toBe(act1("Budget"));
  await click("Stop helping with “API keys”");
  expect(card()?.textContent).toContain("You are still down as helping.");
});

it("a viewer reads it without a button it could not use", async () => {
  join(true);
  await mount(App);
  await inRoom(() => { helps("u1", "api keys", "u3", "Cara"); });
  expect(said("API keys")).toBe("Asha · 3 hours ago · Cara is helping");
  expect([...(card()?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual([]);
  expect(card()?.textContent).toContain("can offer to help.");
});

it("keeps focus near when somebody else's press takes the line away, and says a new offer on mine once", async () => {
  state.updates = [post("a1", NOW - HOUR, body("", "", "- API keys\n- Slow builds"), asha), post("m1", NOW - DAY, body("", "", "- Budget"), me)];
  await mount(App);
  const heard = () => card()?.querySelector(":scope > .sr-only")?.textContent;
  await inRoom(() => { helps("u1", "api keys", "u3", "Cara"); });
  expect(heard()).toBe("");
  await inRoom(() => { helps("me1", "budget", "u3", "Cara"); });
  expect(heard()).toBe("Cara is helping with “Budget”");
  act1("API keys").focus();
  await inRoom(() => { clears("u1", "api keys"); });
  expect(document.activeElement).toBe(act1("Slow builds"));
  // Another's word on hers changes nothing.
  await inRoom(() => { clears("u1", "slow builds", "u3"); });
  expect(rows()).toHaveLength(2);
  await reload([post("m2", NOW, body("", "", ""), me), ...state.updates as []]);
  expect(rows()).toHaveLength(1);
  act1("Slow builds").focus();
  await inRoom(() => { clears("u1", "slow builds"); });
  expect(card()).toBeNull();
  expect(document.activeElement?.textContent).toBe("Recent check-ins");
});

it("shows three and the rest behind Show all, and cuts very long words until then", async () => {
  const long = `${"nobreak".repeat(60)} end`;
  state.updates = [post("a1", NOW - HOUR, body("", "", `- ${long}\n- B\n- C\n- D\n- E`), asha)];
  await mount(App);
  expect(rows().map(r => r.querySelector("[dir=auto]")?.textContent)).toEqual(["B", "C", "D"]);
  await click("Show all 5");
  expect(row("nobreak").querySelector("[dir=auto]")?.textContent).toBe(long);
  expect(button("Show fewer")?.getAttribute("aria-expanded")).toBe("true");
  await reload([post("a2", NOW, body("", "", `- ${long}`), asha)]);
  await click("Show fewer");
  expect(row("nobreak").querySelector("[dir=auto]")?.textContent).toMatch(/^.{159}…$/);
  expect(button("Show all")).toBeDefined();
});

it("opens the task there is, also one made from yesterday's check-in", async () => {
  state.updates = [post("a2", NOW, body("", "", "- api keys"), asha), ...feed];
  await mount(App);
  expect(button("Open task for “api keys”")).toBeUndefined();
  await inRoom(() => { replies.put(taskKey("a1", "api keys"), { kind: "task", on: "a1", words: "api keys", name: "Asha", state: "made", task: "t9", title: "API keys" }, "u1", NOW); });
  await click("Open task for “api keys”");
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t9" } });
});

it("offline it still takes a press, and says so if that could not be saved after all", async () => {
  await mount(App);
  way.queue = true;
  await inRoom(() => way.go("offline"));
  expect(card()?.textContent).toContain("What you press goes out when you are back online.");
  await click("I can help with “API keys”");
  expect(said("API keys")).toContain("You are helping");
  const id = helpId(wayKey("u1", "api keys"), "me1"), writes = [{ op: "set", id, value: way.get(id)?.value }];
  // It is there after all: my other window said the same.
  await inRoom(() => way.say("unsent", { writes }));
  expect(card()?.querySelector('[role="alert"]')).toBeNull();
  await act(async () => { await way.remove(id); });
  await inRoom(() => { way.go("live"); way.say("unsent", { writes }); });
  expect(card()?.querySelector('[role="alert"]')?.textContent).toContain("Something you pressed while offline could not be saved.");
  expect(way.discardUnsent).toHaveBeenCalledTimes(2);
});

it("says it when the list cannot be opened, and Try again opens it", async () => {
  const collab = mini.collab as { room(name: string): Promise<unknown> }, open = collab.room;
  let broken = true;
  collab.room = async name => { if (name === "blockers" && broken) throw new Error("No answer."); return open(name); };
  await mount(App);
  expect(card()).toBeNull();
  expect(root.textContent).toContain("What is in the way could not be opened. No answer.");
  broken = false;
  await click("Try again");
  expect(rows()).toHaveLength(3);
});

it("lets go of my own old entries, and the Labs list leaves out what was cleared", async () => {
  const old = way.put(helpId(wayKey("u9", "gone"), "me1"), { kind: "help", who: "u9", words: "gone", name: "Me" }, "me1", NOW - 40 * DAY);
  const theirs = way.put(helpId(wayKey("u9", "gone"), "u1"), { kind: "help", who: "u9", words: "gone", name: "Asha" }, "u1", NOW - 40 * DAY);
  // Budget is in two check-ins in a row, the others in one.
  state.updates = [...feed, post("m0", NOW - 3 * DAY, body("", "", "- Budget"), me)];
  await mount(App, { labsBlockersStay: true });
  expect(way.get(old.id)).toBeUndefined();
  expect(way.get(theirs.id)).toBeDefined();
  const lab = () => [...root.querySelectorAll(".lab-card")].find(c => c.querySelector("#standing-title"))?.textContent ?? "";
  // The shared list just above has them all, so this one says only what stays.
  expect(rows()).toHaveLength(3);
  expect(lab()).toContain("Budget");
  expect(lab()).not.toContain("API keys");
  expect(lab()).not.toContain("Legal review");
  await click("Mark cleared: “Budget”");
  expect(lab()).not.toContain("Budget");
});
