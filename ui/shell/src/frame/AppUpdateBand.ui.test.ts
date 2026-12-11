// @vitest-environment happy-dom
// Band-level Mini update mark (flow SHL-02, shell.html#flow=SHL-02): while the host's scheduled check says a newer Mini
// exists, the top band shows one update icon; pressing it opens Settings › About. With no newer Mini it shows nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const openCore = vi.fn(async () => undefined);
vi.mock("../state/store", () => ({ openCore: (...a: unknown[]) => openCore(...(a as [])) }));
vi.mock("../state/appUpdate", async () => {
  const { signal } = await import("@preact/signals");
  return { appUpdate: signal(null) };
});

import { AppUpdateBand, appUpdateBandLabel } from "./AppUpdateBand";
import { appUpdate } from "../state/appUpdate";

let root: HTMLElement;
const status = (available: boolean) => ({ current: "1.4.0", configured: true, enabled: true, checkedAt: 1, error: null,
  stage: null, canDownload: false,
  available: available ? { version: "1.5.0", url: "https://example.invalid/r", prerelease: false, published: null } : null });

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); openCore.mockClear(); appUpdate.value = null; });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("says which version is waiting and where it opens", () => {
  expect(appUpdateBandLabel("1.5.0")).toBe("Mini 1.5.0 is available. Open About");
});

it("shows nothing while no newer Mini is known", () => {
  act(() => render(h(AppUpdateBand, {}), root));
  expect(root.querySelector("button")).toBeNull();
  act(() => { appUpdate.value = status(false); });
  expect(root.querySelector("button")).toBeNull();
});

it("shows one update icon when a newer Mini exists and opens Settings › About", () => {
  act(() => { appUpdate.value = status(true); });
  act(() => render(h(AppUpdateBand, {}), root));
  const b = root.querySelector<HTMLButtonElement>('button[aria-label="Mini 1.5.0 is available. Open About"]');
  expect(b).not.toBeNull();
  act(() => { b?.click(); });
  expect(openCore).toHaveBeenCalledWith("settings", "", { section: "about" });
  act(() => { appUpdate.value = status(false); });
  expect(root.querySelector("button")).toBeNull();
});
