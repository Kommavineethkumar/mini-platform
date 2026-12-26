// @vitest-environment happy-dom
// Time the team keeps free of meetings, as Schedule says it: offered on the start screen, first among the times for a plan, and who is away.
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

const WS = "acc/ws", KEY = "focus.teamFree.away.v1";
const DAY = "schedule.day.v1", LIST = "schedule.events.list.v1";
/** 3 June 2026 is a Wednesday. */
const at = (h: number, m = 0, day = 3) => new Date(2026, 5, day, h, m).getTime();
const stamp = (ms: number) => { const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };
const span = (start: number, end: number) => ({ start: stamp(start), end: stamp(end) });
const plain = (s: string | null | undefined) => s?.replace(/[\u00a0\u202f]/g, " ").trim();
const t = (ms: number) => plain(timeOfDay(ms)) ?? "";
let root: HTMLDivElement, answer: Record<string, unknown>;
const flush = async () => { for (let r = 0; r < 6; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const again = async () => { act(() => { render(null, root); }); await mount(); };
const pass = async (to: number) => { await act(async () => { vi.setSystemTime(to); host.tick(); }); await flush(); };
const offer = () => root.querySelector("[data-kept-free]");
const says = () => plain(offer()?.querySelector(".in-focus-line")?.textContent);
const button = (text: string, el: Element | null = root) => [...(el?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => plain(b.textContent)?.startsWith(text));
const press = async (b: HTMLButtonElement | undefined) => { if (!b) throw new Error("No such button"); await act(async () => { b.focus(); b.click(); }); await flush(); };
const session = () => host.store(WS).get("focus.session") as { title: string; endsAt: string; durationMin: number; status: string } | undefined;

beforeEach(() => {
  host.reset(); team.reset(); answer = { events: [], keptFree: [span(at(9), at(11))] };
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: at(9, 20) });
  host.state.context = { workspace: WS, account: "acc", org: "org" };
  team.state.scope = team.team();
  host.state.actions.set(DAY, () => answer);
  host.state.actions.set(LIST, () => answer);
  root = document.createElement("div"); document.body.append(root);
  document.hasFocus = () => true;
});
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.useRealTimers(); });

it("one line, and one press starts a block that ends with it; ended early, it is not offered again", async () => {
  await mount();
  expect(says()).toBe(`Your team keeps this time free of meetings, until ${t(at(11))}`);
  expect([...(offer()?.querySelectorAll("button") ?? [])].map((b) => plain(b.textContent))).toEqual(["Not today", `Focus until ${t(at(11))}`]);
  expect(host.callsTo(DAY)).toHaveLength(1);
  await press(button("Focus until", offer()));
  expect(session()).toMatchObject({ durationMin: 100, status: "active", endsAt: new Date(at(11)).toISOString() });
  expect(offer()).toBeNull();
  expect(document.activeElement).toBe(root.querySelector(".timer"));
  await pass(at(10));
  await press(button("Finish early"));
  expect(offer()).toBeNull();
});

it("comes up within the hour before it, and goes when it is over", async () => {
  vi.setSystemTime(at(7, 50));
  await mount();
  expect(offer()).toBeNull();
  await pass(at(8, 1));
  expect(says()).toBe(`Your team keeps ${t(at(9))} to ${t(at(11))} free of meetings`);
  await pass(at(9));
  expect(says()).toMatch(/^Your team keeps this time free/);
  await pass(at(10, 55));
  expect(offer()).toBeNull();
});

it("put away, it is gone for that day here, and says so when that was not saved", async () => {
  await mount();
  host.state.failKeys = /teamFree/;
  await press(button("Not today"));
  expect(offer()).not.toBeNull();
  expect(root.querySelector(".in-focus [role=alert]")?.textContent).toBe("That was not saved. Try again.");
  host.state.failKeys = undefined;
  await press(button("Not today"));
  expect(offer()).toBeNull();
  expect(root.querySelector(".in-focus [role=alert]")).toBeNull();
  expect(root.contains(document.activeElement) && document.activeElement?.matches("button")).toBe(true);
  expect(host.store(WS).get(KEY)).toEqual({ day: "2026-06-03", places: ["w:acc/org/ws"] });
  await again();
  expect(offer()).toBeNull();
  // Another project has its own, and so does the next day.
  act(() => { team.say(team.team({ project: "p1" })); });
  await flush();
  expect(offer()).not.toBeNull();
  act(() => { team.say(team.team()); });
  vi.setSystemTime(at(9, 20, 4)); answer = { events: [], keptFree: [span(at(9, 0, 4), at(11, 0, 4))] };
  await again();
  expect(offer()).not.toBeNull();
});

it("joins a teammate who is focusing in it, with one Join on the page", async () => {
  await act(async () => { team.put("r1", { name: "Rico", until: at(10, 30), from: "pc" }); });
  await mount();
  expect(says()).toBe("Rico is focusing in the time your team keeps free of meetings");
  expect([...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Join")).toHaveLength(1);
  await press(button("Join", offer()));
  expect(session()).toMatchObject({ title: "Focus with Rico", durationMin: 70 });
});

it("gives way to a plan whose time has come, to an event in it, and to a break", async () => {
  await act(async () => { team.plan("me1", "p1", { start: at(9, 20), minutes: 45, name: "Ben" }, {}); });
  await mount();
  expect(root.querySelectorAll(".coming-due")).toHaveLength(1);
  expect(offer()).toBeNull();
  team.drop("p1:me1", "w:acc/org/ws", "focus-plans"); await flush();
  expect(offer()).not.toBeNull();
  answer = { ...answer, events: [{ title: "Dentist", ...span(at(10), at(10, 30)), mine: true }] };
  await again();
  expect(offer()).toBeNull();
  expect(root.querySelector(".event-line")).not.toBeNull();
  answer = { events: [], keptFree: [span(at(9), at(11))] };
  await act(async () => { await host.mini.call("focus.break.start.v1", { minutes: 5 }); });
  await again();
  expect(offer()).toBeNull();
});

it("a viewer has it too, and starts a block of their own", async () => {
  team.state.scope = team.team({ role: "viewer" });
  await mount();
  await press(button("Focus until", offer()));
  expect(session()?.durationMin).toBe(100);
  expect(team.state.writes).toEqual([]);
  act(() => { render(null, root); });
  host.store(WS).clear();
  await mount();
  await press(button("Not today"));
  // Nothing else stood there: the keyboard goes to Start.
  expect(root.querySelector(".in-focus")).toBeNull();
  expect(document.activeElement).toBe(root.querySelector(".cta"));
});

it("nothing in a personal workspace, without Schedule, with an older one, or when it refuses", async () => {
  const none = async () => { await again(); expect(offer()).toBeNull(); expect(host.store().has(KEY)).toBe(false); };
  await mount();
  answer = { events: [] }; await none();
  host.state.actions.set(DAY, () => { throw new Error("Refused"); }); host.state.actions.set(LIST, () => { throw new Error("Refused"); }); await none();
  host.state.actions.clear(); await none();
  answer = { events: [], keptFree: [span(at(9), at(11))] }; host.state.actions.set(DAY, () => answer);
  host.state.context = { workspace: "local:one" };
  team.state.scope = { ...team.team(), kind: "personal", key: "p:local:one", workspaceId: "local:one" };
  await none();
});

it("in the form for a plan: such a time first, why, and who is away on the day, before it is sent", async () => {
  answer = { events: [], keptFree: [span(at(9), at(11)), span(at(10, 0, 4), at(12, 0, 4))], away: [{ person: "Rico", from: "2026-06-04", to: "2026-06-05" }] };
  await mount();
  await press(button("Propose a time"));
  // Rico is away tomorrow, so what suits everybody is today.
  const times = () => [...root.querySelectorAll<HTMLButtonElement>(".propose-fit button")], why = () => plain(root.querySelector(".propose-kept .note-line")?.textContent);
  expect(times().map((b) => plain(b.textContent))).toEqual([t(at(9, 30)), t(at(13))]);
  expect([...root.querySelectorAll(".propose-kept button")].map((b) => plain(b.textContent))).toEqual([t(at(9, 30))]);
  expect(why()).toBe("Your team keeps this free of meetings");
  expect(times()[0]?.getAttribute("aria-describedby")?.split(" ").map((id) => plain(document.getElementById(id)?.textContent))).toEqual(["Free in your Schedule, and it shows nobody else busy then:", why()]);
  const clash = () => plain(root.querySelector(".propose-clash")?.textContent);
  expect(clash()).toBe("");
  const day = root.querySelector<HTMLSelectElement>("fieldset label:nth-child(2) select");
  await act(async () => { if (day) { day.value = "1"; day.dispatchEvent(new Event("change", { bubbles: true })); } });
  expect(clash()).toBe("Rico is away tomorrow.");
  expect(team.state.writes).toEqual([]);
  await press(times()[0]);
  expect(clash()).toBe("");
  expect(root.querySelector<HTMLInputElement>("fieldset input[type=time]")?.value).toBe("09:30");
});

it("a plan that is moved to a day somebody is away on says it too, and offers no times", async () => {
  answer = { events: [], away: [{ person: "Rico", from: "2026-06-04", to: "2026-06-04" }, { person: "Ben", from: "2026-06-04", to: "2026-06-04", yours: true }] };
  await act(async () => { team.plan("me1", "p1", { start: at(15, 0, 4), minutes: 45, name: "Ben" }, { at: at(9) }); });
  await mount();
  await press(button("Change"));
  expect(plain(root.querySelector(".propose-clash")?.textContent)).toBe("You and Rico are away tomorrow.");
  expect(root.querySelector(".propose-fit")).toBeNull();
});
