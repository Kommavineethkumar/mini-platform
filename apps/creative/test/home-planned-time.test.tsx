// @vitest-environment happy-dom
// A planned session on the list says when it is from now: how many minutes away within the hour, else today, tomorrow,
// yesterday or its date, with the exact date in the tooltip.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home, plannedText, startsSoon } from "../src/Home";
import type { Entry, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Noon on the device, so a few hours either way stay in the day. */
const NOW = new Date(2026, 11, 16, 12, 0).getTime();
const on = (days: number, hour: number) => new Date(2026, 11, 16 + days, hour, 0).getTime();

it("says the minutes within the hour, then the day in words, then the date", () => {
  expect(plannedText(NOW + 12 * MIN, NOW + HOUR, NOW)).toMatch(/^In 12 min · /);
  // A part minute counts as a whole one, so it never says 0.
  expect(plannedText(NOW + 1000, NOW + HOUR, NOW)).toMatch(/^In 1 min · /);
  expect(plannedText(NOW + HOUR, NOW + 2 * HOUR, NOW)).toMatch(/^In 60 min · /);
  expect(plannedText(on(0, 15), on(0, 16), NOW)).toMatch(/^Today, .+ – /);
  expect(plannedText(on(1, 9), on(1, 10), NOW)).toMatch(/^Tomorrow, /);
  expect(plannedText(on(-1, 9), on(-1, 10), NOW)).toMatch(/^Yesterday, /);
  expect(plannedText(on(5, 9), on(5, 10), NOW)).not.toMatch(/^(In|Today|Tomorrow|Yesterday)/);
  expect([startsSoon(NOW, NOW), startsSoon(NOW + MIN, NOW), startsSoon(NOW + HOUR + 1, NOW)]).toEqual([false, true, false]);
});

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); vi.spyOn(Date, "now").mockImplementation(() => NOW); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("marks only the row about to start, and keeps the exact date in its tooltip", async () => {
  const row = (id: string, starts: number): Entry<SessionInfo> => ({ id, value: { title: id, kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at: NOW - HOUR, starts, ends: starts + HOUR } });
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  const state = { entries: [row("soon", NOW + 20 * MIN), row("later", on(1, 9))], peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={() => {}} />, root));
  const when = (id: string) => root.querySelector<HTMLElement>(`section[aria-label="Coming up"] [data-session="${id}"] .when`);
  expect(when("soon")?.textContent).toMatch(/^In 20 min · /);
  expect(when("soon")?.classList.contains("soon")).toBe(true);
  expect(when("later")?.textContent).toMatch(/^Tomorrow, /);
  expect(when("later")?.classList.contains("soon")).toBe(false);
  expect(when("later")?.title).toMatch(/17/);
});
