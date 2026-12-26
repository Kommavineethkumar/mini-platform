// @vitest-environment happy-dom
// What to do before going, in the view: nothing but a menu entry until there is something, one line to add to, ticks, who does it, and the keyboard.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { addDays, localDay } from "../src/days";
import { TeamTrips } from "../src/teamRooms";
import { dayRead } from "../src/todo";
import worker from "../src/worker";
import { later, type Person, Team } from "./teamHarness";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>), cap: null as null | ((...a: unknown[]) => Promise<unknown>),
  collab: undefined as unknown, params: {} as Record<string, unknown>, shown: [] as unknown[], did: [] as string[], apps: [] as unknown[], opened: [] as unknown[], opener: null as null | ((key: string) => void),
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host")), off = () => () => {};
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      call, typed: () => ({ call }), cap: (...a: unknown[]) => shell.cap?.(...a), request: () => Promise.resolve(shell.apps), ui: { setTitle: () => {}, openView: (v: unknown) => { shell.opened.push(v); } }, app: { id: "dev.mini.trips" }, context: { workspace: "local:ws_1" }, view: { id: "main", slot: "pane" }, settings: {},
      get collab() { return shell.collab; }, on: off, activities: { onOpen: () => () => {} }, onViewParams: (f: (v: unknown) => void) => { f(shell.params); return () => {}; }, onActive: (f: (v: boolean) => void) => { f(true); return () => {}; }, activeInterval: off,
      shared: { show: (i: unknown) => { shell.shown.push(i); }, did: (words: string) => { shell.did.push(words); }, linkable: () => {}, onOpen: (f: (key: string) => void) => { shell.opener = f; return () => {}; } },
    },
  };
});
import { App } from "../src/App";

const TODAY = localDay(Date.now()), DUE = addDays(TODAY, 5);
let team: Team, asha: { host: TestHost; trips: TeamTrips }, lisbon: string, root: HTMLElement;
const stops: (() => void)[] = [];
const run = (host: TestHost, action: string, input: object): Promise<{ trip: { id: string } }> => host.run(worker, `trips.${action}.v1`, input);
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await act(async () => { await later(2); }); };
const text = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
async function until<T>(what: string, read: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (let i = 0; i < 150; i++) { const v = await read(); if (v) return v as NonNullable<T>; await act(async () => { await later(10); }); }
  throw new Error(`Never: ${what}. There is: ${text()}`);
}
const says = (t: string): Promise<unknown> => until(`“${t}”`, () => text().includes(t));
const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim();
const names = (q = "button, [role=menuitem]"): string[] => [...document.querySelectorAll(q)].map(nameOf);
const button = (name: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=tab]")].find((e) => nameOf(e) === name);
const press = async (name: string): Promise<void> => { const b = await until(`the button ${name}, of ${names().join(" | ")}`, () => button(name)); await act(async () => { b.click(); }); await settle(); };

/** Opens the app as this person, on a Mini of their own. */
async function open(person: Person, host = createTestHost({ manifest }), params: Record<string, unknown> = {}): Promise<TestHost> {
  shell.collab = person.collab;
  shell.cap = host.ctx.cap as never;
  shell.call = (action, input) => host.run(worker, action, input);
  shell.params = params;
  await act(async () => { render(<App />, root); });
  await settle();
  return host;
}
beforeEach(async () => {
  team = new Team();
  shell.shown = []; shell.did = []; shell.apps = []; shell.opened = [];
  shell.opener = null;
  const host = createTestHost({ manifest });
  asha = { host, trips: new TeamTrips({ cap: host.ctx.cap, collab: team.person("u1", "Asha").collab, changed: () => {}, tell: () => {}, did: () => {}, onActive: (cb) => { cb(true); return () => {}; } }) };
  lisbon = (await run(host, "add", { name: "Lisbon", from: addDays(TODAY, 20), to: addDays(TODAY, 24) })).trip.id;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); for (const s of stops.splice(0)) s(); });
const put = async (text: string, more: object = {}): Promise<string> => (await asha.host.run<{ item: { id: string } }>(worker, "trips.todo.add.v1", { trip: lisbon, text, ...more })).item.id;
/** Asha's own trip, open in her app. */
const own = async (): Promise<void> => { await open({ collab: undefined } as unknown as Person, asha.host, { trip: lisbon }); await says("20"); await until("the trip", () => button("More")); };
/** Asha has shared the trip and this person has it open. */
async function opens(person: Person): Promise<void> {
  stops.push(asha.trips.start());
  await asha.trips.has("x");
  await asha.trips.share(lisbon, false);
  await open(person);
  await says("Also in Mini HQ");
  await act(async () => { shell.opener?.(lisbon); });
  await until("the trip", () => button("Plan"));
  await settle();
}
const theirs = (input: object) => (worker["trips.todo.update.v1"] as (i: unknown, c: unknown) => Promise<unknown>)({ trip: lisbon, ...input }, asha.trips.ctx());
const box = (what: string): HTMLInputElement => { const b = [...document.querySelectorAll<HTMLInputElement>("li[data-id] [role=checkbox], li[data-id] input[type=checkbox]")].find((e) => (e.closest("li")?.textContent ?? "").includes(what)); if (!b) throw new Error(`No box for ${what}: ${text()}`); return b; };
const isOn = (what: string): boolean => box(what).checked || box(what).getAttribute("aria-checked") === "true";
const tick = async (what: string): Promise<void> => { const b = box(what); await act(async () => { b.click(); }); await settle(); };
const rowText = (what: string): string => ([...document.querySelectorAll("li[data-id]")].find((l) => (l.textContent ?? "").includes(what))?.textContent ?? "").replace(/\s+/g, " ");
const menu = async (name: string): Promise<string[]> => { await press(name); return names("[role=menuitem]"); };
const key = async (k: string): Promise<void> => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const line = (): HTMLInputElement | null => document.querySelector("input[placeholder='Get a visa']");
const types = async (t: string): Promise<void> => {
  const i = await until("the line", line);
  await act(async () => { i.value = t; i.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); i.form?.requestSubmit(); });
  await settle();
};

it("is one entry in the menu until there is something, then a list to tick, with undo", async () => {
  await own();
  expect(text()).not.toMatch(/To do|to do/);
  expect((await menu("More")).filter((n) => /^to do/i.test(n))).toEqual(["To do before you go"]);
  await press("To do before you go");
  await until("the line has the keyboard", () => line() && document.activeElement === line());
  await types("get a visa");
  await types("Change money");
  await says("0 of 2 done");
  expect(names().filter((n) => /I’ll do it/.test(n))).toEqual([]);
  await tick("Get a visa");
  await says("1 of 2 done");
  expect(isOn("Get a visa")).toBe(true);
  await tick("Get a visa");
  await says("0 of 2 done");
  expect(await menu("More")).not.toContain("To do before you go");
  await key("Escape");
  expect(await menu("More for Change money")).toEqual(["Edit…", "Delete"]);
  await press("Delete");
  await says("Deleted: Change money");
  await says("0 of 1 done");
  await press("Undo");
  await says("0 of 2 done");
});

it("reads a day at the end of the line, and shows it before it is added", async () => {
  await own();
  await menu("More");
  await press("To do before you go");
  const i = await until("the line", line), write = async (t: string) => { await act(async () => { i.value = t; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
  await write("Get a visa by");
  expect(document.querySelector(".tr-read")).toBeNull();
  await write("Get a visa by tomorrow");
  const day = addDays(TODAY, 1), shown = dayRead(day, TODAY);
  expect(document.querySelector(".tr-read")?.textContent).toBe(shown);
  expect(i.closest("fieldset")?.querySelector("[role=status]")?.textContent).toBe(shown);
  await types("Get a visa by tomorrow");
  await types("Tell Mia before we go");
  await says("0 of 2 done");
  expect(document.querySelector(".tr-read")).toBeNull();
  const { todo } = await run(asha.host, "get", { trip: lisbon }) as unknown as { todo: { text: string; day?: string }[] };
  expect(todo.map((t) => [t.text, t.day])).toEqual([["Get a visa", day], ["Tell Mia before we go", undefined]]);
});

it("is changed in a form, with a day to do it by", async () => {
  await put("Get a visa");
  await own();
  await press("More for Get a visa");
  await press("Edit…");
  const [what, day] = await until("the form", () => { const all = [...document.querySelectorAll<HTMLInputElement>(".mini-dialog input")]; return all.length === 2 ? all : null; });
  for (const [at, v] of [[what, "Renew my passport"], [day, DUE]] as const) if (at) await act(async () => { at.value = v; at.dispatchEvent(new Event("input", { bubbles: true })); at.dispatchEvent(new Event("change", { bubbles: true })); });
  await press("Save changes");
  await says("Saved: Renew my passport");
  expect(rowText("Renew my passport")).toMatch(/By \d/);
  expect((await run(asha.host, "get", { trip: lisbon }) as unknown as { todo: { day: string }[] }).todo[0]?.day).toBe(DUE);
});

it("folds away what was done before, and all of it once the trip is on", async () => {
  await put("Get a visa");
  const money = await put("Change money");
  await asha.host.run(worker, "trips.todo.update.v1", { trip: lisbon, item: money, done: true });
  await own();
  await says("Done before (1)");
  await says("1 of 2 done");
  await act(async () => { render(null, root); });
  await run(asha.host, "update", { trip: lisbon, from: addDays(TODAY, -1), to: addDays(TODAY, 3) });
  await open({ collab: undefined } as unknown as Person, asha.host, { trip: lisbon });
  await says("To do before you go (1 not done)");
  expect(button("Add something to do")).toBeUndefined();
});

it("says on a shared trip who does it, and lets each tick their own of what is for everyone", async () => {
  const visa = await put("Get a visa"), money = await put("Change money");
  await opens(team.person("u2", "Ben"));
  await press("I’m going");
  await says("You and Asha are going");
  await theirs({ item: visa, who: "everyone", instead: true });
  await theirs({ item: money, who: "", instead: true });
  await says("For everyone");
  await says("Not yet: you and Asha");
  await tick("Get a visa");
  await until("Ben’s tick", () => rowText("Get a visa").includes("1 of 2 done"));
  expect(rowText("Get a visa")).toContain("Not yet: Asha");
  await asha.trips.finish(lisbon, visa, true);
  await until("all of them", () => rowText("Get a visa").includes("Everyone has done it"));
  expect(rowText("Change money")).toContain("Nobody does it yet");
  await press("I’ll do it: Change money");
  await says("You do it: Change money");
  await until("it is Ben’s", () => rowText("Change money").includes("You do it") && box("Change money"));
  await tick("Change money");
  await until("he did it", () => rowText("Change money").includes("You did it"));
  await tick("Change money");
  await press("More for Change money");
  await press("I can’t do it");
  await until("nobody’s again", () => rowText("Change money").includes("Nobody does it yet"));
  await theirs({ item: money, who: "me" });
  await until("Asha’s", () => rowText("Change money").includes("Asha does it"));
  expect(await menu("More for Change money")).toEqual(["Edit…", "I’ll do it instead", "Everyone does it", "Delete"]);
  expect(shell.did.join()).not.toMatch(/visa|money/i);
});

it("is only to look at for a viewer", async () => {
  await put("Get a visa");
  await opens(team.person("u3", "Vic", "viewer"));
  await says("Get a visa");
  await says("Asha does it");
  expect(names().filter((n) => /^(More for|Add|I’ll)/.test(n))).toEqual([]);
  expect(document.querySelectorAll("li[data-id] input:not([disabled]), li[data-id] [role=checkbox]:not([disabled])")).toHaveLength(0);
});

it("is one Tab stop, walked with the arrow keys, and keeps the keyboard when a row goes", async () => {
  // happy-dom draws nothing, and focus only goes to what is drawn.
  const boxes = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  try {
    for (const t of ["Get a visa", "Change money", "Tell the neighbour"]) await put(t);
    await own();
    const list = await until("the list", () => box("Get a visa").closest("ul")), stopsIn = () => [...list.querySelectorAll<HTMLElement>("button, input, [tabindex]")].filter((e) => e.tabIndex === 0);
    // The box and the menu button of one row.
    expect(new Set(stopsIn().map((e) => e.closest("li")?.dataset.id)).size).toBe(1);
    await act(async () => { box("Get a visa").focus(); });
    await key("ArrowDown");
    expect(document.activeElement?.closest("li")?.textContent).toContain("Change money");
    await act(async () => { button("More for Change money")?.focus(); });
    await press("More for Change money");
    await press("Delete");
    await says("Deleted: Change money");
    expect(list.contains(document.activeElement)).toBe(true);
    expect(nameOf(document.activeElement ?? root)).toBe("More for Tell the neighbour");
  } finally { boxes.mockRestore(); }
});
