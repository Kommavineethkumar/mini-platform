// @vitest-environment happy-dom
// Hop in (hop.ts) from Home: pressing a session's row keeps that row's box for the session to grow out of; under
// reduced motion nothing is kept and the session simply appears.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { takeHop } from "../src/hop";
import type { SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const rows = [{ id: "s1", value: { title: "Planning", kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at: 1_700_000_000_000 } satisfies SessionInfo }];
const room = {
  scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: { id: "me", name: "Rico" } },
  status: "live", readOnly: false, get: (id: string) => rows.find(e => e.id === id), update: vi.fn(), remove: vi.fn(),
};
let root: HTMLDivElement;
const onOpen = vi.fn();

function show() {
  const state = { entries: [...rows], peers: [], status: "live", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  return act(() => render(<Home room={room as unknown as Room<SessionInfo>} state={state} error={null} now={Date.now()} onOpen={onOpen} />, root));
}
const press = () => act(() => { root.querySelector<HTMLElement>('[data-session="s1"] .session-open')?.click(); });

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 120, left: 16, width: 320, height: 52, right: 336, bottom: 172, x: 16, y: 120, toJSON: () => ({}) } as DOMRect);
});
afterEach(async () => {
  vi.restoreAllMocks();
  onOpen.mockReset();
  takeHop();
  document.documentElement.removeAttribute("data-motion");
  await act(() => render(null, root));
  root.remove();
});

it("keeps the pressed row's box, then opens the session", async () => {
  document.documentElement.setAttribute("data-motion", "full");
  await show();
  await press();
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(takeHop()).toMatchObject({ top: 120, left: 16, width: 320, height: 52 });
});

it("keeps nothing under reduced motion", async () => {
  document.documentElement.setAttribute("data-motion", "reduced");
  await show();
  await press();
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(takeHop()).toBeNull();
});
