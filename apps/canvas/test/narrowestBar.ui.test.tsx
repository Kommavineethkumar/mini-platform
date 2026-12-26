// @vitest-environment happy-dom
// The toolbar in the narrowest pane, with teammates on the board: who is here is one small count, and Export is a row of More, so the
// bar keeps its one row when they arrive. Nothing it held is out of reach. The whole Canvas over teamNet.ts's relay.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, get settings() { return mocks.settings; },
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { App } from "../src/App";
import { validShape, type BoxShape } from "../src/model";
import { boardAction, closeMenus, menuRows, moreRow, openMenu, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** A pane this many pixels wide, for the widths the toolbar asks about. */
const pane = (px: number) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.split(",").some((part) => !part.includes("coarse") && px <= Number(/max-width: (\d+)px/.exec(part)?.[1] ?? 0)), media: q, addEventListener() {}, removeEventListener() {} }));
const bar = () => el.querySelector<HTMLElement>(".bar");
const count = () => bar()?.querySelector<HTMLButtonElement>(".rollcall-open") ?? null;
const inBar = (label: string) => bar()?.querySelector(`button[aria-label="${label}"]`) ?? null;
const rooms: { close(): void }[] = [];

/** The board with Asha and Ben on it too, and one box. */
async function open(px: number, role: CollabRole = "member") {
  pane(px);
  const net = relay();
  for (const [id, name] of [["usr_asha", "Asha"], ["usr_ben", "Ben"]] as const) {
    const room = await fakeCollab(teamScope("member", { id, name }), net).collab.room("canvas", { validate: validShape });
    rooms.push(room);
    if (id === "usr_asha") await room.update("s1:1", { kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 60, rot: 0, fill: "accent", stroke: "accent", text: "Hello" } as BoxShape as never);
    (room as unknown as { setPresence(p: unknown): void }).setPresence({ name, cursor: { x: 10, y: 10 } });
  }
  mocks.collab = fakeCollab(teamScope(role), net).collab;
  await act(async () => { render(<App />, el); });
  await tick(250);
}
afterEach(async () => { mocks.settings = {}; await closeMenus(); await act(async () => { render(null, el); }); for (const r of rooms.splice(0)) r.close(); vi.unstubAllGlobals(); });

it.each([["", {}], [" with roll call", { labsRollCall: true }]])("shows teammates as one count%s, which opens who is here", async (_, settings) => {
  mocks.settings = settings;
  await open(380);
  expect(bar()?.querySelectorAll(".peer-chip, .presence-more")).toHaveLength(0);
  expect(count()?.getAttribute("aria-label")).toBe("labsRollCall" in settings ? "2 people here, show who and where" : "2 other people here, show who");
  expect(count()?.textContent).toBe("2");
  await act(async () => { count()?.click(); });
  expect(document.body.textContent).toContain("Asha");
  expect(document.body.textContent).toContain("Ben");
});

it("has Export in More, and it opens the same menu", async () => {
  await open(380);
  expect(inBar("Export")).toBeNull();
  await boardAction("Export…", el);
  await tick();
  expect(openMenu("More")).toBeNull();
  expect(menuRows("Export").map(rowLabel)).toContain("Download PNG");
  expect(openMenu("Export")?.contains(document.activeElement)).toBe(true);
});

it("keeps the faces and Export on the bar of a wider pane, and for someone who may only view the board", async () => {
  await open(500);
  expect(inBar("Export")).not.toBeNull();
  expect(bar()?.querySelectorAll(".peer-chip")).toHaveLength(1);
  expect(await moreRow("Export…", el)).toBeNull();
  await closeMenus();
  await act(async () => { render(null, el); });
  await open(380, "viewer");
  expect(inBar("Export")).not.toBeNull();
  expect(bar()?.querySelectorAll(".peer-chip")).toHaveLength(1);
});
