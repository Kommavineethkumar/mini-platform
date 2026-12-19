// @vitest-environment happy-dom
// Add-on performance warning (LIB-15, D32; labs.addonperf): the quiet warning in a host app's Library sheet and in its
// settings under Add-ons, from three add-on frames open at once; the link to System Monitor; turning one add-on off through
// the app's usual Enabled switch. Nothing shows below three, or with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type ShellApp } from "../../api/client";
import { apps } from "../../state/store";
import { labAddonPerf } from "../../state/labSignals";
import { SYSMON_APP } from "../../state/labs";
import { setLiveFrames } from "../../state/liveFrames";
import { resetAddOnHostsForTest } from "../../state/addOnLoad";
import { AddOnWarningNote, HostAddOns } from "./AddOnLoad";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, app: vi.fn(), enable: vi.fn() } };
});

const EDITOR = "dev.mini.editor";
const ADDONS: Record<string, string> = { "dev.x.blame": "Blame", "dev.x.outline": "Outline", "dev.x.todo": "Todo list" };
const row = (id: string, name: string, kind: string, enabled = true, required = false): ShellApp =>
  ({ id, version: "1.0.0", kind, enabled, required, manifest: { name, views: [], actions: [], capabilities: [] } } as unknown as ShellApp);

let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const openApp = vi.fn();
const toast = vi.fn();

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetAddOnHostsForTest();
  labAddonPerf.value = true;
  apps.value = [row(EDITOR, "Editor", "app"), row(SYSMON_APP, "System Monitor", "app"), ...Object.entries(ADDONS).map(([id, n]) => row(id, n, "plugin")), row("dev.x.other", "Other host's add-on", "plugin")];
  vi.mocked(api.app).mockImplementation(async (id: string) => ({ manifest: { extends: [{ app: id === "dev.x.other" ? "dev.mini.notes" : EDITOR, point: "editor.panel", range: "^1" }] } }) as never);
  vi.mocked(api.enable).mockResolvedValue(undefined as never);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  setLiveFrames([]); labAddonPerf.value = false; apps.value = []; vi.clearAllMocks();
});

const threeOpen = () => setLiveFrames([["p1", "dev.x.blame"], ["p2", "dev.x.outline"], ["p3", "dev.x.todo"], ["o1", "dev.x.other"], ["e1", EDITOR]]);
const mountNote = async () => { act(() => render(h(AddOnWarningNote, { hostId: EDITOR, hostName: "Editor", openApp, toast, onTurnedOff: vi.fn() }), root)); await flush(); };
const warning = () => root.querySelector<HTMLElement>('[data-testid="addon-warning"]');
const button = (label: string, within: ParentNode = root) => [...within.querySelectorAll("button")].find((b) => b.textContent === label);
function must<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`no ${what}`); return v; }

describe("the warning in the Library", () => {
  it("shows nothing below three add-on frames, and appears when the third mounts", async () => {
    setLiveFrames([["p1", "dev.x.blame"], ["p2", "dev.x.outline"], ["o1", "dev.x.other"], ["e1", EDITOR]]);
    await mountNote();
    expect(warning()).toBeNull();
    await act(async () => { threeOpen(); });
    expect(warning()?.dataset.count).toBe("3");
    expect(warning()?.textContent).toContain("3 add-ons are running in Editor at once.");
    expect(warning()?.textContent).toContain("Each one uses its own memory and processor time");
    // Quiet: part of the page, not announced as news.
    expect(warning()?.querySelector('[role="status"],[role="alert"]')).toBeNull();
  });

  it.each(["updated", "uninstalled"] as const)("does not restore a warning when a manifest arrives after its add-on was %s", async (change) => {
    const addOn = row("dev.x.blame", "Blame", "plugin");
    const editor = row(EDITOR, "Editor", "app");
    let deliverOld: (value: { manifest: { extends: { app: string }[] } }) => void = () => {};
    const old = new Promise<{ manifest: { extends: { app: string }[] } }>(resolve => { deliverOld = resolve; });
    vi.mocked(api.app).mockReturnValueOnce(old as never).mockResolvedValue({ manifest: { extends: [{ app: "dev.mini.notes" }] } } as never);
    apps.value = [editor, addOn];
    setLiveFrames([["p1", addOn.id], ["p2", addOn.id], ["p3", addOn.id]]);
    await mountNote();
    expect(api.app).toHaveBeenCalledExactlyOnceWith(addOn.id);
    expect(warning()).toBeNull();

    await act(async () => { apps.value = change === "updated" ? [editor, { ...addOn, version: "2.0.0" }] : [editor]; });
    await flush();
    expect(api.app).toHaveBeenCalledTimes(change === "updated" ? 2 : 1);
    expect(warning()).toBeNull();

    // The old reply names Editor even though it is no longer what the installed add-on extends.
    await act(async () => { deliverOld({ manifest: { extends: [{ app: EDITOR }] } }); });
    await flush();
    expect(warning()).toBeNull();
    expect(api.enable).not.toHaveBeenCalled();
  });

  it("says nothing with the lab off", async () => {
    labAddonPerf.value = false;
    threeOpen();
    await mountNote();
    expect(warning()).toBeNull();
    expect(api.app).not.toHaveBeenCalled();
  });

  it("opens System Monitor's Diagnostics on those add-ons, ids and names only", async () => {
    threeOpen();
    await mountNote();
    act(() => { must(button("Open System Monitor"), "System Monitor link").click(); });
    expect(openApp).toHaveBeenCalledWith(SYSMON_APP, "diagnostics", {
      addOns: { host: EDITOR, hostName: "Editor", apps: [{ id: "dev.x.blame", name: "Blame" }, { id: "dev.x.outline", name: "Outline" }, { id: "dev.x.todo", name: "Todo list" }] },
    });
  });

  it("offers no System Monitor link when it is not installed or turned off", async () => {
    apps.value = apps.value.map((a) => (a.id === SYSMON_APP ? { ...a, enabled: false } : a));
    threeOpen();
    await mountNote();
    expect(warning()).not.toBeNull();
    expect(button("Open System Monitor")).toBeUndefined();
  });

  it("turns one add-on off through the usual Enabled switch, and a managed add-on cannot be", async () => {
    apps.value = apps.value.map((a) => (a.id === "dev.x.todo" ? { ...a, required: true } : a));
    threeOpen();
    await mountNote();
    const item = (id: string) => must(root.querySelector<HTMLElement>(`[data-addon="${id}"]`), id);
    expect(item("dev.x.blame").textContent).toContain("1 frame open");
    expect(must(button("Turn off", item("dev.x.todo")), "Turn off").disabled).toBe(true);
    await act(async () => { must(button("Turn off", item("dev.x.outline")), "Turn off").click(); });
    expect(api.enable).toHaveBeenCalledWith("dev.x.outline", false);
    expect(toast).toHaveBeenCalledWith("Outline turned off");
  });

  it("says why when turning off did not work", async () => {
    vi.mocked(api.enable).mockRejectedValueOnce(new Error("The host said no."));
    threeOpen();
    await mountNote();
    await act(async () => { must(button("Turn off", must(root.querySelector('[data-addon="dev.x.blame"]'), "Blame")), "Turn off").click(); });
    await flush();
    expect(root.textContent).toContain("The host said no.");
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("the host app's settings, Add-ons", () => {
  const mount = async () => { act(() => render(h(HostAddOns, { hostId: EDITOR, hostName: "Editor", openApp, toast, onChanged: vi.fn() }), root)); await flush(); };

  it("lists the host's add-ons with their open frames and a switch each, and the warning from three", async () => {
    setLiveFrames([["p1", "dev.x.blame"], ["p2", "dev.x.blame"]]);
    await mount();
    const section = must(root.querySelector('[data-testid="host-addons"]'), "Add-ons section");
    expect([...section.querySelectorAll("[data-addon]")].map((e) => e.getAttribute("data-addon"))).toEqual(["dev.x.blame", "dev.x.outline", "dev.x.todo"]);
    expect(section.textContent).toContain("2 frames open");
    expect(section.textContent).toContain("No frames open");
    expect(warning()).toBeNull();
    await act(async () => { setLiveFrames([["p1", "dev.x.blame"], ["p2", "dev.x.blame"], ["p3", "dev.x.todo"]]); });
    expect(warning()?.textContent).toContain("3 add-on frames from 2 add-ons are running in Editor at once.");
    // Here the switches below are the way to turn one off.
    expect(button("Turn off")).toBeUndefined();
  });

  it("a switch turns an add-on off with the usual call", async () => {
    await mount();
    const sw = must(root.querySelector<HTMLElement>('[data-addon="dev.x.outline"] [role="switch"]'), "switch");
    await act(async () => { sw.click(); });
    expect(api.enable).toHaveBeenCalledWith("dev.x.outline", false);
    expect(toast).toHaveBeenCalledWith("Outline turned off");
  });

  it("shows nothing for an app with no add-ons, or with the lab off", async () => {
    act(() => render(h(HostAddOns, { hostId: SYSMON_APP, hostName: "System Monitor", openApp }), root)); await flush();
    expect(root.querySelector('[data-testid="host-addons"]')).toBeNull();
    labAddonPerf.value = false;
    await mount();
    expect(root.querySelector('[data-testid="host-addons"]')).toBeNull();
  });
});
