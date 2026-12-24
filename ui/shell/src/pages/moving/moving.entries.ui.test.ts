// @vitest-environment happy-dom
// Moving day's two doors, Settings › General and the end of setup, are there only with the lab on; the page itself has been
// shown inert with the lab off in moving.ui.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { labMoving } from "../../state/labSignals";
import { apps } from "../../state/store";
import { General } from "../settings/General";
import { Done } from "../onboarding";

let root: HTMLDivElement;
const text = () => root.textContent ?? "";
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const browser = { id: "dev.mini.browser", version: "1.0.0", enabled: true, scope: { kind: "user" }, manifest: { id: "dev.mini.browser", name: "Browser", actions: [], views: [], capabilities: [] } };

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "providers").mockResolvedValue([]);
  vi.spyOn(api, "detected").mockResolvedValue({ agents: [], env: [] } as never);
  apps.value = [browser] as never;
});
afterEach(() => { render(null, root); root.remove(); labMoving.value = false; apps.value = []; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const general = async () => { await act(() => { render(h(General as never, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), root); }); await settle(); };
const done = async () => {
  const ctx = { start: {}, next: vi.fn(), back: vi.fn(), toast: vi.fn(), navigate: vi.fn(), info: { index: 0, total: 1 } };
  await act(() => { render(h(Done as never, ctx as never), root); });
  await settle();
};

describe("Moving day's entries", () => {
  it("Settings › General has no 'Move in from another browser' with the lab off, and has it with the lab on", async () => {
    await general();
    expect(text()).not.toContain("Move in from another browser");
    expect(text()).not.toContain("Start moving in");
    await act(() => { labMoving.value = true; });
    await settle();
    expect(text()).toContain("Move in from another browser");
  });

  it("the end of setup has no 'Move in from another browser' with the lab off, and has it with the lab on", async () => {
    await done();
    expect(text()).not.toContain("Move in from another browser");
    await act(() => { labMoving.value = true; });
    await settle();
    expect(text()).toContain("Move in from another browser");
  });
});
