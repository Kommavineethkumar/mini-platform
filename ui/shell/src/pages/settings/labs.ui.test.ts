// @vitest-environment happy-dom
// Settings › Labs as a page: every lab has a row, the rows read and write the right switch, and a failed save is said
// on the row while the switch stays where the host has it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { FEATURE_SWITCHES, LABS, PORTAL_APP, SYSMON_APP, TERMINAL_APP, resetLabsForTest, type FeatureSection, type LabId } from "../../state/labs";
import { apps, boot } from "../../state/store";
import { Labs, labRowId } from "./Labs";
import { FeaturePreferences } from "./FeaturePreferences";
import { useCoreSettings } from "./core";

let root: HTMLElement;
let core: Record<string, unknown>;
let perApp: Record<string, Record<string, unknown>>;
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };

const app = (id: string, enabled = true) => ({ id, version: "1", manifest: { name: id }, enabled }) as never;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { act(() => render(h(Labs, props), root)); await settle(); };
/** The thing a check needs, or a failure that names it. */
function must<T>(found: T | null | undefined, what: string): T {
  if (found == null) throw new Error(`missing: ${what}`);
  return found;
}
const row = (id: LabId) => must(root.querySelector<HTMLElement>(`[data-setting="${labRowId(id)}"]`), `the row of ${id}`);
const toggle = (id: LabId) => must(row(id).querySelector<HTMLButtonElement>('[role="switch"]'), `the switch of ${id}`);
const labOf = (id: LabId) => must(LABS.find((l) => l.id === id), id);
const press = async (id: LabId) => { act(() => toggle(id).click()); await settle(); };

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  core = {};
  perApp = { [TERMINAL_APP]: {}, [SYSMON_APP]: {} };
  apps.value = [app(TERMINAL_APP), app(SYSMON_APP)];
  boot.value = { state: "ready" };
  props.toast.mockClear();
  vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [] });
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s: Record<string, unknown>) => { Object.assign(core, s); return {} as never; });
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => { if (!perApp[id]) throw new Error("no such app"); return { ...perApp[id] }; });
  vi.spyOn(api, "saveSettings").mockImplementation(async (id: string, s: Record<string, unknown>) => { Object.assign(perApp[id] ?? {}, s); return {} as never; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; boot.value = { state: "loading" }; resetLabsForTest(); vi.restoreAllMocks(); });

describe("Settings › Labs", () => {
  it("gives every lab a row with its name, where it lives, a named switch and its sentence one press away", async () => {
    await mount();
    expect(root.querySelectorAll('[data-setting^="lab-"]')).toHaveLength(LABS.length);
    for (const lab of LABS) {
      const r = row(lab.id);
      expect(r.querySelector(".ti")?.textContent, lab.id).toContain(lab.name);
      expect(r.querySelector(".su")?.textContent, lab.id).toContain(`Where: ${lab.where}.`);
      expect(toggle(lab.id).getAttribute("aria-label"), lab.id).toBe(lab.name);
    }
    const pond = labOf("pond");
    expect(root.textContent).not.toContain(pond.sentence);
    const about = row("pond").querySelector<HTMLButtonElement>(`[aria-label="About ${pond.name}"]`) as HTMLButtonElement;
    act(() => about.click());
    expect(about.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector('[role="note"]')?.textContent).toBe(pond.sentence);
  });

  it("shows the registered defaults with a single read per app", async () => {
    await mount();
    for (const lab of LABS.filter((l) => l.switch.kind === "core" || perApp[l.switch.app])) {
      expect(toggle(lab.id).getAttribute("aria-checked"), lab.id).toBe(lab.defaultOn ? "true" : "false");
      expect(row(lab.id).querySelector(".su")?.textContent, lab.id).toContain(lab.defaultOn ? "On by default." : "Off.");
    }
    expect(api.settings).toHaveBeenCalledTimes(2); // once per installed app that owns a lab, not once per lab
  });

  it("says which app a lab needs, and keeps its switch off and disabled, when that app is not installed or is turned off", async () => {
    apps.value = [app(TERMINAL_APP), app(SYSMON_APP, false)];
    perApp[SYSMON_APP] = { labsPond: true };
    await mount();
    for (const [id, name] of [["policyread", "Portal"], ["pond", "System Monitor"]] as const) {
      expect(row(id).querySelector(".su")?.textContent).toContain(`Needs ${name}, which is not installed.`);
      expect(toggle(id).disabled).toBe(true);
      expect(toggle(id).getAttribute("aria-checked")).toBe("false");
    }
    expect(api.settings).not.toHaveBeenCalledWith(PORTAL_APP);
    expect(toggle("copilot").disabled).toBe(false);
  });

  it("treats an empty app list as nothing installed once the shell has loaded it", async () => {
    apps.value = [];
    await mount();
    expect(toggle("copilot").disabled).toBe(true);
    expect(row("copilot").querySelector(".su")?.textContent).toContain("Needs Terminal, which is not installed.");
    expect(toggle("paper").disabled).toBe(false);
  });

  it("turns a core lab on and off in core settings and says where to look", async () => {
    await mount();
    const paper = labOf("paper");
    await press("paper");
    expect(toggle("paper").getAttribute("aria-checked")).toBe("true");
    expect(row("paper").querySelector(".su")?.textContent).toContain("On.");
    expect(props.toast).toHaveBeenLastCalledWith(`${paper.name} is on. Look in ${paper.where}.`);
    expect(JSON.stringify(core)).toContain("true");
    act(() => render(null, root));
    await mount(); // a fresh visit reads it back from the host
    expect(toggle("paper").getAttribute("aria-checked")).toBe("true");
    await press("paper");
    expect(toggle("paper").getAttribute("aria-checked")).toBe("false");
    expect(props.toast).toHaveBeenLastCalledWith(`${paper.name} is off.`);
  });

  it("turns an app lab on in that app's settings", async () => {
    await mount();
    await press("copilot");
    expect(api.saveSettings).toHaveBeenCalledWith(TERMINAL_APP, { labsCopilot: true });
    expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
  });

  it("omits the nine regular preferences and links to a disabled prerequisite in its new home", async () => {
    core = { labs: { bar: false, point: false, tide: false } };
    await mount();
    for (const feature of FEATURE_SWITCHES.filter((f) => f.section)) {
      expect(root.querySelector(`[data-setting="${labRowId(feature.id)}"]`)).toBeNull();
    }
    for (const [id, section, parent] of [
      ["baranswers", "general", "bar"], ["pointlive", "appearance", "point"],
      ["tidesnooze", "notifications", "tide"], ["tideline", "notifications", "tide"],
    ] as const) {
      const link = must(row(id).querySelector<HTMLButtonElement>(".su button"), id);
      act(() => link.click());
      expect(props.navigate).toHaveBeenLastCalledWith("settings", { section, row: labRowId(parent) });
    }
  });

  it("keeps the switch where it was and says why on the row when the save fails", async () => {
    vi.spyOn(api, "saveSettings").mockRejectedValue(new TypeError("Failed to fetch"));
    await mount();
    await press("copilot");
    expect(toggle("copilot").getAttribute("aria-checked")).toBe("false");
    const alert = must(row("copilot").querySelector('[role="alert"]'), "the note on the row");
    expect(alert.textContent).toMatch(/^Co-pilot terminal is still off\. \S/);
    expect(props.toast).not.toHaveBeenCalled();
    expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
    // the next try clears it
    vi.spyOn(api, "saveSettings").mockImplementation(async (id: string, s: Record<string, unknown>) => { Object.assign(perApp[id] ?? {}, s); return {} as never; });
    await press("copilot");
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
  });

  it("keeps the pressed switch enabled while it saves, so keyboard focus stays on it, and ignores a second press meanwhile", async () => {
    let release: () => void = () => undefined;
    vi.spyOn(api, "saveSettings").mockImplementation((id: string, s: Record<string, unknown>) => new Promise((done) => { release = () => { Object.assign(perApp[id] ?? {}, s); done({} as never); }; }));
    await mount();
    toggle("copilot").focus();
    act(() => toggle("copilot").click());
    await settle();
    expect(toggle("copilot").disabled).toBe(false);
    expect(document.activeElement).toBe(toggle("copilot"));
    act(() => toggle("pond").click());
    await settle();
    expect(api.saveSettings).toHaveBeenCalledTimes(1);
    release();
    await settle();
    expect(toggle("copilot").getAttribute("aria-checked")).toBe("true");
    expect(toggle("pond").getAttribute("aria-checked")).toBe("false");
    expect(document.activeElement).toBe(toggle("copilot"));
  });

  it("says a switch could not be read, instead of showing it as off, when its app's settings fail to load", async () => {
    vi.spyOn(api, "settings").mockImplementation(async (id: string) => { if (id === SYSMON_APP) throw new TypeError("Failed to fetch"); return { ...perApp[id] }; });
    await mount();
    expect(row("pond").querySelector(".su")?.textContent).toContain("Mini could not read this switch.");
    expect(toggle("pond").disabled).toBe(true);
    expect(toggle("copilot").disabled).toBe(false);
    expect(toggle("paper").disabled).toBe(false);
  });
});

function Preferences({ section }: { section: FeatureSection }) {
  return h(FeaturePreferences, { section, settings: useCoreSettings(), toast: props.toast });
}

async function openPreferences(section: FeatureSection) {
  act(() => render(null, root));
  act(() => render(h(Preferences, { section }), root));
  await settle();
}

describe("regular settings", () => {
  it.each(["general", "appearance", "notifications", "privacy"] as const)("saves every %s switch and retains siblings", async (section) => {
    core = { labs: { paper: true }, "labs.kin": false };
    const features = FEATURE_SWITCHES.filter((feature) => feature.section === section);
    await openPreferences(section);
    expect(root.querySelectorAll('[role="switch"]')).toHaveLength(features.length);
    for (const feature of features) {
      expect(toggle(feature.id).getAttribute("aria-checked")).toBe(String(feature.id !== "kin"));
      await press(feature.id);
      await openPreferences(section);
      expect(toggle(feature.id).getAttribute("aria-checked")).toBe(String(feature.id === "kin"));
    }
    expect(core.labs).toMatchObject({ paper: true });
    expect(core["labs.kin"]).toBe(section === "general");
  });

  it("shows failed saves and keeps the previous value", async () => {
    vi.spyOn(api, "saveCoreSettings").mockRejectedValue(new TypeError("Failed to fetch"));
    await openPreferences("notifications");
    await press("tide");
    expect(row("tide").querySelector('[role="alert"]')).not.toBeNull();
    expect(toggle("tide").getAttribute("aria-checked")).toBe("true");
    expect(props.toast).not.toHaveBeenCalled();
  });
});
