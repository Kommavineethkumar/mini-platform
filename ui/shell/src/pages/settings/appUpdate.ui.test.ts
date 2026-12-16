// @vitest-environment happy-dom
// Settings › About › Updates: the Download update button appears for a newer Mini the build can check, starts the host's download,
// and the row follows the stage the host reports (downloading, failed with its sentence, ready). A checked download gets
// Install and restart where Mini can replace itself, and the host's own words about what to do where it cannot.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { AppUpdateStatus } from "../../api/client";
import { appUpdate } from "../../state/appUpdate";
import { Updates } from "./About";

const apiMock = vi.hoisted(() => ({ appUpdate: vi.fn(), appUpdateDownload: vi.fn(), appUpdateInstall: vi.fn(), coreSettings: vi.fn(async () => ({})) }));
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
  apiMock.appUpdateInstall.mockReset();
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
  expect(button("Downloading…")?.disabled).toBe(true);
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
  expect(line()).toContain("downloaded and checked");
  expect(button("Install and restart")).toBeUndefined();
});

const canInstall = { supported: true, help: null, usesDownload: true, installed: null, rolledBack: null };
const readyToInstall: AppUpdateStatus = { ...base, stage: { state: "ready", error: null }, install: canInstall };

it("a checked download offers Install and restart as the one primary button, installs through the host, and says Mini is restarting", async () => {
  apiMock.appUpdate.mockResolvedValue(readyToInstall);
  apiMock.appUpdateInstall.mockResolvedValue({ ...readyToInstall, install: { ...canInstall, installed: "0.2.0" } });
  act(() => render(h(Updates, {}), root));
  await settle();
  expect(root.querySelectorAll('[data-setting="app-update"] button.primary, [data-setting="app-update"] .btn.primary').length).toBeLessThanOrEqual(1);
  expect(button("Install and restart")?.disabled).toBe(false);
  apiMock.appUpdate.mockResolvedValue({ ...readyToInstall, install: { ...canInstall, installed: "0.2.0" } });
  await act(async () => { button("Install and restart")?.click(); });
  await settle();
  expect(apiMock.appUpdateInstall).toHaveBeenCalledTimes(1);
  expect(line()).toContain("Mini 0.2.0 is installed. Mini is restarting to use it.");
  expect(button("Install and restart")).toBeUndefined();
});

it("a copy of Mini that cannot replace itself gets no install button and the host's words about what to do instead", async () => {
  const help = "This Mini was installed as a system package, so only your system can replace it. Get the package for Mini 0.2.0 from the release page.";
  apiMock.appUpdate.mockResolvedValue({ ...base, install: { ...canInstall, supported: false, usesDownload: false, help } });
  act(() => render(h(Updates, {}), root));
  await settle();
  expect(line()).toContain(help);
  expect(button("Install and restart")).toBeUndefined();
  expect(button("Download update")).toBeUndefined();
  expect(root.querySelector('[data-setting="app-update"] a')?.textContent).toBe("See Mini 0.2.0");
});

it("a failed download says why and can be tried again", async () => {
  apiMock.appUpdate.mockResolvedValue({ ...base, stage: { state: "failed", error: "The download did not match its checksum, so Mini discarded it." } });
  act(() => render(h(Updates, {}), root));
  await settle();
  expect(line()).toContain("discarded it");
  expect(button("Try the download again")).toBeTruthy();
});
