// @vitest-environment happy-dom
// A dot vote on a team's board while the person who started it looks at another app: their view sends nothing meanwhile, and is not gone
// (App.tsx, quietPeers.ts, over the relay in teamNet.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return { ...real, mini: { get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: { labsVote: true, labsTimer: true }, view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle), ui: { setTitle: () => {}, toast: vi.fn() }, activeInterval: () => () => {} } };
});
import { COLLAB_LIMITS } from "@mini/types";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { MINUTE } from "../src/timer";
import { rect } from "./fixtures/boards";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const usual = { presenceMs: COLLAB_LIMITS.presenceMs, peerSilenceMs: COLLAB_LIMITS.peerSilenceMs }, limits = COLLAB_LIMITS as { presenceMs: number; peerSilenceMs: number };
let el: HTMLElement, net: ReturnType<typeof relay>, asha: CanvasRoom;
beforeEach(async () => {
  Object.assign(limits, { presenceMs: 400, peerSilenceMs: 900 });
  net = relay();
  asha = await fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net).collab.room("canvas") as unknown as CanvasRoom;
  await asha.batch([{ op: "arr", key: "coords", value: { relativeAfter: 0 } }, { op: "set", id: "asha1:1", value: rect({ kind: "sticky", x: 0, y: 0, w: 160, h: 160, text: "Venue" }) }]);
  mocks.collab = fakeCollab(teamScope("member"), net).collab;
  el = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, el); });
  await vi.waitFor(async () => { await tick(); expect(el.querySelector("canvas")?.getAttribute("aria-label")).toContain("1 shape"); }, { timeout: 5000 });
});
afterEach(async () => { await act(async () => { render(null, el); }); el.remove(); asha.close(); Object.assign(limits, usual); mocks.collab = undefined; });

const pill = () => el.querySelector(".vote-pill:not([data-leaving])")?.textContent ?? "";

it("goes on with everybody's dots and the timer while its starter looks at another app, and ends when they leave", async () => {
  await act(async () => { asha.setPresence({ live: { vote: { s: 5, dots: 3, shown: false }, timer: { end: Date.now() + 5 * MINUTE, len: 5 * MINUTE } } } as never); });
  await vi.waitFor(async () => { await tick(); expect(pill()).toContain("3"); }, { timeout: 5000 });
  const canvas = el.querySelector("canvas");
  for (const type of ["pointerdown", "pointerup"]) await act(async () => { canvas?.dispatchEvent(new PointerEvent(type, { clientX: 120, clientY: 120, bubbles: true, button: 0, pointerId: 1 })); });
  await tick();
  const given = pill();
  expect(given).toContain("2");
  // Nothing is heard of her for longer than it takes to be off the list of who is here.
  net.hold("usr_me");
  await tick(1400);
  expect(pill()).toBe(given);
  expect(el.querySelector(".timer-pill:not([data-leaving])")?.getAttribute("aria-label")).toBe("Asha's timer");
  net.release("usr_me");
  await tick(100);
  expect(pill()).toBe(given);
  await act(async () => { net.leave("usr_asha"); });
  // On a busy machine this takes longer than the tenth of a second it needs otherwise.
  await vi.waitFor(async () => { await tick(); expect(pill()).toBe(""); }, { timeout: 5000 });
  expect(el.querySelector(".timer-pill:not([data-leaving])")).toBeNull();
}, 60_000);
