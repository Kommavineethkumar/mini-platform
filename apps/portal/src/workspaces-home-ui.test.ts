// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkspacesHome, roleLabel, splitWorkspaces, workspaceSub } from "./sections/WorkspacesHome";
import { Workspaces, TEAM_DESCRIPTION_MAX } from "./sections/Workspaces";
import { SessionProvider, useBoot, type Session } from "./session";
import { ConfirmHost, ToastHost } from "./kitx";
import { setAccount, clearPortalGetCache } from "./portal";

const state = vi.hoisted(() => ({ role: "member", workspaces: [] as unknown[], failCounts: false, accessStatus: 200, accessHold: null as Promise<void> | null, requests: [] as string[], asked: false, terminal: undefined as { id: string; workspaceId: string; status: string } | undefined, askFails: false, lostAskReply: false, offer: false, patchTeam: vi.fn(), createWorkspace: vi.fn(),
  withdrawStatus: 200, withdrawMessage: "", exactWithdrawal: "pending", readHold: null as Promise<void> | null, meWorkspaces: [] as unknown[], directoryRead: undefined as (() => Promise<unknown>) | undefined, projectRead: undefined as ((path: string) => Promise<unknown>) | undefined }));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  return {
    ...real,
    hostStatus: async () => ({ portals: [] }),
    mini: {
      on: () => () => {},
      visible: true,
      onActive: (cb: (active: boolean) => void) => { cb(true); return () => {}; },
      activeInterval: () => () => {},
      ui: { island: () => {} },
      portal: {
        async request(_: string, method: string, path: string, body?: unknown) {
          state.requests.push(`${method} ${path}`);
          if (path === "/me") return { user: { id: "me", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role: state.role, workspaces: state.meWorkspaces }] };
          const u = new URL(path, "https://test.invalid").pathname;
          if (method === "POST" && u === "/orgs/acme/workspaces") return state.createWorkspace(body);
          if (u === "/orgs/acme/workspaces") return state.directoryRead ? state.directoryRead() : { workspaces: state.workspaces };
          if (u === "/orgs/acme/workspace-access") {
            await state.readHold;
            if (state.accessStatus !== 200) throw { status: state.accessStatus, message: "fixture access read failed" };
            return { available: !state.offer ? [] : [{ workspaceId: "platform", name: "Platform", slug: "platform", approvers: ["Priya Nair"], request: state.asked ? { id: "war_1", status: "pending" } : null }],
              mine: state.terminal?.status === "denied" ? [state.terminal] : [], recentWithdrawals: state.terminal?.status === "withdrawn" ? [state.terminal] : [] };
          }
          if (method === "POST" && u === "/workspaces/platform/access-requests") {
            await state.accessHold;
            if (state.askFails) throw { status: 422, message: "down" };
            state.asked = true;
            if (state.lostAskReply) throw { status: 503, message: "Synthetic lost request reply" };
            return { request: { id: "war_1", status: "pending" }, approvers: ["Priya Nair"] };
          }
          if (method === "GET" && u === "/workspaces/platform/access-requests/war_1") {
            return { request: { id: "war_1", workspaceId: "platform", status: state.exactWithdrawal } };
          }
          if (method === "POST" && u === "/workspaces/platform/access-requests/war_1/withdraw") {
            if (state.withdrawStatus !== 200) throw { status: state.withdrawStatus, message: state.withdrawMessage };
            state.asked = false;
            return { withdrawn: true, id: "war_1" };
          }
          if (method === "PATCH" && u === "/workspaces/product") { state.patchTeam(body); return {}; }
          if (u.endsWith("/members")) {
            if (state.failCounts) throw { status: 503, message: "down" };
            return { members: Array.from({ length: u.includes("product") ? 22 : 1 }, (_, i) => ({ userId: `u${i}`, name: `U${i}`, role: "member" })) };
          }
          if (u.endsWith("/projects")) {
            if (state.projectRead) return state.projectRead(u);
            if (state.failCounts) throw { status: 503, message: "down" };
            return { projects: [{ id: "p1", slug: "p1", name: "P1" }] };
          }
          return {};
        },
      },
    },
  };
});

const root = document.createElement("div");
const findText = (t: string) => vi.waitFor(() => expect(root.textContent).toContain(t));
const click = (label: string) => act(() => { [...root.querySelectorAll<HTMLElement>("button,a")].find((b) => b.textContent === label)?.click(); });
/** The Portal's answer when a teammate has changed this field since it was read. */
const refused = (field: string, current: string) => ({ status: 409, code: "conflict", message: "Changed", detail: { reason: "field_conflict", field, current, conflicts: { [field]: current } } });
function Harness({ edit, workspace }: { edit?: boolean; workspace?: string }) {
  const { boot } = useBoot("acct", "acme", { section: "workspaces", params: workspace ? { workspace } : {} }, () => {});
  if (boot.state !== "ready") return null;
  const s = boot.session;
  return h(SessionProvider, { session: s }, h("span", {}, `at:${s.nav.section}:${s.nav.params.workspace ?? ""}${s.nav.params.openWorkspace ? `:${s.nav.params.openWorkspace}` : ""}`), edit ? h(Workspaces, { manage: true }) : h(WorkspacesHome, {}), h(ConfirmHost, {}), h(ToastHost, {}));
}
const ws = (id: string, name: string, role?: string, more: Record<string, unknown> = {}) => ({ id, slug: id, name, ...(role ? { role } : {}), ...more });
beforeEach(() => { clearPortalGetCache(); state.role = "member"; state.failCounts = false; state.accessStatus = 200; state.accessHold = null; state.asked = false; state.terminal = undefined; state.askFails = false; state.lostAskReply = false; state.offer = false; state.requests.length = 0;
  state.withdrawStatus = 200; state.withdrawMessage = ""; state.exactWithdrawal = "pending"; state.readHold = null; state.meWorkspaces = []; state.directoryRead = undefined; state.projectRead = undefined; state.createWorkspace.mockReset(); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); clearPortalGetCache(); root.remove(); });
const mount = () => act(() => render(h(Harness, { edit: false }), root));

it("splits the member's workspaces into Mine and Available with people and project counts", async () => {
  state.workspaces = [ws("product", "Product", "member"), ws("platform", "Platform")];
  mount();
  await findText("Product");
  await findText("22 people · 1 project");
  expect(root.textContent).toContain("Mine");
  expect(root.textContent).toContain("Available");
  expect(root.textContent).toContain("Member");
  expect(root.textContent).toContain("Needs access");
  expect(root.textContent).toContain("Ask a workspace admin to add you");
  expect(root.textContent).not.toContain("Request access");
  expect(root.textContent).not.toContain("New workspace");
  // only the workspace the member is in can be opened
  expect([...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim()).filter((t) => t?.startsWith("Open"))).toEqual(["Open Product"]);
});

it("opens a workspace from its row and offers a way back", async () => {
  state.workspaces = [ws("product", "Product", "member")];
  mount();
  await findText("Product");
  click("Open");
  await findText("at:workspaces:product");
  await findText("All your workspaces");
  click("All your workspaces");
  await findText("at:workspaces:");
});

it("leads from a workspace the person is in to its work on the Projects page, and from no other", async () => {
  state.workspaces = [ws("product", "Product", "viewer"), ws("platform", "Platform")];
  mount();
  await findText("Platform");
  const ways = [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "See work");
  expect(ways.map((b) => b.getAttribute("aria-label"))).toEqual(["See work in Product"]);
  await act(() => ways[0]?.click());
  await findText("at:projects::product");
  expect(state.requests.every((r) => r.startsWith("GET "))).toBe(true);
});

it.each([false, true])("distinguishes duplicate Mine workspace names with known slugs (reversed: %s)", async reversed => {
  const alpha = ws("internal-a", "General", "member", { slug: "engineering" });
  const beta = ws("internal-b", "General", "member", { slug: "design-team" });
  state.workspaces = [
    ...(reversed ? [beta, alpha] : [alpha, beta]),
    ws("internal-c", "Unique", "member", { slug: "other-name" }),
    ws("internal-d", "Collision", "member", { slug: "same-slug" }),
    ws("internal-e", "Collision", "member", { slug: "same-slug" }),
    ws("internal-f", "Missing", "member", { slug: "" }),
    ws("internal-g", "Missing", "member", { slug: "named" }),
    ws("internal-h", "Raw", "member"),
    ws("internal-i", "Raw", "member", { slug: "real-name" }),
  ];
  mount();
  await findText("General");
  const mine = root.querySelector('ul[aria-label="Workspaces you are in"]');
  if (!mine) throw new Error("Missing Mine list");
  const names = [...mine.querySelectorAll<HTMLButtonElement>("button[aria-label]")].map(b => b.getAttribute("aria-label"));
  expect(names.filter(name => name?.startsWith("Open General"))).toEqual(reversed
    ? ["Open General (design-team)", "Open General (engineering)"]
    : ["Open General (engineering)", "Open General (design-team)"]);
  expect(mine.textContent).toContain("General (engineering)");
  expect(mine.textContent).toContain("General (design-team)");
  expect(mine.textContent).not.toContain("internal-");
  expect(names).toEqual(expect.arrayContaining(["Open Unique", "Open Collision", "Open Missing", "Open Raw"]));
  expect(names.some(name => name?.includes("same-slug") || name?.includes("other-name") || name?.includes("real-name") || name?.includes("(named)") || name?.includes("internal-"))).toBe(false);
  expect(state.requests.filter(r => r === "GET /orgs/acme/workspaces")).toHaveLength(1);
  const openDesign = mine.querySelector<HTMLButtonElement>('button[aria-label="Open General (design-team)"]');
  if (!openDesign) throw new Error("Missing exact design workspace opener");
  await act(() => openDesign.click());
  await findText("at:workspaces:internal-b");
  expect(state.requests.every(r => r.startsWith("GET "))).toBe(true);
});

it.each(["member", "guest"] as const)("keeps an unavailable explicit workspace link from selecting a sibling for a %s", async role => {
  state.role = role;
  state.workspaces = [ws("product", "Product", role === "member" ? "member" : "viewer"), ws("platform", "Platform", "viewer")];
  state.meWorkspaces = state.workspaces;
  let release!: () => void;
  let fail!: (reason: unknown) => void;
  const held = new Promise<void>((resolve, reject) => { release = resolve; fail = reject; });
  const directory = vi.fn(async () => { await held; return { workspaces: state.workspaces }; });
  state.directoryRead = directory;
  const childReads = () => state.requests.filter(r => /GET \/workspaces\/(product|platform)\/(members|projects)/.test(r));
  const current = () => root.querySelector('ul[aria-label="Workspaces"] button[aria-current="true"]');
  const message = "This workspace isn’t in your current list.";
  try {
    await act(() => render(h(Harness, { workspace: "retired" }), root));
    await vi.waitFor(() => expect(directory).toHaveBeenCalledTimes(1));
    expect(root.textContent).not.toContain(message);
    expect(childReads()).toEqual([]);
    if (role === "guest") {
      await act(async () => { fail({ status: 503, message: "Fixture directory unavailable" }); await held.catch(() => {}); });
      await findText("Fixture directory unavailable");
      expect(root.textContent).not.toContain(message);
      expect(childReads()).toEqual([]);
      let finishRetry!: () => void;
      const retry = new Promise<void>(resolve => { finishRetry = resolve; });
      directory.mockImplementation(async () => { await retry; return { workspaces: state.workspaces }; });
      await click("Try again");
      await vi.waitFor(() => expect(directory).toHaveBeenCalledTimes(2));
      expect(root.textContent).not.toContain(message);
      expect(childReads()).toEqual([]);
      await act(async () => { finishRetry(); await retry; });
    } else await act(async () => { release(); await held; });
    await findText("Platform");
    expect(current()).toBeNull();
    expect(root.textContent).toContain(message);
    expect(root.textContent).toContain("at:workspaces:retired");
    expect(root.textContent).not.toContain("You are a workspace admin");
    expect(childReads()).toEqual([]);
    expect(directory).toHaveBeenCalledTimes(role === "guest" ? 2 : 1);

    const platform = [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Workspaces"] button')].find(b => b.textContent?.includes("Platform"));
    if (!platform) throw new Error("Missing deliberate workspace choice");
    await act(() => platform.click());
    expect(current()).toBe(platform);
    expect(root.textContent).not.toContain(message);
    await vi.waitFor(() => expect(childReads()).toContain("GET /workspaces/platform/projects"));
    expect(childReads().some(r => r.includes("/product/"))).toBe(false);
    expect(state.requests.every(r => r.startsWith("GET "))).toBe(true);
    await click("All your workspaces");
    await findText("at:workspaces:");
    expect(root.textContent).not.toContain("at:workspaces:retired");
  } finally { release(); state.directoryRead = undefined; }
});

it("still lists a workspace when its counts cannot be read, and omits Available when empty", async () => {
  state.failCounts = true;
  state.workspaces = [ws("product", "Product", "viewer")];
  mount();
  await findText("Product");
  await findText("Viewer");
  expect(root.textContent).not.toContain("people");
  expect(root.textContent).not.toContain("Available");
});

it("says so when the member is in no workspace", async () => {
  state.workspaces = [];
  mount();
  await findText("No workspaces yet");
});

it.each([false, true])("leaves workspace membership unconfirmed while its directory refresh is pending or fails (%s)", async hasAvailable => {
  const cached = hasAvailable ? [ws("available", "Available workshop")] : [];
  const empty = hasAvailable ? "You are not a member of any workspace yet." : "No workspaces yet";
  const firstTeam = ws("product", "Your first team", "member");
  let fail!: (error: unknown) => void;
  const pending = new Promise<never>((_resolve, reject) => { fail = reject; });
  const directory = vi.fn().mockResolvedValueOnce({ workspaces: cached }).mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ workspaces: [firstTeam, ...cached] });
  state.directoryRead = directory;
  mount();
  await findText(empty);
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
  await vi.waitFor(() => expect(directory).toHaveBeenCalledTimes(2));
  try {
    expect(root.textContent, "Do not infer no membership from the earlier directory").not.toContain(empty);
    expect(root.textContent).toContain("Checking which workspaces you belong to");
    if (hasAvailable) expect(root.textContent).toContain("Available workshop");
  } finally {
    await act(async () => { fail({ status: 503, message: "Synthetic directory unavailable" }); await pending.catch(() => {}); });
  }
  await findText("Could not confirm which workspaces you belong to");
  expect(root.textContent).not.toContain(empty);
  if (hasAvailable) expect(root.textContent).toContain("Available workshop");
  click("Try again");
  await findText("Your first team");
  expect(root.textContent).not.toContain("Could not confirm which workspaces you belong to");
  expect(directory).toHaveBeenCalledTimes(3);
  expect(state.requests.every(request => request.startsWith("GET "))).toBe(true);
});

it("keeps the working view for organisation admins", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  mount();
  await findText("Product");
  expect(root.textContent).not.toContain("Mine");
  expect(root.textContent).toContain("New workspace");
});

it("helpers: role labels, sub line, split", () => {
  expect(roleLabel("admin")).toBe("Admin");
  expect(roleLabel("odd")).toBe("odd");
  expect(workspaceSub({ ws: ws("a", "A", "member"), people: 1, projects: 0 })).toBe("1 person · 0 projects");
  expect(workspaceSub({ ws: ws("a", "A", "member") })).toBe("");
  const { mine, available } = splitWorkspaces([{ ws: ws("a", "A", "member") }, { ws: ws("b", "B") }]);
  expect([mine.length, available.length]).toEqual([1, 1]);
});

it("offers Request access on a workspace the member is not in, names who it goes to, and shows it as pending afterwards", async () => {
  state.workspaces = [ws("product", "Product", "member")];
  state.offer = true;
  mount();
  await findText("Available");
  await findText("Request goes to Priya Nair");
  expect(root.textContent).toContain("Needs access");
  click("Request access");
  await findText("Request sent to Priya Nair");
  await findText("Pending with Priya Nair");
  expect(root.textContent).not.toContain("Needs access");
  expect([...root.querySelectorAll("button,a")].some((b) => b.textContent === "Request access")).toBe(false);
  expect(state.requests).toContain("POST /workspaces/platform/access-requests");
});

it("still shows the request as pending after a reload, from the server's pending request", async () => {
  state.workspaces = [ws("product", "Product", "member")];
  state.asked = true; state.offer = true;
  mount();
  await findText("Pending with Priya Nair");
  expect(root.textContent).not.toContain("Request access");
});

it("keeps the button and says why when the request fails", async () => {
  state.workspaces = [ws("product", "Product", "member")];
  state.askFails = true; state.offer = true;
  mount();
  await findText("Request goes to Priya Nair");
  click("Request access");
  await findText("down");
  expect(root.textContent).toContain("Needs access");
  expect(root.textContent).not.toContain("Pending");
});

it.each([false, true])("offers a read-only access-list retry after an outage (member: %s)", async (member) => {
  state.workspaces = member ? [ws("product", "Product", "member")] : [];
  state.accessStatus = 503;
  state.offer = true;
  mount();
  await findText("Could not check which workspaces you can request access to.");
  if (member) await findText("Product");
  expect(root.textContent).not.toContain("No workspaces yet");
  expect(root.textContent).not.toContain("Request access");
  const from = state.requests.length;
  state.accessStatus = 200;
  click("Retry workspace access");
  await findText("Request goes to Priya Nair");
  expect(state.requests.slice(from)).toEqual(["GET /orgs/acme/workspace-access"]);
});

it("keeps the existing empty view for an older Portal without access requests", async () => {
  state.workspaces = [];
  state.accessStatus = 404;
  mount();
  await findText("No workspaces yet");
  expect(root.textContent).not.toContain("Retry workspace access");
});

it("sends one access request while pending and allows a separate retry after refusal", async () => {
  state.workspaces = [];
  state.offer = true;
  state.askFails = true;
  let release!: () => void;
  state.accessHold = new Promise<void>(resolve => { release = resolve; });
  mount();
  await findText("Request goes to Priya Nair");
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="Request access to Platform"]')!;
  act(() => { button.click(); button.click(); });
  const writes = () => state.requests.filter(s => s === "POST /workspaces/platform/access-requests");
  expect(writes()).toHaveLength(1);
  await vi.waitFor(() => expect(button.disabled).toBe(true));
  release();
  await findText("down");
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  expect(writes()).toHaveLength(1);
  state.askFails = false;
  click("Request access");
  await findText("Pending with Priya Nair");
  expect(writes()).toHaveLength(2);
});

it.each(["denied", "withdrawn"])("retires only the exact locally pending request when the overview confirms it was %s", async status => {
  state.workspaces = [];
  state.offer = true;
  mount();
  await findText("Request goes to Priya Nair");
  await click("Request access");
  await findText("Pending with Priya Nair");
  const ask = () => root.querySelector<HTMLButtonElement>('button[aria-label="Request access to Platform"]');
  const withdraw = () => root.querySelector('button[aria-label="Withdraw your request to join Platform"]');
  const reread = async () => {
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
    await vi.waitFor(() => expect(root.textContent).not.toContain("Checking workspace access"));
  };
  state.asked = false;
  for (const terminal of [undefined, { id: "war_other", workspaceId: "platform", status },
    { id: "war_1", workspaceId: "other", status }]) {
    state.terminal = terminal;
    await reread();
    expect(withdraw()).not.toBeNull();
    expect(ask()).toBeNull();
  }
  state.terminal = { id: "war_1", workspaceId: "platform", status };
  await reread();
  await vi.waitFor(() => expect(ask()?.disabled).toBe(false));
  expect(withdraw()).toBeNull();
  expect(state.requests.filter(row => row.startsWith("POST "))).toEqual(["POST /workspaces/platform/access-requests"]);
  state.terminal = undefined;
  await click("Request access");
  await vi.waitFor(() => expect(state.requests.filter(row => row === "POST /workspaces/platform/access-requests")).toHaveLength(2));
});

it.each(["success", "refusal"])("keeps a late workspace access %s off the workspace detail", async (outcome) => {
  state.workspaces = [ws("product", "Product", "member")];
  state.offer = true;
  state.askFails = outcome === "refusal";
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  state.accessHold = waiting;
  mount();
  await findText("Request goes to Priya Nair");
  act(() => { for (const b of root.querySelectorAll("button")) if (b.textContent === "Dismiss") b.click(); });
  expect(root.textContent).not.toContain("Request sent to Priya Nair");
  expect(root.textContent).not.toContain("down");
  click("Request access");
  const writes = () => state.requests.filter(s => s === "POST /workspaces/platform/access-requests");
  expect(writes()).toHaveLength(1);
  click("Open");
  await findText("at:workspaces:product");
  const reads = () => state.requests.filter(s => s === "GET /orgs/acme/workspace-access");
  const previousReads = reads().length;
  await act(async () => { release(); await waiting; await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(root.textContent).not.toContain("Request sent to Priya Nair");
  expect(root.textContent).not.toContain("down");
  expect(reads()).toHaveLength(previousReads);
  expect(writes()).toHaveLength(1);
  click("All your workspaces");
  await findText(outcome === "success" ? "Pending with Priya Nair" : "Needs access");
  expect(writes()).toHaveLength(1);
});

it.each(["latest", "too long", "cancel"] as const)("honors the %s workspace team editor action before repaint", async action => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  state.patchTeam.mockClear();
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Edit team");
  await click("Edit team");
  const editor = root.querySelector('[role="dialog"]');
  if (!editor) throw new Error("Missing team editor");
  const text = editor.querySelector("textarea");
  if (!text) throw new Error("Missing team description");
  await vi.waitFor(() => expect(editor.querySelector("select")).not.toBeNull());
  const option = editor.querySelector("select");
  const button = (label: string) => {
    const found = [...editor.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  const type = (value: string) => {
    text.value = value;
    text.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => type("Earlier team description"));
  await act(async () => {
    type(action === "too long" ? "x".repeat(TEAM_DESCRIPTION_MAX + 1) : "Current team description");
    if (option) { option.value = "u1"; option.dispatchEvent(new Event("change", { bubbles: true })); }
    if (action === "cancel") button("Cancel").click();
    const save = button("Save team");
    save.click(); save.click();
  });
  if (action === "latest") expect(state.patchTeam).toHaveBeenCalledExactlyOnceWith({
    description: "Current team description", leadUserId: "u1", base: { description: "", leadUserId: null },
  });
  else expect(state.patchTeam).not.toHaveBeenCalled();
});

it("renames a workspace without sending the short name it was opened with", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  state.patchTeam.mockClear();
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Edit team");
  await act(() => { [...root.querySelectorAll<HTMLElement>("button")].find(b => b.getAttribute("aria-label") === "More for Product")?.click(); });
  await act(() => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(b => b.textContent === "Rename")?.click(); });
  const editor = root.querySelector('[role="dialog"]') ?? document.querySelector('[role="dialog"]');
  const field = editor?.querySelector("input"), save = [...(editor?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Save");
  if (!field || !save) throw new Error("Missing rename controls");
  await act(() => { field.value = "Product team"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { save.click(); });
  expect(state.patchTeam).toHaveBeenCalledExactlyOnceWith({ name: "Product team", base: { name: "Product" } });
});

it("saves a team description only after composition finishes", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  state.patchTeam.mockClear();
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Edit team");
  await click("Edit team");
  const editor = root.querySelector('[role="dialog"]');
  const text = editor?.querySelector("textarea");
  const save = [...(editor?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Save team");
  if (!text || !save) throw new Error("Missing team editor controls");
  await act(() => {
    text.value = "Earlier description";
    text.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    text.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    text.value = "shin";
    text.dispatchEvent(new Event("input", { bubbles: true }));
    save.click();
  });
  expect(state.patchTeam).not.toHaveBeenCalled();
  await act(async () => {
    text.value = "新しいチーム";
    text.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    save.click(); save.click();
  });
  expect(state.patchTeam).toHaveBeenCalledExactlyOnceWith({ description: "新しいチーム", base: { description: "" } });
});

it("keeps a typed team description when a teammate saved one first, shows theirs, and saves on the second press", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  state.patchTeam.mockReset().mockImplementationOnce(() => { throw refused("description", "Their words"); });
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Edit team");
  await click("Edit team");
  const text = root.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
  if (!text) throw new Error("Missing team description");
  await act(() => { text.value = "My words"; text.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { click("Save team"); });
  await findText("What this team does: Their words");
  expect(text.value).toBe("My words");
  await act(async () => { click("Save team"); });
  expect(state.patchTeam.mock.calls).toEqual([[{ description: "My words", base: { description: "" } }], [{ description: "My words", base: { description: "Their words" } }]]);
  state.patchTeam.mockReset();
});

it("tells a rename that a teammate renamed the workspace first, and saves on the second press", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  state.patchTeam.mockReset().mockImplementationOnce(() => { throw refused("name", "Products"); });
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Edit team");
  await act(() => root.querySelector<HTMLElement>('[aria-label="More for Product"]')?.click());
  const rename = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Rename");
  await vi.waitFor(() => expect(rename()).toBeTruthy());
  await act(() => rename()?.click());
  const name = root.querySelector<HTMLInputElement>('[role="dialog"] input');
  if (!name) throw new Error("Missing workspace name");
  await act(() => { name.value = "Product team"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { click("Save"); });
  await findText("A teammate renamed it to “Products” first.");
  expect(name.value).toBe("Product team");
  await act(async () => { click("Save"); });
  expect(state.patchTeam.mock.calls.map(([body]) => [body.name, body.base])).toEqual([["Product team", { name: "Product" }], ["Product team", { name: "Products" }]]);
  state.patchTeam.mockReset();
});

const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const withdrawWrites = () => state.requests.filter((r) => r === "POST /workspaces/platform/access-requests/war_1/withdraw");

it("withdraws a pending request after the member confirms, and lets them ask again", async () => {
  state.workspaces = [ws("product", "Product", "member")];
  state.offer = true; state.asked = true;
  mount();
  await findText("Pending with Priya Nair");
  expect(buttons().find((b) => b.getAttribute("aria-label") === "Withdraw your request to join Platform")).toBeTruthy();
  click("Withdraw");
  await findText("Withdraw your request to join Platform?");
  expect(withdrawWrites()).toHaveLength(0);
  click("Withdraw request");
  await findText("Request withdrawn");
  await findText("Needs access");
  expect(withdrawWrites()).toHaveLength(1);
  expect(root.textContent).toContain("Request goes to Priya Nair");
  expect(buttons().some((b) => b.textContent === "Request access")).toBe(true);
});

it("leaves the request pending when the member cancels the withdrawal", async () => {
  state.workspaces = [ws("product", "Product", "member")];
  state.offer = true; state.asked = true;
  mount();
  await findText("Pending with Priya Nair");
  click("Withdraw");
  await findText("Withdraw your request to join Platform?");
  click("Cancel");
  await vi.waitFor(() => expect(root.textContent).not.toContain("Withdraw your request to join Platform?"));
  expect(withdrawWrites()).toHaveLength(0);
  expect(root.textContent).toContain("Pending with Priya Nair");
});

it("withdraws a request it just sent, using the id the Portal returned", async () => {
  state.workspaces = [];
  state.offer = true;
  mount();
  await findText("Request goes to Priya Nair");
  click("Request access");
  await findText("Pending with Priya Nair");
  click("Withdraw");
  await findText("Withdraw your request to join Platform?");
  click("Withdraw request");
  await findText("Request withdrawn");
  expect(withdrawWrites()).toHaveLength(1);
  await findText("Needs access");
});

it("says why a withdrawal failed and rereads both lists when the request was already decided", async () => {
  state.workspaces = [ws("product", "Product", "member")];
  state.offer = true; state.asked = true;
  state.withdrawStatus = 409; state.withdrawMessage = "This request was already approved.";
  mount();
  await findText("Pending with Priya Nair");
  const reads = (path: string) => state.requests.filter((r) => r === `GET ${path}`).length;
  const [accessBefore, listBefore] = [reads("/orgs/acme/workspace-access"), reads("/orgs/acme/workspaces")];
  click("Withdraw");
  await findText("Withdraw your request to join Platform?");
  click("Withdraw request");
  await findText("This request was already approved.");
  await vi.waitFor(() => expect([reads("/orgs/acme/workspace-access"), reads("/orgs/acme/workspaces")]).toEqual([accessBefore + 1, listBefore + 1]));
  // The fixture Portal still holds the request, so the reread keeps it pending; Withdraw was sent once.
  expect(withdrawWrites()).toHaveLength(1);
  expect(root.textContent).toContain("Pending with Priya Nair");
});

it("shows what each workspace is for, how many people are in it and who leads it", async () => {
  state.workspaces = [ws("product", "Product", "member", { description: "Builds the desktop app", leadUserId: "me" })];
  mount();
  await findText("Builds the desktop app · 22 people · 1 project · Lead Me");
});

it("puts Request access on a listed workspace the member is not in, without listing it twice", async () => {
  state.workspaces = [ws("product", "Product", "member"), ws("platform", "Platform", undefined, { description: "Runs the build farm" })];
  state.offer = true;
  mount();
  await findText("Runs the build farm · 1 person · 1 project · Request goes to Priya Nair");
  expect(buttons().filter((b) => b.getAttribute("aria-label") === "Request access to Platform")).toHaveLength(1);
  expect(root.querySelector('[aria-label="Workspaces you can ask to join"]')).toBeNull();
  expect(root.textContent).not.toContain("Ask a workspace admin to add you");
  click("Request access");
  await findText("Pending with Priya Nair");
  expect(root.textContent).toContain("Runs the build farm");
});

it("names its lists and buttons for screen readers and keeps every control a real button", async () => {
  state.workspaces = [ws("product", "Product", "member")];
  state.offer = true;
  mount();
  await findText("Request goes to Priya Nair");
  expect(root.querySelector('ul[aria-label="Workspaces you are in"]')).not.toBeNull();
  expect(root.querySelector('ul[aria-label="Workspaces you can ask to join"]')).not.toBeNull();
  const labels = buttons().map((b) => b.getAttribute("aria-label")).filter(Boolean);
  expect(labels).toEqual(expect.arrayContaining(["Open Product", "Request access to Platform"]));
  for (const b of buttons()) expect(b.getAttribute("type")).toBe("button");
});

it.each([200, 503, 404])("does not guess how to join a listed workspace before access options return (%s)", async status => {
  state.workspaces = [ws("product", "Product", "member"), ws("platform", "Platform", undefined, { description: "Builds Mini" })];
  state.offer = true;
  state.accessStatus = status;
  let finish!: () => void;
  state.readHold = new Promise<void>(resolve => { finish = resolve; });
  try {
    mount();
    await findText("Builds Mini");
    const row = () => {
      const node = root.querySelector('ul[aria-label="Workspaces you can see but are not in"] li');
      if (!node) throw new Error("Missing listed workspace");
      return node;
    };
    expect(row().textContent).toContain("Checking how to join this workspace…");
    expect(row().textContent).not.toContain("Ask a workspace admin");
    expect(row().querySelector('button')).toBeNull();
    await act(async () => { finish(); await state.readHold; });
    if (status === 503) {
      await findText("Could not confirm how to join this workspace.");
      expect(row().textContent).not.toContain("Ask a workspace admin");
      expect(row().querySelector('button')).toBeNull();
      state.accessStatus = 200;
      click("Retry workspace access");
    }
    if (status === 404) {
      await findText("Ask a workspace admin to add you");
      expect(row().querySelector('button')).toBeNull();
    } else {
      await findText("Request goes to Priya Nair");
      expect(row().querySelector('[aria-label="Request access to Platform"]')).not.toBeNull();
    }
    expect(state.requests.filter(call => call === "GET /orgs/acme/workspace-access")).toHaveLength(status === 503 ? 2 : 1);
    expect(state.requests.every(call => call.startsWith("GET "))).toBe(true);
  } finally { finish(); }
});

it("says it is still checking access while the access list loads", async () => {
  state.workspaces = [ws("product", "Product", "member")];
  state.offer = true;
  let release!: () => void;
  state.readHold = new Promise<void>((resolve) => { release = resolve; });
  mount();
  await findText("Checking workspace access…");
  expect(root.querySelector('[role="status"]')?.textContent).toBe("Checking workspace access…");
  expect(root.textContent).not.toContain("Request access");
  await act(async () => { release(); await state.readHold; });
  await findText("Request goes to Priya Nair");
  expect(root.textContent).not.toContain("Checking workspace access…");
});

it("never shows admin controls to a member who opens a workspace", async () => {
  state.meWorkspaces = [{ id: "product", name: "Product", role: "member" }];
  state.workspaces = [ws("product", "Product", "member")];
  mount();
  await findText("Product");
  click("Open");
  await findText("You are a member");
  await findText("All your workspaces");
  const texts = buttons().map((b) => b.textContent?.trim());
  for (const admin of ["New workspace", "Edit team", "Rename", "Delete", "New project"]) expect(texts).not.toContain(admin);
  expect(buttons().some((b) => /^(Rename|Delete) /.test(b.getAttribute("aria-label") ?? ""))).toBe(false);
});

it("checks a lost workspace access reply without making a second request", async () => {
  state.workspaces = [];
  state.offer = true;
  state.lostAskReply = true;
  mount();
  await findText("Request goes to Priya Nair");
  click("Request access");
  await findText("Check request status");
  expect(root.querySelector('button[aria-label="Request access to Platform"]')).toBeNull();
  const from = state.requests.length;
  const check = buttons().find(b => b.textContent === "Check request status");
  if (!check) throw new Error("Missing request status button");
  await act(() => { check.click(); check.click(); });
  await findText("Pending with Priya Nair");
  expect(state.requests.slice(from)).toEqual(["GET /orgs/acme/workspace-access"]);
  expect(state.requests.filter(s => s === "POST /workspaces/platform/access-requests")).toHaveLength(1);
  expect(root.querySelector('button[aria-label="Withdraw your request to join Platform"]')).not.toBeNull();
});

it("keeps Edit team in front and every other workspace action one menu away", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Edit team");
  const names = () => [...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
  // In front: the main action and one menu opener, not a row of nine buttons.
  expect(names()).toEqual(expect.arrayContaining(["Edit team", "More for Product"]));
  for (const moved of ["Agent tools", "Agent services", "Goal reviews", "Shared Agent actions", "Rehearsal reviews", "Work orders", "Pilot checks", "Rename", "Delete"]) expect(names()).not.toContain(moved);
  // "New workspace" is the page's primary; "Edit team" is not a second one.
  const primaries = [...root.querySelectorAll("button.primary")].map((b) => b.textContent?.trim());
  expect(primaries).toContain("New workspace");
  expect(primaries).not.toContain("Edit team");
  const menuItems = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const item = (label: string) => menuItems().find((m) => m.textContent?.startsWith(label));
  const press = (label: string) => act(() => { const m = item(label); if (!m) throw new Error(`Missing menu item ${label}`); m.click(); });

  await act(() => { root.querySelector<HTMLElement>('button[aria-label="More for Product"]')?.click(); });
  await vi.waitFor(() => expect(menuItems().length).toBeGreaterThan(0));
  // Rename and Delete follow the agent tools in the same menu.
  expect(menuItems().slice(-2).map((m) => m.textContent)).toEqual(["Rename", "Delete"]);
  // An organisation admin who is a workspace admin sees all six, each with a line that says what it is.
  for (const tool of ["Agent services", "Goal reviews", "Shared Agent actions", "Rehearsal reviews", "Work orders", "Pilot checks"]) {
    expect(item(tool), tool).toBeTruthy();
    expect(item(tool)?.textContent?.length ?? 0, tool).toBeGreaterThan(tool.length + 10);
  }
  await press("Pilot checks");
  await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Pilot checks"));
  expect(menuItems()).toHaveLength(0);
  await act(() => { [...document.body.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.getAttribute("aria-label") === "Close")?.click(); });

  await act(() => { root.querySelector<HTMLElement>('button[aria-label="More for Product"]')?.click(); });
  await vi.waitFor(() => expect(item("Rename")).toBeTruthy());
  expect(item("Delete")).toBeTruthy();
  await press("Rename");
  await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
});

it("tells an admin on the first day what a workspace still lacks, and where its work and new people are", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  state.meWorkspaces = [{ id: "product", name: "Product", role: "admin", projects: [{ id: "p1", name: "P1" }, { id: "p2", name: "P2" }] }];
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Nobody has said what this workspace is for.");
  // With no description, the row says how much is in it.
  expect(root.querySelector('[aria-label="Workspaces"] button')?.textContent).toBe("Product2 projects");
  await click("Say what it is for");
  await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("What this team does"));
  await act(() => { [...document.body.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === "Cancel")?.click(); });
  // Nobody is left to add: the way on is an invitation to this workspace.
  await findText("Everyone in the organisation is already here.");
  await click("See its apps, projects and tasks");
  await findText("at:projects::product");
  await click("Invite someone new");
  await findText("at:members:");
});

it("asks nothing of a workspace that says what it is for", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin", { description: "Builds the app" })];
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Builds the app");
  expect(root.textContent).not.toContain("Nobody has said");
});

it("keeps one board button and one menu on each project row", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("P1");
  const names = () => [...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
  expect(names()).toEqual(expect.arrayContaining(["Board of P1", "More for P1"]));
  for (const moved of ["Members", "Rename P1", "Delete P1"]) expect(names()).not.toContain(moved);
  const menuItems = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((m) => m.textContent);
  await act(() => { root.querySelector<HTMLElement>('button[aria-label="More for P1"]')?.click(); });
  await vi.waitFor(() => expect(menuItems()).toEqual(["Members", "Rename", "Delete"]));
});


it("keeps each workspace’s project rows with its current workspace through loading and retry", async () => {
  state.role = "member";
  state.workspaces = [ws("product", "Product", "member"), ws("platform", "Platform", "member")];
  state.meWorkspaces = state.workspaces;
  const alpha = "/workspaces/product/projects", beta = "/workspaces/platform/projects";
  const rows = (name: string) => ({ projects: [{ id: `fixture-${name}`, slug: "preview", name }] });
  let failBeta!: (reason: unknown) => void;
  let finishBeta!: (reply: unknown) => void;
  let finishRetry!: (reply: unknown) => void;
  const heldBeta = new Promise((resolve, reject) => { finishBeta = resolve; failBeta = reject; });
  const retryBeta = new Promise(resolve => { finishRetry = resolve; });
  let betaCalls = 0;
  state.projectRead = async path => {
    if (path === alpha) return rows("Alpha project");
    if (path === beta) return ++betaCalls === 1 ? heldBeta : retryBeta;
    throw new Error("Unexpected project list");
  };
  const switchTo = async (name: string) => {
    const button = [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Workspaces"] button')]
      .find(b => b.textContent?.startsWith(name));
    if (!button) throw new Error(`Missing ${name} workspace`);
    await act(() => button.click());
    expect(button.getAttribute("aria-current")).toBe("true");
  };
  try {
    await act(() => render(h(Harness, { workspace: "product" }), root));
    await findText("Alpha project");
    await switchTo("Platform");
    expect(root.textContent).not.toContain("Alpha project");
    await vi.waitFor(() => expect(betaCalls).toBe(1));
    expect(root.textContent).not.toContain("Beta project");
    await act(async () => { failBeta({ status: 503, message: "Fixture projects unavailable" }); await heldBeta.catch(() => {}); });
    await findText("Fixture projects unavailable");
    expect(root.textContent).not.toContain("Alpha project");
    await click("Try again");
    await vi.waitFor(() => expect(betaCalls).toBe(2));
    expect(root.textContent).not.toContain("Alpha project");
    await act(async () => { finishRetry(rows("Beta project")); await retryBeta; });
    await findText("Beta project");
    expect(root.textContent).not.toContain("Alpha project");
    await switchTo("Product");
    expect(root.textContent).not.toContain("Beta project");
    await findText("Alpha project");
    expect(state.requests.filter(r => r === `GET ${alpha}` || r === `GET ${beta}`)).toEqual([`GET ${alpha}`, `GET ${beta}`, `GET ${beta}`]);
    expect(state.requests.every(request => request.startsWith("GET "))).toBe(true);
  } finally {
    finishBeta(rows("Beta project")); finishRetry(rows("Beta project")); state.projectRead = undefined;
  }
});

it("does not show a cached empty project list while checking a workspace or after the read fails", async () => {
  state.role = "member";
  state.workspaces = [ws("product", "Product", "member")];
  state.meWorkspaces = state.workspaces;
  const path = "/workspaces/product/projects";
  const empty = "No projects in this workspace yet.";
  let finish!: (value: unknown) => void;
  let fail!: (error: unknown) => void;
  const held = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  let reads = 0;
  state.projectRead = async target => {
    expect(target).toBe(path);
    if (++reads === 1) return { projects: [] };
    if (reads === 2) return held;
    return { projects: [{ id: "first-project", slug: "first-project", name: "First teammate project" }] };
  };
  try {
    await act(() => render(h(Harness, { workspace: "product" }), root));
    await findText(empty);
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tree"] } })); });
    await vi.waitFor(() => expect(reads).toBe(2));
    expect(root.textContent, "cached empty projects are not current during refresh").not.toContain(empty);
    await act(async () => { fail({ status: 503, message: "Fixture project read failed" }); await held.catch(() => {}); });
    await findText("Fixture project read failed");
    expect(root.textContent).not.toContain(empty);
    await click("Try again");
    await findText("First teammate project");
    expect(root.textContent).not.toContain(empty);
    expect(state.requests.filter(request => request === `GET ${path}`)).toHaveLength(3);
    expect(state.requests.every(request => request.startsWith("GET "))).toBe(true);
  } finally { finish({ projects: [] }); }
});

it.each([false, true])("keeps confirmed workspace creation exact when the directory lags (manual selection: %s)", async manual => {
  state.role = "admin";
  const existing = ws("older", "Same name team", "admin");
  const created = ws("new-exact", "Same name team", "admin");
  state.workspaces = [existing];
  state.directoryRead = async () => ({ workspaces: [...state.workspaces] });
  state.createWorkspace.mockResolvedValue({ workspace: created });
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Edit team");
  await click("New workspace");
  const name = root.querySelector<HTMLInputElement>('[role="dialog"] input');
  if (!name) throw new Error("Missing workspace name");
  await act(() => { name.value = "Same name team"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Create workspace");
  await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')).toBeNull());
  const row = (id: string) => [...root.querySelectorAll<HTMLButtonElement>('button.portal-cardbtn')]
    .find(b => b.querySelector(`[title="Short name used in links: ${id}"]`));
  expect(row("older")?.getAttribute("aria-current"), "A lagging directory must not select a different workspace").toBeNull();
  expect(root.textContent).toContain("isn’t in the current list yet");
  expect(root.textContent).not.toContain("Edit team");
  state.workspaces = [existing, created];
  if (manual) {
    await act(() => row("older")?.click());
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
  } else {
    const check = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Check workspace list");
    if (!check) throw new Error("Missing workspace list check");
    await act(() => { check.click(); check.click(); });
  }
  await vi.waitFor(() => expect(row("new-exact")).toBeDefined());
  expect(row(manual ? "older" : "new-exact")?.getAttribute("aria-current")).toBe("true");
  expect(row(manual ? "new-exact" : "older")?.getAttribute("aria-current")).toBeNull();
  expect(state.createWorkspace).toHaveBeenCalledExactlyOnceWith({ name: "Same name team", slug: "same-name-team" });
  expect(state.requests.filter(request => request === "GET /orgs/acme/workspaces")).toHaveLength(3);
  expect(state.requests.filter(request => request.startsWith("POST "))).toEqual(["POST /orgs/acme/workspaces"]);
});

it("closes the old workspace menu when switching to another workspace", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin"), ws("platform", "Platform", "admin")];
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Edit team");
  await act(() => { root.querySelector<HTMLElement>('button[aria-label="More for Product"]')?.click(); });
  const menu = () => document.body.querySelector('[role="menu"]');
  await vi.waitFor(() => expect(menu()?.getAttribute("aria-label")).toBe("More for Product"));
  const platform = [...root.querySelectorAll("button.portal-cardbtn")].find(b => b.textContent?.startsWith("Platform"));
  if (!(platform instanceof HTMLButtonElement)) throw new Error("Missing Platform workspace");
  // Enter/Space activates the workspace button without a pointer-down outside the popover.
  await act(() => { platform.click(); });
  expect(platform.getAttribute("aria-current")).toBe("true");
  expect(menu()).toBeNull();
  await act(() => { root.querySelector<HTMLElement>('button[aria-label="More for Platform"]')?.click(); });
  await vi.waitFor(() => expect(menu()?.getAttribute("aria-label")).toBe("More for Platform"));
  expect(state.requests.every(request => request.startsWith("GET "))).toBe(true);
});

it.each(["withdrawn", "approved", "denied"] as const)("checks an unconfirmed withdrawal without sending it again (%s)", async terminal => {
  state.workspaces = [ws("product", "Product", "member")];
  state.offer = true; state.asked = true;
  state.withdrawStatus = 503; state.withdrawMessage = "Synthetic lost withdrawal reply";
  mount();
  await findText("Pending with Priya Nair");
  click("Withdraw");
  await findText("Withdraw your request to join Platform?");
  click("Withdraw request");
  await findText("Synthetic lost withdrawal reply");
  const waitReady = () => vi.waitFor(() => expect(buttons().some(b => b.getAttribute("aria-busy") === "true")).toBe(false));
  await waitReady();
  expect(withdrawWrites()).toHaveLength(1);
  expect(buttons().find(b => b.getAttribute("aria-label") === "Withdraw your request to join Platform")).toBeUndefined();

  click("Check withdrawal");
  await findText("Portal still lists this request as pending. The withdrawal is not confirmed.");
  await waitReady();
  expect(withdrawWrites()).toHaveLength(1);
  expect(buttons().find(b => b.getAttribute("aria-label") === "Withdraw your request to join Platform")).toBeUndefined();

  state.exactWithdrawal = terminal;
  state.asked = terminal === "approved";
  click("Check withdrawal");
  await findText(terminal === "withdrawn" ? "Portal confirmed this request was withdrawn." : `This workspace request was ${terminal}.`);
  await waitReady();
  if (terminal === "approved") {
    await findText("This request was approved.");
    expect(buttons().find(b => b.getAttribute("aria-label") === "Withdraw your request to join Platform")).toBeUndefined();
    expect(buttons().find(b => b.getAttribute("aria-label") === "Request access to Platform")).toBeUndefined();
  } else await findText("Needs access");
  expect(state.requests.filter(r => r === "GET /workspaces/platform/access-requests/war_1")).toHaveLength(2);
  expect(withdrawWrites()).toHaveLength(1);
});

it("finds newly granted membership when checking a lost access request reply", async () => {
  state.workspaces = [];
  state.offer = true;
  state.lostAskReply = true;
  mount();
  await findText("Request goes to Priya Nair");
  await click("Request access");
  await findText("Check request status");

  state.offer = false;
  state.workspaces = [ws("platform", "Platform", "member"), ws("other", "Platform")];
  const from = state.requests.length;
  const check = buttons().find(b => b.textContent === "Check request status");
  if (!check) throw new Error("Missing request status button");
  await act(() => { check.click(); check.click(); });
  await vi.waitFor(() => expect(root.querySelector('button[aria-label="Open Platform"]')).not.toBeNull());
  expect(root.querySelectorAll('button[aria-label="Open Platform"]')).toHaveLength(1);
  expect(state.requests.slice(from).filter(s => s === "GET /orgs/acme/workspace-access")).toHaveLength(1);
  expect(state.requests.slice(from).filter(s => s === "GET /orgs/acme/workspaces")).toHaveLength(1);
  expect(state.requests.filter(s => s === "POST /workspaces/platform/access-requests")).toHaveLength(1);
  expect(root.textContent).not.toContain("This workspace request was approved.");
  await click("Open");
  await findText("at:workspaces:platform");
});

it("retires a workspace withdrawal review when the signed-in member changes on the same account", async () => {
  state.workspaces = [];
  state.offer = true;
  state.asked = true;
  const show = (id: string) => act(() => render(h(SessionProvider, {
    session: { account: "member-scope-fixture", me: { user: { id } }, org: { id: "acme" }, role: "member",
      isAdmin: false, nav: { section: "workspaces", params: {} }, nameOf: () => "Someone" } as Session,
  }, h(WorkspacesHome, {}), h(ConfirmHost, {})), root));
  setAccount("member-scope-fixture");
  try {
    await show("original-member");
    await findText("Pending with Priya Nair");
    await click("Withdraw");
    await findText("Withdraw your request to join Platform?");
    const stale = buttons().find(b => b.textContent === "Withdraw request");
    if (!stale) throw new Error("Missing withdrawal confirmation");
    state.asked = false;
    await show("replacement-member");
    expect(buttons().find(b => b.textContent === "Withdraw request")).toBeUndefined();
    await act(() => stale.click());
    expect(state.requests.some(s => s.endsWith("/withdraw"))).toBe(false);
    await findText("Request goes to Priya Nair");
  } finally { setAccount(""); }
});

it("keeps a team draft on incidental dismissal and still honors explicit Cancel", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin")];
  state.patchTeam.mockClear();
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("Edit team");
  await click("Edit team");
  const editor = root.querySelector('[role="dialog"]');
  const text = editor?.querySelector("textarea");
  const scrim = root.querySelector<HTMLElement>(".mini-scrim");
  const close = editor?.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  if (!editor || !text || !scrim || !close) throw new Error("Missing team editor controls");
  await act(() => {
    text.value = "Unsent team description";
    text.dispatchEvent(new Event("input", { bubbles: true }));
    scrim.click();
  });
  expect(root.querySelector('[role="dialog"]')).toBe(editor);
  expect(editor.querySelector('[role="status"]')?.textContent).toContain("Save team");
  expect(text.value).toBe("Unsent team description");
  await act(() => close.click());
  await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(root.querySelector('[role="dialog"]')).toBe(editor);
  await click("Cancel");
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  await click("Edit team");
  expect(root.querySelector("textarea")?.value).toBe("");
  await act(() => root.querySelector<HTMLElement>(".mini-scrim")?.click());
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  expect(state.patchTeam).not.toHaveBeenCalled();
});

it.each(["viewer", "member"] as const)("does not say somebody is outside the team when the exact listed workspace role conflicts with the session directory (%s)", async role => {
  const alpha = ws("engineering", "General", "member", { slug: "engineering-room" });
  const beta = ws("design-team", "General", role, { slug: "design-room" });
  state.workspaces = [alpha, beta];
  state.meWorkspaces = [alpha];
  await mount();
  const open = () => root.querySelector<HTMLButtonElement>('button[aria-label="Open General (design-room)"]');
  await vi.waitFor(() => expect(open()).not.toBeNull());
  expect(open()?.closest("li")?.textContent).toContain(role === "viewer" ? "Viewer" : "Member");
  await act(() => open()?.click());
  await findText("at:workspaces:design-team");
  await findText("All your workspaces");
  await findText("P1");
  const current = root.querySelector('ul[aria-label="Workspaces"] [aria-current="true"]');
  expect(current?.textContent).toContain("design-room");
  expect(root.textContent).not.toContain("Edit team");
  expect(state.requests).toEqual([
    "GET /me", "GET /orgs/acme", "GET /orgs/acme/members",
    "GET /orgs/acme/workspace-access", "GET /orgs/acme/workspaces",
    "GET /workspaces/engineering/members", "GET /workspaces/engineering/projects",
    "GET /workspaces/design-team/members", "GET /workspaces/design-team/projects",
  ]);
  console.info(JSON.stringify({ role, visible: root.textContent?.match(/Workspace role not confirmed|You are not a member of this workspace/)?.[0], requests: state.requests }));
  expect(root.textContent).not.toContain("You are not a member of this workspace");
  expect(root.textContent).toContain("Workspace role not confirmed");
});


it.each([
  { role: "viewer", sessionRole: "viewer", words: "You are a viewer" },
  { role: "member", sessionRole: "member", words: "You are a member" },
  { role: "viewer", sessionRole: "member", words: "Workspace role not confirmed" },
  { role: undefined, sessionRole: undefined, words: "You are not a member of this workspace" },
])("preserves exact linked workspace role facts for $role and $sessionRole", async ({ role, sessionRole, words }) => {
  state.workspaces = [ws("product", "Product", role)];
  state.meWorkspaces = sessionRole ? [ws("product", "Product", sessionRole)] : [];
  await act(() => render(h(Harness, { workspace: "product" }), root));
  await findText(words);
  expect(root.textContent).not.toContain("Edit team");
  // The role shows as soon as the workspace list is in; the page asks for its projects and members right after.
  await vi.waitFor(() => expect(state.requests).toEqual([
    "GET /me", "GET /orgs/acme", "GET /orgs/acme/members", "GET /orgs/acme/workspaces",
    "GET /workspaces/product/projects", "GET /workspaces/product/members",
  ]));
});

it.each([undefined, "member"] as const)("retains the neutral role while the same workspace refreshes and after an outage ($sessionRole)", async sessionRole => {
  state.workspaces = [ws("design", "Design", "viewer"), ws("engineering", "Engineering", "member")];
  state.meWorkspaces = [...(sessionRole ? [ws("design", "Design", sessionRole)] : []), ws("engineering", "Engineering", "member")];
  await act(() => render(h(Harness, { workspace: "design" }), root));
  await findText("Workspace role not confirmed");
  const selected = () => root.querySelector('ul[aria-label="Workspaces"] [aria-current="true"]');
  expect(selected()?.textContent).toContain("Design");
  let rejectRead!: (reason: unknown) => void;
  const held = new Promise((_, reject) => { rejectRead = reject; });
  const directory = vi.fn(() => held);
  state.directoryRead = directory;
  const duringStart = state.requests.length;
  const neutral = () => root.textContent?.includes("Workspace role not confirmed") ?? false;
  let during: boolean;
  try {
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tree"] } })); });
    await vi.waitFor(() => expect(directory).toHaveBeenCalledTimes(1));
    during = neutral();
    expect(selected()?.textContent).toContain("Design");
  } finally {
    await act(() => rejectRead({ status: 503, message: "Fixture workspace list temporarily unavailable" }));
  }
  await findText("Fixture workspace list temporarily unavailable");
  expect(selected()?.textContent).toContain("Design");
  const failed = neutral();
  expect(state.requests.slice(duringStart)).toEqual([
    "GET /orgs/acme/workspaces", "GET /workspaces/design/projects", "GET /workspaces/design/members",
  ]);
  const other = [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Workspaces"] button')].find(b => b.textContent?.includes("Engineering"));
  if (!other) throw new Error("Expected the existing ordinary Engineering row");
  await act(() => other.click());
  await findText("You are a member");
  expect(selected()?.textContent).toContain("Engineering");
  expect(neutral()).toBe(false);
  expect(state.requests.every(r => r.startsWith("GET "))).toBe(true);
  console.info(JSON.stringify({ showingSameScopeDuringHold: during, showingSameScopeAfterFailure: failed, selectedAfter: "engineering", requests: state.requests }));
  expect(during).toBe(true);
  expect(failed).toBe(true);
});

it.each(["unique", "trusted short names", "internal-ID fallback"] as const)(
  "opens the matching project home from a workspace without confusing same-name projects or launching Team Board: %s", async mode => {
  const teams = ([["design", "Design"], ["research", "Research"]] as const).map(([team, name]) => ({ ...ws(team, mode === "unique" ? name : "General",
    "member", { slug: mode === "internal-ID fallback" ? team : `${team}-team` }),
    projects: [{ id: `acct/${team}-pilot`, name: "Pilot", role: "member" }] }));
  state.workspaces = teams; state.meWorkspaces = teams;
  state.projectRead = async path => {
    const team = path.split("/")[2];
    return { projects: [{ id: `${team}-pilot`, name: "Pilot", slug: `${team}-pilot` },
      { id: "not-in-the-session-tree", name: "New arrival", slug: "new-arrival" }] };
  };
  function Handoff({ workspace }: { workspace: string }) {
    const { boot } = useBoot("acct", "acme", { section: "workspaces", params: { workspace } }, () => {});
    if (boot.state !== "ready") return null;
    const s = boot.session;
    return h(SessionProvider, { session: s },
      h("output", { "aria-label": "Current route" }, [s.nav.section, s.nav.params.workspace, s.nav.params.project].join(":")),
      s.nav.section === "workspaces" ? h(WorkspacesHome, {}) : null);
  }
  for (const [id, name] of [["design", "Design"], ["research", "Research"]] as const) {
    await act(() => render(h(Handoff, { key: id, workspace: id }), root));
    await findText("New arrival");
    const context = { unique: name, "trusted short names": `General (${id}-team)`, "internal-ID fallback": "General" }[mode];
    const home = root.querySelector<HTMLButtonElement>(`button[aria-label="Open Pilot project home in ${context}"]`);
    expect(home, "The project home, not its membership sheet or board, should be reachable from the project name").not.toBeNull();
    expect(root.querySelector('button[aria-label*="Open New arrival project home"]')).toBeNull();
    expect([...root.querySelectorAll("button")].some(b => b.textContent?.trim() === "Board")).toBe(true);
    expect(root.querySelector('[aria-label="More for Pilot"]')).not.toBeNull();
    await act(() => home!.click());
    await vi.waitFor(() => expect(root.querySelector('output[aria-label="Current route"]')?.textContent).toBe(`projects:${id}:${id}-pilot`));

  }
  expect(state.requests.every(r => r.startsWith("GET "))).toBe(true);
});

it("keeps the exact visible workspace name after opening and switching between same-name workspaces", async () => {
  const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Missing ${what}`); return v; };
  state.workspaces = [
    ws("internal-eng", "General", "viewer", { slug: "engineering", description: "Engineering handbook" }),
    ws("internal-design", "General", "viewer", { slug: "design-team", description: "Design handbook" }),
    ws("private-opaque-id", "Mixed", "viewer", { slug: "private-opaque-id", description: "No confirmed short name" }),
    ws("internal-other", "Mixed", "viewer", { slug: "other-team" }),
  ];
  state.meWorkspaces = state.workspaces;
  mount();
  const opener = await vi.waitFor(() => need(root.querySelector<HTMLButtonElement>('button[aria-label="Open General (engineering)"]'), "exact member workspace"));
  await act(() => opener.click());
  await findText("Engineering handbook");
  const more = () => root.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  expect(more()?.getAttribute("aria-label")).toBe("More for General (engineering)");
  // The list beside it tells the two apart by the same names; the heading is the open one's.
  const heading = () => root.querySelector(".adm-title-words")?.textContent;
  expect(heading()).toContain("General (engineering)");
  await act(() => need(more(), "More control").click());
  expect(document.body.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("More for General (engineering)");
  const design = [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Workspaces"] button')].find(b => b.textContent?.includes("General (design-team)"));
  await act(() => need(design, "exact design row").click());
  await findText("Design handbook");
  expect(root.querySelector(".portal-prose")?.textContent).toBe("Design handbook");
  expect(more()?.getAttribute("aria-label")).toBe("More for General (design-team)");
  expect(heading()).toContain("General (design-team)");
  expect(document.body.querySelector('[role="menu"]')).toBeNull();
  const mixed = [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Workspaces"] button')].find(b => b.textContent?.includes("No confirmed short name"));
  await act(() => need(mixed, "unambiguous selected row").click());
  await findText("No confirmed short name");
  expect(more()?.getAttribute("aria-label")).toBe("More for Mixed");
  expect(root.textContent).not.toContain("Mixed (private-opaque-id)");
  expect(root.textContent).not.toContain("Mixed (other-team)");
  expect(state.requests.every((r) => r.startsWith("GET "))).toBe(true);
});

const eight = ["Product", "Platform", "Support", "Finance", "Legal", "Sales", "Studio", "Labs"].map((name) => ws(name.toLowerCase(), name, "member"));
const findField = () => root.querySelector<HTMLInputElement>('input[placeholder="Find a workspace or project"]');
const search = (value: string) => act(() => {
  const field = findField();
  if (!field) throw new Error("Missing the workspace search");
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

it("finds a workspace by its name or by a project in it, once the list is long", async () => {
  state.workspaces = eight;
  state.meWorkspaces = eight.map((w) => ({ ...w, projects: w.id === "legal" ? [{ id: "nda", name: "Partner contracts" }] : [] }));
  mount();
  await findText("Labs");
  const names = () => [...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "").filter((t) => t.startsWith("Open "));
  expect(names()).toHaveLength(8);
  await search("fin");
  expect(names()).toEqual(["Open Finance"]);
  await search("contracts");
  expect(names()).toEqual(["Open Legal"]);
  await search("nowhere");
  expect(root.textContent).toContain("No workspaces match");
  // Not found is not the same as not a member.
  expect(root.textContent).not.toContain("You are not a member of any workspace yet");
  click("Show all workspaces");
  expect(names()).toHaveLength(8);
});

it("narrows an admin's workspace list, says which project matched, and leaves the open workspace open", async () => {
  state.role = "admin";
  state.workspaces = eight;
  state.meWorkspaces = eight.map((w) => ({ ...w, projects: w.id === "legal" ? [{ id: "nda", name: "Partner contracts" }] : [] }));
  mount();
  await findText("Labs");
  const list = () => [...root.querySelectorAll('ul[aria-label="Workspaces"] > li')].map((li) => li.textContent);
  expect(list()).toHaveLength(8);
  await search("contracts");
  expect(list()).toEqual(["LegalProject: Partner contracts"]);
  expect(root.querySelector(".adm-title")?.textContent).toContain("Product");
  await search("nowhere");
  expect(root.textContent).toContain("No workspace or project matches “nowhere”.");
});

it("says where each project stands and what a workspace is for, and keeps the short names in tooltips", async () => {
  state.role = "admin";
  state.workspaces = [ws("product", "Product", "admin", { description: "Builds the app." }), ws("platform", "Platform", "admin")];
  state.projectRead = async () => ({ projects: [{ id: "p1", slug: "pay-links", name: "Payments", status: "at_risk", targetDate: "2020-02-01" }, { id: "p2", slug: "srch", name: "Search" }] });
  await act(() => render(h(Harness, { edit: true }), root));
  await findText("At risk · Target ");
  expect(root.textContent).toContain(", passed");
  for (const slug of ["pay-links", "srch"]) {
    expect(root.textContent).not.toContain(slug);
    expect(root.querySelector(`[title="Short name used in links: ${slug}"]`)).not.toBeNull();
  }
  expect([...root.querySelectorAll('ul[aria-label="Workspaces"] > li')].map((li) => li.textContent)).toEqual(["ProductBuilds the app.", "Platform"]);
});

it("shows no search over a short list of workspaces", async () => {
  state.workspaces = eight.slice(0, 7);
  mount();
  await findText("Studio");
  expect(findField()).toBeNull();
});
