// @vitest-environment happy-dom
// "It can't wait", one page at a time: choosing who may reach the person, what comes up during a block, and what the writer is told.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import { team } from "./teamRoom";

const island: { op: string; spec?: Record<string, unknown> }[] = [];
vi.mock("@mini/sdk", async () => {
  const { host } = await import("./labHost"), { team } = await import("./teamRoom");
  const activities = { start: async (spec: Record<string, unknown>) => { island.push({ op: "start", spec }); }, end: async () => { island.push({ op: "end" }); } };
  return { mini: Object.assign(host.mini, { collab: team.collab, activities }) };
});
const { App } = await import("../src/App");

const WS = "acc/ws", KEY = "w:acc/org/ws", MIN = 60_000, NOW = new Date(2026, 5, 3, 14, 0, 20).getTime();
const PEOPLE = "teamboard.project.people.v1";
let root: HTMLDivElement, focused = true;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async (into = root) => { await act(async () => { render(<App />, into); }); await flush(); };
const buttons = (at: Element = root) => [...at.querySelectorAll<HTMLButtonElement>("button")];
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("No such button"); await act(async () => { b.focus(); b.click(); }); await flush(); };
const named = (text: string, at: Element = root) => buttons(at).find((b) => b.textContent?.trim().startsWith(text));
const tick = (text: string, at: Element = root) => [...at.querySelectorAll<HTMLLabelElement>("label.mini-check")].find((l) => l.textContent?.trim() === text)?.querySelector("input");
const someone = async (id: string, name: string, minutes: number, more: object = {}) => { await act(async () => { team.put(id, { name, until: NOW + minutes * MIN, from: "pc", ...more }); }); await flush(); };
const write = (text: string) => act(async () => { const i = root.querySelector<HTMLInputElement>(".note-field input"); if (!i) throw new Error("No box"); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
const said = () => [...root.querySelectorAll("[role=status]")].map((p) => p.textContent).filter(Boolean).join(" | ");
const up = (at: Element = root) => [...at.querySelectorAll(".now-note .note-text")].map((p) => p.textContent);
const line = () => root.querySelector(".reach-line")?.textContent;
const notes = () => team.entries(KEY, "focus-notes");
const answer = () => notes().find((e) => e.id.startsWith("now:"))?.answer;
const mine = () => team.entries().find((e) => e.id === "me1");
const leaves = async (by: string, text: string, o: object = {}) => { await act(async () => { team.note(by, "me1", text, { name: by === "a" ? "Asha" : by, now: true, ...o }); }); await flush(); };
const chosen = (...ids: string[]) => { host.store(WS).set("focus.inFocus", { from: "pc", places: [KEY], ...(ids.length ? { reach: { [KEY]: ids.map((id) => ({ id, name: id === "a" ? "Asha" : id })) } } : {}) }); };

beforeEach(() => {
  host.reset(); team.reset(); island.length = 0; focused = true;
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  host.state.context = { workspace: WS, account: "acc", org: "org" };
  host.mini.visible = true;
  team.state.scope = team.team();
  root = document.createElement("div"); document.body.append(root);
  document.hasFocus = () => focused;
});
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.useRealTimers(); });

it("the choice shows only with sharing on, starts with nobody, and is changed in place, also mid-block", async () => {
  host.state.actions.set(PEOPLE, () => ({ people: [{ id: "me1", name: "Ben" }, { id: "b", name: "Bo" }, { id: "a", name: "Asha" }, { id: 4 }] }));
  await mount();
  expect(root.querySelector(".reach-line")).toBeNull();
  await press(root.querySelector<HTMLElement>(".in-focus [role=switch]"));
  expect(line()).toBe("Nobody can reach you here during a block. Choose who can");
  expect(host.callsTo(PEOPLE)).toEqual([]);
  await press(named("Choose who can"));
  const form = () => root.querySelector<HTMLElement>(".reach-box");
  expect(document.activeElement).toBe(named("Done"));
  expect([...(form()?.querySelectorAll("label") ?? [])].map((l) => l.textContent)).toEqual(["Asha", "Bo"]);
  expect(form()?.textContent).toContain("They see that you chose them, and others in Studio could find out.");
  await press(tick("Asha"));
  await act(async () => { form()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(line()).toBe("Asha can reach you during a block. Change");
  expect(document.activeElement).toBe(named("Change"));
  await press(named("Start"));
  expect(mine()).toMatchObject({ reach: ["a"] });
  await press(named("Change"));
  await press(tick("Bo"));
  expect(mine()).toMatchObject({ reach: ["a", "b"] });
  await press(tick("Asha")); await press(tick("Bo"));
  expect(mine()).not.toHaveProperty("reach");
  // Whoever was taken off is still there to put back.
  expect(tick("Asha")?.checked).toBe(false);
});

it("without Board the people Focus has met are offered, and with nobody at all it says so", async () => {
  chosen();
  await mount();
  await press(named("Choose who can"));
  expect(root.querySelector(".reach-box")?.textContent).toContain("Focus does not know anyone here yet.");
  await someone("a", "Asha", 30);
  expect(tick("Asha")).toBeTruthy();
});

it("a note from someone chosen comes up at once, its writer is told so, and one press answers it", async () => {
  chosen("a");
  await mount();
  await press(named("Start"));
  await leaves("c", "Just asking");
  expect([up(), answer(), island]).toEqual([[], undefined, []]);
  await leaves("a", "The demo is down");
  expect(up()).toEqual(["The demo is down"]);
  expect(root.querySelector(".now-notes")?.textContent).toContain("Asha says this can’t wait");
  expect(said()).toContain("Asha says this can’t wait: The demo is down");
  expect(answer()).toBe("seen");
  // The keyboard is in Focus: the island has nothing to add.
  expect(island).toEqual([]);
  await press(named("I’m coming"));
  expect([up(), answer()]).toEqual([[], "coming"]);
  expect(said()).toContain("Asha is told that you are coming.");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Focus timer");
  // It is kept like any other note, for after the block.
  await press(named("Cancel"));
  expect([...root.querySelectorAll(".notes-for-me .note-text")].map((p) => p.textContent).sort()).toEqual(["Just asking", "The demo is down"]);
  await press(named("Done"));
  expect(notes().map((e) => e.id.split(":")[0])).toEqual(["read", "read"]);
});

it("after \"After this block\" the same person waits like everyone else until the next block", async () => {
  chosen("a");
  await mount();
  await press(named("Start"));
  await leaves("a", "One"); await leaves("a", "Two");
  expect(up()).toEqual(["One"]);
  await press(named("After this block"));
  expect([up(), answer()]).toEqual([[], "after"]);
  expect(mine()).not.toHaveProperty("reach");
  await leaves("a", "Three");
  expect(up()).toEqual([]);
  await press(named("Cancel"));
  await act(async () => { vi.setSystemTime(NOW + 10 * MIN); });
  await press(named("Start"));
  expect(mine()).toMatchObject({ reach: ["a"] });
  expect(up()).toEqual([]);
});

it("someone taken off meanwhile waits, and so does everything while the person may only look", async () => {
  chosen("a");
  await mount();
  await press(named("Start"));
  await leaves("a", "The demo is down");
  expect(up()).toHaveLength(1);
  await press(named("Change")); await press(tick("Asha"));
  expect(up()).toEqual([]);
  await press(tick("Asha"));
  expect(up()).toHaveLength(1);
  await act(async () => { team.say(team.team({ role: "viewer" })); }); await flush();
  expect([up(), line()]).toEqual([[], undefined]);
});

it("a note that came up and was taken back is not a way to come up again in the same block", async () => {
  chosen("a");
  await mount();
  await press(named("Start"));
  await leaves("a", "One", { id: "a:one" });
  root.querySelector<HTMLElement>(".now-note button")?.focus();
  await act(async () => { team.drop("a:one", KEY, "focus-notes"); }); await flush();
  expect(up()).toEqual([]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Focus timer");
  expect(mine()).not.toHaveProperty("reach");
  await leaves("a", "Two");
  expect(up()).toEqual([]);
});

it("the keyboard goes on to Start when the block ends while it is on a note", async () => {
  chosen("a");
  await mount();
  await press(named("Start"));
  await leaves("a", "One");
  root.querySelector<HTMLElement>(".now-note button")?.focus();
  await act(async () => { await host.mini.call("focus.session.cancel.v1", {}); }); await flush();
  expect(up()).toEqual([]);
  expect(document.activeElement?.textContent).toMatch(/^Start/);
});

it("two windows of one person answer once", async () => {
  chosen("a");
  const other = document.createElement("div"); document.body.append(other);
  await mount(); await mount(other);
  await press(named("Start"));
  await leaves("a", "The demo is down");
  expect([up(), up(other)]).toEqual([["The demo is down"], ["The demo is down"]]);
  let go = () => {};
  team.state.gate = new Promise((r) => { go = r; });
  await press(named("After this block")); await press(named("I’m coming", other));
  team.state.gate = undefined; go(); await flush();
  expect([up(), up(other), answer()]).toEqual([[], [], "after"]);
  act(() => { render(null, other); });
});

it("an answer that could not be sent says so and leaves the note where it is", async () => {
  chosen("a");
  await mount();
  await press(named("Start"));
  await leaves("a", "The demo is down");
  team.state.refuse = new Error("no");
  await press(named("I’m coming"));
  expect(up()).toHaveLength(1);
  expect(root.querySelector(".now-notes [role=alert]")?.textContent).toBe("Asha was not told. Try again.");
  team.state.refuse = undefined;
  await press(named("I’m coming"));
  expect(answer()).toBe("coming");
});

it("with Focus put aside the island says it without a name, and the writer is not told that it came up", async () => {
  chosen("a");
  await mount();
  await press(named("Start"));
  focused = false; host.mini.visible = false;
  await act(async () => { host.emit("visibility", false); });
  await leaves("a", "The demo is down");
  expect(island).toHaveLength(1);
  expect(island[0]?.spec).toMatchObject({ id: "note", priority: "high", title: "A note for you can’t wait" });
  expect(JSON.stringify(island)).not.toMatch(/Asha|demo/);
  expect(answer()).toBeUndefined();
  focused = true; host.mini.visible = true;
  await act(async () => { host.emit("visibility", true); }); await flush();
  expect(island.map((e) => e.op)).toEqual(["start", "end"]);
  expect(answer()).toBe("seen");
});

it("the writer is offered it only by someone who chose them, and is told what is true at each step", async () => {
  await mount();
  await someone("a", "Asha", 30);
  await press(named("Leave a note"));
  expect(tick("It can’t wait")).toBeUndefined();
  await someone("a", "Asha", 30, { reach: ["me1"] });
  await write("The demo is down");
  await press(tick("It can’t wait"));
  const about = () => root.querySelector(".note-box .note-line")?.textContent;
  expect(about()).toMatch(/^Asha chose you to get through\. It comes up at once if Focus is open there, and waits if it is not\. It is not private/);
  expect(root.querySelector<HTMLInputElement>(".note-field input")?.value).toBe("The demo is down");
  await press(named("Leave note"));
  const id = notes()[0]?.id ?? "";
  expect(notes()[0]).toMatchObject({ now: true, to: "a" });
  const where = () => root.querySelector(".note-left .note-line")?.textContent;
  expect(where()).toBe("It has not come up on Asha’s screen yet. It waits until Focus is open there.");
  // One at a time.
  await press(named("Leave a note"));
  expect(tick("It can’t wait")).toBeUndefined();
  expect(about()).toMatch(/^Asha gets it when the block ends, because your last one that can’t wait has no answer yet\./);
  await press(named("Cancel"));
  // Nobody else can say it for Asha.
  await act(async () => { team.answer("c", "me1", id, "coming"); }); await flush();
  expect(where()).toContain("has not come up");
  await act(async () => { team.answer("a", "me1", id, "seen"); }); await flush();
  expect(where()).toBe("It came up on Asha’s screen. No answer yet.");
  await act(async () => { team.answer("a", "me1", id, "after"); }); await flush();
  expect(where()).toBe("Asha answers after this block.");
  expect(said()).toContain("Asha answers your note after this block.");
  await act(async () => { team.answer("a", "me1", id, "coming"); }); await flush();
  expect(where()).toBe("Asha is coming.");
  // Taken back, what was said of it goes too.
  await press(named("Take it back"));
  expect(notes()).toEqual([]);
});

it("taken off while the note is written, its writer reads that it waits, and it is left without the mark", async () => {
  await mount();
  await someone("a", "Asha", 30, { reach: ["me1"] });
  await press(named("Leave a note"));
  await write("Hello"); await press(tick("It can’t wait"));
  await someone("a", "Asha", 30);
  expect(root.querySelector(".note-box .note-line")?.textContent).toMatch(/^Asha gets it when the block ends\./);
  await press(named("Leave note"));
  expect(notes()[0]).not.toHaveProperty("now");
});
