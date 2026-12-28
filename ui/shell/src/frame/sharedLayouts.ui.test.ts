// @vitest-environment happy-dom
// Shareable layouts in the layout picker: hidden with no Portal; with one, the team layout, "Shared with me" (Preview, Save a
// copy, Apply), Share… on a saved layout opening the dialog, and Make team layout… only for managers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { encodeBundle } from "@mini/types/layoutBundle";
import { Frame } from "./Frame";
import { apps, contexts, layout, sidebarCollapsed, winW } from "../state/store";
import { api } from "../api/client";
import { emptyLayout } from "../state/layout";
import { SAVED_LAYOUTS_KEY, saveCurrentLayout, savedLayouts } from "../state/savedLayouts";
import { decodeHere, openShare, shareDialog, sharedWithMe, team, type Bundle } from "../state/sharedLayouts";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null, syncFrameLayerNow: () => {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const never = () => new Promise(() => {});
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), portal: vi.fn(never), orgConfig: vi.fn(never), invoke: vi.fn(never) } };
});

const NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "tool", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const tree = (wsRole: string, project?: string) => ({
  local: [],
  accounts: [{ id: "acct_1", portalUrl: "https://p", user: { id: "usr_r", email: "r@a", name: "Rahul" }, orgs: [{ id: "acme", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Eng", role: wsRole, projects: project ? [{ id: project, name: "Pilot", role: "member" }] : [] }] }] }],
  active: { account: "acct_1", org: "acme", workspace: "acct_1/ws_1", project },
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
    click([...picker()!.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("More…"))!);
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

  it("says which team layout Publish replaces, and asks again when somebody changed it meanwhile", async () => {
    contexts.value = tree("admin");
    let name = "Focus";
    const layoutNow = () => ({ values: { shellLayout: encodeBundle({ name, parts: b.parts }), shellLayoutMode: "suggested" }, sources: { shellLayout: "workspace" } });
    const portal = vi.mocked(api.portal).mockImplementation(async (_a, method) => (method === "GET" ? layoutNow() : {}) as never);
    mount();
    act(() => { openShare(b, "team"); });
    const review = $('[role="dialog"][aria-labelledby="sl-t"]'), publish = () => click(review?.querySelector("button.primary") ?? null);
    await vi.waitFor(() => expect(review?.textContent).toContain("This replaces “Focus”, the team layout Eng has now."));
    name = "Quiet";
    publish();
    await vi.waitFor(() => expect(review?.textContent).toContain("so nothing was published. It is “Quiet” now."));
    expect(review?.textContent).toContain("This replaces “Quiet”, the team layout Eng has now.");
    expect(portal.mock.calls.some((c) => c[1] === "PUT")).toBe(false);
    publish();
    await vi.waitFor(() => expect(portal.mock.calls.some((c) => c[1] === "PUT")).toBe(true));
    portal.mockImplementation(() => new Promise(() => {}));
  });

  it("names each widget the person built with what was typed in it, and sends one with something typed only when it is ticked", async () => {
    contexts.value = tree("admin");
    const custom = (id: string, title: string, input?: Record<string, unknown>) => ({ id, title, template: "metric", source: { action: "tables.query.v1", ...(input ? { input } : {}) }, map: { value: "$.n" }, refreshSec: 300 });
    const dash = encodeBundle({ name: "Ops", parts: { dashboard: { items: [{ widget: "builtin:clock" }, { widget: "custom:c1" }, { widget: "custom:c2" }], customs: { c1: custom("c1", "Late orders", { customer: "Asha" }), c2: custom("c2", "Open tasks") } as never } } }) as Bundle;
    const portal = vi.mocked(api.portal).mockImplementation(async (_a, method, path) => (method === "GET" ? (String(path).includes("/people") ? { people: [{ userId: "usr_v", name: "Vinny" }] } : { values: {}, sources: {} }) : { conversation: { id: "c1" } }) as never);
    const dialog = () => $('[role="dialog"][aria-labelledby="sl-t"]') as HTMLElement;
    const box = (name: string) => [...dialog().querySelectorAll<HTMLInputElement>('[aria-labelledby="sl-built"] input')].find((i) => i.parentElement?.textContent?.startsWith(name)) as HTMLInputElement;
    mount();

    act(() => { openShare(dash, "team"); });
    expect(dialog().textContent).toContain("Late orderscustomer: Asha");
    expect([box("Late orders").checked, box("Open tasks").checked]).toEqual([false, true]);
    click(dialog().querySelector("button.primary"));
    await vi.waitFor(() => expect(portal.mock.calls.some((c) => c[1] === "PUT")).toBe(true));
    const put = JSON.stringify(portal.mock.calls.find((c) => c[1] === "PUT")?.[3]);
    expect(put).toContain("Open tasks");
    expect(put).not.toContain("Asha");
    await vi.waitFor(() => expect(shareDialog.value).toBeNull());

    act(() => { openShare(dash, "person"); });
    await vi.waitFor(() => expect(dialog().querySelector('input[name="sl-who"]')).not.toBeNull());
    click(dialog().querySelector('input[name="sl-who"]'));
    click(box("Late orders"));
    expect(box("Late orders").checked).toBe(true);
    click(dialog().querySelector("button.primary"));
    await vi.waitFor(() => expect(portal.mock.calls.some((c) => c[1] === "POST" && String(c[2]).endsWith("/messages"))).toBe(true));
    expect(JSON.stringify(portal.mock.calls.find((c) => String(c[2]).endsWith("/messages") && c[1] === "POST")?.[3])).toContain("Asha");
    portal.mockImplementation(() => new Promise(() => {}));
  });

  it.each([
    { reason: "management is no longer available", role: "member", project: "pilot-one", message: "There’s no workspace or project available here to publish this layout to." },
    { reason: "the project changes to another of the same name", role: "admin", project: "pilot-two", message: "The selected destination isn’t available here. Choose a workspace or project above." },
  ])("keeps the team layout review without offering a stale Publish when $reason", ({ role, project, message }) => {
    contexts.value = tree("admin", "pilot-one");
    mount();
    act(() => { openShare(b, "team"); });
    const review = $('[role="dialog"][aria-labelledby="sl-t"]')!;
    const publish = review.querySelector<HTMLButtonElement>("button.primary")!;
    const where = () => [...review.querySelectorAll<HTMLInputElement>('input[name="sl-where"]')];
    const fixed = review.querySelectorAll<HTMLInputElement>('input[name="sl-mode"]')[1];
    const included = review.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(where()[1]?.parentElement?.textContent).toBe("PilotProject");
    expect(where()[1]?.checked).toBe(true);
    expect(publish.disabled).toBe(false);
    act(() => { fixed.focus(); fixed.click(); });
    expect(fixed.checked).toBe(true);

    act(() => { contexts.value = tree(role, project); });
    expect(where().some((option) => option.checked)).toBe(false);
    expect(publish.disabled).toBe(true);
    expect(review.querySelector('[role="status"]')?.textContent).toBe(message);
    expect(document.activeElement).toBe(fixed);
    expect(included.checked).toBe(true);
    expect(fixed.checked).toBe(true);
    if (role === "admin") {
      // A new project with the same title is not selected on the user's behalf.
      expect(where()[1]?.parentElement?.textContent).toBe("PilotProject");
      click(where()[0]);
      expect(where()[0]?.checked).toBe(true);
      expect(publish.disabled).toBe(false);
      expect(review.querySelector('[role="status"]')).toBeNull();
    }
    click([...review.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!);
    expect(shareDialog.value).toBeNull();
  });
});
