// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { SessionProvider, type Session } from "./session";
import { WorkspacesHome } from "./sections/WorkspacesHome";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./host", async orig => ({
  ...(await orig<typeof import("./host")>()),
  mini: { portal: { request } },
}));
const root = document.body.appendChild(document.createElement("div"));
const pending = { workspaceId: "partner", name: "Partner review", approvers: ["Fixture lead"],
  request: { id: "war_fixture", status: "pending" } };
const available = { workspaceId: "other", name: "Another team", request: null };
const fallback = () => root.querySelector('ul[aria-label="Pending workspace requests"]');
const status = (code: number) => ({ status: code, message: "Fixture directory unavailable" });
const show = async (person = "first", org = "org") => {
  setAccount("account");
  const session = { account: "account", me: { user: { id: person } }, org: { id: org }, role: "member", isAdmin: false,
    nav: { section: "workspaces", params: {} }, nameOf: () => "Fixture" } as Session;
  await act(async () => render(<SessionProvider session={session}><WorkspacesHome /></SessionProvider>, root));
};
afterEach(() => { render(null, root); clearPortalGetCache(); setAccount(""); request.mockReset(); });

it("keeps a confirmed pending request visible when only the directory fails", async () => {
  let availableDirectory = false;
  request.mockImplementation(async (_a, method, path) => {
    expect(method).toBe("GET");
    if (path === "/orgs/org/workspace-access") return { available: [pending, available] };
    if (path === "/orgs/org/workspaces") {
      if (!availableDirectory) throw status(503);
      return { workspaces: [] };
    }
    throw new Error("Unexpected endpoint");
  });
  await show();
  await vi.waitFor(() => expect(fallback()?.textContent).toContain("Partner review"));
  expect(fallback()?.textContent).toContain("Pending");
  expect(fallback()?.textContent).not.toContain("Another team");
  expect(fallback()?.querySelector("button,a")).toBeNull();
  expect(root.textContent).not.toContain("No workspaces yet");
  expect(request).toHaveBeenCalledTimes(2);
  availableDirectory = true;
  const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again");
  expect(retry).toBeDefined();
  await act(async () => { retry?.click(); });
  await vi.waitFor(() => expect(root.querySelector('ul[aria-label="Workspaces you can ask to join"]')?.textContent).toContain("Partner review"));
  expect(fallback()).toBeNull();
  expect(request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
    ["GET", "/orgs/org/workspace-access"], ["GET", "/orgs/org/workspaces"], ["GET", "/orgs/org/workspaces"],
  ]);
});

it("does not carry another member's pending request across scope or a refused access read", async () => {
  let finish!: (value: unknown) => void;
  const held = new Promise(resolve => { finish = resolve; });
  request.mockImplementation(async (_a, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/workspaces")) throw status(503);
    if (path === "/orgs/org/workspace-access") return { available: [pending] };
    if (path === "/orgs/other-org/workspace-access") return held;
    throw new Error("Unexpected endpoint");
  });
  try {
    await show();
    await vi.waitFor(() => expect(fallback()?.textContent).toContain("Partner review"));
    await show("second", "other-org");
    expect(fallback()).toBeNull();
    await act(async () => { finish(Promise.reject({ status: 403, code: "forbidden" })); });
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check which workspaces you can request access to"));
    expect(root.textContent).not.toContain("Partner review");
    expect(request).toHaveBeenCalledTimes(4);
  } finally { finish({ available: [] }); }
});

it("does not use the pending fallback when the directory reports a definitive refusal", async () => {
  request.mockImplementation(async (_a, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/workspace-access")) return { available: [pending] };
    if (path.endsWith("/workspaces")) throw { status: 403, code: "forbidden", message: "Directory access was refused" };
    throw new Error("Unexpected endpoint");
  });
  await show();
  await vi.waitFor(() => expect(root.textContent).toContain("directory access was refused"));
  expect(fallback()).toBeNull();
  expect(root.textContent).not.toContain("Partner review");
  expect(request).toHaveBeenCalledTimes(2);
});
