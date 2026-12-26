// @vitest-environment happy-dom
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

const WS = "acc/ws", MIN = 60_000, NOW = new Date(2026, 5, 3, 14, 0, 20).getTime();
const LABEL = "Let others see when I’m focusing";
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async (into = root) => { await act(async () => { render(<App />, into); }); await flush(); };
const buttons = (at: Element = root) => [...at.querySelectorAll<HTMLButtonElement>("button")];
const press = async (b: HTMLButtonElement | null | undefined) => { if (!b) throw new Error("No such button"); await act(async () => { b.focus(); b.click(); }); await flush(); };
const named = (text: string, at: Element = root) => buttons(at).find((b) => b.textContent?.trim().startsWith(text));
const toggle = (at: Element = root) => at.querySelector<HTMLButtonElement>(".in-focus [role=switch]");
const join = () => named("Join");
const lines = (at: Element = root) => [...at.querySelectorAll(".in-focus li .in-focus-line")].map((l) => l.textContent);
const someone = (id: string, name: string, minutes: number) => act(async () => { team.put(id, { name, until: Date.now() + minutes * MIN, from: "pc" }); });
const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(); };
const until = (minutes: number, from = NOW) => `until ${timeOfDay(from + minutes * MIN)}`;

beforeEach(() => {
  host.reset(); team.reset();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  host.state.context = { workspace: WS, account: "acc", org: "org" };
  team.state.scope = team.team();
  root = document.createElement("div"); document.body.append(root);
  document.hasFocus = () => true;
});
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.useRealTimers(); });

it("a personal workspace shows nothing of it and opens no room", async () => {
  host.state.context = { workspace: "local:one" };
  team.state.scope = { ...team.team(), kind: "personal", key: "p:local:one", workspaceId: "local:one", role: "owner", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: true } };
  const cap = vi.spyOn(host.mini, "cap");
  await mount();
  await press(named("Start"));
  expect(root.querySelector(".in-focus")).toBeNull();
  expect(team.state.opened).toBe(0);
  // Only reads of this app's own storage and of which apps are here (nextEvent.ts, focusTasks.ts): nothing of a room, nothing written.
  expect(cap.mock.calls.filter(([id, op]) => !(id === "actions.invoke" && op === "list") && !(id === "storage.kv" && op === "getGuarded"))).toEqual([]);
  cap.mockRestore();
});

it("is off until switched on, says who sees what, and a block started before that is not written", async () => {
  await mount();
  const s = toggle();
  expect(s?.getAttribute("aria-checked")).toBe("false");
  expect(document.getElementById(s?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(LABEL);
  expect(document.getElementById(s?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Shows everyone in Studio your name and when your block ends, never what it is about. Kept up to date while Focus is open.");
  await act(async () => { const i = root.querySelector<HTMLInputElement>(".intention input"); if (i) { i.value = "Secret plan"; i.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press(named("Start"));
  expect(team.state.writes).toEqual([]);
  await press(toggle());
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  const [entry] = team.entries();
  expect(entry).toEqual({ id: "me1", by: "me1", name: "Ben", until: NOW + 25 * MIN, from: expect.stringMatching(/^[a-z0-9]+$/) });
  expect(JSON.stringify(entry)).not.toContain("Secret");
  expect(lines()).toEqual([`You ${until(25)}`]);
  await press(toggle());
  expect(team.entries()).toEqual([]);
  expect(root.querySelector(".in-focus h2")).toBeNull();
});

it("follows the block: longer, paused, resumed, finished", async () => {
  await mount();
  await press(toggle());
  expect(team.entries()).toEqual([]);
  await press(named("Start"));
  await press(named("Add 5 min"));
  expect(team.entries()[0]?.until).toBe(NOW + 30 * MIN);
  await press(named("Pause"));
  expect(team.entries()).toEqual([]);
  await act(async () => { vi.setSystemTime(NOW + 10 * MIN); });
  await press(named("Resume"));
  expect(team.entries()[0]?.until).toBe(NOW + 40 * MIN);
  await press(named("Finish early"));
  expect(team.entries()).toEqual([]);
});

it("follows a change made elsewhere while Mini has put the page aside, and puts right what changed while it was closed", async () => {
  await mount();
  await press(toggle());
  await press(named("Start"));
  host.mini.visible = false;
  await act(async () => { await host.mini.call("focus.session.pause.v1", {}); });
  await flush();
  expect(team.entries()).toEqual([]);
  await act(async () => { await host.mini.call("focus.session.resume.v1", {}); });
  await flush();
  expect(team.entries()).toHaveLength(1);
  host.mini.visible = true;
  act(() => { render(null, root); });
  await host.mini.call("focus.session.cancel.v1", {});
  await flush();
  // Honest about it: with Focus closed the entry stays, to its end.
  expect(team.entries()).toHaveLength(1);
  await mount();
  expect(team.entries()).toEqual([]);
});

it("two windows of one person agree, write once each change, and never undo each other", async () => {
  const other = document.createElement("div"); document.body.append(other);
  await mount(); await mount(other);
  await press(toggle());
  expect(toggle(other)?.getAttribute("aria-checked")).toBe("true");
  await press(named("Start", other));
  expect(team.entries()).toHaveLength(1);
  expect(lines()).toEqual(lines(other));
  await press(named("Pause"));
  expect(team.entries()).toEqual([]);
  const n = team.state.writes.length;
  await pass(1000);
  expect(team.state.writes).toHaveLength(n);
  expect(n).toBeLessThanOrEqual(4);
  await press(named("Resume", other));
  await press(toggle(other));
  expect(team.entries()).toEqual([]);
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  act(() => { render(null, other); });
});

it("lists the others, lets a line go at its end by itself, and takes in nothing that is not a person's own", async () => {
  await mount();
  await someone("a", "Asha", 30);
  await someone("c", "Cara", 90);
  await act(async () => {
    team.put("x", { name: "Not Asha", until: NOW + 60 * MIN, from: "pc" }, "someone-else");
    team.put("y", { name: "Bad", until: "soon", from: "pc" });
  });
  expect(root.querySelector(".in-focus h2")?.textContent).toBe("In focus now");
  expect(lines()).toEqual([`Asha ${until(30)}`, `Cara ${until(90)}`]);
  await pass(16 * MIN);
  expect(buttons().filter((b) => b.textContent === "Join")).toHaveLength(1);
  await pass(14 * MIN + 100);
  expect(lines()).toEqual([`Cara ${until(90)}`]);
  await act(async () => { team.drop("c"); });
  expect(root.querySelector(".in-focus h2")).toBeNull();
});

it("joins: a block of one's own that ends with theirs, on one line together, with the keyboard on the timer", async () => {
  await mount();
  await press(toggle());
  await someone("a", "Asha", 30);
  expect(join()?.getAttribute("aria-label")).toBe(`Join Asha ${until(30)}`);
  await act(async () => { vi.setSystemTime(NOW + 2 * MIN + 30_000); });
  await press(join());
  const session = host.store(WS).get("focus.session") as { title: string; durationMin: number };
  expect(session).toMatchObject({ title: "Focus with Asha", durationMin: 28 });
  expect(lines()).toEqual([`You and Asha ${until(30)}`]);
  expect(join()).toBeUndefined();
  expect(document.activeElement).toBe(root.querySelector(".stage-card.timer"));
  expect(host.callsTo("focus.session.start.v1")).toHaveLength(1);
});

it("joins with the intention the person wrote, and not at all once too little is left", async () => {
  await mount();
  await someone("a", "Asha", 30);
  await act(async () => { const i = root.querySelector<HTMLInputElement>(".intention input"); if (i) { i.value = "Budget"; i.dispatchEvent(new Event("input", { bubbles: true })); } });
  await act(async () => { vi.setSystemTime(NOW + 20 * MIN); });
  await press(join());
  expect(host.callsTo("focus.session.start.v1")).toEqual([]);
  expect(join()).toBeUndefined();
  // The next stop on the same line.
  expect(document.activeElement).toBe(named("Leave a note"));
  await someone("b", "Bo", 40);
  await press(join());
  expect(host.store(WS).get("focus.session")).toMatchObject({ title: "Budget", durationMin: 40 });
});

it("gives the keyboard to the next stop when the block under it ends", async () => {
  team.state.scope = team.team({ role: "viewer" });
  await mount();
  await someone("a", "Asha", 30);
  await act(async () => { join()?.focus(); });
  await act(async () => { team.drop("a"); });
  expect(root.querySelector(".in-focus")).toBeNull();
  expect(document.activeElement).toBe(root.querySelector(".cta"));
});

it("someone who may only look sees the list and can join, with no switch and no write", async () => {
  team.state.scope = team.team({ role: "viewer" });
  host.store(WS).set("focus.inFocus", { from: "pc", places: ["w:acc/org/ws"] });
  await mount();
  await someone("a", "Asha", 30);
  expect(toggle()).toBeNull();
  await press(join());
  expect(host.store(WS).get("focus.session")).toMatchObject({ durationMin: 30 });
  expect(lines()).toEqual([`Asha ${until(30)}`]);
  expect(team.state.writes).toEqual([]);
  // Given write access while Focus is open, the choice made before is there again.
  await act(async () => { team.say(team.team()); });
  await flush();
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  expect(team.entries()).toHaveLength(2);
});

it("the choice is each place's own: on in one project shows nothing in another", async () => {
  team.state.scope = team.team({ project: "Launch" });
  await mount();
  expect(root.querySelector(".in-focus-share p")?.textContent).toContain("everyone in Launch ");
  await press(toggle());
  await press(named("Start"));
  expect(team.entries("j:acc/org/ws/Launch")).toHaveLength(1);
  await act(async () => { team.say(team.team({ project: "Hiring" })); });
  await flush();
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect(lines()).toEqual([]);
  expect(team.entries("j:acc/org/ws/Hiring")).toEqual([]);
  await act(async () => { team.say(team.team({ project: "Launch" })); });
  await flush();
  expect(lines()).toEqual([`You ${until(25)}`]);
});

it("a refused write is said once, not tried round and round, and goes through when the workspace answers", async () => {
  await mount();
  team.state.refuse = new Error("down");
  await press(toggle());
  await press(named("Start"));
  expect(root.querySelector(".in-focus-note")?.textContent).toBe("Mini cannot reach Studio right now, so this may be out of date.");
  expect(team.entries()).toEqual([]);
  team.state.refuse = undefined;
  await act(async () => { team.setStatus("live"); });
  await flush();
  expect(team.entries()).toHaveLength(1);
  expect(root.querySelector(".in-focus-note")).toBeNull();
});

it("a workspace that does not answer is tried again when the page is shown", async () => {
  team.state.unreachable = true;
  await mount();
  expect(root.querySelector(".in-focus-note")).toBeNull();
  await press(toggle());
  expect(root.querySelector(".in-focus-note")?.textContent).toContain("cannot reach Studio");
  team.state.unreachable = false;
  await act(async () => { host.emit("visibility", true); });
  await flush();
  expect(root.querySelector(".in-focus-note")).toBeNull();
  await press(named("Start"));
  expect(team.entries()).toHaveLength(1);
});

it("says so when the choice could not be saved, and stays off", async () => {
  await mount();
  await press(named("Start"));
  host.state.failKeys = /focus\.inFocus/;
  await press(toggle());
  expect(root.querySelector(".in-focus [role=alert]")?.textContent).toBe("Your choice could not be saved. Try again.");
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect(team.entries()).toEqual([]);
});

it("folds to one quiet line while a block of one's own runs, and opens again after it", async () => {
  await mount();
  await press(toggle());
  await someone("a", "Asha", 30);
  await someone("c", "Cara", 90);
  await press(named("Start"));
  // Other people coming and going change that one line, and add none.
  expect(lines()).toEqual([]);
  expect(root.querySelector(".in-focus-now")?.textContent).toBe("In focus nowYou, Asha and CaraShow");
  await someone("d", "Dov", 45);
  expect(root.querySelector(".in-focus-now")?.textContent).toBe("In focus nowYou, Asha and 2 othersShow");
  expect(named("Join")).toBeUndefined();
  expect(named("Leave a note")).toBeUndefined();
  // The switch stands as it was, and works.
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  await press(named("Show"));
  expect(lines()).toEqual([`You ${until(25)}`, `Asha ${until(30)}`, `Dov ${until(45)}`, `Cara ${until(90)}`]);
  expect(named("Show less")?.getAttribute("aria-expanded")).toBe("true");
  expect(named("Leave a note")).toBeUndefined();
  await press(toggle());
  expect(team.entries().map((e) => e.id)).not.toContain("me1");
  await press(named("Cancel"));
  expect(lines()).toHaveLength(3);
  expect(buttons().filter((b) => b.textContent === "Leave a note")).toHaveLength(3);
  await press(named("Start"));
  expect(lines()).toEqual([]);
});

it("long lists and long names stay in bounds, each name kept apart from the text round it", async () => {
  await mount();
  for (let i = 0; i < 8; i++) await someone(`u${i}`, i ? `Person ${i}` : "نور".repeat(40), 20 + i * 5);
  expect(lines()).toHaveLength(5);
  expect(root.querySelector(".in-focus li bdi")?.textContent).toBe("نور".repeat(40));
  await press(named("Show 3 more"));
  expect(lines()).toHaveLength(8);
  expect(document.activeElement).not.toBe(document.body);
});
