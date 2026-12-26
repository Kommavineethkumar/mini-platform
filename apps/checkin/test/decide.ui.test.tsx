// @vitest-environment happy-dom
// A check-in as something the team decides about: Mini keeps the decision, and its key leads back to the check-in's day.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, button, click, fake, local, mount, must, post, reset, root, settle, SHARED, state } from "./labsHarness";
import { joinRooms, makeRoom } from "./roomHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import type { DaysValue } from "../src/checkinDays";
import { checkinKey, checkinOf } from "../src/DecideButton";

const NOW = local(2026, 12, 16, 15), asha = { id: "u1", name: "Asha" };
const lately = post("a2", local(2026, 12, 15, 9), body("- Drew the grid", "", ""), asha), long = post("a1", local(2026, 9, 1, 9), body("- Read the brief", "", ""), asha);
const mini = fake as Record<string, unknown>;
let shown: unknown[], open: ((key: string) => void) | undefined, tell: ((info: unknown) => void) | undefined;
const discuss = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW }); shown = []; tell = undefined; discuss.mockClear();
  Object.assign(state, { context: SHARED, updates: [lately, long], people: [{ id: "me1", name: "Me", role: "member" }, { id: "u1", name: "Asha", role: "member" }] });
  joinRooms([makeRoom<DaysValue>("days")]);
  mini.shared = { show: (i: unknown) => { shown.push(i); }, onOpen: (cb: (key: string) => void) => { open = cb; return () => {}; }, discuss, onInfo: (cb: (i: unknown) => void) => { tell = cb; cb({ available: false, comments: 0 }); return () => {}; } };
});
afterEach(async () => { await reset(); delete mini.collab; delete mini.shared; vi.useRealTimers(); });
const side = () => root.querySelector(".cal-side")?.textContent ?? "";
const calendar = async () => { await act(async () => { must([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent === "Calendar"), "tab").click(); }); await settle(); };
const come = async (key: string) => { await act(async () => { must(open, "onOpen")(key); }); await settle(); await settle(); };

it("names a check-in to the team only once somebody wants to discuss it", async () => {
  await mount(App); await calendar();
  await act(async () => { must(root.querySelector<HTMLElement>('.cal-cell[aria-label^="Asha, Tuesday"][data-kind="posted"], .cal-cell[aria-label*="On track"]'), "day").click(); }); await settle();
  expect(side()).toContain("Drew the grid");
  expect(shown.filter(Boolean)).toEqual([]);
  await act(async () => { must([...root.querySelectorAll<HTMLElement>("button")].find(b => b.textContent?.includes("Discuss and decide")), "decide").click(); }); await settle();
  expect(shown.at(-1)).toMatchObject({ key: checkinKey(lately), title: expect.stringMatching(/^Asha’s check-in, .*15/) });
  expect(discuss).not.toHaveBeenCalled();
  await act(async () => { tell?.({ available: true, comments: 2 }); });
  expect(discuss).toHaveBeenCalledTimes(1);
  expect(side()).toContain("Discuss and decide (2)");
  await click("Close");
  expect(shown.at(-1)).toBeNull();
});

it("goes to the check-in a decision is about, also a long time ago, and says when it is gone", async () => {
  await mount(App);
  await come(checkinKey(long));
  expect(side()).toContain("Read the brief");
  expect(root.textContent).not.toContain("not here any more");
  await come(checkinKey({ id: "gone", createdAt: local(2026, 12, 14) }));
  expect(root.textContent).toContain("That check-in is not here any more.");
  await come("checkin:12:x");
  expect(root.textContent).toContain("That is not something Check-ins can open.");
});

it("takes only a key that names a time and an id", () => {
  expect(checkinOf(checkinKey(lately))).toEqual({ id: "a2", at: lately.createdAt });
  for (const bad of ["release:m1", "checkin:", "checkin:9999999999999:a", "checkin:1765789200000:", "checkin:1765789200000:a b"]) expect(checkinOf(bad)).toBeNull();
});

it("offers no discussion in a Mini that has none", async () => {
  delete mini.shared;
  await mount(App); await calendar();
  await act(async () => { must(root.querySelector<HTMLElement>('.cal-cell[aria-label*="On track"]'), "day").click(); }); await settle();
  expect(side()).toContain("Drew the grid");
  expect(button("Discuss and decide")).toBeUndefined();
});
