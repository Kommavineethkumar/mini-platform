// @vitest-environment happy-dom
// PTL-38: a decided device links to its audit entry, and the audit log opens filtered on that device.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { setAccount } from "./portal";

const world = vi.hoisted(() => ({ role: "admin", nav: { section: "devices", params: {} as Record<string, string> }, go: vi.fn(), paths: [] as string[] }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", me: { user: { id: "admin" } }, org: { id: "org", name: "Halcyon" }, role: world.role, isOperator: false,
  people: [], nav: world.nav, go: world.go, refreshBadges: async () => {}, nameOf: () => "Kofi Mensah",
}) }));
vi.mock("./host", async (orig) => ({ ...await orig<typeof import("./host")>(), mini: { portal: { request: async (_a: string, _m: string, path: string) => {
  world.paths.push(path);
  if (path.startsWith("/orgs/org/devices")) return { devices: [
    { id: "dev_linux", userId: "kofi", name: "Linux box", os: "Linux", miniVersion: "1.8.2", status: "approved" },
    { id: "dev_wait", userId: "kofi", name: "Spare", os: "Linux", miniVersion: "1.8.2", status: "pending" },
  ] };
  if (path.startsWith("/orgs/org/audit")) return { events: [{ id: "a1", at: Date.now() - 86_400_000 * 3, action: "device.approve", targetKind: "device", targetId: "dev_linux", actor: { id: "priya", name: "Priya Nair" } }] };
  return {};
} } } }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); world.go.mockReset(); world.paths.length = 0; world.role = "admin"; world.nav = { section: "devices", params: {} }; });
const auditButtons = () => [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "See audit");

it("offers See audit only for a decided device, and opens the log on it", async () => {
  setAccount("acct");
  const { Devices } = await import("./sections/Devices");
  await act(async () => { render(<Devices />, root); });
  await vi.waitFor(() => expect(auditButtons()).toHaveLength(1));
  expect(auditButtons()[0].getAttribute("aria-label")).toBe("See the audit entry for Linux box");
  await act(() => auditButtons()[0].click());
  expect(world.go).toHaveBeenCalledExactlyOnceWith("audit", { action: "device", target: "dev_linux", range: "all" });
});

it("opens the audit log with the linked filters and range", async () => {
  setAccount("acct");
  world.nav = { section: "audit", params: { action: "device", target: "dev_linux", range: "all" } };
  const { Audit } = await import("./sections/Audit");
  await act(async () => { render(<Audit />, root); });
  await vi.waitFor(() => expect(world.paths.some((p) => p.startsWith("/orgs/org/audit?"))).toBe(true));
  const query = new URLSearchParams(world.paths.find((p) => p.startsWith("/orgs/org/audit?"))?.split("?")[1]);
  expect(query.get("action")).toBe("device");
  expect(query.get("target")).toBe("dev_linux");
  expect(query.has("since")).toBe(false);
  await vi.waitFor(() => expect(root.textContent).toContain("Approved a device"));
  // The sentence says why the list is short, with no record id, and Clear shows the whole log.
  expect(root.querySelector("fieldset")?.textContent).toContain("about one device");
  expect(root.textContent).not.toContain("dev_linux");
  world.paths.length = 0;
  await act(() => [...root.querySelectorAll<HTMLButtonElement>("fieldset button")].find((b) => b.textContent === "Clear")?.click());
  await vi.waitFor(() => expect(world.paths.some((p) => p.startsWith("/orgs/org/audit?") && !p.includes("dev_linux"))).toBe(true));
});

it("keeps the usual empty filters when the log is opened on its own", async () => {
  setAccount("acct");
  world.nav = { section: "audit", params: {} };
  const { Audit } = await import("./sections/Audit");
  await act(async () => { render(<Audit />, root); });
  await vi.waitFor(() => expect(world.paths.some((p) => p.startsWith("/orgs/org/audit"))).toBe(true));
  const path = world.paths.find((p) => p.startsWith("/orgs/org/audit")) ?? "";
  const query = new URLSearchParams(path.split("?")[1] ?? "");
  expect(query.get("action")).toBeNull();
  expect(query.get("target")).toBeNull();
  expect(query.has("since")).toBe(true);
});
