// @vitest-environment happy-dom
// A session started in the last few minutes wears a small "New" badge on the list; an older one does not.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { FRESH_MS, Home, isFresh } from "../src/Home";
import type { Entry, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const NOW = 1_800_000_000_000;
const amy = { id: "amy", name: "Amy Lee" };
const row = (id: string, title: string, at: number): Entry<SessionInfo> => ({ id, value: { title, kind: "meeting", by: amy, at } });

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); vi.spyOn(Date, "now").mockImplementation(() => NOW); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;

it("counts a session as new only within its first minutes", () => {
  expect(isFresh({ at: NOW - 60_000 }, NOW)).toBe(true);
  expect(isFresh({ at: NOW - FRESH_MS }, NOW)).toBe(false);
  expect(isFresh({ at: NOW + 60_000 }, NOW)).toBe(false);
});

it("badges only the session started a moment ago", async () => {
  const state = { entries: [row("a", "Just now", NOW - 60_000), row("b", "Yesterday", NOW - 86_400_000)], peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={() => {}} />, root));
  expect(root.querySelector('[data-session="a"] .fresh-mark')?.textContent).toBe("New");
  expect(root.querySelector('[data-session="b"] .fresh-mark')).toBeNull();
});

it("says when a session was started in the plainest words that fit", async () => {
  const { startedText } = await import("../src/Home");
  expect(startedText(NOW - 10_000, NOW)).toBe("Started here just now");
  expect(startedText(NOW - 5 * 60_000, NOW)).toBe("Started here 5 min ago");
  expect(startedText(NOW - 86_400_000, NOW)).toBe("Started here yesterday");
  expect(startedText(NOW - 10 * 86_400_000, NOW)).toMatch(/^Started here \D+ \d+$/);
});

it("does not call a session new to the person who started it", async () => {
  const own = { ...room, scope: { ...room.scope, self: amy } } as unknown as Room<SessionInfo>;
  const state = { entries: [row("a", "Just now", NOW - 60_000), { id: "b", value: { title: "Theirs", kind: "meeting", by: { id: "bo", name: "Bo" }, at: NOW - 60_000 } }], peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(() => render(<Home room={own} state={state} error={null} now={NOW} onOpen={() => {}} />, root));
  expect([...root.querySelectorAll(".session-row")].filter((r) => r.querySelector(".fresh-mark")).map((r) => r.querySelector(".session-title .t")?.textContent)).toEqual(["Theirs"]);
});
