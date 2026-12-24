// @vitest-environment happy-dom
// A release's checklist as one of the team's shared items: what is named to Mini, and what a teammate's key opens.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { releaseKey, releaseOf } from "../src/sharedRelease";
import type { SignValue } from "../src/signoffs";
import { fake, LOCAL, mount, must, request, reset, root, send, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const mini = fake as unknown as Record<string, unknown>, usual = must(request.getMockImplementation(), "portal");
let shown: unknown[], open: ((key: string) => void) | undefined, waiting: string | undefined, milestones: { id: string; title: string }[] | Error;
beforeEach(() => {
  shown = []; open = undefined; waiting = undefined; milestones = [{ id: "m1", title: "Beta" }, { id: "m2", title: "Later" }];
  state.context = SHARED;
  request.mockImplementation(async (account, method, path, body) => {
    if (path.endsWith("/milestones")) { if (milestones instanceof Error) throw milestones; return { milestones }; }
    return usual(account, method, path, body);
  });
  mini.shared = {
    show: (item: unknown) => { shown.push(item); },
    onOpen: (cb: (key: string) => void) => { open = cb; if (waiting !== undefined) { cb(waiting); waiting = undefined; } return () => { open = undefined; }; },
  };
  joinRooms([makeRoom<SignValue>("signoffs")]);
});
afterEach(async () => { await reset(); request.mockImplementation(usual); delete mini.collab; delete mini.shared; });

const view = async (name: string) => { await act(async () => { must([...root.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === name), name).click(); }); await settle(); };
const chosen = () => root.querySelector<HTMLSelectElement>("select")?.value;
const said = () => root.querySelector('main > [role="alert"], main [role="alert"]')?.textContent ?? "";
const ask = async (key: string) => { await act(async () => { must(open, "onOpen")(key); }); await settle(); };
const on = () => shown.at(-1);

it("names the chosen release while its shared checklist is on screen, and nothing on other views", async () => {
  await mount(App);
  expect(shown.filter(Boolean)).toEqual([]);
  await view("Release gates");
  expect(on()).toEqual({ key: "release:m1", title: "Beta" });
  const select = must(root.querySelector("select"), "Milestone");
  await act(async () => { select.value = "m2"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(on()).toEqual({ key: "release:m2", title: "Later" });
  milestones = [{ id: "m1", title: "Beta" }, { id: "m2", title: "Later still" }];
  await send("portal.invalidate", {});
  expect(on()).toEqual({ key: "release:m2", title: "Later still" });
  await view("Check-ins");
  expect(on()).toBeNull();
  await reset();
  expect(on()).toBeNull();
});

it("opens a teammate's release from any view, also one asked for before the page was ready", async () => {
  waiting = releaseKey("m2");
  await mount(App);
  expect(chosen()).toBe("m2");
  // Never the one that would have been chosen without it.
  expect(shown.filter(Boolean)).toEqual([{ key: "release:m2", title: "Later" }]);
  await ask(releaseKey("m1"));
  expect(chosen()).toBe("m1");
  await view("Check-ins");
  await ask(releaseKey("m2"));
  expect(chosen()).toBe("m2");
  expect(said()).toBe("");
});

it("finds a release that is newer than the page", async () => {
  await mount(App);
  await view("Release gates");
  milestones = [{ id: "m1", title: "Beta" }, { id: "m3", title: "Brand new" }];
  await ask(releaseKey("m3"));
  expect(chosen()).toBe("m3");
  expect(on()).toEqual({ key: "release:m3", title: "Brand new" });
});

it("says so when it is gone, and stays on what is there", async () => {
  await mount(App);
  await ask(releaseKey("m9"));
  expect(said()).toContain("That release is not among this project’s open milestones any more.");
  expect(chosen()).toBe("m1");
  expect(on()).toEqual({ key: "release:m1", title: "Beta" });
  await ask("something:else");
  expect(said()).toBe("That is not something Check-ins can open.");
});

it("does not call it gone when the milestones could not be read, and opens it once they are", async () => {
  milestones = new Error("Offline");
  await mount(App);
  await ask(releaseKey("m2"));
  expect(root.textContent).not.toContain("not among this project");
  milestones = [{ id: "m1", title: "Beta" }, { id: "m2", title: "Later" }];
  await send("portal.invalidate", {});
  expect(chosen()).toBe("m2");
});

it("names nothing in a personal workspace, and says where a teammate's belongs", async () => {
  state.context = LOCAL;
  await mount(App);
  await view("Release gates");
  expect(shown.filter(Boolean)).toEqual([]);
  await ask(releaseKey("m1"));
  expect(said()).toContain("belongs to a team’s project");
});

it("works in a Mini that has no shared items", async () => {
  delete mini.shared;
  await mount(App);
  await view("Release gates");
  expect(chosen()).toBe("m1");
});

it("reads only its own keys", () => {
  expect(releaseOf(releaseKey("m1"))).toBe("m1");
  for (const k of ["", "release:", "m1", "note:release:m1"]) expect(releaseOf(k)).toBeNull();
});
