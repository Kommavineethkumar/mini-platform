// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, cap, click, local, mount, must, post, request, reset, root, saveLocal, send, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const ON = { labsWhosIn: true }, NOW = local(2026, 12, 10, 16);
const people = [{ id: "u1", name: "Asha", email: "a@example.com", role: "member" }, { id: "u2", name: "Sam", email: "s@example.com", role: "member" }, { id: "me1", name: "Me", email: "m@example.com", role: "owner" }];
const list = [post("2", local(2026, 12, 10, 9), body("- Demo", "", ""), { id: "u1", name: "Asha" }), post("1", local(2026, 12, 8), body("- Plan", "", ""), { id: "u2", name: "Sam" })];
const line = () => root.querySelector<HTMLButtonElement>(".who-line");
const boards = () => request.mock.calls.filter(c => String(c[2]).includes("/board"));
const shared = () => Object.assign(state, { context: SHARED, updates: list, people });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); shared(); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("off: no trace of it, and nobody is asked for", async () => {
  await mount(App);
  expect(root.querySelector(".who")).toBeNull();
  expect(boards()).toEqual([]);
  expect(cap.mock.calls.some(c => String(c[2]?.key).includes("whosin"))).toBe(false);
});

it("says who has and who has not, opens to both lists, and asks for the people once", async () => {
  await mount(App, ON);
  expect(line()?.textContent).toBe("2 of 3 this week. Not yet: Me");
  expect(line()?.getAttribute("aria-expanded")).toBe("false");
  expect(root.querySelector<HTMLElement>(".who-body")?.hidden).toBe(true);
  await act(() => must(line(), "line").click());
  expect(line()?.getAttribute("aria-expanded")).toBe("true");
  expect(root.querySelector(".who-lists")?.textContent).toBe("Checked inAsha, SamNot yetMe");
  expect(root.textContent).toContain("those who can add to this project’s board");
  await send("visibility", true);
  await send("portal.invalidate", {});
  expect(boards()).toEqual([[SHARED.account, "GET", "projects/p1/board?assignee=me", undefined]]);
  vi.setSystemTime(NOW + 11 * 60_000);
  await send("visibility", true);
  expect(boards()).toHaveLength(2);
  expect(request.mock.calls.filter(c => c[1] === "POST" && !String(c[2]).endsWith("/seen"))).toEqual([]);
});

it("remembers today or this week, and follows a new check-in", async () => {
  await mount(App, ON);
  await act(() => must(line(), "line").click());
  await click("Today");
  expect(line()?.textContent).toBe("1 of 3 today. Not yet: Me, Sam");
  expect([...state.store.entries()].filter(([k]) => k.endsWith("whosin"))).toEqual([]);
  expect(cap.mock.calls.some(c => c[1] === "set" && String(c[2].key).endsWith(":whosin") && c[2].value === "today")).toBe(true);
  const saved = must(cap.mock.calls.find(c => c[1] === "set" && String(c[2].key).endsWith(":whosin")), "saved")[2].key;
  await reset();
  shared();
  state.store.set(saved, "today");
  await mount(App, ON);
  expect(line()?.textContent).toBe("1 of 3 today. Not yet: Me, Sam");
  state.updates = [post("3", NOW, body("- Mine", "", ""), { id: "me1", name: "Me" }), ...list];
  await send("portal.invalidate", {});
  expect(line()?.textContent).toBe("2 of 3 today. Not yet: Sam");
});

it("shows only who has checked in when the people cannot be read, and asks again with the next reading", async () => {
  for (const people of [new Error("no"), undefined, "odd"]) {
    await reset();
    Object.assign(state, { context: SHARED, updates: list, people });
    await mount(App, ON);
    expect(line()?.textContent).toBe("2 this week: Asha, Sam");
    expect(root.textContent).toContain("could not be read");
    expect(root.textContent).not.toContain("Not yet");
  }
  state.people = people;
  await send("visibility", true);
  expect(line()?.textContent).toBe("2 of 3 this week. Not yet: Me");
});

it("goes at once when turned off, and starts again in another project", async () => {
  await mount(App, ON);
  await send("settings", {});
  expect(root.querySelector(".who")).toBeNull();
  await send("settings", ON);
  expect(line()).not.toBeNull();
  state.people = [people[0], people[1]];
  await send("context", { ...SHARED, project: "p2" });
  expect(line()?.textContent).toBe("2 of 2 this week. Everyone has checked in");
});

it("stays away from personal lists, empty feeds, and a project with one person", async () => {
  await reset();
  saveLocal(list);
  await mount(App, ON);
  expect(line()).toBeNull();
  expect(boards()).toEqual([]);
  await reset();
  Object.assign(state, { context: SHARED, updates: [], people });
  await mount(App, ON);
  expect([line(), boards().length]).toEqual([null, 0]);
  await reset();
  Object.assign(state, { context: SHARED, updates: [list[0]], people: [people[0]] });
  await mount(App, ON);
  expect(line()).toBeNull();
});
