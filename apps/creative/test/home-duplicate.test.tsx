// @vitest-environment happy-dom
// A session duplicated from its row: the same kind and voting rules, no cards, no times; taken back with Undo.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { copyTitle } from "../src/duplicate";
import { Home } from "../src/Home";
import { LIMITS, roomOf, type Entry, type SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";
import { orderKey } from "../src/Session";

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), opened: [] as string[] }));
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: {
  ui: {}, collab: { room: async (name: string) => { const r = fx.rooms.get(name) ?? fx.rooms.get("*"); fx.opened.push(name); if (!r) throw new Error("No room"); return r; } },
} }));

const amy = { id: "amy", name: "Amy Lee" }, rico = { id: "me", name: "Rico" };
let rows: Entry<SessionInfo>[];
let root: HTMLDivElement;
const list = {
  scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico }, status: "live", get: (id: string) => rows.find((r) => r.id === id),
  update: vi.fn(async (id: string, value: SessionInfo) => { rows = [...rows, { id, value }]; await show(); }),
  remove: vi.fn(async (id: string) => { rows = rows.filter((r) => r.id !== id); await show(); }), patch: vi.fn(async () => {}),
};
const show = (readOnly = false) => act(() => render(<Home room={list as unknown as Room<SessionInfo>} state={{ entries: rows, peers: [], status: "live", readOnly } as unknown as CollabRoomState<SessionInfo, unknown>} error={null} now={Date.now()} onOpen={() => {}} />, root));
const sessionRoom = (entries: { id: string; value: unknown }[] = []) => ({ status: "live", entries: () => entries, update: vi.fn(async () => {}), close: vi.fn(), subscribe: () => () => {} });
const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); }); await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const duplicate = async (title: string) => { await click(named(`More for ${title}`)); await click([...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === "Duplicate without cards")); };
const titles = () => [...root.querySelectorAll(".session-row .t")].map((t) => t.textContent);

beforeEach(() => {
  localStorage.clear(); fx.rooms.clear(); fx.opened = []; list.update.mockClear();
  rows = [{ id: "s1", value: { title: "Planning", kind: "review", by: amy, at: 1_700_000_000_000, starts: 1_700_000_000_000, ends: 1_700_000_900_000 } }];
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

it("starts a new one with the same kind, voting rules and card order, without cards or times, and Undo takes it off again", async () => {
  const from = sessionRoom([{ id: "rules", value: { t: "rules", votes: 3, hidden: true, by: amy, at: 1 } }, { id: "c1", value: { t: "card", text: "Old", lane: "to-change", by: amy, at: 1 } }]);
  const made = sessionRoom();
  fx.rooms.set(roomOf("s1"), from).set("*", made);
  localStorage.setItem(orderKey("s1"), "votes");
  await show();
  await duplicate("Planning");
  expect(titles()).toContain("Copy of Planning");
  const copy = rows[1];
  expect(copy?.value).toEqual({ title: "Copy of Planning", kind: "review", by: rico, at: expect.any(Number) });
  // The list reads rooms too, for what waits in them; the copy's is opened to write its rules.
  expect(fx.opened).toEqual(expect.arrayContaining([roomOf("s1"), roomOf(copy?.id ?? "")]));
  expect(made.update).toHaveBeenCalledExactlyOnceWith("rules", expect.objectContaining({ votes: 3, hidden: true, by: rico }));
  expect(localStorage.getItem(orderKey(copy?.id ?? ""))).toBe("votes");
  expect(from.close).toHaveBeenCalled();
  expect(made.close).toHaveBeenCalled();
  expect(root.querySelector(".creative-undo")?.textContent).toContain("Session duplicated, without its cards");
  await click(named("Undo"));
  expect(titles()).toEqual(["Planning"]);
});

it("writes no rules where the first has none of its own, and says so when they could not be read", async () => {
  const made = sessionRoom();
  fx.rooms.set(roomOf("s1"), sessionRoom()).set("*", made);
  await show();
  await duplicate("Planning");
  expect(made.update).not.toHaveBeenCalled();
  expect(root.querySelector(".creative-notice:not(.creative-undo)")).toBeNull();
  fx.rooms.clear();
  await duplicate("Copy of Planning");
  expect(titles().filter((t) => t === "Copy of Planning")).toHaveLength(2);
  expect(root.querySelector(".creative-notice:not(.creative-undo)")?.textContent).toContain("its own lanes and voting rules could not be copied");
});

it("says why when it did not go through, and is not offered to someone who can only look", async () => {
  fx.rooms.set("*", sessionRoom());
  list.update.mockImplementationOnce(async () => { throw new Error("No network"); });
  await show();
  await duplicate("Planning");
  expect(titles()).toEqual(["Planning"]);
  expect(root.querySelector(".creative-notice:not(.creative-undo)")?.textContent).toContain("The session could not be duplicated: No network");
  await show(true);
  expect(named("More for Planning")).toBeUndefined();
});

it("keeps a copy's title within its limit and says Copy of once", () => {
  expect(copyTitle("Copy of Planning")).toBe("Copy of Planning");
  expect(copyTitle("x".repeat(LIMITS.title))).toHaveLength(LIMITS.title);
});
