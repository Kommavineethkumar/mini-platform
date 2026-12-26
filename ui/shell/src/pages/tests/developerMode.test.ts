// @vitest-environment happy-dom
// Developer mode in the shell: the words, the toggle's rules, the ask-to-enable confirm and the bridge message.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { askToTurnOn } from "../../state/developerMode";
import { confirmBody, devModeOf, LOCKED_MESSAGE, RISKS, statusLine, TURNS_ON } from "../../state/developerModeLogic";
import { parseAppMessage } from "../../state/bridgeMsg";
import { confirmDlg, toasts } from "../../state/store";

const body = (o: Record<string, unknown> = {}) => ({ engines: [{ id: "system", builtIn: true, running: [{ pages: 9 }] }, { id: "dev.mini.engine.chromium", builtIn: false, running: [{ store: "personal", pages: 2 }, { store: "agent", pages: 1 }] }], developerMode: false, developerModeAllowed: true, ...o });

beforeEach(() => { confirmDlg.value = null; toasts.value = []; });
afterEach(() => vi.restoreAllMocks());

describe("what the host says", () => {
  it("reads the mode, the lock and the Chromium pages that would reload", () => {
    expect(devModeOf(body())).toEqual({ enabled: false, allowed: true, reloadPages: 3 });
    expect(devModeOf(body({ developerMode: true }))).toMatchObject({ enabled: true });
    expect(devModeOf(body({ developerModeAllowed: false }))).toMatchObject({ allowed: false });
    // an older host that knows nothing of it: off, and not locked
    expect(devModeOf({ engines: [] })).toEqual({ enabled: false, allowed: true, reloadPages: 0 });
    expect(devModeOf(null)).toEqual({ enabled: false, allowed: true, reloadPages: 0 });
  });
  it("explains what it turns on and what it risks, and warns about the reload only when pages are open", () => {
    expect(TURNS_ON.join(" ")).toMatch(/Inspect Element on every browser engine/);
    expect(TURNS_ON.join(" ")).toMatch(/never from the web/);
    expect(RISKS).toMatch(/agents cannot open inspectors/);
    expect(confirmBody({ reloadPages: 0 })).not.toMatch(/reload/);
    expect(confirmBody({ reloadPages: 1 })).toMatch(/open Chromium page reloads/);
    expect(confirmBody({ reloadPages: 3 })).toMatch(/3 open Chromium pages reload/);
    expect(statusLine({ enabled: false, allowed: false, reloadPages: 0 })).toBe(LOCKED_MESSAGE);
    expect(statusLine({ enabled: true, allowed: true, reloadPages: 0 })).toMatch(/^On/);
    expect(statusLine({ enabled: false, allowed: true, reloadPages: 0 })).toMatch(/offer to turn it on/);
  });
});

describe("Turn on developer mode?", () => {
  it("asks in the shell's own confirm, turns it on when the person agrees", async () => {
    vi.spyOn(api, "enginesRaw").mockResolvedValue(body());
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
    const p = askToTurnOn();
    await vi.waitFor(() => expect(confirmDlg.value).not.toBeNull());
    expect(confirmDlg.value!.title).toBe("Turn on developer mode?");
    expect(confirmDlg.value!.body).toMatch(/3 open Chromium pages reload/);
    expect(save).not.toHaveBeenCalled();
    await confirmDlg.value!.run();
    expect(save).toHaveBeenCalledWith({ "developer.mode": true });
    await expect(p).resolves.toEqual({ enabled: true });
  });
  it("changes nothing when the person cancels", async () => {
    vi.spyOn(api, "enginesRaw").mockResolvedValue(body());
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
    const p = askToTurnOn();
    await vi.waitFor(() => expect(confirmDlg.value).not.toBeNull());
    confirmDlg.value!.cancel!();
    await expect(p).resolves.toEqual({ enabled: false, reason: "declined" });
    expect(save).not.toHaveBeenCalled();
  });
  it("does not ask when it is already on, and cannot ask when the organisation locks it", async () => {
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
    vi.spyOn(api, "enginesRaw").mockResolvedValueOnce(body({ developerMode: true }));
    await expect(askToTurnOn()).resolves.toEqual({ enabled: true });
    expect(confirmDlg.value).toBeNull();
    vi.spyOn(api, "enginesRaw").mockResolvedValueOnce(body({ developerModeAllowed: false }));
    await expect(askToTurnOn()).resolves.toMatchObject({ enabled: false, reason: "locked" });
    expect(confirmDlg.value).toBeNull();
    expect(toasts.value.map((t) => t.text)).toContain(LOCKED_MESSAGE);
    expect(save).not.toHaveBeenCalled();
  });
  it("reports a refusal from the host", async () => {
    vi.spyOn(api, "enginesRaw").mockResolvedValue(body());
    vi.spyOn(api, "saveCoreSettings").mockRejectedValue(new Error("Your organisation has turned developer mode off."));
    const p = askToTurnOn();
    await vi.waitFor(() => expect(confirmDlg.value).not.toBeNull());
    await confirmDlg.value!.run();
    await expect(p).resolves.toMatchObject({ enabled: false, reason: "error" });
  });
});

describe("the bridge message", () => {
  const win = {};
  const ev = (data: unknown) => ({ data, source: win, origin: "null" });
  it("needs an id, because the answer is addressed to it", () => {
    expect(parseAppMessage(ev({ mini: 1, type: "developerMode.ask", id: "a1" }), win)).toEqual({ type: "developerMode.ask", id: "a1" });
    expect(parseAppMessage(ev({ mini: 1, type: "developerMode.ask" }), win)).toBeNull();
    // an app cannot turn it on directly: there is no such message
    expect(parseAppMessage(ev({ mini: 1, type: "developerMode.set", on: true, id: "a1" }), win)).toBeNull();
  });
});
