// @vitest-environment happy-dom
// Setup is drawn by Gate, not Frame. When Mini starts on setup (a first run, or a setup left half-way and reloaded),
// Gate is the only thing on screen, so it has to follow the lab switches itself or the labs setup reads stay off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Gate } from "./Frame";
import { api } from "../api/client";
import { labFifteen, resetLabsForTest } from "../state/labs";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null }));

let root: HTMLElement;
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  resetLabsForTest();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  resetLabsForTest();
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it("reads the lab switches when setup is the first thing on screen", async () => {
  vi.spyOn(api, "coreSettings").mockResolvedValue({ "labs.fifteen": true } as never);
  expect(labFifteen.value).toBe(false);
  act(() => render(h(Gate, {}), root));
  await flush();
  expect(labFifteen.value).toBe(true);
});

it("leaves every lab off when the settings cannot be read", async () => {
  vi.spyOn(api, "coreSettings").mockRejectedValue(new Error("offline"));
  act(() => render(h(Gate, {}), root));
  await flush();
  expect(labFifteen.value).toBe(false);
});
