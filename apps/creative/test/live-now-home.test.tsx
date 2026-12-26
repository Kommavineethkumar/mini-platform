// @vitest-environment happy-dom
// Live now (Labs, What's happening) on Home: the sessions others are in right now, with who, since when, what someone is
// doing and Hop in. Off, or with nobody else in a session, Home is as it was.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import type { Entry, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const NOW = 1_800_000_000_000;
const amy = { id: "amy", name: "Amy Lee" };
const row = (id: string, title: string): Entry<SessionInfo> => ({ id, value: { title, kind: "brainstorm", by: amy, at: NOW - 86_400_000 } });
const here = (session: string, since: number, doing?: string) => ({ live: { here: { session, since, ...(doing ? { doing } : {}) } } });

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); vi.spyOn(Date, "now").mockImplementation(() => NOW); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: { id: "me", name: "Rico" } }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
const peers = [
  { id: "k", name: "Kenji", hue: 2, ...here("a", NOW - 23 * 60_000, "writing in Ideas") },
  { id: "n", name: "Ana", hue: 3, ...here("a", NOW - 30 * 60_000) },
  { id: "me", name: "Rico", hue: 1, ...here("b", NOW - 60_000) },
];
const state = { entries: [row("a", "Launch party"), row("b", "Quiet one")], peers, status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;

it("shows nothing while the switch is off", async () => {
  await act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={() => {}} />, root));
  expect(root.querySelector(".live-now")).toBeNull();
});

it("shows who is in a live session, what they are doing, and hops in", async () => {
  const onOpen = vi.fn();
  await act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={onOpen} live />, root));
  const band = root.querySelector('[aria-label="Live now"]');
  expect(band).not.toBeNull();
  const tiles = band?.querySelectorAll(".live-room") ?? [];
  expect(tiles.length).toBe(1);
  const tile = tiles[0] as HTMLElement;
  expect(tile.dataset.liveSession).toBe("a");
  expect(tile.querySelector(".live-room-title")?.textContent).toBe("Launch party");
  expect(tile.querySelector(".live-room-since")?.textContent).toBe("Brainstorm · 30 min");
  expect(tile.querySelector(".live-room-who")?.textContent).toBe("Ana and Kenji are here");
  expect(tile.querySelector(".live-room-doing-text")?.textContent).toBe("Kenji is writing in Ideas");
  // The list's own row keeps its data-session; the tile does not take it.
  expect(root.querySelector('[data-session="a"]')?.closest(".live-now")).toBeNull();
  await act(() => { (tile.querySelector(".live-room-go") as HTMLButtonElement).click(); });
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ session: "a", title: "Launch party", kind: "brainstorm" }));
});

it("floats a +1 off the count and sweeps a glow across the tile as a card lands", async () => {
  const at = (cards: number) => ({ ...state, peers: [{ id: "k", name: "Kenji", hue: 2, live: { here: { session: "a", since: NOW - 60_000, cards } } }] }) as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(() => render(<Home room={room} state={at(4)} error={null} now={NOW} onOpen={() => {}} live />, root));
  const tile = () => root.querySelector('[data-live-session="a"]') as HTMLElement;
  expect(tile().querySelector(".live-room-cards")?.textContent).toBe("4 cards");
  expect(tile().querySelector(".live-room-plus")).toBeNull();
  expect(tile().querySelector(".live-room-glow")).toBeNull();
  await act(() => render(<Home room={room} state={at(5)} error={null} now={NOW} onOpen={() => {}} live />, root));
  expect(tile().querySelector(".live-room-cards")?.textContent).toBe("5 cards+1");
  expect(tile().querySelector(".live-room-plus")?.getAttribute("aria-hidden")).toBe("true");
  expect(tile().querySelector(".live-room-glow")).not.toBeNull();
});

it("draws nothing when only I am in a session", async () => {
  const mine = { ...state, peers: [peers[2]] } as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(() => render(<Home room={room} state={mine} error={null} now={NOW} onOpen={() => {}} live />, root));
  expect(root.querySelector(".live-now")).toBeNull();
});

it("reads Knock rather than Hop in when someone keeps the session's door closed", async () => {
  const shut = { ...state, peers: [{ id: "k", name: "Kenji", hue: 2, live: { here: { session: "a", since: NOW - 60_000, knock: true } } }] } as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(() => render(<Home room={room} state={shut} error={null} now={NOW} onOpen={() => {}} live />, root));
  const go = root.querySelector('[data-live-session="a"] .live-room-go') as HTMLButtonElement;
  expect(go.textContent).toBe("Knock");
  expect(go.getAttribute("aria-label")).toBe("Knock at Launch party");
});

it("also skips a session a Schedule ticket already shows", async () => {
  await act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={() => {}} live aheadSessions={new Set(["a"])} />, root));
  expect(root.querySelector(".live-now")).toBeNull();
});
