// @vitest-environment happy-dom
// The shell's error toast (`failToast`) and Kind failures (labs.kind): off, it is exactly `toast(lead + explain(e), warn)` as
// every caller said before; on, plain sentences with the one fix Mini can make as the toast's button.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostError, explain } from "../api/client";
import { setKindFixRunner } from "../pages/common/kindFailures";
import { labKind, resetLabsForTest } from "./labs";
import { failToast, layout, route, runKindFix, toasts, wireKindFixes } from "./store";

const disk = new HostError(500, { code: "internal", message: "No space left on device (os error 28)" });
const session = new HostError(401, { code: "unauthenticated", message: "missing token" });
const last = () => toasts.value[toasts.value.length - 1];

beforeEach(() => { toasts.value = []; });
afterEach(() => { resetLabsForTest(); setKindFixRunner(null); toasts.value = []; });

describe("failToast with Kind failures off", () => {
  it("says exactly what the shell said before, with the warn icon and no button", () => {
    for (const e of [disk, session, new TypeError("Failed to fetch"), new Error("The theme file is empty.")]) {
      failToast(e);
      expect(last()).toMatchObject({ text: explain(e), icon: "warn" });
      expect(last().action).toBeUndefined();
    }
  });

  it("puts the lead before the words as it is", () => {
    failToast(session, { lead: "Could not remember that: " });
    expect(last().text).toBe(`Could not remember that: ${explain(session)}`);
    failToast(session, { lead: "Could not mark it read. ", retry: () => {} });
    expect(last().text).toBe(`Could not mark it read. ${explain(session)}`);
    expect(last().action).toBeUndefined();
  });
});

describe("failToast with Kind failures on", () => {
  beforeEach(() => { labKind.value = true; wireKindFixes(); });

  it("a full disk: plain sentences, no system words, and See what uses space opens Settings › Advanced › Diagnostics", () => {
    failToast(disk);
    const t = last();
    expect(t.text).toBe("This computer’s disk is full, so Mini could not write what it needed to. Free some space on this computer.");
    expect(t.text).not.toContain("os error");
    expect(t.icon).toBe("warn");
    expect(t.action).toBe("See what uses space");
    t.onAction!();
    expect(route.value).toBe("settings/diagnostics");
    expect(layout.value.items.find((i) => i.viewId === "settings")?.params).toMatchObject({ sub: "diagnostics", section: "diagnostics" });
  });

  it("a lost session says nothing changed and offers to reload the window", () => {
    const run = vi.fn();
    setKindFixRunner(run);
    failToast(session, { lead: "Could not remember that: " });
    expect(last().text).toBe("Could not remember that. Mini lost its connection to its own host on this computer, so it could not do that. Nothing was changed. Reload the window to reconnect.");
    expect(last().action).toBe("Reload the window");
    last().onAction!();
    expect(run).toHaveBeenCalledWith({ id: "reload", label: "Reload the window" });
  });

  it("Try again only when the caller hands over its retry", () => {
    const t = new HostError(504, { code: "timeout", message: "" });
    failToast(t);
    expect(last().action).toBeUndefined();
    const retry = vi.fn();
    failToast(t, { retry });
    expect(last().action).toBe("Try again");
    last().onAction!();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("runKindFix opens an app's Library page for a grant", () => {
    runKindFix({ id: "library", label: "Open its Library page", appId: "dev.mini.notes" });
    expect(route.value).toBe("library/app/dev.mini.notes");
  });
});
