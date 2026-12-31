// @vitest-environment happy-dom
// The list of sessions put in order (shelf.ts), on the screen: pin, group, archive, each with its way back, and the gallery.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCollabRoom } from "@mini/kit";
import { Home } from "../src/Home";
import { roomOf, validItem, validSession, type Item, type Opening, type SessionInfo } from "../src/model";
import { forgetPictures } from "../src/readPictures";
import type { Room } from "../src/rooms";
import { ROUND_ID, newRound } from "../src/round";
import { archivedEntry, groupEntry, memberEntry, SHELF_ROOM, shelfProblemOf } from "../src/shelf";
import { useShelf } from "../src/useShelf";
import { plainRoom } from "./support/plainRoom";

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), opened: [] as { name: string; presence?: number }[] }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { ui: {}, on: () => () => {}, onActive: () => () => {}, settings: {}, collab: {
  scope: () => ({ key: "team" }), onScope: () => () => {},
  room: async (name: string, o: { presenceMs?: number }) => { fx.opened.push({ name, presence: o?.presenceMs }); const r = fx.rooms.get(name); if (!r) throw new Error("No room"); return r; },
} } }));

const amy = { id: "amy", name: "Amy" }, me = { id: "me", name: "Me" }, NOW = Date.now(), DAY = 86_400_000;
const info = (title: string, at: number, o: Partial<SessionInfo> = {}) => ({ title, kind: "brainstorm" as const, by: amy, at, ...o });
const G = "gspring01";
let root: HTMLDivElement, list: ReturnType<typeof plainRoom>, shelf: ReturnType<typeof plainRoom>;
const onOpen = vi.fn<(o: Opening) => void>();

function Screen() {
  const room = list.room as unknown as Room<SessionInfo>, state = useCollabRoom<SessionInfo, unknown>(room), here = useShelf(room);
  return <Home room={room} state={state} error={null} now={NOW} onOpen={onOpen} shelf={here} />;
}
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((ok) => setTimeout(ok, 5)); }); };
const show = async (sessions: { id: string; value: SessionInfo }[], kept: { id: string; value: unknown }[] = [], o: { readOnly?: boolean; kind?: string } = {}) => {
  list = plainRoom(validSession, sessions, { self: me, ...o }); shelf = plainRoom(shelfProblemOf, kept, { self: me, ...o });
  fx.rooms.set(SHELF_ROOM, shelf.room);
  await act(async () => render(<Screen />, root)); await settle();
};
const three = [{ id: "a", value: info("Alpha", NOW - 3 * DAY) }, { id: "b", value: info("Beta", NOW - 4 * DAY) }, { id: "c", value: info("Gamma", NOW - 5 * DAY) }];
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("Nothing to press"); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const item = (start: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.startsWith(start));
const menu = async (title: string, start: string) => { await press(button(`More for ${title}`)); await press(item(start)); };
const under = (label: string) => [...root.querySelectorAll(`section[aria-label="${label}"] .session-row .t`)].map((t) => t.textContent);
const type = async (el: HTMLInputElement | null | undefined, text: string) => { await act(async () => { const i = el as HTMLInputElement; i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const key = async (el: Element | null | undefined, k: string) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const opener = (id: string) => root.querySelector<HTMLElement>(`[data-session="${id}"] .session-open`);

beforeEach(() => { vi.stubGlobal("IntersectionObserver", undefined); localStorage.clear(); fx.rooms.clear(); fx.opened = []; onOpen.mockClear(); forgetPictures(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

it("pins a session for this person alone, from its menu or with P, and says so", async () => {
  await show(three);
  await press(button("More for Beta"));
  expect(item("Pin")?.textContent).toContain("Only you see your pins");
  await press(item("Pin"));
  expect([under("Pinned"), under("Earlier")]).toEqual([["Beta"], ["Alpha", "Gamma"]]);
  expect(root.querySelector('section[aria-label="Pinned"]')?.textContent).toContain("Only you see these, on this device.");
  expect(shelf.ids()).toEqual([]);
  await key(opener("b"), "p");
  expect(under("Pinned")).toEqual([]);
});

it("archives a session for everyone, takes it back with Undo, finds it by search and brings it back", async () => {
  await show(Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, value: info(`Session ${i}`, NOW - (i + 2) * DAY) })));
  opener("s2")?.focus();
  await press(button("More for Session 2"));
  expect(item("Archive")?.textContent).toContain("For everyone in Studio. Search still finds it");
  await press(item("Archive"));
  expect(under("Earlier")).not.toContain("Session 2");
  expect([shelf.ids(), root.querySelector(".creative-undo")?.textContent]).toEqual([[archivedEntry("s2")], expect.stringContaining("Session archived for everyone in Studio")]);
  await press(button("Undo"));
  expect([shelf.ids(), under("Earlier").includes("Session 2")]).toEqual([[], true]);

  await key(opener("s2"), "a");
  expect(under("Archived")).toEqual([]); // closed until it is asked for
  await type(root.querySelector<HTMLInputElement>("search input"), "session 2");
  expect(under("Archived")).toEqual(["Session 2"]);
  await press(opener("s2"));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ session: "s2" }));
  await press(button("Bring back Session 2"));
  expect([shelf.ids(), under("Earlier")]).toEqual([[], ["Session 2"]]);
});

it("makes a group with the sessions chosen, moves one out, and removing the group leaves its sessions on the list", async () => {
  await show(three);
  await menu("Alpha", "Add to a group");
  await press(item("New group"));
  const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');
  expect(sheet()?.textContent).toContain("Groups are shared: everyone in Studio sees them and can change them.");
  await type(sheet()?.querySelector<HTMLInputElement>('input:not([type="checkbox"])'), "Spring  launch ");
  await press([...(sheet()?.querySelectorAll<HTMLElement>(".mini-check") ?? [])].find((c) => c.textContent?.includes("Gamma"))?.querySelector("input"));
  await press(button("Make the group"));
  expect(sheet()).toBeNull();
  expect([under("Spring launch"), under("Earlier")]).toEqual([["Alpha", "Gamma"], ["Beta"]]);
  await menu("Alpha", "Change group");
  await press(item("In no group"));
  expect(under("Spring launch")).toEqual(["Gamma"]);
  await press(button("More for the group Spring launch"));
  await press(item("Remove the group"));
  expect([under("Earlier"), shelf.ids()]).toEqual([["Alpha", "Beta", "Gamma"], []]);
  await press(button("Undo"));
  expect(under("Spring launch")).toEqual(["Gamma"]);
});

it("keeps what someone else changed meanwhile when a change is taken back, and says why when one fails", async () => {
  await show(three, [{ id: groupEntry(G), value: { t: "group", name: "Spring", color: "blue", by: amy, at: 1 } }]);
  await menu("Alpha", "Add to a group");
  await press(item("Spring"));
  await act(async () => { await shelf.room.update(memberEntry("a"), { t: "member", group: G, by: amy, at: 99 }); });
  await press(button("Undo"));
  expect(shelf.value(memberEntry("a"))).toMatchObject({ by: amy });
  shelf.gate.fail = new Error("You seem to be offline.");
  await menu("Beta", "Archive");
  expect(root.querySelector(".creative-notice")?.textContent).toContain("The session could not be archived: You seem to be offline.");
  expect(under("Earlier")).toContain("Beta");
});

it("offers someone who can only look their own pins and nothing that is shared", async () => {
  await show(three, [], { readOnly: true });
  await press(button("More for Alpha"));
  expect([...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent?.slice(0, 3))).toEqual(["Pin"]);
  expect(button("New group")).toBeUndefined();
});

it("never archives a session that is on now or still to come, and says nothing of others in a personal workspace", async () => {
  await show([{ id: "on", value: info("Live one", 1, { starts: NOW - DAY, ends: NOW + DAY }) }, ...three], [{ id: archivedEntry("on"), value: { t: "archived", by: amy, at: 1 } }], { kind: "personal" });
  expect(under("On now")).toEqual(["Live one"]);
  await press(button("More for Live one"));
  expect(item("Archive")).toBeUndefined();
  await press(button("More for Live one"));
  await menu("Alpha", "Archive");
  expect(root.querySelector(".creative-undo")?.textContent).not.toContain("everyone");
});

it("shows the sessions as pictures of their boards, remembers it, and keeps cards that lie face down to themselves", async () => {
  const card = (id: string, text: string, at: number) => ({ id, value: { t: "card", text, lane: "ideas", by: amy, at } as Item });
  fx.rooms.set(roomOf("a"), plainRoom(validItem, [card("1", "Blue theme", NOW - DAY), card("2", "Secret name", NOW), { id: ROUND_ID, value: newRound(5, amy, NOW - 1000) }], { self: me }).room);
  fx.rooms.set(roomOf("b"), plainRoom(validItem, [], { self: me }).room);
  await show(three);
  expect(root.querySelector(".session-picture")).toBeNull();
  await press([...root.querySelectorAll('[role="radio"]')].find((r) => r.textContent === "Gallery"));
  const picture = (id: string) => root.querySelector(`[data-session="${id}"] .session-picture`);
  await vi.waitFor(() => expect(picture("c")?.classList.contains("read")).toBe(true));
  await settle();
  expect(picture("a")?.textContent).toContain("Blue theme");
  expect(picture("a")?.querySelectorAll(".bd-down")).toHaveLength(1);
  expect(root.textContent).not.toContain("Secret");
  expect([picture("b")?.textContent, picture("c")?.textContent]).toEqual([expect.stringContaining("No cards yet"), expect.stringContaining("Open it to see the board")]);
  // Looking at the pictures shows nobody in a session.
  expect(fx.opened.filter((o) => o.name.startsWith("s.")).every((o) => o.presence === 0)).toBe(true);
  await act(() => render(null, root)); await show(three);
  expect(root.querySelectorAll(".session-picture")).toHaveLength(3);
});

it("tells what a search among the sessions for a group finds, while the keyboard stays in the field", async () => {
  await show(Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, value: info(`Session ${i}`, NOW - (i + 2) * DAY) })));
  await menu("Session 3", "Add to a group"); await press(item("New group"));
  const told = () => [...document.querySelectorAll('.offer-cards .sr-only[role="status"]')].map((e) => e.textContent).filter(Boolean), field = document.querySelector<HTMLInputElement>('[aria-label="Search the sessions"]');
  expect(told()).toEqual([]);
  await type(field, "session 7"); expect(told()).toEqual(["1 session found"]);
  await type(field, "boats"); expect(told()).toEqual(["No session has those words."]);
});
