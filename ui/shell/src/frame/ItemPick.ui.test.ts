// @vitest-environment happy-dom
// "Choose a team item" (`mini.shared.pick`, CONTRACT § 5 "Shared items"): Mini's own list over an app, and the app hears of one item.
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { parseAppMessage, type AppMessage } from "../state/bridgeMsg";
import { resetDiscussionsForTests } from "../state/itemDiscussions";
import { setLiveFrames } from "../state/liveFrames";
import { sharedForgot, sharedSaid } from "../state/sharedItems";
import { apps, contexts, layout } from "../state/store";
import { resetShelfForTests } from "../state/teamShelf";
import type { FrameCtx } from "./bridge";

const h = vi.hoisted(() => ({
  frames: [] as unknown[], sent: [] as { to: string; type: string; re?: string; item?: unknown }[], pressed: true, down: false, asked: [] as string[], rooms: {} as Record<string, Record<string, unknown>>,
  pick: undefined as undefined | ((ctx: unknown, msg: unknown) => void), tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void),
}));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames,
  post: (ctx: { itemId: string }, m: { type: string }) => { h.sent.push({ to: ctx.itemId, ...m }); },
  handleCentrally: (_: string, fn: (ctx: unknown, msg: unknown) => void) => { h.pick = fn; },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap = fn; return () => {}; },
}));
vi.mock("./IntentChooser", () => ({ pressedIn: () => h.pressed }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (_: string, path: string) => {
    const room = /\/(shelf|items)(\/\w+)?\?/.exec(path)?.[1];
    if (!room) return {};
    h.asked.push(room);
    if (h.down) throw new m.HostError(502, { code: "upstream_error", message: "no" } as never);
    return JSON.parse(JSON.stringify({ head: 9, entries: h.rooms[room] ?? {} }));
  };
  return { ...m, req, api: { ...m.api, iconUrl: () => "", portal: async () => ({}) } };
});
const { itemPick, wireItemPick } = await import("./itemPickFrames");
const { ItemPick } = await import("./ItemPick");

const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas";
const team = { account: "acc", org: "org", workspace: "acc/ws" }, other = { ...team, workspace: "acc/ws2" }, mine = { workspace: "personal" };
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });
const frame = (context: object = team, itemId = "n") => ({ appId: NOTES, itemId, context, ready: true }) as unknown as FrameCtx;
const entry = (value: object) => ({ value: { v: 1, app: CANVAS, view: "main", ...value }, seq: 1, by: "u_priya", at: 1 });
const onShelf = (key: string, title: string, pos = 0) => { h.rooms.shelf = { ...h.rooms.shelf, [discussionEntryId(CANVAS, key)]: entry({ key, title, by: "u_priya", byName: "Priya", at: 5, pos }) }; };
const talk = (key: string, title: string, over = {}) => { h.rooms.items = { ...h.rooms.items, [discussionEntryId(CANVAS, key)]: entry({ key, title, conversation: `c_${key}`, count: 2, lastSeq: 2, lastAt: Date.now(), lastBy: "u_priya", lastByName: "Priya", ...over }) }; };
const link = (key: string, ws = "ws") => `mini://open?app=${CANVAS}&item=${key}&ws=${ws}`;
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const Mount = () => { const at = itemPick.value; return at && el(ItemPick, { key: at.id, at }); };
const ask = async (from: FrameCtx, id = "a1", title?: string) => { act(() => { h.pick?.(from, { type: "shared.pick", id, ...(title ? { title } : {}) } as AppMessage); }); await settle(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const box = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const names = () => rows().map((r) => r.querySelector(".cp-name")?.textContent);
const key = (k: string) => act(() => { (document.activeElement ?? document).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const type = (v: string) => act(() => { const b = box(); if (b) { b.value = v; b.dispatchEvent(new Event("input", { bubbles: true })); } });
let root: HTMLElement;

beforeEach(() => {
  Object.assign(h, { frames: [], sent: [], pressed: true, down: false, asked: [], rooms: {} });
  localStorage.clear();
  apps.value = [app(NOTES, "Notes"), app(CANVAS, "Canvas")] as never;
  const ws = (id: string, name: string) => ({ id, name, role: "member", projects: [] });
  contexts.value = { active: team, local: [{ id: "personal", name: "Mine" }], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [ws("acc/ws", "Design"), ws("acc/ws2", "Sales")] }] }] } as never;
  root = document.body.appendChild(document.createElement("div"));
  wireItemPick();
  act(() => render(el(Mount, {}), root));
});
afterEach(async () => {
  await act(async () => { itemPick.value = null; render(null, root); });
  root.remove(); sharedForgot("c"); layout.value = { mode: 1, items: [] };
  await act(async () => { resetShelfForTests(); resetDiscussionsForTests(); contexts.value = null; }); apps.value = [];
});

it("lists what is open here, discussed and kept, once each, and hands over the one that is pressed and nothing else", async () => {
  const from = frame(); h.frames = [from];
  onShelf("a", "Launch plan"); talk("a", "Launch plan"); talk("b", "Budget"); talk("c", "Old talk", { resolved: { by: "u_priya", byName: "Priya", at: 1 } }); onShelf("d", "Kept board");
  layout.value = { mode: 1, items: [{ id: "c", appId: CANVAS, viewId: "main", slot: "pane" }] } as never;
  sharedSaid("c", { appId: CANVAS, viewId: "main", key: "e", title: "My sketch", bound: team as never });
  await ask(from, "a1", "Link a team item");
  expect(dialog()?.textContent).toContain("Link a team item");
  expect(dialog()?.textContent).toContain("Notes gets only the item you choose.");
  expect(names()[0]).toBe("My sketch");
  expect(names().sort()).toEqual(["Budget", "Kept board", "Launch plan", "My sketch"]);
  expect(document.activeElement).toBe(box());
  expect(h.sent).toEqual([]);
  act(() => rows().find((r) => r.textContent?.includes("Launch plan"))?.click());
  expect(h.sent).toEqual([{ to: "n", type: "shared.picked", re: "a1", item: { link: link("a"), title: "Launch plan", app: "Canvas" } }]);
  expect(dialog()).toBeNull();
});

it("is searched and worked with the keyboard, and answers null when it is closed", async () => {
  const from = frame(); h.frames = [from]; onShelf("a", "Launch plan", 1); onShelf("b", "Launch budget", 2); onShelf("c", "Colours", 3);
  await ask(from);
  type("launch");
  expect(names()).toEqual(["Launch plan", "Launch budget"]);
  key("ArrowDown");
  expect(box()?.getAttribute("aria-activedescendant")).toBe(rows()[1]?.id);
  key("Enter");
  expect(h.sent).toEqual([{ to: "n", type: "shared.picked", re: "a1", item: { link: link("b"), title: "Launch budget", app: "Canvas" } }]);
  h.sent = []; await ask(from, "a2");
  expect(document.querySelector('[role="status"]')?.textContent).toBe("");
  type("zz"); key("Enter");
  expect(document.querySelector(".cp-said")?.textContent).toBe("No item has that name.");
  // Said once the typing has stopped, by a line that was there before it had words: one that comes with them is often not read.
  await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toBe("No item has that name."), { timeout: 2000 });
  expect(h.sent).toEqual([]);
  key("Escape");
  expect(h.sent).toEqual([{ to: "n", type: "shared.picked", re: "a2", item: null }]);
  expect(dialog()).toBeNull();
});

it("opens for a press in the asking view only, and one at a time; every other ask is answered null at once", async () => {
  const from = frame(), second = frame(team, "n2"); h.frames = [from, second]; onShelf("a", "Launch plan");
  h.pressed = false; await ask(from);
  expect(dialog()).toBeNull(); expect(h.asked).toEqual([]);
  expect(h.sent).toEqual([{ to: "n", type: "shared.picked", re: "a1", item: null }]);
  h.pressed = true; h.sent = []; await ask(from, "a2"); await ask(second, "b1");
  expect(h.sent).toEqual([{ to: "n2", type: "shared.picked", re: "b1", item: null }]);
  expect(itemPick.value?.id).toBe("a2");
});

it("lists the items of the place the asking view works in, not of the one on screen", async () => {
  const from = frame(other); h.frames = [from]; onShelf("a", "Sales deck");
  layout.value = { mode: 1, items: [{ id: "c", appId: CANVAS, viewId: "main", slot: "pane" }] } as never;
  sharedSaid("c", { appId: CANVAS, viewId: "main", key: "e", title: "Design sketch", bound: team as never });
  await ask(from);
  expect(names()).toEqual(["Sales deck"]);
  act(() => rows()[0]?.click());
  expect(h.sent[0]?.item).toMatchObject({ link: link("a", "ws2") });
});

it("says so where there is no team, where there is nothing yet, and when the Portal does not answer", async () => {
  const own = frame(mine), from = frame(); h.frames = [own, from];
  await ask(own); expect(dialog()?.textContent).toContain("This is a workspace of your own."); expect(h.asked).toEqual([]); key("Escape");
  await ask(from, "a2"); expect(dialog()?.textContent).toContain("No team items yet"); key("Escape");
  await act(async () => { resetShelfForTests(); resetDiscussionsForTests(); }); h.down = true;
  await ask(from, "a3"); expect(dialog()?.textContent).toMatch(/Mini cannot load the team's items|You are offline/);
  h.down = false; onShelf("a", "Launch plan");
  await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Try again"))?.click(); }); await settle();
  expect(names()).toEqual(["Launch plan"]);
  expect(document.activeElement).toBe(box());
});

it("goes with the view that asked", async () => {
  const from = frame(); h.frames = [from]; onShelf("a", "Launch plan");
  await ask(from); act(() => { h.tap?.(from, { type: "hello" }); }); expect(dialog()).toBeNull();
  await ask(from, "a2"); h.frames = []; act(() => setLiveFrames([["x", NOTES]])); expect(dialog()).toBeNull();
  expect(h.sent).toEqual([]);
});

it("reads the message strictly", () => {
  const win = {} as Window;
  const read = (d: object) => parseAppMessage({ data: { mini: 1, type: "shared.pick", ...d }, source: win, origin: "null" }, win, "http://x");
  expect(read({ id: "a1", title: " Link\n it ", scope: "x" })).toEqual({ type: "shared.pick", id: "a1", title: "Link it" });
  expect(read({ id: "a1", title: 4 })).toEqual({ type: "shared.pick", id: "a1" });
  expect(read({ title: "x" })).toBeNull();
});
