// @vitest-environment happy-dom
// In a project (Labs: Projects) its sessions come first, once each, and the rest keep their own part. Without one, nothing changes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseProjectHere, setProjectHere, type CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import type { Entry, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const NOW = 1_800_000_000_000;
const row = (id: string, title: string, days: number): Entry<SessionInfo> => ({ id, value: { title, kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at: NOW - days * 86_400_000 } });
const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
const state = { entries: [row("a", "Plan the trip", 2), row("b", "Budget", 3)], peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); vi.spyOn(Date, "now").mockImplementation(() => NOW); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); setProjectHere(null); });
const order = () => [...root.querySelectorAll("h2, [data-session]")].map((e) => (e as HTMLElement).dataset.session ?? e.textContent?.replace(/\d+$/, "")).filter((t) => t === "a" || t === "b" || t === "Earlier" || t?.startsWith("In "));

it("lists the project's sessions first, and leaves the list alone once the person is out of it", async () => {
  await act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={() => {}} />, root));
  expect(order()).toEqual(["Earlier", "a", "b"]);
  await act(() => setProjectHere(parseProjectHere({ name: "Lisbon", color: "#0a84ff", ids: ["b"] })));
  expect(order()).toEqual(["In Lisbon", "b", "Earlier", "a"]);
  await act(() => setProjectHere(null));
  expect(order()).toEqual(["Earlier", "a", "b"]);
});
