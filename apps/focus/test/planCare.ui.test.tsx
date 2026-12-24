// @vitest-environment happy-dom
// Looking after a plan that repeats, one page at a time: changing it, handing it on, taking it over, and what the others read.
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

const WS = "acc/ws", KEY = "w:acc/org/ws", MIN = 60_000, DAY = 24 * 60 * MIN, PLAN = "every.p1:a";
const at = (h: number, m = 0, s = 0, day = 3) => new Date(2026, 5, day, h, m, s).getTime();
// A Wednesday afternoon. The plan of these tests is 9:30 on weekdays, and Asha's.
const NOW = at(14, 0, 20), THU = at(9, 30, 0, 4);
const plain = (s: string | null | undefined) => s?.replace(/[\u00a0\u202f]/g, " ");
const t = (ms: number) => plain(timeOfDay(ms)) ?? "", T = t(THU), TEN = t(at(10));
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async (into = root) => { await act(async () => { render(<App />, into); }); await flush(); };
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("No such button"); await act(async () => { b.focus(); b.click(); }); await flush(); };
const inside = (text: string, from: Element = root) => [...from.querySelectorAll<HTMLButtonElement>(".in-focus button")].find((b) => b.textContent?.trim().startsWith(text));
const chip = () => root.querySelector<HTMLButtonElement>(".coming li button[aria-pressed]");
const more = (from: Element = root) => from.querySelector<HTMLButtonElement>(".coming li [aria-haspopup=menu]");
const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
const pick = async (text: string, from: Element = root) => { await press(more(from)); await press(items().find((b) => b.textContent?.startsWith(text))); };
const form = () => root.querySelector<HTMLElement>("fieldset[aria-label='Change your plan']");
const label = (text: string) => { const f = [...form()?.querySelectorAll("label") ?? []].find((l) => l.textContent?.startsWith(text))?.querySelector<HTMLInputElement>("input, select"); if (!f) throw new Error(`No ${text}`); return f; };
const put = async (f: HTMLInputElement, v: string) => { await act(async () => { f.value = v; f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); await flush(); };
const about = () => plain(label("Time").getAttribute("aria-describedby")?.split(" ").map((id) => document.getElementById(id)?.textContent).join(""));
const lines = (from: Element = root) => [...from.querySelectorAll(".coming li .coming-line")].map((l) => [...l.children].map((c) => plain(c.textContent)).join(" | "));
const said = () => plain([...root.querySelectorAll(".in-focus [role=status]")].map((p) => p.textContent).filter(Boolean).join(" | "));
const alert = () => plain(root.querySelector(".coming > [role=alert]")?.textContent);
const entry = (id: string) => team.entries(KEY, "focus-plans").find((e) => e.id === id);
const set = async (by: string, id: string, value: object, when?: number) => { await act(async () => { team.entry(by, id, value, when); }); await flush(); };
const BASE = { at: 570, days: [1, 2, 3, 4, 5], zone: zoneHere(), first: "2026-06-01", minutes: 45, skip: [] as string[], words: "", name: "Asha" };
/** Asha's plan, last written by `by`. */
const plan = (o: Record<string, unknown> = {}, by = "a") => set(by, PLAN, { ...BASE, ...o });
const says = (by: string, name: string, o: Record<string, unknown> = { since: "2026-06-01" }, of = "a", when?: number) => set(by, `in.p1:${by}`, { of, days: [], name, ...o }, when);
/** The person looking plans it: Ben, as `me1`. */
const own = async (o: Record<string, unknown> = {}) => { await set("me1", "every.p1:me1", { ...BASE, name: "Ben", ...o }); await says("me1", "Ben", undefined, "me1"); };
const terms = (v: Record<string, unknown> = {}) => ({ at: 570, days: BASE.days, minutes: 45, words: "", keeper: "a", name: "Asha", ...v });
const goTo = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms - Date.now()); }); await flush(); };

beforeEach(() => {
  host.reset(); team.reset();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  host.state.context = { workspace: WS, account: "acc", org: "org" };
  team.state.scope = team.team();
  root = document.createElement("div"); document.body.append(root);
  document.hasFocus = () => true;
});
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.useRealTimers(); });

it("its planner changes it in place, reads from when, and nobody else's word is touched", async () => {
  await own(); await says("b", "Bo", undefined, "me1");
  await mount();
  await pick("Change it or hand it on");
  expect([...form()?.querySelectorAll("label") ?? []].map((l) => l.firstChild?.textContent)).toEqual(["Time", "Length", "How often", "Planned by"]);
  expect([label("Time").value, label("Length").value, label("How often").value, label("Planned by").value]).toEqual(["09:30", "45", "weekdays", ""]);
  expect([...label("How often").querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Every weekday", "Chosen days"]);
  expect(document.activeElement).toBe(label("Time"));
  // The buttons of the line are away while it is being changed, and the line itself stays.
  expect([more(), chip()]).toEqual([null, null]);
  expect(lines()).toEqual([`Tomorrow at ${T}, every weekday, 45 min | You and Bo are in`]);
  expect(about()).toBe("Whoever is in every time stays in, and reads what you changed.");
  await put(label("Time"), "10:00");
  expect(about()).toBe(`From tomorrow at ${TEN} on. Whoever is in every time stays in, and reads what you changed.`);
  await press(inside("Save"));
  expect(entry("every.p1:me1")).toMatchObject({ by: "me1", at: 600, first: "2026-06-04", turn: 1, name: "Ben" });
  expect(team.state.writes.map((w) => w.id)).toEqual(["every.p1:me1", "in.p1:me1"]);
  expect(lines()).toEqual([`Tomorrow at ${TEN}, every weekday, 45 min | You and Bo are in`]);
  expect(said()).toBe("Your plan is saved.");
  expect(form()).toBeNull();
  expect(document.activeElement).toBe(more());
});

it("Escape and Cancel leave it as it was, and saving what it is already writes nothing", async () => {
  await own(); await says("b", "Bo", undefined, "me1");
  await mount();
  await pick("Change");
  await put(label("Time"), "11:00");
  await act(async () => { label("Time").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
  expect(form()).toBeNull();
  expect(document.activeElement).toBe(more());
  await pick("Change");
  expect(label("Time").value).toBe("09:30");
  await press(inside("Save"));
  expect(team.state.writes.filter((w) => w.id.startsWith("every."))).toEqual([]);
  expect(form()).toBeNull();
  await pick("Change");
  await put(label("Time"), "");
  await press(inside("Save"));
  expect(root.querySelector(".note-problem")?.textContent).toBe("Choose a time.");
  await put(label("Time"), "10:00"); await put(label("How often"), "days");
  // The days it has are chosen already.
  const days = [...form()?.querySelectorAll<HTMLButtonElement>("[role=group] button") ?? []];
  expect(days.map((d) => d.getAttribute("aria-pressed") === "true")).toEqual([true, true, true, true, true, false, false]);
  for (const d of days.slice(0, 5)) await press(d);
  await press(inside("Save"));
  expect(root.querySelector(".note-problem")?.textContent).toBe("Choose at least one day.");
  await press(inside("Cancel"));
  expect(entry("every.p1:me1")).toMatchObject({ at: 570 });
});

it("others read what changed in one line, stay in, and are out with one press or say OK", async () => {
  await plan(); await says("a", "Asha"); await says("me1", "Ben");
  await mount();
  await plan({ at: 600, first: "2026-06-04", turn: 1, was: [terms()] });
  const line = `Tomorrow at ${TEN}, every weekday, 45 min | You and Asha are in`;
  expect(lines()).toEqual([`${line} | Asha moved it from ${T} to ${TEN}. OK`]);
  expect(said()).toBe(`Asha moved it from ${T} to ${TEN}.`);
  expect(root.querySelector(".coming-news bdi")?.textContent).toBe("Asha");
  expect(team.state.writes).toEqual([]);
  await press(inside("OK"));
  expect(entry("in.p1:me1")).toEqual({ id: "in.p1:me1", by: "me1", of: "a", since: "2026-06-01", days: [], name: "Ben", saw: 1 });
  expect(lines()).toEqual([line]);
  expect(root.querySelector(".coming li")?.contains(document.activeElement)).toBe(true);
  // The next one: one press, and they are out of all of them.
  await plan({ at: 660, first: "2026-06-04", turn: 2, was: [terms(), terms({ at: 600 })] });
  expect(lines()[0]).toContain(`Asha moved it from ${TEN} to ${t(at(11))}.`);
  await press(chip());
  expect(entry("in.p1:me1")).toBeUndefined();
  expect(lines()).toEqual([`Tomorrow at ${t(at(11))}, every weekday, 45 min | Asha is in`]);
});

it("a change made while their Focus was closed is said when it opens, and any answer is enough", async () => {
  await plan({ days: [1, 3], minutes: 25, first: "2026-06-08", turn: 1, was: [terms()] }); await says("a", "Asha"); await says("me1", "Ben", { since: "2026-06-01", days: ["2026-06-04"] });
  await mount();
  const [mon, wed] = [1, 3].map((d) => new Date(2026, 5, d).toLocaleDateString([], { weekday: "long" }));
  // "Not Thursday" is gone, and is not "not Monday".
  expect(lines()[0]).toContain(`You and Asha are in | Asha moved it from every weekday to every ${mon} and ${wed} and made it 25 min instead of 45. OK`);
  await press(inside(`Not ${mon}`));
  expect(entry("in.p1:me1")).toMatchObject({ since: "2026-06-01", days: ["2026-06-08"], saw: 1 });
  expect(lines()[0]).not.toContain("moved");
});

it("just this time, for a day that it does not have any more, is not in, and says so", async () => {
  await plan(); await says("a", "Asha"); await says("me1", "Ben", { days: ["2026-06-04"] });
  await mount();
  expect(lines()[0]).toContain("You are in this time only");
  await plan({ days: [1], first: "2026-06-08", turn: 1, was: [terms()] });
  expect(lines()[0]).toMatch(/Asha is in \| Asha moved it from every weekday to every \w+\. You were in on a day that it does not have now, so you are not in\. OK$/);
  expect(chip()?.getAttribute("aria-pressed")).toBe("false");
  await press(inside("OK"));
  expect(entry("in.p1:me1")).toBeUndefined();
  expect(lines()[0]).toMatch(/Asha is in$/);
});

it("a block that has begun is as it was, for the one who is asked and the one whose block runs", async () => {
  await plan({ words: "Writing" }); await says("a", "Asha"); await says("me1", "Ben");
  await mount();
  await goTo(THU + 5 * MIN);
  const changed = { at: 600, words: "Reading", first: "2026-06-05", turn: 1, last: { date: "2026-06-04", at: 570, minutes: 45, words: "Writing" }, was: [terms({ words: "Writing" })] };
  await plan(changed);
  expect(plain(root.querySelector(".coming-due")?.textContent)).toContain(`Your block with Asha started at ${T}, and ends at ${t(THU + 45 * MIN)}`);
  expect(lines()[0]).toContain(`Tomorrow at ${TEN}, every weekday, 45 min | Reading`);
  await press(inside("Start"));
  const session = () => host.store(WS).get("focus.session") as { title: string; durationMin: number };
  expect(session()).toMatchObject({ title: "Writing", durationMin: 40 });
  await plan({ ...changed, at: 700, turn: 2 });
  expect(session()).toMatchObject({ title: "Writing", durationMin: 40 });
});

it("handed on: the other plans it, the line says so, and it can be had back until they have written it", async () => {
  await own(); await says("b", "Bo", undefined, "me1"); await says("c", "Cara", undefined, "me1");
  await mount();
  await pick("Change it or hand it on");
  await put(label("Planned by"), "b");
  expect(about()).toContain("Bo can change it and stop it from now on, and you cannot.");
  await press(inside("Save"));
  expect(entry("every.p1:me1")).toMatchObject({ by: "me1", keeper: "b", name: "Bo", at: 570, turn: 1 });
  expect(lines()).toEqual([`Tomorrow at ${T}, every weekday, 45 min | You, Bo and Cara are in | Bo has this plan now.`]);
  await press(more());
  expect(items().map((m) => m.textContent)).toEqual(["Take this plan back, You handed it to Bo"]);
  await press(items()[0]);
  expect(entry("every.p1:me1")).toMatchObject({ keeper: "me1", name: "Ben", turn: 2 });
  expect(document.activeElement).toBe(more());
  expect(lines()[0]).toContain("You have this plan now. You can change it, skip a day or stop it.");
  // Handed on again, and Bo writes it: then it is Bo's.
  await pick("Change"); await put(label("Planned by"), "b"); await put(label("Time"), "10:00"); await press(inside("Save"));
  expect(entry("every.p1:me1")).toMatchObject({ keeper: "b", at: 600, turn: 4 });
  await set("b", "every.p1:me1", { ...entry("every.p1:me1"), id: undefined, by: undefined, skip: ["2026-06-04"] });
  expect(more()).toBeNull();
  expect(chip()).not.toBeNull();
});

it("someone who is handed a plan reads it, and has the menu", async () => {
  await plan(); await says("a", "Asha"); await says("me1", "Ben");
  await mount();
  expect(more()).toBeNull();
  await plan({ keeper: "me1", name: "Ben", turn: 1, was: [terms()] });
  expect(lines()[0]).toContain("Asha handed you this plan. OK");
  expect(said()).toBe("Asha handed you this plan.");
  await press(more());
  expect(items().map((m) => m.textContent)).toEqual(["Change it or hand it on", "Skip tomorrow for everyone", "Stop for everyone"]);
});

it("whoever is in can take it over once its planner is out or has not been here for weeks, and nobody else can", async () => {
  await plan(); await says("a", "Asha", undefined, "a", NOW - 40 * DAY); await says("b", "Bo");
  await mount();
  // Not in, so nothing is offered.
  expect(more()).toBeNull();
  await press(chip());
  await press(more());
  expect(items().map((m) => m.textContent)).toEqual(["Take over this plan, Asha is not in it any more"]);
  await press(items()[0]);
  expect(entry(PLAN)).toMatchObject({ by: "me1", keeper: "me1", name: "Ben", at: 570, turn: 1 });
  expect(team.entries(KEY, "focus-plans").filter((e) => e.id.startsWith("every."))).toHaveLength(1);
  expect(lines()[0]).toBe(`Tomorrow at ${T}, every weekday, 45 min | You and Bo are in | You have this plan now. You can change it, skip a day or stop it.`);
  // It is theirs in every way.
  await pick("Skip tomorrow");
  expect(entry(PLAN)).toMatchObject({ skip: ["2026-06-04"], keeper: "me1" });
  // Asha comes back, and is in again: Ben still has it.
  await says("a", "Asha");
  expect(more()?.getAttribute("aria-label")).toContain("your plan");
  await pick("Stop");
  expect(entry(PLAN)).toBeUndefined();
  await press(inside("Undo"));
  expect(entry(PLAN)).toMatchObject({ keeper: "me1", by: "me1" });
});

it("two people who press at once: one has it, and the other reads who", async () => {
  await plan(); await says("me1", "Ben"); await says("c", "Cara");
  await mount();
  let go = () => {};
  team.state.gate = new Promise((ok) => { go = ok; });
  await pick("Take over");
  // Cara's came first.
  await plan({ keeper: "c", name: "Cara", turn: 1, was: [terms()] }, "c");
  go(); team.state.gate = undefined; await flush();
  expect(entry(PLAN)).toMatchObject({ by: "c", keeper: "c" });
  expect(alert()).toBe("Cara has this plan now, so nothing was changed.");
  expect(more()).toBeNull();
  expect(root.querySelector(".coming li")?.contains(document.activeElement)).toBe(true);
});

it("a change goes on top of a day skipped in between, and not over somebody else's plan", async () => {
  await own(); await says("b", "Bo", undefined, "me1");
  await mount();
  const race = async (what: () => Promise<void>) => { let go = () => {}; team.state.gate = new Promise((ok) => { go = ok; }); await press(inside("Save")); await what(); go(); team.state.gate = undefined; await flush(); };
  await pick("Change"); await put(label("Time"), "10:00");
  // In another window of the same person.
  await race(() => own({ skip: ["2026-06-04"] }));
  expect(entry("every.p1:me1")).toMatchObject({ at: 600, skip: ["2026-06-04"], turn: 1 });
  // That window changed the time meanwhile: the person has not seen that, and what they wrote stays.
  await pick("Change"); await put(label("Time"), "11:00");
  await race(() => own({ at: 720, turn: 2, was: [terms({ keeper: "me1" })] }));
  expect(root.querySelector(".note-problem")?.textContent).toBe("This plan was changed after you opened it. Look at its line again, then save if you still want to.");
  expect(label("Time").value).toBe("11:00");
  expect(entry("every.p1:me1")).toMatchObject({ at: 720 });
  await press(inside("Save"));
  expect(entry("every.p1:me1")).toMatchObject({ at: 660, turn: 3 });
  // Somebody else has it by then.
  await pick("Change"); await put(label("Time"), "12:00");
  await race(() => set("b", "every.p1:me1", { ...BASE, keeper: "b", name: "Bo", turn: 4, was: [terms({ keeper: "me1", name: "Ben" })] }));
  expect(alert()).toBe("Bo has this plan now, so nothing was changed.");
  expect(form()).toBeNull();
  expect(entry("every.p1:me1")).toMatchObject({ at: 570, keeper: "b" });
});

it("a form that is open when the plan goes to somebody else, or stops, closes and says why", async () => {
  await own(); await says("b", "Bo", undefined, "me1");
  await mount();
  await pick("Change");
  await set("b", "every.p1:me1", { ...BASE, keeper: "b", name: "Bo", turn: 1, was: [terms({ keeper: "me1", name: "Ben" })] });
  expect(form()).toBeNull();
  expect(alert()).toBe("Bo has this plan now, so nothing was changed.");
  await own(); await pick("Change");
  await act(async () => { team.drop("every.p1:me1", KEY, "focus-plans"); }); await flush();
  expect(form()).toBeNull();
  expect(alert()).toBe("The plan you were changing has stopped.");
  expect(document.activeElement).toBe(inside("Propose a time"));
});

it("the one it was handed to has just left: nobody is made to plan it", async () => {
  await own(); await says("b", "Bo", undefined, "me1"); await says("c", "Cara", undefined, "me1");
  await mount();
  await pick("Change"); await put(label("Planned by"), "b");
  await act(async () => { team.drop("in.p1:b", KEY, "focus-plans"); }); await flush();
  await press(inside("Save"));
  expect(root.querySelector(".note-problem")?.textContent).toBe("They are not in it any more, so you would still plan it. Choose somebody else, or save it as it is.");
  expect(entry("every.p1:me1")?.keeper).toBeUndefined();
});

it("nothing is changed for everyone while the workspace cannot be reached, or when it refuses, and what was written stays", async () => {
  await own(); await says("b", "Bo", undefined, "me1");
  await mount();
  await act(async () => { team.setStatus("offline"); });
  const cannot = "Mini cannot reach the workspace right now, so nothing was changed. Try again later.";
  await pick("Skip"); expect(alert()).toBe(cannot);
  await pick("Stop"); expect(alert()).toBe(cannot);
  await pick("Change"); await put(label("Time"), "10:00"); await press(inside("Save"));
  expect(root.querySelector(".note-problem")?.textContent).toBe(cannot);
  await act(async () => { team.setStatus("live"); });
  team.state.refuse = new Error("down");
  await press(inside("Save"));
  expect(root.querySelector(".note-problem")?.textContent).toBe("That was not saved. Try again.");
  expect(team.state.writes).toEqual([]);
  team.state.refuse = undefined;
  await press(inside("Save"));
  expect(entry("every.p1:me1")).toMatchObject({ at: 600 });
});

it("alone in it, its planner can change it, and there is nobody to hand it to", async () => {
  await own();
  await mount();
  await press(more());
  expect(items().map((m) => m.textContent)).toEqual(["Change it"]);
  await press(items()[0]);
  expect([...form()?.querySelectorAll("label") ?? []].map((l) => l.firstChild?.textContent)).toEqual(["Time", "Length", "How often"]);
});

it("someone who may only look reads what it is now, and has nothing to press", async () => {
  team.state.scope = team.team({ role: "viewer" });
  await plan({ keeper: "b", name: "Bo", turn: 1, was: [terms()] }, "b"); await says("b", "Bo");
  await mount();
  expect(lines()).toEqual([`Tomorrow at ${T}, every weekday, 45 min | Bo is in`]);
  expect(root.querySelectorAll(".in-focus button")).toHaveLength(0);
});

it("what is being written is kept through a block, and a long name or a wrong entry does no harm", async () => {
  const long = "نور".repeat(50);
  await own(); await says("b", long, undefined, "me1");
  await set("eve", "every.p2:eve", { ...BASE, was: "yes" });
  await mount();
  await pick("Change"); await put(label("Time"), "10:15"); await put(label("Planned by"), "b");
  expect([...form()?.querySelectorAll("bdi") ?? []].map((b) => b.textContent)).toEqual([long]);
  await press(root.querySelector<HTMLElement>(".cta"));
  expect(form()).toBeNull();
  const other = document.createElement("button"); document.body.append(other); other.focus();
  await press([...root.querySelectorAll("button")].find((b) => b.textContent === "Cancel"));
  expect([label("Time").value, label("Planned by").value]).toEqual(["10:15", "b"]);
  expect(document.activeElement).not.toBe(label("Time"));
  expect(lines()).toHaveLength(1);
});
