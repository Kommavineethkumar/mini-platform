// @vitest-environment happy-dom
// Waiting for you, on the screen: a row of the list says what waits, reads nothing while out of sight, and opening the session
// from it lands on the question or the comment. What was looked at says nothing any more on coming back.
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Entry, Item, Person, SessionInfo } from "../src/model";
import { answerId } from "../src/answers";
import { sharedRoom } from "./support/sharedRoom";

const ME: Person = { id: "u_me", name: "Me" }, ANA = { id: "u_ana", name: "Ana" };
const fx = vi.hoisted(() => ({ rooms: {} as Record<string, unknown>, opened: [] as string[], settings: {} as Record<string, unknown>, active: undefined as undefined | ((on: boolean) => void) }));
vi.mock("@mini/sdk", async (original) => {
  const scope = () => ({ kind: "workspace", key: "team", label: { workspace: "Team" }, self: { id: "u_me", name: "Me" }, role: "member", capabilities: { canWrite: true, canArrange: true, canRead: true, isPersonal: false } });
  return {
    ...(await original<object>()),
    mini: {
      collab: { scope, onScope: () => () => {}, room: async (name: string, o: { presenceMs?: number }) => { if (o?.presenceMs === 0) fx.opened.push(name); if (!fx.rooms[name]) throw new Error("No room"); return fx.rooms[name]; } },
      get settings() { return fx.settings; }, on: () => () => {}, onActive: (cb: (on: boolean) => void) => { fx.active = cb; cb(true); return () => {}; }, activeInterval: () => () => {},
      onViewParams: () => () => {}, ui: { setTitle: () => {}, toast: () => {} }, kv: { get: async () => undefined, set: async () => {} },
    },
    liveSession: () => ({ snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "u_me", name: "Me", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }), subscribe: () => () => {}, close() {}, lookAt: () => {} }),
  };
});

const info = (title: string, at: number): SessionInfo => ({ title, kind: "review", by: ANA, at });
const q = (id: string, by: Person, at: number): Entry<Item> => ({ id, value: { t: "card", text: `Ask ${id}`, lane: "question", by, at } });
let root: HTMLDivElement;
let App: typeof import("../src/App").App;
// The app's first read from disk takes longer than a test's own set-up may, so it comes before all of them.
beforeAll(async () => { await import("../src/App"); }, 60_000);
beforeEach(async () => {
  localStorage.clear(); fx.opened = []; fx.settings = {}; fx.active = undefined;
  document.documentElement.removeAttribute("data-frame-hidden");
  vi.resetModules();
  ({ App } = await import("../src/App"));
  root = document.body.appendChild(document.createElement("div"));
  const list = sharedRoom([], "team");
  const sessions = [{ id: "s1", value: info("Boxes", 10) }, { id: "s2", value: info("Quiet", 20) }];
  fx.rooms = { sessions: { ...list.as(ME), entries: () => sessions, get: (id: string) => sessions.find((s) => s.id === id) } };
});
afterEach(async () => { const { render: off } = await import("preact"); await act(() => off(null, root)); root.remove(); });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((ok) => setTimeout(ok, 5)); }); };
const show = async () => { const { render: draw, h } = await import("preact"); await act(async () => { draw(h(App, {}), root); }); await settle(); };
const row = (id: string) => root.querySelector<HTMLElement>(`[data-session="${id}"]`);
const line = (id: string) => row(id)?.querySelector(".session-waiting")?.textContent;
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("Nothing to press"); await act(async () => { el.click(); }); await settle(); };

it("says what waits, lands on that question with the keyboard on it, and says nothing more once it was looked at", async () => {
  const room = sharedRoom([q("mine", ME, 5), q("other", ANA, 6), { id: answerId("other", ME.id), value: { t: "answer", card: "other", text: "Yes", by: ME, at: 7 } }, { id: answerId("mine", ANA.id), value: { t: "answer", card: "mine", text: "Blue", by: ANA, at: 8 } }], "team");
  fx.rooms["s.s1"] = room.as(ME);
  fx.rooms["s.s2"] = sharedRoom([], "team").as(ME);
  await show();
  expect(line("s1")).toBe("Your question was answered");
  expect(line("s2")).toBeUndefined();
  expect(fx.opened.sort()).toEqual(["s.s1", "s.s2"]);
  await press(row("s1")?.querySelector<HTMLElement>(".session-open"));
  const card = root.querySelector<HTMLElement>('[data-card="mine"]');
  expect(card?.querySelector(".catch-pulse")).not.toBeNull();
  expect(document.activeElement).toBe(card);
  await press(root.querySelector<HTMLElement>('button[aria-label="All sessions"]'));
  // Nothing waits any more: the row says quietly what is there.
  expect(line("s1")).toBe("2 questions");
  expect(row("s1")?.querySelector(".session-waiting.quiet")).not.toBeNull();
  // Only the session that was opened is read again; the other was read a moment ago.
  expect(fx.opened.slice(2)).toEqual(["s.s1"]);
});

it("opens the comment that mentions this person", async () => {
  fx.settings = { labsPins: true };
  fx.rooms["s.s1"] = sharedRoom([q("c", ME, 5)], "team").as(ME);
  const pins = [{ id: "p:1", value: { t: "pin", on: { card: "c" }, text: "@Me look here", by: ANA, at: 50, to: [ME] } }];
  fx.rooms["p.s1"] = { ...sharedRoom([], "team").as(ME), entries: () => pins };
  await show();
  expect(line("s1")).toBe("Ana mentioned you");
  await press(row("s1")?.querySelector<HTMLElement>(".session-open"));
  await settle();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("look here");
});

it("reads nothing while the list is out of sight, and reads when it comes back; a session that cannot be read says nothing", async () => {
  fx.rooms["s.s1"] = sharedRoom([q("a", ANA, 5), q("b", ANA, 6)], "team").as(ME);
  document.documentElement.setAttribute("data-frame-hidden", "");
  await show();
  expect(fx.opened).toEqual([]);
  document.documentElement.removeAttribute("data-frame-hidden");
  await act(async () => { fx.active?.(true); });
  await settle();
  expect(line("s1")).toBe("2 questions open");
  expect(row("s2")).not.toBeNull();
  expect(line("s2")).toBeUndefined();
});
