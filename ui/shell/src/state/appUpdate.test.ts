// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { AppUpdateStatus } from "../api/client";
import { appUpdate, appUpdateLine, availableToastText, downloadAction, downloadAppUpdate, sinceText, wireAppUpdate } from "./appUpdate";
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
  it("says each stage in the line under Updates, and that installing is not built", () => {
    expect(appUpdateLine(newer({ state: "available", error: null }), NOW)).toBe("Mini 0.2.0 is available. You have 0.1.1-beta.2.");
    expect(appUpdateLine(newer({ state: "downloading", error: null }), NOW)).toContain("Downloading it now.");
    expect(appUpdateLine(newer({ state: "failed", error: "The download did not match its checksum." }), NOW)).toContain("did not match its checksum.");
    const ready = appUpdateLine(newer({ state: "ready", error: null }), NOW);
    expect(ready).toContain("downloaded and checked");
    expect(ready).toContain("not built yet");
  });
});

const apiMock = vi.hoisted(() => ({ appUpdate: vi.fn(), appUpdateDownload: vi.fn() }));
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

describe("the update toast", () => {
  it("says where the download is", () => {
    expect(availableToastText("0.2.0")).toBe("Mini 0.2.0 is available. Settings, About holds the download.");
    expect(availableToastText(undefined)).toBe("A new version of Mini is available. Settings, About holds the download.");
  });
});
