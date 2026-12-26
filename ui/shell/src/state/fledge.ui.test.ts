// @vitest-environment happy-dom
// Fledge (Labs; docs/design/fledge.md): who may open a pane as an app, what the shell sends the host, what happens to the
// pane, the main window's answer to Back to Mini, and the standalone window's address.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";

vi.mock("../api/client", async (orig) => ({ ...(await orig<typeof import("../api/client")>()), req: vi.fn() }));

import { req } from "../api/client";
import { BROWSER_APP, labFledge, resetLabsForTest } from "./labs";
import { CORE } from "./layout";
import { apps, contexts, handleEvent, layout, toasts } from "./store";
import { parseWindowMode } from "./popWindows";
import { FLEDGE_BACK, backToMini, canOpenAsApp, listOwnApps, openAsApp, openOwnApp, parseOwnApp, receiveBack, removeOwnApp, resetFledgeForTest, startFledge } from "./fledge";
import type { IconDeps } from "./fledgeIcon";

const NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }] } }) as unknown as InstalledApp;
const reqMock = vi.mocked(req);

/** A canvas good enough for the icon renderer: every call is a no-op, and exports name their size. */
function fakeDeps(img: CanvasImageSource | null = {} as CanvasImageSource): IconDeps {
  return {
    canvas(size) {
      const ctx = new Proxy({}, {
        get: (_t, k) => (k === "getImageData" ? () => ({ data: new Uint8ClampedArray(size * size * 4) })
          : k === "createLinearGradient" ? () => ({ addColorStop() {} }) : () => {}),
        set: () => true,
      });
      return { width: size, height: size, getContext: () => ctx as unknown as CanvasRenderingContext2D, toDataURL: () => `data:image/png;base64,P${size}` };
    },
    loadImage: () => Promise.resolve(img),
  };
}

const W = window as unknown as Record<string, unknown>;
const desktop = (on: boolean) => {
  if (on) { W.__MINI__ = { desktop: true, platform: "macos" }; W.ipc = { postMessage() {} }; }
  else { delete W.__MINI__; delete W.ipc; }
};

beforeEach(() => {
  // The store saves layouts as panes come and go; no host answers here.
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("offline"))));
  resetLabsForTest();
  resetFledgeForTest();
  reqMock.mockReset();
  apps.value = [app(NOTES, "Notes"), app(BROWSER_APP, "Browser")];
  contexts.value = { active: { workspace: "local:a" }, local: [], accounts: [] } as never;
  layout.value = { mode: 2, items: [{ id: "a", appId: NOTES, viewId: "main", slot: "pane" }, { id: "b", appId: BROWSER_APP, viewId: "main", slot: "pane" }] } as never;
  toasts.value = [];
  // Motion off: the lift-and-drop resolves at once, so the tests wait on the host alone.
  document.documentElement.setAttribute("data-motion", "reduced");
  document.documentElement.setAttribute("data-motion-off", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  desktop(false);
  resetLabsForTest();
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("data-motion-off");
});

describe("who may open a pane as an app", () => {
  it("only with the lab on, in the desktop app, for an installed app that can stand alone", () => {
    desktop(true);
    expect(canOpenAsApp({ appId: NOTES })).toBe(false); // the lab is off
    labFledge.value = true;
    expect(canOpenAsApp({ appId: NOTES })).toBe(true);
    expect(canOpenAsApp({ appId: BROWSER_APP })).toBe(false); // its own pages need Mini's main process
    expect(canOpenAsApp({ appId: CORE })).toBe(false);
    expect(canOpenAsApp({ appId: "dev.mini.gone" })).toBe(false);
    desktop(false);
    expect(canOpenAsApp({ appId: NOTES })).toBe(false); // a browser tab has no Dock of its own
  });
});

describe("Open as an app", () => {
  it("sends the app, its view, its name and every icon size, then lets the pane go (not a close)", async () => {
    desktop(true); labFledge.value = true;
    reqMock.mockResolvedValue({ app: { appId: NOTES }, launched: true });
    const ok = await openAsApp({ id: "a", appId: NOTES, viewId: "main" }, { icons: fakeDeps() });
    expect(ok).toBe(true);
    expect(reqMock).toHaveBeenCalledTimes(1);
    expect(reqMock).toHaveBeenCalledWith("POST", "/api/v1/own-apps", {
      appId: NOTES, viewId: "main", name: "Notes",
      icons: { png1024: "P1024", png512: "P512", png256: "P256", png128: "P128", rgba128: expect.any(String) },
    });
    const body = reqMock.mock.calls[0]?.[2] as { icons: { rgba128: string } };
    expect(atob(body.icons.rgba128).length).toBe(128 * 128 * 4);
    expect(layout.value.items.map((i) => i.id)).toEqual(["b"]);
  });

  it("keeps the pane and says why in plain words when the host refuses", async () => {
    desktop(true); labFledge.value = true;
    reqMock.mockRejectedValue(new Error("The command bar folder is not writable."));
    const ok = await openAsApp({ id: "a", appId: NOTES, viewId: "main" }, { icons: fakeDeps(null) });
    expect(ok).toBe(false);
    expect(layout.value.items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(toasts.value.at(-1)?.text).toBe("Notes could not open as an app of its own. The command bar folder is not writable.");
  });
});

describe("the host calls behind Settings", () => {
  it("lists only well-formed rows, and opens and removes by app", async () => {
    reqMock.mockResolvedValueOnce({ apps: [{ appId: NOTES, viewId: "main", name: "Notes", createdAt: 5, running: true }, { appId: 3 }, null] });
    expect(await listOwnApps()).toEqual([{ appId: NOTES, viewId: "main", name: "Notes", createdAt: 5, running: true }]);
    expect(reqMock).toHaveBeenLastCalledWith("GET", "/api/v1/own-apps");
    reqMock.mockResolvedValue({});
    await openOwnApp("dev.mini/odd");
    expect(reqMock).toHaveBeenLastCalledWith("POST", "/api/v1/own-apps/dev.mini%2Fodd/open", {});
    await removeOwnApp(NOTES);
    expect(reqMock).toHaveBeenLastCalledWith("DELETE", `/api/v1/own-apps/${NOTES}`);
    expect(parseOwnApp({ appId: NOTES, viewId: "main" })).toEqual({ appId: NOTES, viewId: "main", name: NOTES, createdAt: 0, running: false });
  });
});

describe("Back to Mini", () => {
  it("the main window opens the view on the desk when the host says fledge.back", () => {
    layout.value = { mode: 1, items: [{ id: "b", appId: BROWSER_APP, viewId: "main", slot: "pane" }] } as never;
    startFledge();
    handleEvent({ type: FLEDGE_BACK, at: 1, appId: NOTES, viewId: "main" });
    expect(layout.value.items.some((i) => i.appId === NOTES && i.viewId === "main")).toBe(true);
  });

  it("ignores an event for an app that is not installed, or without a view", () => {
    const before = layout.value.items.length;
    expect(receiveBack({ type: FLEDGE_BACK, appId: "dev.mini.gone", viewId: "main" })).toBeNull();
    expect(receiveBack({ type: FLEDGE_BACK, appId: NOTES })).toBeNull();
    expect(receiveBack({ type: "link.arrived", appId: NOTES, viewId: "main" })).toBeNull();
    expect(layout.value.items.length).toBe(before);
  });

  it("the standalone window asks the host, then closes; a refusal keeps it open and says so", async () => {
    const close = vi.fn();
    reqMock.mockResolvedValueOnce({});
    expect(await backToMini(NOTES, "main", close)).toBe(true);
    expect(reqMock).toHaveBeenLastCalledWith("POST", "/api/v1/own-apps/back", { appId: NOTES, viewId: "main" });
    expect(close).toHaveBeenCalledTimes(1);
    reqMock.mockRejectedValueOnce(new Error("Mini is not running."));
    expect(await backToMini(NOTES, "main", close)).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
    expect(toasts.value.at(-1)?.text).toBe("Mini could not take this app back. Mini is not running.");
  });
});

describe("the standalone window's address", () => {
  it("is a runtime window seeded with the one app, marked standalone", () => {
    expect(parseWindowMode(`?pop=${encodeURIComponent(`${NOTES}/main`)}&standalone=1`)).toEqual({ kind: "runtime", seed: { appId: NOTES, viewId: "main" }, standalone: true });
    expect(parseWindowMode(`?pop=${encodeURIComponent(`${NOTES}/main`)}`)).toEqual({ kind: "runtime", seed: { appId: NOTES, viewId: "main" } });
    expect(parseWindowMode("?standalone=1")).toEqual({ kind: "main" });
  });
});
