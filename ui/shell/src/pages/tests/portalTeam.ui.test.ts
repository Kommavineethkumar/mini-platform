// @vitest-environment happy-dom
// The "name your team and first workspace" form, rendered where a person meets it: the onboarding `managed` step and Settings >
// Workspaces. The portal is a small model behind `api.portal`, so each test says what the server holds and what it refuses.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api } from "../../api/client";
import { contexts, refreshContexts } from "../../state";
import { Workspaces } from "../settings/Workspaces";
import { OnboardingPage } from "../onboarding";
import { clearTeamDrafts } from "../common/TeamWorkspace";
import { PROGRESS_KEY } from "../onboarding/logic";

type Org = { id: string; name: string; role: string; workspaces: { id: string; name: string }[] };
interface Server { orgs: Org[]; active: Record<string, string>; down: boolean; offline?: boolean; gone?: boolean; taken?: "org" | "workspace"; calls: string[]; email: string; name: string }

let root: HTMLDivElement;
let srv: Server;
const portalTree = () => ({
  local: [{ id: "local:ws_1", name: "Personal" }],
  accounts: srv.gone ? [] : [{ id: "acc1", portalUrl: "http://127.0.0.1:7420", status: srv.offline ? "offline" : "online", user: { id: "u", email: srv.email, name: srv.name }, orgs: srv.orgs }],
  active: srv.active,
});
// What the host sends for the portal's 409 `{"error":{"code":"conflict","message":...}}` (crates/mini-host/src/portal.rs adds `portalStatus`).
const conflict = (message: string) => new HostError(409, { code: "conflict", message, detail: { portalStatus: 409 } } as never);
const unreachable = () => new HostError(502, { code: "upstream_error", message: "The portal did not answer." } as never);

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  srv = { orgs: [], active: { workspace: "local:ws_1" }, down: false, calls: [], email: "ada@acme.co.uk", name: "Ada Lovelace" };
  // Only the active workspace's app list is fetched directly; every other background load fails quietly.
  vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).includes("/api/v1/apps")
    ? Promise.resolve(new Response("[]", { status: 200, headers: { "content-type": "application/json" } }))
    : Promise.reject(new TypeError("Failed to fetch")))));
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.spyOn(api, "contexts").mockImplementation(async () => portalTree() as never);
  vi.spyOn(api, "apps").mockResolvedValue([]);
  vi.spyOn(api, "status").mockResolvedValue({ version: "1", role: "x", profile: "p", uptimeMs: 1, portals: [] });
  vi.spyOn(api, "providers").mockResolvedValue([] as never);
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "dpStatus").mockResolvedValue({ state: "ready", recoveryPending: false } as never);
  vi.spyOn(api, "dpRecoveryKey").mockResolvedValue({ pending: false });
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "rules").mockResolvedValue([] as never);
  vi.spyOn(api, "refreshAccount").mockResolvedValue({} as never);
  vi.spyOn(api, "setActive").mockImplementation(async (c) => { srv.active = c as never; return c; });
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, body?: { name: string }) => {
    // Reads (the required-apps check that follows setup) are not part of creating a team, so they are neither recorded nor allowed to change the portal.
    if (method === "GET") return {};
    srv.calls.push(`${method} ${path}`);
    if (srv.down) throw unreachable();
    if (path === "orgs") {
      if (srv.taken === "org") throw conflict("The address 'acme' is taken. Choose another slug.");
      srv.orgs.push({ id: "org1", name: body?.name ?? "", role: "owner", workspaces: [] });
      return { org: { id: "org1" } };
    }
    if (srv.taken === "workspace") throw conflict("A workspace called 'general' already exists.");
    const o = srv.orgs.find((x) => path.startsWith(`orgs/${x.id}/`));
    o?.workspaces.push({ id: "ws1", name: body?.name ?? "" });
    return { workspace: { id: "ws1" } };
  }) as never);
});
afterEach(() => {
  render(null, root); root.remove(); document.body.innerHTML = "";
  clearTeamDrafts();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  try { localStorage.removeItem(PROGRESS_KEY); } catch { /* none */ }
});

const text = () => document.body.textContent ?? "";
const button = (label: string | RegExp) => [...document.querySelectorAll("button")].find((b) => (typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? "")));
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(() => { (el as HTMLElement).click(); }); };
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); };
const field = (label: string) => {
  const l = [...document.querySelectorAll("label")].find((x) => x.textContent?.includes(label));
  const el = l?.querySelector("input") ?? (l?.htmlFor ? document.getElementById(l.htmlFor) : null);
  if (!(el instanceof HTMLInputElement)) throw new Error(`Missing field: ${label}`);
  return el;
};
const type = async (label: string, value: string) => { await act(() => { const i = field(label); i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const enter = async (el: Element) => { await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); };

const noop = () => {};
async function openManaged() {
  localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "org", step: "managed", name: "Personal" }));
  await refreshContexts();
  await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: noop, openApp: noop } as never), root); });
  await settle();
}
async function openSettings() {
  await refreshContexts();
  await act(() => { render(h(Workspaces, { toast: vi.fn(), navigate: noop } as never), root); });
  await settle();
}

describe("onboarding, managed step", () => {
  it("asks for the team and first workspace when the portal has no organisation, with the name pre-filled", async () => {
    await openManaged();
    expect(text()).toContain("Set up your team");
    expect(field("Team name").value).toBe("Acme");
    expect(field("First workspace").value).toBe("General");
    expect(button("Create team and workspace")).toBeTruthy();
  });

  it("shows the connected account once, not once for the page and again for the team form", async () => {
    await openManaged();
    expect(document.body.textContent?.match(/Connected/g)).toHaveLength(1);
  });

  it("shows the connected account for a member who cannot create a workspace, whose card has no line of its own", async () => {
    srv.orgs = [{ id: "org1", name: "Acme", role: "member", workspaces: [] }];
    await openManaged();
    expect(text()).toContain("not in a workspace yet");
    expect(document.body.textContent?.match(/ada@acme\.co\.uk/g)).toHaveLength(1);
  });

  it("does not guess a team name from a public mail address", async () => {
    srv.email = "ada@gmail.com";
    await openManaged();
    expect(field("Team name").value).toBe("Ada Lovelace team");
  });

  it("shows an existing workspace and creates nothing", async () => {
    srv.orgs = [{ id: "org1", name: "Acme", role: "owner", workspaces: [{ id: "ws0", name: "Engineering" }] }];
    await openManaged();
    expect(text()).toContain("Engineering");
    expect(button("Create team and workspace")).toBeFalsy();
    expect(srv.calls).toEqual([]);
  });

  it("creates the team, then the workspace, and switches to it", async () => {
    await openManaged();
    await click(button("Create team and workspace"));
    await settle();
    expect(srv.calls).toEqual(["POST orgs", "POST orgs/org1/workspaces"]);
    expect(srv.orgs[0]).toMatchObject({ name: "Acme", workspaces: [{ name: "General" }] });
    expect(srv.active).toMatchObject({ account: "acc1", org: "org1", workspace: "acc1/ws1" });
    expect(text()).toContain("Acme manages a few things");
  });

  it("keeps the first team confirmed on Continue through finish and a reload", async () => {
    await openManaged();
    await click(button("Create team and workspace"));
    await settle();
    const line = "Workspace in use: Acme · General";
    expect(text()).toContain(line);
    await click(button("Continue"));
    await settle();
    expect(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}")).toMatchObject({
      connectedAccount: "acc1", joinedDestination: { org: "org1", workspace: "acc1/ws1" },
    });
    await click(button("Skip"));
    await click(button("Continue without apps"));
    await click(button("Skip for now"));
    await settle();
    expect(root.querySelector(".onb-sum")?.textContent).toContain(line);
    await act(() => render(null, root));
    await act(() => render(h(OnboardingPage, { toast: vi.fn(), navigate: noop, openApp: noop }), root));
    await settle();
    expect(root.querySelector(".onb-sum")?.textContent).toContain(line);
    expect(api.setActive).toHaveBeenCalledTimes(1);
    expect(srv.calls).toEqual(["POST orgs", "POST orgs/org1/workspaces"]);
  });

  it("does not carry a first team without a workspace receipt", async () => {
    srv.taken = "workspace";
    await openManaged();
    await click(button("Create team and workspace"));
    await settle();
    expect(text()).toContain("That name is already taken");
    await click(button("Continue"));
    await settle();
    expect(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}").joinedDestination).toBeUndefined();
    expect(api.setActive).not.toHaveBeenCalled();
  });

  it("does not accept the old summary after the signed-in person changes before repaint", async () => {
    srv.orgs = [{ id: "org1", name: "Acme", role: "owner", workspaces: [{ id: "ws1", name: "General" }] }];
    srv.active = { account: "acc1", org: "org1", workspace: "acc1/ws1" };
    await openManaged();
    expect(text()).toContain("Workspace in use: Acme · General");
    const next = button("Continue");
    const tree = contexts.peek();
    if (!tree || !next) throw new Error("Missing team summary");
    await act(() => {
      contexts.value = { ...tree, accounts: tree.accounts.map(a => ({ ...a, user: { ...a.user, id: "new" } })) };
      next.click();
    });
    await settle();
    expect(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}").joinedDestination).toBeUndefined();
    expect(api.setActive).not.toHaveBeenCalled();
  });

  it("never assumes a sole active workspace was chosen when resuming at finish without a destination", async () => {
    srv.orgs = [{ id: "org1", name: "Acme", role: "owner", workspaces: [{ id: "ws1", name: "General" }] }];
    srv.active = { account: "acc1", org: "org1", workspace: "acc1/ws1" };
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "portal", step: "done", apps: [], connectedAccount: "acc1" }));
    await refreshContexts();
    await act(() => render(h(OnboardingPage, { toast: vi.fn(), navigate: noop, openApp: noop }), root));
    await settle();
    expect(text()).toContain("You are set");
    expect(text()).not.toMatch(/Workspace in use|Connected to|Acme/);
    expect(api.setActive).not.toHaveBeenCalled();
  });

  it("refuses an empty name in words and creates nothing", async () => {
    await openManaged();
    await type("Team name", "");
    await click(button("Create team and workspace"));
    expect(text()).toContain("Give the team a name.");
    expect(srv.calls).toEqual([]);
  });

  it("submits on Enter when the form is valid", async () => {
    await openManaged();
    await enter(field("First workspace"));
    await settle();
    expect(srv.calls).toEqual(["POST orgs", "POST orgs/org1/workspaces"]);
  });

  it("says the name is taken and keeps what was typed (the portal's 409 conflict)", async () => {
    srv.taken = "org";
    await openManaged();
    await type("Team name", "Acme Labs");
    await click(button("Create team and workspace"));
    await settle();
    expect(text()).toContain("That name is already taken on this portal. Choose another.");
    expect(field("Team name").value).toBe("Acme Labs");
    expect(srv.orgs).toEqual([]);
  });

  it("tells a member with no workspace to ask an owner or admin, with no form", async () => {
    srv.orgs = [{ id: "org1", name: "Acme", role: "member", workspaces: [] }];
    await openManaged();
    expect(text()).toContain("not in a workspace yet");
    expect(text()).toContain("Ask an owner or admin");
    expect(document.querySelector("input[type=text], input:not([type])")).toBeNull();
  });

  it("keeps the typed names when the portal does not answer, and a retry then succeeds", async () => {
    srv.down = true;
    await openManaged();
    await type("Team name", "Acme Labs");
    await type("First workspace", "Core");
    await click(button("Create team and workspace"));
    await settle();
    expect(text()).toContain("The portal did not answer. Check the connection and try again.");
    expect(field("Team name").value).toBe("Acme Labs");
    expect(field("First workspace").value).toBe("Core");
    srv.down = false;
    await click(button("Create team and workspace"));
    await settle();
    expect(srv.orgs).toHaveLength(1);
    expect(srv.orgs[0]).toMatchObject({ name: "Acme Labs", workspaces: [{ name: "Core" }] });
  });

  it("keeps the typed names across the offline card that replaces the form while the portal is unreachable", async () => {
    await openManaged();
    await type("Team name", "Acme Labs");
    await type("First workspace", "Core");
    srv.offline = true;
    await act(async () => { await refreshContexts(); });
    await settle();
    expect(text()).toContain("Your Portal is offline");
    expect(() => field("Team name")).toThrow();
    srv.offline = false;
    await click(button("Check Portal again"));
    await settle();
    expect(field("Team name").value).toBe("Acme Labs");
    expect(field("First workspace").value).toBe("Core");
    await click(button("Create team and workspace"));
    await settle();
    expect(srv.orgs[0]).toMatchObject({ name: "Acme Labs", workspaces: [{ name: "Core" }] });
  });

  it("resumes when the organisation exists but has no workspace: only the workspace is created", async () => {
    srv.orgs = [{ id: "org1", name: "Acme", role: "owner", workspaces: [] }];
    await openManaged();
    expect(() => field("Team name")).toThrow();
    await click(button("Create workspace"));
    await settle();
    expect(srv.calls).toEqual(["POST orgs/org1/workspaces"]);
    expect(srv.orgs).toHaveLength(1);
  });

  it("does not carry an unsubmitted first workspace name into a team that appeared externally", async () => {
    await openManaged();
    await type("Team name", "Acme");
    await type("First workspace", "Internal-only draft");
    srv.orgs = [{ id: "other-org", name: "Acme", role: "owner", workspaces: [] }];
    await act(async () => { await refreshContexts(); });
    await settle();
    expect(() => field("Team name")).toThrow();
    expect(field("First workspace").value, "Do not borrow an unsubmitted workspace name for another team").toBe("General");
    expect(srv.calls).toEqual([]);

    await type("First workspace", "Other team's draft");
    srv.orgs = [];
    await act(async () => { await refreshContexts(); });
    await settle();
    expect(field("First workspace").value).toBe("Internal-only draft");

    srv.orgs = [{ id: "other-org", name: "Acme", role: "owner", workspaces: [] }];
    await act(async () => { await refreshContexts(); });
    await settle();
    expect(field("First workspace").value).toBe("Other team's draft");
    expect(srv.calls).toEqual([]);
  });

  it("keeps the typed workspace name when a half-made team turns the form into the workspace-only form", async () => {
    srv.taken = "workspace";
    await openManaged();
    await type("First workspace", "Core");
    await click(button("Create team and workspace"));
    await settle();
    expect(srv.orgs).toHaveLength(1);
    expect(() => field("Team name")).toThrow();
    expect(field("First workspace").value).toBe("Core");
  });

  it("forgets the typed names when the account is signed out", async () => {
    await openManaged();
    await type("Team name", "Acme Labs");
    srv.gone = true;
    await act(async () => { await refreshContexts(); });
    await settle();
    srv.gone = false;
    await act(async () => { await refreshContexts(); });
    await settle();
    expect(field("Team name").value).toBe("Acme");
  });

  it("resumes after a failure between the two writes without making a second organisation", async () => {
    srv.taken = "workspace";
    await openManaged();
    await click(button("Create team and workspace"));
    await settle();
    expect(srv.orgs).toHaveLength(1);
    expect(text()).toContain("That name is already taken on this portal. Choose another.");
    srv.taken = undefined;
    await settle();
    await type("First workspace", "Core");
    await click(button("Create workspace"));
    await settle();
    expect(srv.orgs).toHaveLength(1);
    expect(srv.orgs[0]?.workspaces.map((w) => w.name)).toEqual(["Core"]);
  });
});

describe("Settings > Workspaces", () => {
  it("offers the form for a portal with no organisation, pre-filled", async () => {
    await openSettings();
    expect(field("Team name").value).toBe("Acme");
    expect(button("Create team and workspace")).toBeTruthy();
  });

  it("shows no form when every organisation has a workspace", async () => {
    srv.orgs = [{ id: "org1", name: "Acme", role: "owner", workspaces: [{ id: "ws0", name: "Engineering" }] }];
    await openSettings(); // team workspaces are listed in the sidebar, not here: this page only has to stay out of the way
    expect(text()).not.toContain("Team on");
    expect(button(/Create (team and )?workspace/)).toBeFalsy();
    expect(srv.calls).toEqual([]);
  });

  it("creates the team workspace and says so", async () => {
    const toast = vi.fn();
    await refreshContexts();
    await act(() => { render(h(Workspaces, { toast, navigate: noop } as never), root); });
    await settle();
    await click(button("Create team and workspace"));
    await settle();
    expect(srv.orgs[0]?.workspaces).toHaveLength(1);
    expect(toast).toHaveBeenCalledWith("Team workspace created");
  });

  it("says what to do for a member with no workspace", async () => {
    srv.orgs = [{ id: "org1", name: "Acme", role: "member", workspaces: [] }];
    await openSettings();
    expect(text()).toContain("Ask an owner or admin");
    expect(button("Create workspace")).toBeFalsy();
  });

  it("keeps the typed name when the portal is unreachable", async () => {
    srv.down = true;
    await openSettings();
    await type("Team name", "Acme Labs");
    await click(button("Create team and workspace"));
    await settle();
    expect(text()).toContain("The portal did not answer.");
    expect(field("Team name").value).toBe("Acme Labs");
  });
});
