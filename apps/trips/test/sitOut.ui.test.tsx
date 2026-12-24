// @vitest-environment happy-dom
// Sitting something out, in the view: Ben says it from the menu of a row and joins again from the row itself, Asha sees it, and Vic may only look.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { addDays, localDay } from "../src/days";
import { TeamTrips } from "../src/teamRooms";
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

const TODAY = localDay(Date.now()), NEXT = addDays(TODAY, 1);
let team: Team, asha: { host: TestHost; trips: TeamTrips }, lisbon: string, boat: string, root: HTMLElement;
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
  lisbon = (await run(host, "add", { name: "Lisbon", from: addDays(TODAY, -1), to: addDays(TODAY, 3) })).trip.id;
  const add = async (text: string, day?: string) => (await host.run<{ item: { id: string } }>(worker, "trips.plan.add.v1", { trip: lisbon, text, ...(day ? { day } : {}) })).item.id;
  boat = await add("10:00 Boat trip", NEXT);
  await add("Market", addDays(TODAY, -1));
  await add("Castle", "2030-01-05");
  await add("Fado");
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); for (const s of stops.splice(0)) s(); });
/** Asha has shared the trip and this person has it open. */
async function opens(person: Person): Promise<TestHost> {
  stops.push(asha.trips.start());
  await asha.trips.has("x");
  await asha.trips.share(lisbon, false);
  const host = await open(person);
  await says("Also in Mini HQ");
  await act(async () => { shell.opener?.(lisbon); });
  await says("Boat trip");
  return host;
}
const rowOf = (what: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>("li[data-id]")].find((li) => li.querySelector(".mini-lr-title")?.textContent === what);
const menu = async (name: string): Promise<string[]> => { await press(name); return names("[role=menuitem]"); };
const away = async (): Promise<void> => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };

it("is said from the menu of a row, taken back in one press on it, and both go to the others", async () => {
  const host = await opens(team.person("u2", "Ben"));
  await press("I’m going");
  await says("You and Asha are going");
  // Nothing more stands on any row until then.
  expect(names().filter((n) => /Join|Sit/.test(n))).toEqual([]);
  expect((await menu("More for Boat trip")).length).toBeLessThanOrEqual(10);
  await press("Sit this out");
  await says("You sit this out: Boat trip");
  const row = await until("the quieter row", () => { const li = rowOf("Boat trip"); return li?.hasAttribute("data-out") ? li : null; });
  expect(row.querySelector(".mini-lr-sub")?.textContent).toBe("You sit this out");
  // One way back, on the row itself.
  expect(await menu("More for Boat trip")).not.toContain("Sit this out");
  await away();
  expect(names().filter((n) => /^Join/.test(n))).toEqual(["Join again: Boat trip"]);
  await until("Asha hears of it", async () => { await asha.trips.writer().fresh(lisbon); return JSON.stringify(await run(asha.host, "get", { trip: lisbon })).includes('"sitOut":["Ben"]'); });
  expect(JSON.stringify(await host.run(worker, "trips.list.v1", {}))).not.toContain("Boat trip");
  await act(async () => { button("Join again: Boat trip")?.focus(); });
  await press("Join again: Boat trip");
  await says("You join again: Boat trip");
  expect(rowOf("Boat trip")?.hasAttribute("data-out")).toBe(false);
  expect(rowOf("Boat trip")?.querySelector(".mini-lr-sub")).toBeNull();
  expect(JSON.stringify(await host.run(worker, "trips.list.v1", {}))).toContain("Boat trip");
  expect(shell.did).toEqual(["is going", "sits something out"]);
});

it("keeps the keyboard on the row, whose buttons are one stop with it", async () => {
  // happy-dom draws nothing, and focus only goes to what is drawn.
  const boxes = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  try {
    await opens(team.person("u2", "Ben"));
    await press("I’m going");
    await act(async () => { button("More for Boat trip")?.focus(); });
    await menu("More for Boat trip");
    await press("Sit this out");
    // Back on the button the menu came from.
    expect(nameOf(document.activeElement ?? root)).toBe("More for Boat trip");
    const join = await until("the way back", () => button("Join again: Boat trip"));
    expect(join.tabIndex).toBe(0);
    await act(async () => { join.focus(); join.click(); });
    await until("no way back any more", () => !button("Join again: Boat trip"));
    await settle();
    expect(nameOf(document.activeElement ?? root)).toBe("More for Boat trip");
  } finally { boxes.mockRestore(); }
});

it("is only for who goes, for something on a day that is not over", async () => {
  await opens(team.person("u2", "Ben"));
  expect(await menu("More for Boat trip")).not.toContain("Sit this out");
  await away();
  await press("I’m going");
  await says("You and Asha are going");
  expect(await menu("More for Boat trip")).toContain("Sit this out");
  await away();
  for (const what of ["Fado", "Market"]) { expect(await menu(`More for ${what}`), what).not.toContain("Sit this out"); await away(); }
});

it("is not there on a trip of one's own", async () => {
  await open(team.person("u1", "Asha"), asha.host, { trip: lisbon });
  await says("Boat trip");
  expect(await menu("More for Boat trip")).not.toContain("Sit this out");
});

it("shows at once what a teammate says, and is taken back when it does not go through", async () => {
  await opens(team.person("u2", "Ben"));
  await press("I’m going");
  await asha.trips.sitOut(lisbon, boat, true);
  await says("Asha sits this out");
  expect(rowOf("Boat trip")?.hasAttribute("data-out")).toBe(false);
  team.before = () => { throw Object.assign(new Error("no"), { collabCode: "collab_forbidden" }); };
  await menu("More for Boat trip");
  await press("Sit this out");
  await says("not change it");
  expect(rowOf("Boat trip")?.hasAttribute("data-out")).toBe(false);
  expect(text()).not.toContain("You and Asha sit this out");
  team.before = null;
  await menu("More for Boat trip");
  await press("Sit this out");
  await says("You and Asha sit this out");
});

it("is read by who may only look, who is offered no press", async () => {
  await opens(team.person("u3", "Vic", "viewer"));
  await asha.trips.sitOut(lisbon, boat, true);
  await says("Asha sits this out");
  expect(names().filter((n) => /^(More for|Join|Sit)/.test(n))).toEqual([]);
});

it("can be taken back too once the thing is outside the trip's dates", async () => {
  await opens(team.person("u2", "Ben"));
  await press("I’m going");
  await menu("More for Boat trip");
  await press("Sit this out");
  await says("You sit this out: Boat trip");
  await act(async () => { await worker["trips.update.v1"]({ trip: lisbon, from: "2030-01-04", to: "2030-01-06" }, asha.trips.ctx()); });
  await says("Outside these dates");
  await until("both buttons", () => button("Move Boat trip to another day") && button("Join again: Boat trip"));
  await press("Join again: Boat trip");
  await until("joined", () => !rowOf("Boat trip")?.hasAttribute("data-out"));
});
