// @vitest-environment happy-dom
// Pre-mended (STA-11): an app frame that cannot start shows the three-part card: what happened, that the other apps keep
// running and this one changed nothing (it never got its token), and Try again, which reloads the frame. With the lab off
// the old one-line note stays.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { AppFrame } from "./AppFrame";
import { api, HostError } from "../api/client";
import * as client from "../api/client";
import { layout, winW } from "../state/store";
import { labPremended, resetLabsForTest } from "../state/labs";

const appId = "dev.mini.notes";
const item = { id: "n1", appId, viewId: "main", slot: "pane" as const };
const app = { id: appId, version: "1.0.0", enabled: true, manifest: { name: "Notes", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 1, items: [item] }; winW.value = 1600;
  labPremended.value = true;
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const facts = () => [...root.querySelectorAll(".mini-fail-facts > .mini-fail-fact")].map((f) => [f.querySelector("dt")?.textContent, f.querySelector("dd")?.textContent]);
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`missing button ${label}`); return b; };

it("says what happened, what is safe and the one thing to do, and Try again reloads the frame", async () => {
  const token = vi.spyOn(api, "appToken").mockRejectedValueOnce(new HostError(403, { code: "forbidden", message: "" }))
    .mockResolvedValue({ token: "token_0123456789" } as never);
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  await flush();
  const card = root.querySelector('[data-testid="frame-error"] .mini-error-card');
  expect(card?.textContent).toContain("Notes could not start");
  expect(facts()).toEqual([
    ["1What happened", "You do not have permission to do that."],
    ["2What is safe", "Your other apps keep running. Notes never connected to Mini, so it changed nothing."],
    ["3One thing to do", "Try again."],
  ]);
  act(() => { button("Try again").click(); });
  await flush();
  expect(token).toHaveBeenCalledTimes(2);
  expect(root.querySelector('[data-testid="frame-error"]')).toBeNull();
});

it("does not reload the frame by itself while the host is away", async () => {
  vi.useFakeTimers();
  const token = vi.spyOn(api, "appToken").mockRejectedValue(new TypeError("Failed to fetch"));
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  await flush();
  expect(facts()[2]).toEqual(["3One thing to do", "Check that Mini is still running."]);
  await act(async () => { vi.advanceTimersByTime(60_000); });
  expect(token).toHaveBeenCalledTimes(1);
  expect(button("Try again")).toBeTruthy();
});

it("keeps the one-line note with the lab off", async () => {
  labPremended.value = false;
  vi.spyOn(api, "appToken").mockRejectedValue(new HostError(403, { code: "forbidden", message: "" }));
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  await flush();
  expect(root.querySelector(".mini-error-card")).toBeNull();
  const note = root.querySelector(".frame-note[role=alert]")?.textContent ?? "";
  expect(note).toContain("Notes could not start");
  expect(note).toContain("You do not have permission to do that.");
});
