// @vitest-environment happy-dom
// Settings › About › Updates: the Download update button appears for a newer Mini the build can check, starts the host's download,
// and the row follows the stage the host reports (downloading, failed with its sentence, ready with the honest "not installed").
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { AppUpdateStatus } from "../../api/client";
import { appUpdate } from "../../state/appUpdate";
import { Updates } from "./About";

const apiMock = vi.hoisted(() => ({ appUpdate: vi.fn(), appUpdateDownload: vi.fn(), coreSettings: vi.fn(async () => ({})) }));
vi.mock("../../api/client", async (orig) => {
  const real = await orig<typeof import("../../api/client")>();
  return { ...real, api: { ...real.api, ...apiMock } };
});

const base: AppUpdateStatus = {
  current: "0.1.1", configured: true, enabled: true, checkedAt: 1, error: null, canDownload: true,
  available: { version: "0.2.0", url: "https://github.com/a/b/releases/tag/v0.2.0", prerelease: false, published: null },
  stage: { state: "available", error: null },
};
let root: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const line = () => root.querySelector('[data-setting="app-update"]')?.textContent ?? "";

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  apiMock.appUpdate.mockReset();
  apiMock.appUpdateDownload.mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); appUpdate.value = null; });

it("offers Download update, starts it, and shows the host's answer", async () => {
  apiMock.appUpdate.mockResolvedValue(base);
  apiMock.appUpdateDownload.mockResolvedValue({ ...base, stage: { state: "downloading", error: null } });
  act(() => render(h(Updates, {}), root));
  await settle();
  expect(button("Download update")).toBeTruthy();
  await act(async () => { button("Download update")?.click(); });
  await settle();
  expect(apiMock.appUpdateDownload).toHaveBeenCalledTimes(1);
  expect(button("Downloading...")?.disabled).toBe(true);
  expect(line()).toContain("Downloading it now.");
});

it("offers no download in a build that cannot check one, and none once the file is ready", async () => {
  apiMock.appUpdate.mockResolvedValue({ ...base, canDownload: false });
  act(() => render(h(Updates, {}), root));
  await settle();
  expect(button("Download update")).toBeUndefined();
  apiMock.appUpdate.mockResolvedValue({ ...base, stage: { state: "ready", error: null } });
  appUpdate.value = { ...base, stage: { state: "ready", error: null } };
  await settle();
  expect(button("Download update")).toBeUndefined();
  expect(line()).toContain("not built yet");
});

it("a failed download says why and can be tried again", async () => {
  apiMock.appUpdate.mockResolvedValue({ ...base, stage: { state: "failed", error: "The download did not match its checksum, so Mini discarded it." } });
  act(() => render(h(Updates, {}), root));
  await settle();
  expect(line()).toContain("discarded it");
  expect(button("Try the download again")).toBeTruthy();
});
