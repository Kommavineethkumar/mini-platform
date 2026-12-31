// @vitest-environment happy-dom
// Focus together at a time that repeats, one page at a time: planning one, being in and out, and what its planner can do.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import { team } from "./teamRoom";

vi.mock("@mini/sdk", async () => {
  const { host } = await import("./labHost"), { team } = await import("./teamRoom");
  return { mini: Object.assign(host.mini, { collab: team.collab }) };
});
const { App } = await import("../src/App");
const { timeOfDay } = await import("../src/BarDryRun");
const { zoneHere } = await import("../src/repeating");

const WS = "acc/ws", KEY = "w:acc/org/ws", MIN = 60_000, DAY = 24 * 60 * MIN;
// A Wednesday afternoon. The plan of these tests is 9:30 on weekdays.
const at = (h: number, m = 0, s = 0, day = 3) => new Date(2026, 5, day, h, m, s).getTime();
const NOW = at(14, 0, 20), THU = at(9, 30, 0, 4), FRI = at(9, 30, 0, 5);
const plain = (s: string | null | undefined) => s?.replace(/[\u00a0\u202f]/g, " ");
const t = (ms: number) => plain(timeOfDay(ms)) ?? "", T = t(THU);
const FRIDAY = new Date(FRI).toLocaleDateString([], { weekday: "long" });
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async (into = root) => { await act(async () => { render(<App />, into); }); await flush(); };
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("No such button"); await act(async () => { b.focus(); b.click(); }); await flush(); };
const inside = (text: string, from: Element = root) => [...from.querySelectorAll<HTMLButtonElement>(".in-focus button")].find((b) => b.textContent?.trim().startsWith(text));
const chip = (from: Element = root) => from.querySelector<HTMLButtonElement>(".coming li button[aria-pressed]");
const more = () => root.querySelector<HTMLButtonElement>(".coming li [aria-haspopup=menu]");
const item = (text: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.startsWith(text));
const form = () => root.querySelector<HTMLElement>("fieldset[aria-label='Propose a time to focus together']");
const label = (text: string) => { const f = [...form()?.querySelectorAll("label") ?? []].find((l) => l.textContent?.startsWith(text))?.querySelector<HTMLInputElement>("input, select"); if (!f) throw new Error(`No ${text}`); return f; };
const put = async (f: HTMLInputElement, v: string) => { await act(async () => { f.value = v; f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); await flush(); };
const lines = (from: Element = root) => [...from.querySelectorAll(".coming li .coming-line")].map((l) => [...l.children].map((c) => plain(c.textContent)).join(" | "));
const due = () => plain(root.querySelector(".coming-due .in-focus-line")?.textContent);
const said = () => plain([...root.querySelectorAll(".in-focus [role=status]")].map((p) => p.textContent).filter(Boolean).join(" | "));
const stopped = () => plain(root.querySelector(".coming-stopped")?.textContent);
const entries = () => team.entries(KEY, "focus-plans");
const set = (by: string, id: string, value: object, when?: number) => act(async () => { team.entry(by, id, value, when); });
const plan = (o: Record<string, unknown> = {}, by = "a", when?: number) => set(by, `every.p1:${by}`, { at: 570, days: [1, 2, 3, 4, 5], zone: zoneHere(), first: "2026-06-01", minutes: 45, skip: [], words: "", name: by === "a" ? "Asha" : "Ben", ...o }, when);
const says = (by: string, name: string, o: Record<string, unknown> = { since: "2026-06-01" }, of = "a", when?: number) => set(by, `in.p1:${by}`, { of, days: [], name, ...o }, when);
const mine = () => entries().find((e) => e.id === "in.p1:me1");
const drop = (id: string) => act(async () => { team.drop(id, KEY, "focus-plans"); });
const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(); };
const goTo = (ms: number) => pass(ms - Date.now());
const session = () => host.store(WS).get("focus.session") as { title: string; durationMin: number };

beforeEach(() => {
  host.reset(); team.reset();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  host.state.context = { workspace: WS, account: "acc", org: "org" };
  team.state.scope = team.team();
  root = document.createElement("div"); document.body.append(root);
  document.hasFocus = () => true;
});
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.useRealTimers(); });

it("plans every weekday from the next one on, says when that is, and its planner is in every time", async () => {
  await mount();
  await press(inside("Propose a time"));
  expect(label("How often").value).toBe("once");
  await put(label("Time"), "09:30");
  await put(label("How often"), "weekdays");
  expect([...form()?.querySelectorAll("label") ?? []].map((l) => l.firstChild?.textContent)).toEqual(["Time", "Length", "How often"]);
  const about = label("Time").getAttribute("aria-describedby")?.split(" ").map((id) => document.getElementById(id)?.textContent).join("");
  expect(plain(about)).toBe(`Everyone in Studio sees this with your name, and you are in. Nothing starts by itself. The first time is tomorrow at ${T}. People in another time zone see it in theirs.`);
  await press(inside("Propose"));
  const [series, answer] = entries();
  expect(entries()).toHaveLength(2);
  expect(series).toEqual({ id: expect.stringMatching(/^every\.[a-z0-9]+:me1$/), by: "me1", at: 570, days: [1, 2, 3, 4, 5], zone: zoneHere(), first: "2026-06-04", minutes: 25, skip: [], words: "", name: "Ben" });
  expect(answer).toEqual({ id: series?.id.replace("every.", "in."), by: "me1", of: "me1", since: "2026-06-04", days: [], name: "Ben" });
  expect(lines()).toEqual([`Tomorrow at ${T}, every weekday, 25 min | Only you are in`]);
  expect(said()).toBe(`Proposed for tomorrow at ${T}, every weekday. You are in.`);
  expect(session()).toBeUndefined();
  // Nobody else is in: one press, and it is as if it had never been.
  await press(inside("Take it back"));
  expect(entries()).toEqual([]);
  expect(document.activeElement).toBe(inside("Propose a time"));
});

it("chosen days begin with the day it would have been, are pressed on and off, and one is needed", async () => {
  await mount();
  await press(inside("Propose a time"));
  await put(label("Time"), "09:30");
  await put(label("How often"), "days");
  const days = () => [...form()?.querySelectorAll<HTMLButtonElement>("[role=group] button") ?? []];
  expect(days().map((d) => d.getAttribute("aria-pressed") === "true")).toEqual([false, false, false, true, false, false, false]);
  expect(days()[0]?.getAttribute("aria-label")).toBe(new Date(2026, 5, 1).toLocaleDateString([], { weekday: "long" }));
  await press(days()[3]);
  await press(inside("Propose"));
  expect(root.querySelector(".note-problem")?.textContent).toBe("Choose at least one day.");
  expect(document.activeElement).toBe(days()[0]);
  expect(entries()).toEqual([]);
  await press(days()[4]); await press(days()[0]);
  expect(root.querySelector(".note-problem")).toBeNull();
  // Back to once, the day is there again; the days are kept for when they are wanted.
  await put(label("How often"), "once");
  expect(label("Day").value).toBe("1");
  await put(label("How often"), "days");
  await press(inside("Propose"));
  expect(entries()[0]).toMatchObject({ days: [1, 5], first: "2026-06-05" });
  expect(lines()[0]).toContain(`${FRIDAY} at ${T}, every `);
});

it("one press is in every time, Not tomorrow leaves one out, and the keyboard stays where it was", async () => {
  await plan({ words: "Writing hour" }); await says("a", "Asha");
  await mount();
  expect(lines()).toEqual([`Tomorrow at ${T}, every weekday, 45 min | Writing hour | Asha is in`]);
  expect(chip()?.getAttribute("aria-pressed")).toBe("false");
  expect(plain(chip()?.getAttribute("aria-label"))).toBe(`I’m in every time from tomorrow at ${T}, every weekday, 45 minutes, with Asha`);
  expect(document.getElementById(chip()?.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/On a plan that repeats, it is for every time\.$/);
  expect(more()).toBeNull();
  await press(chip());
  expect(mine()).toMatchObject({ of: "a", since: "2026-06-04", days: [], name: "Ben" });
  expect(lines()[0]).toContain("You and Asha are in");
  expect(document.activeElement).toBe(chip());
  const link = inside("Not tomorrow");
  await press(link);
  expect(mine()).toMatchObject({ since: "2026-06-04", days: ["2026-06-04"] });
  expect(lines()[0]).toBe(`Tomorrow at ${T}, every weekday, 45 min | Writing hour | Asha is in | You are out this time only`);
  expect(document.activeElement).toBe(link);
  // The next day they are in again, without a press.
  await goTo(FRI - 60 * MIN);
  expect(lines()[0]).toBe(`${T}, every weekday, 45 min | Writing hour | You and Asha are in`);
  expect(inside("Not today")).toBeDefined();
  await press(chip());
  expect(mine()).toBeUndefined();
  expect(said()).toContain("You are not in any more.");
});

it("Just this time is in once, and Every time or Out every time go on from there", async () => {
  await plan(); await says("a", "Asha");
  await mount();
  await press(inside("Just this time"));
  expect(mine()).toEqual({ id: "in.p1:me1", by: "me1", of: "a", days: ["2026-06-04"], name: "Ben" });
  expect(lines()[0]).toContain("You and Asha are in | You are in this time only");
  await press(inside("Every time"));
  expect(mine()).toMatchObject({ since: "2026-06-04", days: [] });
  await press(inside("Not tomorrow"));
  await press(inside("Out every time"));
  expect(mine()).toBeUndefined();
  await press(inside("Just this time"));
  await goTo(FRI - 60 * MIN);
  // Once is over: they are not in the next one, and their entry is gone with it.
  expect(chip()?.getAttribute("aria-pressed")).toBe("false");
  await goTo(FRI + DAY);
  expect(mine()).toBeUndefined();
});

it("when a time comes it is any other plan: one line, nothing by itself, one press, everyone's end", async () => {
  await plan({ words: "Writing hour" }); await says("a", "Asha"); await says("me1", "Ben");
  await mount();
  await goTo(THU + 100);
  expect(due()).toBe(`Your block with Asha starts now, and ends at ${t(THU + 45 * MIN)}`);
  // The next one stands under it.
  expect(lines()[0]).toContain(`Tomorrow at ${T}, every weekday`);
  expect(session()).toBeUndefined();
  await goTo(THU + 10 * MIN + 100);
  await press(inside("Start"));
  expect(session()).toMatchObject({ title: "Writing hour", durationMin: 35 });
  expect(due()).toBeUndefined();
});

it("Not this time, when it has come, leaves the others as they were", async () => {
  await plan(); await says("a", "Asha"); await says("me1", "Ben");
  await mount();
  await goTo(THU + 100);
  await press(inside("Not this time"));
  expect(due()).toBeUndefined();
  expect(mine()).toMatchObject({ since: "2026-06-01", days: ["2026-06-04"] });
  expect(lines()[0]).toContain("You and Asha are in");
  // Someone who says they are in from the next one on is not asked about the one that is on.
  await press(chip()); await press(chip());
  expect(mine()).toMatchObject({ since: "2026-06-05", days: [] });
  expect(due()).toBeUndefined();
  await goTo(FRI + 100);
  expect(due()).toContain("Your block with Asha starts now");
});

it("its planner skips a day for everyone, puts it back, and stops it, with Undo", async () => {
  await plan({}, "me1"); await says("me1", "Ben", undefined, "me1"); await says("b", "Bo", undefined, "me1");
  await mount();
  const button = more();
  await press(button);
  expect([...document.querySelectorAll("[role=menuitem]")].map((m) => m.textContent)).toEqual(["Change it or hand it on", "Skip tomorrow for everyone", "Stop for everyone"]);
  await press(item("Skip tomorrow"));
  expect(entries().find((e) => e.id === "every.p1:me1")?.skip).toEqual(["2026-06-04"]);
  expect(lines()[0]).toBe(`${FRIDAY} at ${T}, every weekday, 45 min | You and Bo are in | Skipped for everyone: tomorrow. Put tomorrow back`);
  expect(more()).toBe(button);
  await press(inside("Put tomorrow back"));
  expect(lines()[0]).toBe(`Tomorrow at ${T}, every weekday, 45 min | You and Bo are in`);
  expect(document.activeElement?.closest("li")).toBe(root.querySelector(".coming li"));

  await press(more());
  await press(item("Stop"));
  expect(entries().map((e) => e.id)).toEqual(["in.p1:b"]);
  expect(lines()).toEqual([]);
  expect(stopped()).toBe(`Stopped for everyone: ${T}, every weekday. Undo`);
  expect(document.activeElement).toBe(inside("Undo"));
  await press(inside("Undo"));
  expect(lines()[0]).toContain("You and Bo are in");
  expect(stopped()).toBeUndefined();
  expect(document.activeElement?.closest("li")).toBe(root.querySelector(".coming li"));
  // Undo is offered for a while only.
  await press(more()); await press(item("Stop"));
  await pass(5 * MIN + 100);
  expect(stopped()).toBeUndefined();
});

it("the planner can be out and still look after it; others have no such menu", async () => {
  await plan({}, "me1"); await says("b", "Bo", undefined, "me1");
  await mount();
  expect(lines()[0]).toContain("Bo is in");
  expect(more()).not.toBeNull();
  await drop("in.p1:b");
  expect(lines()[0]).toContain("Nobody is in, so only you see this");
  await press(more());
  await press(item("Stop"));
  expect(entries()).toEqual([]);
});

it("others hear of a day that is skipped, and see that a plan they were in has stopped", async () => {
  await plan({ words: "Writing hour" }); await says("a", "Asha"); await says("me1", "Ben");
  await mount();
  await plan({ words: "Writing hour", skip: ["2026-06-04"] });
  expect(said()).toBe(`Asha skips tomorrow at ${T} for everyone.`);
  expect(lines()[0]).toContain("Skipped for everyone: tomorrow");
  expect(inside("Put")).toBeUndefined();
  // Also when it happens behind a block of one's own.
  await press(root.querySelector<HTMLElement>(".cta"));
  await drop("every.p1:a"); await drop("in.p1:a");
  await press([...root.querySelectorAll("button")].find((b) => b.textContent === "Cancel"));
  expect(lines()).toEqual([]);
  expect(stopped()).toBe(`Asha stopped “Writing hour”, ${T}, every weekday. Clear`);
  // Their own word goes a while later, not at once: it may come back.
  expect(mine()).toBeDefined();
  await pass(11 * MIN);
  expect(mine()).toBeUndefined();
  await press(inside("Clear"));
  expect(stopped()).toBeUndefined();
  expect(document.activeElement).toBe(inside("Propose a time"));
});

it("the last one out of somebody else's plan sees it go", async () => {
  await plan(); await says("me1", "Ben");
  await mount();
  expect(lines()[0]).toContain("Only you are in");
  await press(chip());
  expect(lines()).toEqual([]);
  expect(stopped()).toBeUndefined();
  expect(document.activeElement).toBe(inside("Propose a time"));
});

it("someone who may only look has nothing to press, and a personal workspace shows none of it", async () => {
  team.state.scope = team.team({ role: "viewer" });
  await plan({ skip: ["2026-06-04"] }); await says("a", "Asha");
  await mount();
  expect(lines()).toEqual([`${FRIDAY} at ${T}, every weekday, 45 min | Asha is in | Skipped for everyone: tomorrow`]);
  expect(root.querySelectorAll(".in-focus button")).toHaveLength(0);
  expect(team.state.writes).toEqual([]);
  act(() => { render(null, root); });
  host.state.context = { workspace: "local:one" };
  team.state.scope = { ...team.team(), kind: "personal", key: "p:local:one", workspaceId: "local:one" };
  await mount();
  expect(root.textContent).not.toMatch(/weekday|Propose/);
});

it("a write that is refused says so and leaves things as they were", async () => {
  await plan({}, "me1"); await says("b", "Bo", undefined, "me1");
  await mount();
  const alert = () => root.querySelector(".in-focus [role=alert]")?.textContent;
  team.state.refuse = new Error("down");
  await press(chip());
  expect(alert()).toBe("That was not saved. Try again.");
  expect(chip()?.getAttribute("aria-pressed")).toBe("false");
  await press(more()); await press(item("Stop"));
  expect(alert()).toBe("That was not saved. Try again.");
  expect(stopped()).toBeUndefined();
  await press(more()); await press(item("Skip"));
  expect(alert()).toBe("That was not saved. Try again.");
  // Undo that is refused can be pressed again.
  team.state.refuse = undefined;
  await press(more()); await press(item("Stop"));
  team.state.refuse = new Error("down");
  await press(inside("Undo"));
  expect(alert()).toBe("The plan could not be brought back. Try again.");
  team.state.refuse = undefined;
  await press(inside("Undo"));
  expect(alert()).toBeUndefined();
  expect(lines()[0]).toContain("Bo is in");
});

it("what was chosen is kept when the plan is not shared", async () => {
  await mount();
  await press(inside("Propose a time"));
  await put(label("Time"), "09:30"); await put(label("How often"), "weekdays");
  team.state.refuse = new Error("down");
  await press(inside("Propose"));
  expect(root.querySelector(".note-problem")?.textContent).toBe("Your plan was not shared. Try again.");
  expect([label("Time").value, label("How often").value]).toEqual(["09:30", "weekdays"]);
});

it("two windows of one person agree, and one changes what the other wrote", async () => {
  const other = document.createElement("div"); document.body.append(other);
  await plan(); await says("a", "Asha");
  await mount(); await mount(other);
  await press(chip());
  expect(lines(other)).toEqual(lines());
  await press(inside("Not tomorrow", other));
  expect(lines()[0]).toContain("You are out this time only");
  await press(chip());
  expect(chip(other)?.getAttribute("aria-pressed")).toBe("true");
  expect(entries()).toHaveLength(3);
  act(() => { render(null, other); });
});

it("being in is said again by one's own Focus after a week, and by nobody else's", async () => {
  await plan({}, "a", NOW - 40 * DAY); await says("me1", "Old name", undefined, "a", NOW - 8 * DAY); await says("b", "Bo", undefined, "a", NOW - 8 * DAY); await says("c", "Cara", undefined, "a", NOW - 40 * DAY);
  await mount();
  expect(team.state.writes).toEqual([{ op: "set", id: "in.p1:me1", value: { of: "a", since: "2026-06-01", days: [], name: "Ben" } }]);
  // Cara's Focus has not been open here for weeks.
  expect(lines()[0]).toContain("You and Bo are in");
});

it("a long name and long words stay apart from the text, and a bad entry is left out", async () => {
  const long = "نور".repeat(50);
  await plan({ words: "x".repeat(60), name: long }); await says("a", long); await says("b", "Bo", { since: "soon" });
  await set("eve", "every.p2:eve", { at: 570 });
  await mount();
  expect(lines()).toEqual([`Tomorrow at ${T}, every weekday, 45 min | ${"x".repeat(60)} | ${long} is in`]);
  expect([...root.querySelectorAll(".coming li bdi")].map((b) => b.textContent)).toEqual(["x".repeat(60), long]);
});

const EVENTS = "schedule.events.list.v1";
type Away = { person: string; from: string; to: string; yours?: boolean };
const schedule = (away: () => Away[]) => host.state.actions.set(EVENTS, () => ({ events: [], truncated: true, away: away() }));
const looks = () => host.callsTo(EVENTS).filter((c) => c.input.limit === 1);
const see = () => act(async () => { host.emit("visibility", true); }).then(flush);

it("says who of those in it is away that day, by what Schedule says, and nothing of anybody else", async () => {
  let away: Away[] = [{ person: "Bo", from: "2026-06-04", to: "2026-06-04" }, { person: "Zoe", from: "2026-06-04", to: "2026-06-04" }];
  schedule(() => away);
  await plan(); await says("a", "Asha"); await says("b", "Bo"); await says("c", "Cara");
  await mount();
  expect(lines()).toEqual([`Tomorrow at ${T}, every weekday, 45 min | Asha, Bo and Cara are in | Bo is away tomorrow`]);
  expect(looks().map((c) => c.input)).toEqual([{ from: "2026-06-03", to: "2026-06-04", limit: 1 }]);
  // Somebody else plans it, so there is nothing here to press for everyone.
  expect(inside("Skip tomorrow")).toBeUndefined();
  // The person themselves, once they are in. Being in asks Schedule nothing more.
  away = [...away, { person: "Ben", from: "2026-06-03", to: "2026-06-10", yours: true }];
  await see();
  expect(lines()[0]).toContain("| Bo is away tomorrow");
  await press(chip());
  expect(lines()[0]).toContain("| You and Bo are away tomorrow");
  expect(looks()).toHaveLength(2);
  // Back earlier than they said: seen when Focus is looked at again.
  away = [];
  await see();
  expect(lines()[0]).not.toContain("away");
});

it("when half of them are away, its planner skips the day for everyone from the same line", async () => {
  schedule(() => [{ person: "Asha", from: "2026-06-04", to: "2026-06-04" }]);
  await plan({}, "me1"); await says("me1", "Ben", undefined, "me1"); await says("a", "Asha", undefined, "me1"); await says("c", "Cara", undefined, "me1");
  await mount();
  expect(lines()[0]).toContain("Asha is away tomorrow");
  // One of three is no reason to.
  expect(inside("Skip tomorrow")).toBeUndefined();
  await drop("in.p1:c"); await flush();
  await press(inside("Skip tomorrow for everyone"));
  expect(entries().find((e) => e.id === "every.p1:me1")).toMatchObject({ skip: ["2026-06-04"] });
  expect(lines()[0]).toContain(FRIDAY);
  expect(lines()[0]).not.toContain("away");
  expect(said()).toBe("Skipped for everyone: tomorrow.");
});

it("while one that repeats is planned, says who is away on its first day", async () => {
  schedule(() => [{ person: "Asha", from: "2026-06-04", to: "2026-06-04" }]);
  await mount();
  expect(looks()).toEqual([]);
  await press(inside("Propose a time"));
  await put(label("Time"), "09:30"); await put(label("How often"), "weekdays");
  expect(root.querySelector(".propose-clash")?.textContent).toBe("Asha is away tomorrow.");
  // Another time on the same day is not asked about again.
  const asked = looks().length;
  await put(label("Time"), "10:30");
  expect(looks()).toHaveLength(asked);
  expect(root.querySelector(".propose-clash")?.textContent).toBe("Asha is away tomorrow.");
});

it("says again that the person is in each week while Focus is never closed, and a refusal is not tried round and round", async () => {
  const again = () => team.state.writes.filter((w) => w.op === "set" && w.id === "in.p1:me1").length;
  await plan(); await says("a", "Asha"); await says("me1", "Ben");
  await mount();
  for (const week of [1, 2, 3]) { await pass(7 * DAY + MIN); expect(again()).toBe(week); }
  let asked = 0;
  Object.defineProperty(team.state, "refuse", { configurable: true, get: () => { asked++; return new Error("No."); } });
  try { await pass(7 * DAY + MIN); await pass(60 * MIN); } finally { Object.defineProperty(team.state, "refuse", { configurable: true, writable: true, value: undefined }); }
  expect(again()).toBe(3);
  expect(asked).toBeLessThan(5);
});
