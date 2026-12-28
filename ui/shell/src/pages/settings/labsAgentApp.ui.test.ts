// @vitest-environment happy-dom
// Settings › Labs, the labs that live in the Agent app: each row reads and writes the Agent's own setting, and has
// no switch to turn while the Agent is not installed (or is turned off).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type ShellApp } from "../../api/client";
import { AGENT_APP, LABS, type Lab } from "../../state/labs";
import { labTold } from "../../state/labsTold";
import { apps, boot } from "../../state/store";
import { Labs, labRowId } from "./Labs";
import { labGroupId } from "./labsGroups";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: vi.fn(), saveCoreSettings: vi.fn(), settings: vi.fn(), saveSettings: vi.fn() } };
});

/** The eleven Agent labs, by the setting each keeps in the Agent's manifest. */
const AGENT_LABS: Record<string, string> = {
  stain: "labsStain", replay: "labsReplay", stream: "labsStream", shades: "labsShades", crew: "labsCrew",
  porthole: "labsPorthole", zoom: "labsZoom", notebook: "labsNotebook", wakelater: "labsWakeLater",
  worktreeseed: "labsWorktreeSeed", liveboard: "labsLiveBoard",
};

const app = (id: string, enabled = true): ShellApp => ({ id, name: id, enabled } as unknown as ShellApp);

let root: HTMLElement;
let stored: Record<string, Record<string, unknown>>;
const toast = vi.fn();
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async () => {
  act(() => render(h(Labs, { toast, navigate: vi.fn(), openApp: vi.fn() }), root));
  await flush();
  await flush();
};
function lab(id: string): Lab {
  const l = LABS.find((x) => x.id === id);
  if (!l) throw new Error(`no lab ${id}`);
  return l;
}
function row(id: string): HTMLElement {
  const el = root.querySelector<HTMLElement>(`[data-setting="${labRowId(lab(id).id)}"]`);
  if (!el) throw new Error(`no row for ${id}`);
  return el;
}
function toggle(id: string): HTMLButtonElement {
  const el = row(id).querySelector<HTMLButtonElement>('button[role="switch"]');
  if (!el) throw new Error(`no switch for ${id}`);
  return el;
}
const sub = (id: string) => row(id).querySelector(".su")?.textContent ?? "";
/** Why a lab cannot be turned on is said once at the top of the Agent's own group, and on the row where it sits in another group. */
const expectTold = (id: string, once: string, onRow: string) => {
  const group = row(id).closest("details");
  if (group?.dataset.setting !== labGroupId(AGENT_APP)) return expect(sub(id), id).toContain(onRow);
  expect(sub(id), id).toMatch(/^Where: /);
  expect(group.textContent, id).toContain(once);
};

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  stored = { [AGENT_APP]: {} };
  apps.value = [app(AGENT_APP), app("dev.mini.browser")];
  vi.mocked(api.coreSettings).mockReset().mockResolvedValue({});
  vi.mocked(api.saveCoreSettings).mockReset().mockResolvedValue({});
  vi.mocked(api.settings).mockReset().mockImplementation(async (id: string) => ({ ...(stored[id] ?? {}) }));
  vi.mocked(api.saveSettings).mockReset().mockImplementation(async (id: string, patch: Record<string, unknown>) => {
    stored[id] = { ...(stored[id] ?? {}), ...patch };
    return stored[id];
  });
  toast.mockReset(); localStorage.setItem("mini.labs.view", "list");
});

afterEach(() => {
  act(() => render(null, root));
  root.remove();
  apps.value = [];
  boot.value = { state: "loading" };
});

describe("Settings › Advanced › Labs, the Agent's labs", () => {
  it("lists all eleven, each kept in the Agent's own settings and off until turned on", () => {
    for (const [id, key] of Object.entries(AGENT_LABS)) {
      const l = lab(id);
      expect(l.switch, id).toEqual({ kind: "app", app: AGENT_APP, key });
      expect(l.defaultOn ?? false, id).toBe(false);
    }
    const mine = LABS.filter((l) => l.switch.kind === "app" && l.switch.app === AGENT_APP && l.id in AGENT_LABS);
    expect(mine).toHaveLength(11);
  });

  it("shows what the Agent has stored: on only for a stored true, off for unset or a malformed value", async () => {
    stored[AGENT_APP] = { labsStain: true, labsReplay: "true", labsShades: 1, labsCrew: false, labsNotebook: true };
    await mount();
    expect(toggle("stain").getAttribute("aria-checked")).toBe("true");
    expect(sub("stain")).toBe("Where: Agent requests.");
    expect(toggle("notebook").getAttribute("aria-checked")).toBe("true");
    for (const id of ["replay", "stream", "shades", "crew", "porthole", "zoom", "wakelater", "worktreeseed", "liveboard"]) {
      expect(toggle(id).getAttribute("aria-checked"), id).toBe("false");
      expect(toggle(id).disabled, id).toBe(false);
      expect(sub(id), id).toMatch(/^Where: /);
    }
  });

  it.each(Object.entries(AGENT_LABS))("turning %s on then off saves only %s in the Agent's settings", async (id, key) => {
    await mount();
    await act(async () => { toggle(id).click(); });
    await flush();
    await flush();
    expect(api.saveSettings).toHaveBeenLastCalledWith(AGENT_APP, { [key]: true });
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
    expect(toggle(id).getAttribute("aria-checked")).toBe("true");
    expect(toast).toHaveBeenLastCalledWith(`${lab(id).name} is on. Look in ${labTold(lab(id)).where}.`, { label: "Open Agent", run: expect.any(Function) });

    await act(async () => { toggle(id).click(); });
    await flush();
    await flush();
    expect(api.saveSettings).toHaveBeenLastCalledWith(AGENT_APP, { [key]: false });
    expect(toggle(id).getAttribute("aria-checked")).toBe("false");
    expect(toast).toHaveBeenLastCalledWith(`${lab(id).name} is off.`);
    // Nothing else in the Agent's settings was written along the way.
    expect(stored[AGENT_APP]).toEqual({ [key]: false });
  });

  it("a save the host refuses leaves the switch off, says why, and does not claim it is on", async () => {
    vi.mocked(api.saveSettings).mockRejectedValue(new Error("settings are managed by your organisation"));
    await mount();
    await act(async () => { toggle("porthole").click(); });
    await flush();
    await flush();
    expect(toggle("porthole").getAttribute("aria-checked")).toBe("false");
    expect(toggle("porthole").disabled).toBe(false);
    expect(toast).not.toHaveBeenCalled();
    expect(root.textContent).toContain("settings are managed by your organisation");
  });

  it.each([
    ["is not installed", [app("dev.mini.browser")], "Agent is not installedInstall it from the Library", "Needs Agent, which is not installed. Where: "],
    ["is turned off", [app(AGENT_APP, false), app("dev.mini.browser")], "Agent is turned offTurn it on in the Library", "Needs Agent, which is installed but unavailable here. Check Installed apps in the Library. Where: "],
  ])("when the Agent %s, its labs cannot be turned on and its settings are never read or written", async (_why, list, once, label) => {
    stored[AGENT_APP] = { labsStain: true };
    apps.value = list;
    await mount();
    for (const id of Object.keys(AGENT_LABS)) {
      expect(toggle(id).disabled, id).toBe(true);
      expect(toggle(id).getAttribute("aria-checked"), id).toBe("false");
      expectTold(id, once, label);
    }
    expect(vi.mocked(api.settings).mock.calls.some(([id]) => id === AGENT_APP)).toBe(false);
    toggle("stain").click();
    await flush();
    expect(api.saveSettings).not.toHaveBeenCalled();
  });

  it("on a fresh profile with no app installed at all, says the labs need the Agent instead of offering switches that do nothing", async () => {
    apps.value = [];
    boot.value = { state: "ready" };
    await mount();
    for (const id of Object.keys(AGENT_LABS)) {
      expect(toggle(id).disabled, id).toBe(true);
      expectTold(id, "Agent is not installed", "Needs Agent, which is not installed. Where: ");
    }
    expect(api.settings).not.toHaveBeenCalled();
  });

  it("does not call the Agent missing while the list of apps is still loading", async () => {
    apps.value = [];
    await mount();
    expect(sub("stain")).not.toContain("not installed");
  });

  it("picks the switches up when the Agent is installed while the page is open", async () => {
    stored[AGENT_APP] = { labsZoom: true };
    apps.value = [app("dev.mini.browser")];
    await mount();
    expect(toggle("zoom").disabled).toBe(true);
    await act(async () => { apps.value = [app(AGENT_APP), app("dev.mini.browser")]; });
    await flush();
    await flush();
    expect(toggle("zoom").disabled).toBe(false);
    expect(toggle("zoom").getAttribute("aria-checked")).toBe("true");
    expect(sub("zoom")).toBe("Where: Agent, pinch the chat or the length switch at its top.");
  });
});
