// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { Devices } from "./sections/Devices";

const { request, refreshBadges } = vi.hoisted(() => ({ request: vi.fn(), refreshBadges: vi.fn(async () => {}) }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "fixture", org: { id: "org", name: "Fixture Portal" }, role: "admin", refreshBadges, nameOf: () => "Teammate",
}) }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { portal: { request } } }));

it("approves a Portal device once across the table and waiting card", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const devices = ["first", "second"].map(id => ({ id, name: id, ownerName: "Teammate", userId: id, os: "macOS", miniVersion: "1", status: "pending" }));
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  request.mockImplementation(async (_account, method, path) => {
    if (method !== "POST") return { devices };
    if (path.endsWith("/first/approve")) await held;
    const target = devices.find(d => path.endsWith(`/${d.id}/approve`));
    if (!target) throw new Error("Unexpected device approval");
    target.status = "approved";
    return {};
  });
  const approvals = () => [...root.querySelectorAll<HTMLButtonElement>("button")].filter(b => b.textContent?.trim() === "Approve");
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST").map(([, , path]) => path);
  setAccount("fixture");
  try {
    await act(() => render(<Devices />, root));
    await vi.waitFor(() => expect(approvals()).toHaveLength(4));
    const [table, other, card] = approvals();
    await act(() => { table.click(); card.click(); });
    expect(posts()).toEqual(["/orgs/org/devices/first/approve"]);
    expect(table.disabled).toBe(true);
    expect(card.disabled).toBe(true);
    expect(other.disabled).toBe(false);
    await act(() => other.click());
    expect(posts()).toEqual(["/orgs/org/devices/first/approve", "/orgs/org/devices/second/approve"]);
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(root.textContent).toContain("No devices are waiting."));
  } finally {
    release();
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});
