// @vitest-environment happy-dom
// The team's board as one of its shared items (sharedBoard.ts), in the real Canvas over teamNet.ts's relay: named while it is on
// screen, never a person's own board or a personal canvas, and opened from a teammate's key the way a link to the board is.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { type CollabScope, personalCollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, params: {} as Record<string, unknown>,
  shown: [] as unknown[], linkable: [] as unknown[], did: [] as string[], open: undefined as ((key: string) => unknown) | undefined,
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {}, get view() { return { params: mocks.params }; },
      shared: { show: (item: unknown) => { mocks.shown.push(item); }, linkable: (item: unknown) => { mocks.linkable.push(item); }, did: (words: string) => { mocks.did.push(words); }, onOpen: (cb: (key: string) => unknown) => { mocks.open = cb; return () => { mocks.open = undefined; }; } },
      on: () => () => {}, handle, duplicate: real.makeDuplicate(handle), ui: { setTitle: () => {}, toast: vi.fn(), openView: vi.fn() }, activeInterval: () => () => {},
    },
  };
});
import { App } from "../src/App";
import { OWN_BOARD_GONE, SHARED_BOARD_ELSEWHERE, SHARED_BOARD_GONE, editWords, sharedBoardOf } from "../src/sharedBoard";
import { type BoxShape, validShape } from "../src/model";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const box = (x: number): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent" });
const host = document.createElement("div");
document.body.append(host);
let net: ReturnType<typeof relay>;
beforeEach(() => { net = relay(); mocks.shown.length = 0; mocks.linkable.length = 0; mocks.did.length = 0; mocks.params = {}; });
afterEach(() => { render(null, host); });

const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Asha, on her own computer, puts two shapes on the team's board. */
const asha = async () => {
  const room = await fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net).collab.room("canvas", { validate: validShape });
  await room.batch([{ op: "set", id: "abc:1", value: box(0) }, { op: "set", id: "abc:2", value: box(200) }]);
  room.close();
};
const mount = async (scope: CollabScope) => {
  const device = fakeCollab(scope, net);
  // A board of the person's own, on this device, with one shape.
  const own = await device.collab.room("canvas.copy.mine", { validate: validShape, scope: "personal" });
  await own.update("me:1", box(50));
  own.close();
  mocks.collab = device.collab;
  await act(async () => { render(<App />, host); });
  await tick();
  return device;
};
const send = async (key: string) => { await act(async () => { mocks.open?.(key); }); await tick(); await tick(); };
const label = () => host.querySelector("canvas")?.getAttribute("aria-label");
const named = () => mocks.shown.at(-1);
// Canvas has its own Chat for the board, so Mini offers no second place to talk about it.
const BOARD = { key: "canvas", title: "Design board", discussion: false };

it.each(["member", "viewer"] as const)("names the team's board while a %s has it on screen", async (role) => {
  await asha();
  await mount(teamScope(role));
  expect(label()).toContain("2 shapes");
  expect(named()).toEqual(BOARD);
  // The same key for links to items of other apps, also for somebody who may only look.
  expect(mocks.linkable.at(-1)).toEqual({ key: "canvas", title: "Design board" });
});

it("never takes a key of the person's own for the team's board", async () => {
  await asha();
  await mount(teamScope("member"));
  await send("mine:canvas");
  expect(host.textContent).toContain(OWN_BOARD_GONE);
  expect(label()).toContain("2 shapes");
});

it("never names a board of the person's own, and a teammate's key goes from it to the team's board", async () => {
  await asha();
  mocks.params = { board: "canvas.copy.mine" };
  await mount(teamScope("member"));
  expect(label()).toContain("1 shape");
  expect(mocks.shown.every((item) => item === null)).toBe(true);
  await send("canvas");
  expect(label()).toContain("2 shapes");
  expect(named()).toEqual(BOARD);
  expect(host.textContent).not.toContain("What you opened was deleted from this board");
});

it("names nothing once the access is gone or the view leaves the team", async () => {
  await asha();
  await mount(teamScope("member"));
  await act(() => net.status("access-removed"));
  await tick();
  expect(named()).toBeNull();
  render(null, host);
  net = relay(); await asha();
  const again = await mount(teamScope("member"));
  expect(named()).toEqual(BOARD);
  await act(() => again.setScope(personalCollabScope("ws_1", { workspace: "Home" })));
  await tick();
  expect(named()).toBeNull();
});

it("says so for a key it does not know, and on a personal canvas, and leaves the board as it is", async () => {
  await asha();
  await mount(teamScope("member"));
  await send("canvas.copy.hers");
  expect(host.textContent).toContain(SHARED_BOARD_GONE);
  expect(label()).toContain("2 shapes");
  render(null, host);
  mocks.shown.length = 0;
  await mount(personalCollabScope("ws_1", { workspace: "Home" }));
  await send("canvas");
  expect(host.textContent).toContain(SHARED_BOARD_ELSEWHERE);
  expect(mocks.shown.every((item) => item === null)).toBe(true);
});

it("follows the name of the project or workspace", () => {
  const scope = teamScope("member"), room = (label: { workspace: string }) => ({ name: "canvas", status: "live" as const, scope: { ...scope, label } });
  expect(sharedBoardOf(room({ workspace: "Studio" }), null)?.title).toBe("Studio board");
  expect(sharedBoardOf(room({ workspace: "Studio two" }), null)?.title).toBe("Studio two board");
  expect(sharedBoardOf(room({ workspace: "Studio" }), undefined)).toBeNull();
});

it("tells the team what this person did to the board once it is saved, and not what a teammate did", async () => {
  await asha();
  await mount(teamScope("member"));
  expect(mocks.did).toEqual([]);
  const canvas = host.querySelector("canvas");
  if (!canvas) throw new Error("no board");
  const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { canvas.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await tick(); };
  canvas.focus();
  await key("a", { ctrlKey: true });
  await key("ArrowRight");
  expect(mocks.did).toEqual(["changed the board"]);
  await key("Delete");
  expect(label()).toContain("0 shapes");
  expect(mocks.did).toEqual(["changed the board", "removed things from the board"]);
  expect(editWords([{ op: "create", id: "abc:3", shape: box(0) }, { op: "delete", id: "abc:1" }])).toBe("added to the board");
});
