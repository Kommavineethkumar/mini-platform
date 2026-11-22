// @vitest-environment happy-dom
// Shareable layouts in the layout picker: hidden with no Portal; with one, the team layout, "Shared with me" (Preview, Save a
// copy, Apply), Share… on a saved layout opening the dialog, and Make team layout… only for managers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { encodeBundle } from "@mini/types/layoutBundle";
import { Frame } from "./Frame";
import { apps, contexts, layout, sidebarCollapsed, winW } from "../state/store";
import { emptyLayout } from "../state/layout";
import { SAVED_LAYOUTS_KEY, saveCurrentLayout, savedLayouts } from "../state/savedLayouts";
import { decodeHere, shareDialog, sharedWithMe, team, type Bundle } from "../state/sharedLayouts";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null, syncFrameLayerNow: () => {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const never = () => new Promise(() => {});
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), portal: vi.fn(never), orgConfig: vi.fn(never), invoke: vi.fn(never) } };
});

const NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "tool", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const tree = (wsRole: string) => ({
  local: [],
  accounts: [{ id: "acct_1", portalUrl: "https://p", user: { id: "usr_r", email: "r@a", name: "Rahul" }, orgs: [{ id: "acme", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Eng", role: wsRole, projects: [] }] }] }],
  active: { account: "acct_1", org: "acme", workspace: "acct_1/ws_1" },
}) as never;
const b = encodeBundle({ name: "Release week", parts: { shell: { shell: { "shell.sidebar.widgets": { gap: 6 } }, apps: {} } } }) as Bundle;

let root: HTMLElement;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const click = (el: Element | null) => act(() => { (el as HTMLElement).click(); });
const picker = () => $('[role="menu"][aria-label="Arrange and saved layouts"]');
const openPicker = () => click($('.tb-layouts [aria-label="Arrange and saved layouts"]'));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.removeItem(SAVED_LAYOUTS_KEY);
  savedLayouts.value = [];
  apps.value = [app(NOTES, "Notes"), app("dev.mini.dashboard", "Dashboard")];
  winW.value = 1400; sidebarCollapsed.value = false;
});
const mount = () => { root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Frame, {}), root)); };
afterEach(() => {
  act(() => render(null, root)); root.remove();
  layout.value = emptyLayout(); apps.value = []; contexts.value = null; savedLayouts.value = []; team.value = null; sharedWithMe.value = []; shareDialog.value = null;
  localStorage.removeItem(SAVED_LAYOUTS_KEY);
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("the layout picker with shareable layouts", () => {
  it("shows no sharing without a Portal", () => {
    contexts.value = { local: [{ id: "local:home", name: "Home" }], accounts: [], active: { workspace: "local:home" } } as never;
    mount();
    saveCurrentLayout({ name: "Mine" });
    openPicker();
    expect(picker()!.querySelector('[aria-label="Share Mine"]')).toBeNull();
    expect(picker()!.textContent).not.toContain("Shared with me");
    expect(picker()!.querySelector('[aria-label="Open a layout file"]')).not.toBeNull(); // the file lane needs no Portal
  });

  it("lists the team layout and what was shared with me, with Preview, Save a copy and Apply", () => {
    contexts.value = tree("member");
    mount();
    act(() => {
      team.value = { bundle: b, mode: "suggested", rev: "r1", level: "workspace", dropped: [] };
      sharedWithMe.value = [{ id: "m1", kind: "share", sender: "Vinny", senderAddress: "user:usr_v", at: 1, decoded: decodeHere(JSON.parse(JSON.stringify(b))) }];
    });
    openPicker();
    const p = picker()!;
    expect(p.textContent).toContain("Team layout");
    expect(p.textContent).toContain("Following");
    expect(p.textContent).toContain("Shared with me");
    expect(p.textContent).toContain("Vinny");
    click(p.querySelector('[aria-label="Preview Release week"]'));
    expect(p.querySelector(".lp-preview")!.textContent).toContain("Sidebar and top bar");
    click(p.querySelector('[aria-label="Save a copy of Release week"]'));
    expect(savedLayouts.value[0]).toMatchObject({ name: "Release week", lookOnly: true, look: b.parts.shell });
    expect(p.querySelector('[aria-label="Apply Release week"]')).not.toBeNull();
  });

  it("Share… opens the dialog; Make team layout… is only for managers", () => {
    contexts.value = tree("member");
    mount();
    saveCurrentLayout({ name: "Mine" });
    openPicker();
    expect(picker()!.querySelector('[aria-label="Make Mine a team layout"]')).toBeNull();
    click(picker()!.querySelector('[aria-label="Share Mine"]'));
    expect(shareDialog.value?.mode).toBe("person");
    expect($('[role="dialog"][aria-labelledby="sl-t"]')!.textContent).toContain("Share “Mine”");
    act(() => { shareDialog.value = null; });

    act(() => { contexts.value = tree("admin"); });
    openPicker();
    click(picker()!.querySelector('[aria-label="Make Mine a team layout"]'));
    expect(shareDialog.value?.mode).toBe("team");
    expect($('[role="dialog"][aria-labelledby="sl-t"]')!.textContent).toContain("Eng");
  });
});
