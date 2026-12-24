// @vitest-environment happy-dom
// Flow SHL-25, Start in the strip: Settings › General › More options holds the "Start with the sidebar only" switch. It reads and
// writes the core setting shell.startInStrip (flat or nested, keeping the shape the host has), says that it applies from the
// next start, says a failed save on the page, and what it writes is what the stage reads when the next window starts.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, bootstrap } from "../../api/client";
import { apps } from "../../state/store";
import { START_IN_STRIP_KEY } from "../../state/stageModeModel";
import { General } from "./General";
import { focusSetting } from "./SettingsUi";

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

/** A value the test needs to be there (fails the test, naming it, when it is not). */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
let root: HTMLDivElement;
let core: Record<string, unknown>;
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async () => { await act(async () => { render(h(General, props as never), root); }); await settle(); };
const row = () => must(root.querySelector<HTMLElement>('[data-setting="start-in-strip"]'), "the Start in the launcher strip row");
const toggle = () => must(row().querySelector<HTMLButtonElement>('[role="switch"]'), "its switch");
const press = async () => { await act(async () => { toggle().click(); }); await settle(); };

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  core = {};
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s: Record<string, unknown>) => { Object.assign(core, s); return {} as never; });
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  apps.value = [];
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Settings › General › Start in the launcher strip (SHL-25)", () => {
  it("sits under More options, off by default, with a named switch and a line that says it applies from the next start", async () => {
    await mount();
    const fold = must(row().closest<HTMLDetailsElement>("details.set-disc"), "the fold around the row");
    expect(fold.open).toBe(false);
    act(() => { focusSetting("start-in-strip", root); });
    expect(fold.open).toBe(true);
    expect(row().querySelector(".ti")?.textContent).toContain("Start with the sidebar only");
    expect(row().querySelector(".su")?.textContent).toBe("From the next start, when there is nothing to reopen.");
    expect(toggle().getAttribute("aria-label")).toBe("Start with the sidebar only");
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("says more one press away, in plain words and without the setting's key", async () => {
    await mount();
    const about = must(row().querySelector<HTMLButtonElement>('[aria-label="About Start with the sidebar only"]'), "the row's help button");
    await act(async () => { about.click(); });
    expect(about.getAttribute("aria-expanded")).toBe("true");
    // A floating tip beside the title, not a block of help text under the row.
    const tip = must(row().querySelector('[role="tooltip"]'), "the row's tip");
    expect(tip.textContent).toContain("only the sidebar");
    // Simple first: a raw setting key is never shown to people.
    expect(tip.textContent).not.toContain("shell.startInStrip");
  });

  it("reads the setting stored flat or nested", async () => {
    core = { [START_IN_STRIP_KEY]: true };
    await mount();
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    // In use, so its fold is open and it can be seen.
    expect(row().closest<HTMLDetailsElement>("details.set-disc")?.open).toBe(true);
    act(() => { render(null, root); });
    core = { shell: { startInStrip: true } };
    await mount();
    expect(toggle().getAttribute("aria-checked")).toBe("true");
  });

  it("treats anything but true as off", async () => {
    core = { [START_IN_STRIP_KEY]: "yes" };
    await mount();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("writes shell.startInStrip on and off, and the switch follows", async () => {
    await mount();
    await press();
    expect(api.saveCoreSettings).toHaveBeenLastCalledWith({ [START_IN_STRIP_KEY]: true });
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    await press();
    expect(api.saveCoreSettings).toHaveBeenLastCalledWith({ [START_IN_STRIP_KEY]: false });
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("keeps a nested shell object's other keys", async () => {
    core = { shell: { other: 1 } };
    await mount();
    await press();
    expect(api.saveCoreSettings).toHaveBeenLastCalledWith({ shell: { other: 1, startInStrip: true } });
  });

  it("says a failed save and leaves the switch where the host has it", async () => {
    vi.mocked(api.saveCoreSettings).mockRejectedValueOnce(new Error("The host is not answering."));
    await mount();
    await press();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("The host is not answering.");
  });
});

describe("what the switch writes is what the next start reads", () => {
  it("an empty window that starts after the switch went on opens as the launcher strip", async () => {
    await mount();
    await press();
    expect(core).toEqual({ [START_IN_STRIP_KEY]: true });
    // The next start: fresh modules, the host answering with what the switch saved.
    vi.resetModules();
    const client = await import("../../api/client");
    vi.spyOn(client.api, "coreSettings").mockImplementation(async () => structuredClone(core));
    const store = await import("../../state/store");
    const stage = await import("../../state/stageMode");
    store.winW.value = 1400;
    expect(stage.shellStageMode.value).toBe("full-shell");
    stage.wireStageMode();
    await settle();
    expect(stage.startInStrip.value).toBe(true);
    expect(stage.shellStageMode.value).toBe("launcher-strip");
  });

  it("with the switch off, an empty window starts in full", async () => {
    await mount();
    await press();
    await press();
    vi.resetModules();
    const client = await import("../../api/client");
    vi.spyOn(client.api, "coreSettings").mockImplementation(async () => structuredClone(core));
    const store = await import("../../state/store");
    const stage = await import("../../state/stageMode");
    store.winW.value = 1400;
    stage.wireStageMode();
    await settle();
    expect(stage.startInStrip.value).toBe(false);
    expect(stage.shellStageMode.value).toBe("full-shell");
  });
});
