// @vitest-environment happy-dom
// One real Canvas and one teammate's SDK room use a fake relay to exercise the board's Edge marks wiring.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { fakeCollab, relay, teamScope } from "./teamNet";

const fixture = vi.hoisted(() => ({
  collab: undefined as unknown,
  settings: {} as Record<string, boolean>,
  listeners: new Set<(s: Record<string, boolean>) => void>(),
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return fixture.collab; }, context: { workspace: "ws_1" },
      get settings() { return fixture.settings; },
      view: { params: {} },
      on(event: string, fn: (s: Record<string, boolean>) => void) {
        if (event !== "settings") return () => {};
        fixture.listeners.add(fn);
        return () => fixture.listeners.delete(fn);
      },
      handle, duplicate: real.makeDuplicate(handle), ui: { setTitle: () => {}, toast: vi.fn() }, activeInterval: () => () => {},
    },
  };
});

const stage = (size: number) => ({ configurable: true, get(this: HTMLElement) { return this.classList.contains("stage") ? size : 0; } });
const ctx = new Proxy({}, {
  get: (_t, key) => (key === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}),
  set: () => true,
});
let host: HTMLElement;
let asha: CanvasRoom | undefined;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  fixture.settings = {};
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(stage(800).get);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(stage(600).get);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext);
});
afterEach(() => {
  render(null, host);
  host.remove();
  asha?.close();
  asha = undefined;
  fixture.collab = undefined;
  fixture.listeners.clear();
  vi.restoreAllMocks();
});
const setOn = async (on: boolean) => act(async () => {
  fixture.settings = { labsEdgeMarks: on };
  for (const listener of fixture.listeners) listener(fixture.settings);
});
const tab = () => host.querySelector<HTMLButtonElement>('button[aria-label="Go to Asha"]');
const tick = async (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

it("shows a teammate's edge tab on a live setting change, glides to them on click, and never writes a board edit", async () => {
  const net = relay();
  const remote = fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net);
  asha = (await remote.collab.room("canvas")) as CanvasRoom;
  fixture.collab = fakeCollab(teamScope("member"), net).collab;
  await act(async () => { render(<App />, host); });
  await tick(50);
  asha.setPresence({ cursor: { x: 2_000, y: 150 } });
  await tick(150);
  expect(tab()).toBeNull();
  const board = asha.entries();
  const writes = net.log.length;
  await setOn(true);
  expect(tab()).not.toBeNull();
  await setOn(false);
  expect(tab()).toBeNull();
  await setOn(true);
  const edge = tab();
  if (!edge) throw new Error("missing teammate edge tab");
  await act(async () => { edge.click(); });
  await tick(900);
  expect(tab()).toBeNull();
  expect(asha.entries()).toEqual(board);
  expect(net.log).toHaveLength(writes);
});

async function mountFocusedEdge() {
  const net = relay();
  const remote = fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net);
  asha = (await remote.collab.room("canvas")) as CanvasRoom;
  fixture.collab = fakeCollab(teamScope("member"), net).collab;
  fixture.settings = { labsEdgeMarks: true };
  await act(async () => { render(<App />, host); });
  await tick(50);
  asha.setPresence({ cursor: { x: 2_000, y: 150 } });
  await tick(150);
  const edge = tab(), canvas = host.querySelector<HTMLCanvasElement>("canvas[tabindex='0']");
  if (!edge || !canvas) throw new Error("missing edge tab or board");
  edge.focus();
  expect(document.activeElement).toBe(edge);
  return { edge, canvas, peer: asha, net };
}

it("moves keyboard focus back to the board when activating a tab makes it disappear", async () => {
  const { edge, canvas } = await mountFocusedEdge();
  await act(async () => { edge.click(); });
  await tick(900);
  expect(tab()).toBeNull();
  expect(document.activeElement).toBe(canvas);
});

it("returns focus to the board when the focused teammate moves into view remotely", async () => {
  const { canvas, peer } = await mountFocusedEdge();
  peer.setPresence({ cursor: { x: 400, y: 300 } });
  await tick(150);
  expect(tab()).toBeNull();
  expect(document.activeElement).toBe(canvas);
});

it("does not steal newer focus when a teammate's tab disappears", async () => {
  const { peer } = await mountFocusedEdge();
  const elsewhere = host.querySelector<HTMLButtonElement>('button[aria-label="More"]');
  if (!elsewhere) throw new Error("missing toolbar");
  elsewhere.focus();
  peer.setPresence({ cursor: { x: 400, y: 300 } });
  await tick(150);
  expect(tab()).toBeNull();
  expect(document.activeElement).toBe(elsewhere);
});

it("does not glide from a painted edge tab after its Lab visit retires before repaint", async () => {
  const { edge, peer, net } = await mountFocusedEdge();
  const before = peer.entries(), writes = net.log.length;
  await act(() => {
    fixture.settings = { labsEdgeMarks: false };
    for (const listener of fixture.listeners) listener(fixture.settings);
    edge.click();
    fixture.settings = { labsEdgeMarks: true };
    for (const listener of fixture.listeners) listener(fixture.settings);
  });
  await tick(900);
  const fresh = tab();
  if (!fresh) throw new Error("The retired edge tab moved the view");
  expect(peer.entries()).toEqual(before);
  expect(net.log).toHaveLength(writes);

  await act(() => fresh.click());
  await tick(900);
  expect(tab()).toBeNull();
  expect(peer.entries()).toEqual(before);
  expect(net.log).toHaveLength(writes);
});
