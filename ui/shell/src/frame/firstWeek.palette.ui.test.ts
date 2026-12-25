// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hintMemory } from "../state/firstHints";
import { resetFirstWeekForTest, wireFirstWeek } from "../state/firstWeek";
import { labBar } from "../state/labs";
import { apps, paletteOpen, route } from "../state/store";
import { Palette } from "./Palette";

const { providers } = vi.hoisted(() => ({ providers: vi.fn(async (): Promise<unknown[]> => []) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), usage: async () => ({ enabled: false, proactive: false, windowDays: 7, apps: [] }), iconUrl: () => "", providers, acpRegistrations: async () => [] } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
let root: HTMLElement;

beforeEach(() => {
  localStorage.clear();
  hintMemory.value = { seen: [], off: false };
  providers.mockResolvedValue([]);
  root = document.createElement("div");
  document.body.append(root);
  apps.value = [];
  labBar.value = true;
  resetFirstWeekForTest();
  wireFirstWeek(() => false);
  paletteOpen.value = true;
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetFirstWeekForTest(); paletteOpen.value = false; labBar.value = false; });

const group = () => root.querySelector<HTMLElement>("[role='group'][aria-label='Suggested']");
const titles = (el: ParentNode) => [...el.querySelectorAll(".pal-item .a")].map((r) => r.textContent);

it("leads the empty bar with one Suggested group holding the step, what one can type and Not now, and Not now takes it away", async () => {
  act(() => render(h(Palette, {}), root));
  await flush();
  const g = group();
  expect(g).not.toBeNull();
  expect(titles(g as HTMLElement)).toEqual(["Connect a model", "What you can type", "Not now"]);
  expect(titles(root).filter((t) => t === "Connect a model")).toHaveLength(1);
  const notNow = [...(g as HTMLElement).querySelectorAll<HTMLElement>(".pal-item")].find((r) => r.textContent?.includes("Stop suggesting “Connect a model”"));
  act(() => notNow?.click());
  await flush();
  expect(group()).toBeNull();
});

it("shows nothing when the host reports a model already connected", async () => {
  providers.mockResolvedValue([{ id: "p", kind: "ollama", models: [] }]);
  act(() => render(h(Palette, {}), root));
  await flush();
  expect(group()).toBeNull();
});

it("opens Settings › Agent › Models when the step is chosen", async () => {
  act(() => render(h(Palette, {}), root));
  await flush();
  const step = [...(group() as HTMLElement).querySelectorAll<HTMLElement>(".pal-item")].find((r) => r.textContent?.includes("Connect a model"));
  act(() => step?.click());
  await flush();
  expect(route.value).toBe("settings/models");
  expect(paletteOpen.value).toBe(false);
});
