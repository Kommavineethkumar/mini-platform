// @vitest-environment happy-dom
// Settings sections that show host state follow the shell's change ticks (models, rules, MCP servers, vault) without a reload.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { apps, contexts, mcpTick, modelsTick, rulesTick, vaultLocked, vaultTick } from "../../state";
import { Models } from "../settings/Models";
import { McpServers } from "../settings/McpServers";
import { Vault } from "../settings/Vault";
import { AgentAccess } from "../settings/AgentAccess";
import { General } from "../settings/General";
import { Appearance } from "../settings/Appearance";
import { accountStatus } from "../settings/accountsLogic";
import { themePackPref } from "../../state/themePack";
import type { PageProps } from "../common/shell";

const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); document.documentElement.classList.remove("mini-vibrant", "mini-macos"); vi.restoreAllMocks(); });
const text = () => root.textContent ?? "";
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const mount = async (c: (p: PageProps) => unknown) => { await act(() => { render(h(c as never, props as never), root); }); await settle(); };
const bump = async (s: { value: number }) => { await act(() => { s.value++; }); await settle(); };

describe("Settings follows the host's change events", () => {
  it("Models: providers and routing are read again on models.changed", async () => {
    const providers = vi.spyOn(api, "providers").mockResolvedValue([]);
    const routing = vi.spyOn(api, "routing").mockResolvedValue({});
    await mount(Models);
    expect([providers.mock.calls.length, routing.mock.calls.length]).toEqual([1, 1]);
    providers.mockResolvedValue([{ id: "p1", name: "Work Anthropic", kind: "anthropic", models: ["claude-x"] } as never]);
    await bump(modelsTick);
    expect([providers.mock.calls.length, routing.mock.calls.length]).toEqual([2, 2]);
    expect(text()).toContain("claude-x");
  });

  it("MCP servers: the list is read again on mcp.changed", async () => {
    const list = vi.spyOn(api, "mcpServers").mockResolvedValue({ servers: [] } as never);
    await mount(McpServers);
    expect(list).toHaveBeenCalledTimes(1);
    await bump(mcpTick);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("Rules: the table is read again on rules.changed", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
    await mount(AgentAccess);
    expect(rules).toHaveBeenCalledTimes(1);
    rules.mockResolvedValue([{ id: "r9", actorKind: "agent", actionPattern: "terminal.run", where: "*", decision: "deny", source: "local", createdAt: 1 }]);
    await bump(rulesTick);
    expect(rules).toHaveBeenCalledTimes(2);
    expect(text()).toContain("terminal.run");
  });

  it("Vault: locking elsewhere shows the unlock form; unlocking elsewhere shows the items", async () => {
    const status = vi.spyOn(api, "vaultStatus").mockResolvedValue({ initialized: true, locked: false, itemCount: 0 });
    const items = vi.spyOn(api, "vaultItems").mockResolvedValue([]);
    await mount(Vault);
    expect(text()).not.toContain("The vault is locked");
    status.mockResolvedValue({ initialized: true, locked: true, itemCount: 0 });
    await act(() => { vaultLocked.value = true; vaultTick.value++; });
    await settle();
    expect(text()).toContain("The vault is locked");
    status.mockResolvedValue({ initialized: true, locked: false, itemCount: 0 });
    await act(() => { vaultLocked.value = false; vaultTick.value++; });
    await settle();
    expect(text()).not.toContain("The vault is locked");
    expect(items.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("Accounts: a device waiting for approval", () => {
  it("is named, not shown as an error or as 'Pending_approval'", () => {
    expect(accountStatus("pending_approval")).toMatchObject({ label: "Waiting for approval", kind: "warn" });
    expect(accountStatus("pending_approval").hint).toMatch(/administrator/);
    expect(accountStatus("online")).toEqual({ label: "Online", kind: "ok" });
    expect(accountStatus("connected").kind).toBe("ok");
    expect(accountStatus("offline")).toEqual({ label: "Offline", kind: "warn" });
    expect(accountStatus("signed_out").label).toBe("Signed out");
    expect(accountStatus("something_new").label).toBe("Something new");
  });
});

describe("General: the start page", () => {
  it("is a choice for the person, and a fixed statement when the organisation decided", async () => {
    const core = vi.spyOn(api, "coreSettings").mockResolvedValue({ "general.startPage": "library" });
    await mount(General);
    expect(root.querySelector("select, [role=combobox], button[aria-haspopup]")).not.toBeNull();
    expect(text()).not.toContain("Set by your organisation");
    core.mockResolvedValue({ "general.startPage": "app:dev.mini.dashboard", "general.startPageLocked": true });
    await act(() => { render(null, root); });
    await mount(General);
    // Flow ACC-22's locked copy, as start.html has it.
    expect(text()).toContain("Set by your organisation");
    expect(text()).toContain("Your admin chose this. You can still open a new tab any time.");
    const row = root.querySelector('[data-setting="start-page"]');
    expect(row?.querySelector("select, [role=combobox], button[aria-haspopup]")).toBeNull();
  });
});

describe("General: the start page, flow ACC-22", () => {
  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
  afterEach(() => { apps.value = []; contexts.value = null; });

  it("offers New tab when the Browser is installed; choosing it saves newtab and says so", async () => {
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.dashboard", "Dashboard")];
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "general.startPage": "app:dev.mini.dashboard" });
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    const toast = vi.fn();
    await act(() => { render(h(General as never, { ...props, toast } as never), root); });
    await settle();
    const select = root.querySelector('[data-setting="start-page"] select') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Where I left off", "Library", "Dashboard", "New tab", "Browser"]);
    await act(async () => { select.value = "newtab"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(save).toHaveBeenCalledWith({ "general.startPage": "newtab" });
    expect(toast).toHaveBeenCalledWith("Saved. Mini opens there next time.");
  });

  it("has no New tab without the Browser", async () => {
    apps.value = [app("dev.mini.notes", "Notes")];
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "general.startPage": "restore" });
    await mount(General);
    const select = root.querySelector('[data-setting="start-page"] select') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).not.toContain("New tab");
  });

  it("locked: names the organisation and what it chose, as the mock has it", async () => {
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.dashboard", "Dashboard")];
    contexts.value = { local: [], accounts: [{ id: "a1", user: { id: "u", email: "ana@fieldwork.test" }, orgs: [{ id: "o1", name: "Fieldwork Studio", role: "member", workspaces: [] }] }], active: { account: "a1", org: "o1", workspace: "w1" } } as never;
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "general.startPage": "app:dev.mini.dashboard", "general.startPageLocked": true });
    await mount(General);
    const row = root.querySelector('[data-setting="start-page"]')?.textContent ?? "";
    expect(row).toContain("Set by your organisation");
    expect(row).toContain("Fieldwork Studio · Dashboard");
    expect(row).toContain("Your admin chose this. You can still open a new tab any time.");
    expect(row).not.toContain("Your organisation decides");
  });
});

describe("Appearance: sidebar color", () => {
  it("persists a selected tint without replacing the existing theme", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({ appearance: "dark" });
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    await mount(Appearance);
    // One title per row: the select is named by aria-label, not by a second visible label (B02).
    const select = root.querySelector('select[aria-label="Sidebar colour"]') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["clear", "orange", "green", "blue"]);
    await act(async () => { select.value = "green"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(save).toHaveBeenCalledWith({ "appearance.sidebarTint": "green" });
  });
});


describe("Appearance: sidebar transparency", () => {
  it("hides the slider without native Mac glass", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    await mount(Appearance);
    expect(root.querySelector('input[aria-label="Sidebar transparency"]')).toBeNull();
  });
  it("shows the slider only where the frame honours it (D-24): Classic yes, the nine theme packs no", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    document.documentElement.classList.add("mini-vibrant", "mini-macos");
    try {
      for (const pack of [null, "night", "shapes", "spine", "pearl", "dial", "pencil", "poster", "matte", "tint"]) {
        themePackPref.value = pack;
        await mount(Appearance);
        const slider = root.querySelector('input[aria-label="Sidebar transparency"]');
        if (pack === null) expect(slider, "classic").not.toBeNull();
        else expect(slider, pack).toBeNull();
        act(() => render(null, root));
      }
    } finally {
      themePackPref.value = null;
      document.documentElement.classList.remove("mini-vibrant", "mini-macos");
    }
  });
  it("exposes a 0–100 slider and saves only its setting", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "appearance.sidebarTransparency": 60 });
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    document.documentElement.classList.add("mini-vibrant", "mini-macos");
    await mount(Appearance);
    expect(text()).toContain("100% removes the overlay");
    // The caveat sits behind the row's "?" tip, one line shorter in the row itself.
    await act(async () => { (root.querySelector('button[aria-label="About Sidebar transparency"]') as HTMLButtonElement).click(); });
    expect(text()).toContain("native material may remain opaque");
    const slider = root.querySelector('input[aria-label="Sidebar transparency"]') as HTMLInputElement;
    expect([slider.min, slider.max, slider.step]).toEqual(["0", "100", "1"]);
    await act(async () => { slider.value = "60"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    expect(save).toHaveBeenCalledWith({ "appearance.sidebarTransparency": 60 });
    expect(text()).toContain("60%");
  });
});

describe("Appearance: sidebar options follow the theme frame (D-08)", () => {
  afterEach(() => { themePackPref.value = null; });
  it("Classic shows every sidebar option and no note", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    themePackPref.value = null;
    await mount(Appearance);
    for (const l of ["Sidebar", "Sidebar hover reveal"]) expect(root.querySelector(`[role="radiogroup"][aria-label="${l}"]`), l).not.toBeNull();
    expect(root.querySelector('select[aria-label="Sidebar layout"]')).not.toBeNull();
    expect(root.querySelector('select[aria-label="Sidebar colour"]')).not.toBeNull();
    expect(text()).not.toContain("apply to the Classic look");
  });
  it("Pearl keeps only Sidebar colour, and says why the rest are gone", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    themePackPref.value = "pearl";
    await mount(Appearance);
    for (const l of ["Sidebar", "Sidebar hover reveal"]) expect(root.querySelector(`[role="radiogroup"][aria-label="${l}"]`), l).toBeNull();
    expect(root.querySelector('select[aria-label="Sidebar layout"]')).toBeNull();
    expect(root.querySelector('select[aria-label="Sidebar colour"]')).not.toBeNull();
    expect(text()).toContain("only Sidebar colour applies, the other sidebar options apply to the Classic look");
  });
  it("Tint keeps only Sidebar colour (its frame honours it), and says why the rest are gone", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    themePackPref.value = "tint";
    await mount(Appearance);
    for (const l of ["Sidebar", "Sidebar hover reveal"]) expect(root.querySelector(`[role="radiogroup"][aria-label="${l}"]`), l).toBeNull();
    expect(root.querySelector('select[aria-label="Sidebar layout"]')).toBeNull();
    expect(root.querySelector('[aria-label="Sidebar transparency"]')).toBeNull();
    expect(root.querySelector('select[aria-label="Sidebar colour"]')).not.toBeNull();
    expect(text()).toContain("only Sidebar colour applies");
  });
  it("Shapes has no sidebar at all", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    themePackPref.value = "shapes";
    await mount(Appearance);
    expect(root.querySelector('select[aria-label="Sidebar colour"]')).toBeNull();
    expect(text()).toContain("Shapes has no sidebar");
  });
});

