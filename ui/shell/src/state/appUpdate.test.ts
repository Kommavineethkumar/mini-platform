// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { AppUpdateStatus } from "../api/client";
import { appUpdate, appUpdateLine, availableToastText, downloadAction, downloadAppUpdate, installAction, installAppUpdate, installing, sinceText, wireAppUpdate } from "./appUpdate";
import { eventTaps, toasts } from "./store";

const base: AppUpdateStatus = { current: "0.1.1-beta.2", configured: true, enabled: true, checkedAt: null, available: null, stage: null, canDownload: false, error: null };
const NOW = 1_000_000_000;

describe("the Updates line in About", () => {
  it("names a newer version and the one you have", () => {
    const s = { ...base, available: { version: "0.2.0", url: "https://github.com/a/b/releases/tag/v0.2.0", prerelease: false, published: null } };
    expect(appUpdateLine(s, NOW)).toBe("Mini 0.2.0 is available. You have 0.1.1-beta.2.");
  });
  it("says when it last looked", () => {
    expect(appUpdateLine({ ...base, checkedAt: NOW - 3 * 3_600_000 }, NOW)).toBe("Mini 0.1.1-beta.2 is the latest version, as of 3 h ago.");
  });
  it("says so quietly when it could not reach the release page", () => {
    expect(appUpdateLine({ ...base, checkedAt: NOW - 60_000, error: "x" }, NOW)).toContain("did not reach");
    expect(appUpdateLine({ ...base, error: "Mini could not reach the release page. It will try again later." }, NOW)).toContain("could not reach");
  });
  it("a build with no release page says it has none", () => {
    expect(appUpdateLine({ ...base, configured: false }, NOW)).toContain("no release page");
    expect(appUpdateLine(null, NOW)).toBe("");
  });
  it("counts time in people words", () => {
    expect(sinceText(10_000)).toBe("just now");
    expect(sinceText(5 * 60_000)).toBe("5 min ago");
    expect(sinceText(49 * 3_600_000)).toBe("2 days ago");
  });
});

const available = { version: "0.2.0", url: "https://github.com/a/b/releases/tag/v0.2.0", prerelease: false, published: null };
const newer = (stage: AppUpdateStatus["stage"], canDownload = true): AppUpdateStatus => ({ ...base, available, stage, canDownload });

describe("the download of a newer Mini", () => {
  it("offers the download only when this build can check one and none is on its way or done", () => {
    expect(downloadAction(null)).toBeUndefined();
    expect(downloadAction(base)).toBeUndefined();
    expect(downloadAction(newer({ state: "available", error: null }, false))).toBeUndefined();
    expect(downloadAction(newer({ state: "available", error: null }))).toEqual({ label: "Download update", disabled: false });
    expect(downloadAction(newer({ state: "downloading", error: null }))).toEqual({ label: "Downloading…", disabled: true });
    expect(downloadAction(newer({ state: "failed", error: "x" }))).toEqual({ label: "Try the download again", disabled: false });
    expect(downloadAction(newer({ state: "ready", error: null }))).toBeUndefined();
  });
  it("says each stage in the line under Updates", () => {
    expect(appUpdateLine(newer({ state: "available", error: null }), NOW)).toBe("Mini 0.2.0 is available. You have 0.1.1-beta.2.");
    expect(appUpdateLine(newer({ state: "downloading", error: null }), NOW)).toContain("Downloading it now.");
    expect(appUpdateLine(newer({ state: "failed", error: "The download did not match its checksum." }), NOW)).toContain("did not match its checksum.");
    const ready = appUpdateLine(newer({ state: "ready", error: null }), NOW);
    expect(ready).toContain("downloaded and checked");
    expect(ready).not.toContain("not built yet");
  });
});

const canInstall = { supported: true, help: null, usesDownload: true, installed: null, rolledBack: null };
const ready = (install: AppUpdateStatus["install"]): AppUpdateStatus => ({ ...newer({ state: "ready", error: null }), install });

describe("installing a downloaded Mini", () => {
  it("offers Install and restart only for a checked download on a copy of Mini that can replace itself", () => {
    expect(installAction(null)).toBeUndefined();
    expect(installAction(ready(canInstall))).toEqual({ label: "Install and restart", disabled: false });
    expect(installAction(ready(canInstall), true)).toEqual({ label: "Installing…", disabled: true });
    expect(installAction({ ...newer({ state: "available", error: null }), install: canInstall })).toBeUndefined();
    expect(installAction({ ...newer({ state: "downloading", error: null }), install: canInstall })).toBeUndefined();
    expect(installAction(ready({ ...canInstall, supported: false, help: "x" }))).toBeUndefined();
    expect(installAction(ready({ ...canInstall, installed: "0.2.0" }))).toBeUndefined();
    // An older host says nothing about installing: nothing is offered.
    expect(installAction(ready(undefined))).toBeUndefined();
  });
  it("says what Install and restart does, and keeps to the plain line on an older host", () => {
    const line = appUpdateLine(ready(canInstall), NOW);
    expect(line).toContain("downloaded and checked against Mini's release key");
    expect(line).toContain("keeps the Mini you have until the new one has started");
    expect(appUpdateLine(ready(undefined), NOW)).toBe("Mini 0.2.0 is available. You have 0.1.1-beta.2. It is downloaded and checked against Mini's release key.");
  });
  it("where Mini cannot replace itself, says what to do instead and offers no download that would be of no use", () => {
    const help = "This Mini was installed as a system package, so only your system can replace it.";
    const deb: AppUpdateStatus = { ...newer({ state: "available", error: null }), install: { ...canInstall, supported: false, usesDownload: false, help } };
    expect(appUpdateLine(deb, NOW)).toBe(`Mini 0.2.0 is available. You have 0.1.1-beta.2. ${help}`);
    expect(downloadAction(deb)).toBeUndefined();
    expect(installAction(deb)).toBeUndefined();
    // The Windows installer is run by hand, so its checked download is still offered and the row says where to go from there.
    const win = { ...canInstall, supported: false, usesDownload: true, help: "On Windows the installer does the update." };
    expect(downloadAction({ ...newer({ state: "available", error: null }), install: win })).toEqual({ label: "Download update", disabled: false });
    expect(appUpdateLine(ready(win), NOW)).toContain("release key. On Windows the installer does the update.");
    expect(installAction(ready(win))).toBeUndefined();
    // While it downloads, or after it failed, the line stays about the download.
    expect(appUpdateLine({ ...newer({ state: "downloading", error: null }), install: win }, NOW)).not.toContain("On Windows");
  });
  it("after the swap, says Mini is restarting and what to do if it does not come back", () => {
    const line = appUpdateLine(ready({ ...canInstall, installed: "0.2.0" }), NOW);
    expect(line).toBe("Mini 0.2.0 is installed. Mini is restarting to use it. If it does not come back, open Mini again.");
  });
  it("says so when the last try at this version did not start and Mini went back", () => {
    const back = ready({ ...canInstall, rolledBack: { failed: "0.2.0", kept: "0.1.1-beta.2" } });
    expect(appUpdateLine(back, NOW)).toContain("Mini 0.2.0 did not start properly last time, so Mini went back to 0.1.1-beta.2.");
    expect(installAction(back)).toEqual({ label: "Install and restart", disabled: false });
    // A note about some other version is not this update's story.
    expect(appUpdateLine(ready({ ...canInstall, rolledBack: { failed: "0.1.9", kept: "0.1.1-beta.2" } }), NOW)).not.toContain("did not start");
  });
});

const apiMock = vi.hoisted(() => ({ appUpdate: vi.fn(), appUpdateDownload: vi.fn(), appUpdateInstall: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const real = await orig<typeof import("../api/client")>();
  return { ...real, api: { ...real.api, ...apiMock } };
});

describe("downloading and following the stage", () => {
  it("starts the download through the host and shows what it answers", async () => {
    apiMock.appUpdateDownload.mockResolvedValue(newer({ state: "downloading", error: null }));
    await downloadAppUpdate();
    expect(apiMock.appUpdateDownload).toHaveBeenCalledTimes(1);
    expect(appUpdate.value?.stage?.state).toBe("downloading");
  });
  it("a refused download is said and the status is read again", async () => {
    apiMock.appUpdateDownload.mockRejectedValue(new Error("This update is already downloaded."));
    apiMock.appUpdate.mockResolvedValue(newer({ state: "ready", error: null }));
    await downloadAppUpdate();
    expect(apiMock.appUpdate).toHaveBeenCalled();
    expect(appUpdate.value?.stage?.state).toBe("ready");
    // A refusal is a failure: it wears the warning mark, never the kit's default check mark.
    expect(toasts.value.at(-1)?.icon).toBe("warn");
  });
  it("the stage event re-reads the status and shows how it ended", async () => {
    apiMock.appUpdate.mockResolvedValue(newer({ state: "failed", error: "The download did not match its checksum." }));
    wireAppUpdate();
    await new Promise((r) => setTimeout(r, 0));
    apiMock.appUpdate.mockClear();
    for (const tap of eventTaps) tap({ type: "app.update.stage", state: "failed", error: "The download did not match its checksum." } as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(apiMock.appUpdate).toHaveBeenCalledTimes(1);
    expect(appUpdate.value?.stage?.error).toContain("checksum");
    // The failure toast looks like a failure and offers the download again.
    const failed = toasts.value.at(-1);
    expect(failed).toMatchObject({ text: "The download did not match its checksum.", icon: "warn", action: "Try again" });
    apiMock.appUpdateDownload.mockClear();
    apiMock.appUpdateDownload.mockResolvedValue(newer({ state: "downloading", error: null }));
    failed?.onAction?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(apiMock.appUpdateDownload).toHaveBeenCalledTimes(1);
    expect(appUpdate.value?.stage?.state).toBe("downloading");
  });
});

describe("Install and restart", () => {
  it("asks the host to install and shows what it answers", async () => {
    apiMock.appUpdateInstall.mockResolvedValue(ready({ ...canInstall, installed: "0.2.0" }));
    await installAppUpdate();
    expect(apiMock.appUpdateInstall).toHaveBeenCalledTimes(1);
    expect(appUpdate.value?.install?.installed).toBe("0.2.0");
    expect(installing.value).toBe(false);
  });
  it("a refused install is said in the host's words, and the row follows the host", async () => {
    apiMock.appUpdateInstall.mockRejectedValue(new Error("The downloaded update no longer passes its check against Mini's release key, so Mini did not install it. Download it again."));
    apiMock.appUpdate.mockResolvedValue({ ...newer({ state: "failed", error: "Download it again." }), install: canInstall });
    await installAppUpdate();
    expect(toasts.value.at(-1)).toMatchObject({ icon: "warn" });
    expect(toasts.value.at(-1)?.text).toContain("did not install it");
    expect(appUpdate.value?.stage?.state).toBe("failed");
    expect(installing.value).toBe(false);
  });
  it("one press installs once", async () => {
    apiMock.appUpdateInstall.mockClear();
    let done: (s: AppUpdateStatus) => void = () => {};
    apiMock.appUpdateInstall.mockReturnValue(new Promise<AppUpdateStatus>((r) => { done = r; }));
    const first = installAppUpdate();
    const second = installAppUpdate();
    expect(installing.value).toBe(true);
    done(ready({ ...canInstall, installed: "0.2.0" }));
    await Promise.all([first, second]);
    expect(apiMock.appUpdateInstall).toHaveBeenCalledTimes(1);
  });
});

describe("the update toast", () => {
  it("says where the download is", () => {
    expect(availableToastText("0.2.0")).toBe("Mini 0.2.0 is available. Settings › About holds the download.");
    expect(availableToastText(undefined)).toBe("A new version of Mini is available. Settings › About holds the download.");
  });
});
