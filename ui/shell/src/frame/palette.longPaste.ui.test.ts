// @vitest-environment happy-dom
// The hotkey palette hands a pick to the main window in one small message (the host drops anything over 8 KB). A paste too
// big for that is refused in plain words and stays in the field; a short one is sent as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, paletteOpen, paletteSeed } from "../state/store";
import { closeFloatingPalette, dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const agentApp = { id: "dev.mini.agent", enabled: true, scope: { kind: "local" }, manifest: { name: "Agent", category: "agent", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Agent", slots: ["pane"] }] } } as never;

let root: HTMLElement;
const field = () => {
  const el = root.querySelector<HTMLInputElement>('[role="combobox"]');
  if (!el) throw new Error("the palette field is not mounted");
  return el;
};
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function typeAndAsk(text: string) {
  act(() => render(h(Palette, { standalone: true }), root));
  await flush();
  const el = field();
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
  await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })); });
  await flush();
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  apps.value = [agentApp];
  paletteSession.value = { shown: true, locked: false, seq: 1 };
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; apps.value = [];
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("a long paste in the hotkey palette", () => {
  it("is refused with a plain message and keeps the palette open", async () => {
    await typeAndAsk("x".repeat(9 * 1024));
    expect(dispatchPalettePayload).not.toHaveBeenCalled();
    expect(closeFloatingPalette).not.toHaveBeenCalled();
    expect(root.textContent).toContain("That is too long to send from here. Open Mini and paste it there.");
    expect(field().value).toHaveLength(9 * 1024);
  });

  it("counts bytes, not characters", async () => {
    await typeAndAsk("é".repeat(4000));
    expect(dispatchPalettePayload).not.toHaveBeenCalled();
    expect(closeFloatingPalette).not.toHaveBeenCalled();
  });

  it("still sends a short prompt", async () => {
    await typeAndAsk("summarise my week");
    expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "agent", text: "summarise my week" });
    expect(closeFloatingPalette).toHaveBeenCalled();
  });
});
