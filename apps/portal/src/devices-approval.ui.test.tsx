// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import { ConfirmHost, ToastHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";
import { Devices } from "./sections/Devices";

const { request, exactRead, refreshBadges, scope } = vi.hoisted(() => ({ request: vi.fn(), exactRead: vi.fn(), refreshBadges: vi.fn(async () => {}), scope: { account: "fixture", org: "org", user: "admin" } }));
vi.mock("./session", () => ({ useSession: () => ({
  account: scope.account, me: { user: { id: scope.user } }, org: { id: scope.org, name: "Fixture Portal" }, role: "admin", refreshBadges, nameOf: () => "Teammate",
}) }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { request: exactRead, portal: { request } } }));

beforeEach(() => { clearPortalGetCache(); exactRead.mockReset(); });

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

it("drops a confirmed revocation when the Portal scope changes before it sends", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = { id: "same-id", name: "Test laptop", ownerName: "Teammate", userId: "member", os: "macOS", miniVersion: "1", status: "approved" };
  request.mockImplementation(async (_account, method) => method === "GET" ? { devices: [row] } : {});
  const show = () => render(<><Devices /><ConfirmHost /></>, root);
  const button = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
  const click = (label: string) => act(() => {
    const target = button(label);
    if (!target) throw new Error(`expected a ${label} button`);
    target.click();
  });
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
  setAccount("fixture");
  try {
    await act(show);
    await vi.waitFor(() => expect(button("Revoke")).toBeTruthy());
    await click("Revoke");
    const old = await vi.waitFor(() => {
      const confirm = button("Revoke device");
      if (!confirm) throw new Error("expected the Revoke device confirmation");
      return confirm;
    });
    await act(async () => {
      old.click();
      scope.account = "other-account";
      scope.org = "other-org";
      scope.user = "other-admin";
      setAccount(scope.account);
      show();
      await Promise.resolve();
    });
    expect(posts()).toEqual([]);
    await vi.waitFor(() => expect(button("Revoke")).toBeTruthy());
    await click("Revoke");
    await click("Revoke device");
    expect(posts()).toEqual([["other-account", "POST", "/orgs/other-org/devices/same-id/revoke", undefined]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    scope.account = "fixture"; scope.org = "org"; scope.user = "admin";
    setAccount("");
    request.mockReset();
  }
});

it("does not approve or deny a device again while the denial is pending", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = { id: "waiting", name: "Fixture laptop", ownerName: "Teammate", userId: "member", os: "macOS", miniVersion: "1", status: "pending" };
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  request.mockImplementation(async (_account, method, path) => {
    if (method === "GET") return { devices: [row] };
    if (path.endsWith("/revoke")) { await held; row.status = "revoked"; }
    return {};
  });
  const buttons = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].filter(b => b.textContent?.trim() === label);
  const click = (label: string) => act(() => buttons(label)[0].click());
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST").map(([, , route]) => route);
  setAccount("fixture");
  try {
    await act(() => render(<><Devices /><ConfirmHost /></>, root));
    await vi.waitFor(() => expect(buttons("Approve")).toHaveLength(2));
    await click("Deny");
    expect(buttons("Deny device")).toHaveLength(1);
    expect(document.body.textContent).toContain("This device will stay blocked from signing in to Fixture Portal.");
    await click("Cancel");
    expect(posts()).toEqual([]);
    await click("Deny");
    await click("Deny device");
    expect(posts()).toEqual(["/orgs/org/devices/waiting/revoke"]);
    await act(() => { buttons("Approve").forEach(b => b.click()); buttons("Deny")[0].click(); });
    expect(posts()).toEqual(["/orgs/org/devices/waiting/revoke"]);
    expect(buttons("Approve").every(b => b.disabled)).toBe(true);
    expect(buttons("Deny")[0].disabled).toBe(true);
    expect(buttons("Deny device")).toHaveLength(0);
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(root.textContent).toContain("Ask them to sign in again in Mini."));
    expect(buttons("Approve again")).toHaveLength(0);
    expect(posts()).toEqual(["/orgs/org/devices/waiting/revoke"]);
  } finally {
    release();
    // Retire a confirmation that would otherwise outlive the fixture on the old implementation.
    if (buttons("Cancel").length) await click("Cancel");
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("requires a fresh review rather than revoking a device that was approved before Deny confirms", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const devices = ["first", "second"].map(id => ({ id, name: id, ownerName: "Teammate", userId: id, os: "macOS", miniVersion: "1", status: "pending" }));
  request.mockImplementation(async (_account, method, path) => {
    if (method === "GET") return { devices: devices.map(d => ({ ...d })) };
    if (path.endsWith("/second/approve")) devices.forEach(d => { d.status = "approved"; });
    return {};
  });
  const buttons = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].filter(b => b.textContent?.trim() === label);
  const click = (label: string, index = 0) => act(() => buttons(label)[index].click());
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST").map(([, , route]) => route);
  setAccount("fixture");
  try {
    await act(() => render(<><Devices /><ConfirmHost /><ToastHost /></>, root));
    await vi.waitFor(() => expect(buttons("Approve")).toHaveLength(4));
    await click("Deny");
    await click("Approve", 1);
    await vi.waitFor(() => expect(buttons("Revoke")).toHaveLength(2));
    await click("Deny device");
    expect(posts()).toEqual(["/orgs/org/devices/second/approve"]);
    await vi.waitFor(() => expect(document.body.textContent).toContain("This device changed. Review its current status before trying again."));

    await click("Revoke");
    await click("Revoke device");
    await vi.waitFor(() => expect(posts()).toEqual(["/orgs/org/devices/second/approve", "/orgs/org/devices/first/revoke"]));
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it.each([true, false])("keeps a delayed device result out of a new Portal account (success: %s)", async (success) => {
  const root = document.body.appendChild(document.createElement("div"));
  const device = (name: string) => ({ id: "same-device", name, ownerName: "Teammate", userId: "member", os: "macOS", miniVersion: "1", status: "pending" });
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  request.mockImplementation(async (account, method) => {
    if (method === "GET") return { devices: [device(account === "fixture" ? "Old workspace laptop" : "New workspace laptop")] };
    await held;
    if (!success) throw new Error("Old workspace laptop denied");
    return {};
  });
  const show = () => render(<><Devices /><ToastHost /></>, root);
  const approvals = () => [...root.querySelectorAll<HTMLButtonElement>("button")].filter(b => b.textContent?.trim() === "Approve");
  setAccount("fixture");
  try {
    await act(show);
    await vi.waitFor(() => expect(approvals()).toHaveLength(2));
    await act(() => approvals()[0].click());
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    await act(() => {
      scope.account = "other-account"; scope.org = "other-org"; scope.user = "other-admin";
      setAccount(scope.account);
      show();
    });
    await vi.waitFor(() => expect(root.textContent).toContain("New workspace laptop"));
    const calls = request.mock.calls.length;
    const badges = refreshBadges.mock.calls.length;
    await act(async () => { finish(); await held; });
    expect(request.mock.calls).toHaveLength(calls);
    expect(refreshBadges.mock.calls).toHaveLength(badges);
    expect(document.body.textContent).not.toContain("Old workspace laptop");
    expect(approvals().every(b => !b.disabled)).toBe(true);
  } finally {
    finish();
    await act(() => render(null, root));
    root.remove();
    scope.account = "fixture"; scope.org = "org"; scope.user = "admin";
    setAccount("");
    request.mockReset();
  }
});

it("does not confirm device revocation through a different active Portal account", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = { id: "machine", name: "Fixture laptop", ownerName: "Teammate", userId: "member", os: "macOS", miniVersion: "1", status: "approved" };
  request.mockImplementation(async (_account, method) => method === "GET" ? { devices: [row] } : {});
  const button = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
  setAccount("fixture");
  try {
    await act(() => render(<><Devices /><ConfirmHost /></>, root));
    await vi.waitFor(() => expect(button("Revoke")).toBeTruthy());
    await act(() => button("Revoke")?.click());
    await vi.waitFor(() => expect(button("Revoke device")).toBeTruthy());
    await act(async () => { setAccount("different-account"); button("Revoke device")?.click(); });
    expect(posts()).toEqual([]);

    setAccount("fixture");
    await act(() => button("Revoke")?.click());
    await vi.waitFor(() => expect(button("Revoke device")).toBeTruthy());
    await act(async () => button("Revoke device")?.click());
    expect(posts()).toEqual([["fixture", "POST", "/orgs/org/devices/machine/revoke", undefined]]);
  } finally {
    await act(() => render(null, root));
    root.remove(); setAccount(""); request.mockReset();
  }
});

it("distinguishes an unavailable device approval queue from a confirmed empty queue", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let release = (): void => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  request.mockImplementationOnce(async () => { await held; throw new Error("Fixture unavailable"); })
    .mockResolvedValue({ devices: [] });
  setAccount("fixture");
  try {
    await act(() => render(<Devices />, root));
    expect(root.textContent).not.toContain("No devices are waiting.");
    expect(root.textContent).toContain("Checking device approvals…");
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t check waiting devices."));
    expect(root.textContent).not.toContain("No devices are waiting.");
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry device check");
    if (!retry) throw new Error("Missing device retry");
    await act(() => retry.click());
    await vi.waitFor(() => expect(root.textContent).toContain("No devices are waiting."));
    expect(root.textContent).not.toContain("Mini couldn’t check waiting devices.");
    expect(request.mock.calls).toEqual([
      ["fixture", "GET", "/orgs/org/devices", undefined],
      ["fixture", "GET", "/orgs/org/devices", undefined],
    ]);
  } finally {
    release();
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("guides reconnecting a revoked device and only approves the new same-name pending request", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = { name: "Fixture laptop", ownerName: "Teammate", userId: "member", os: "macOS", miniVersion: "1" };
  const old = { ...row, id: "old-device", status: "revoked" };
  const next = { ...row, id: "new-device", status: "pending" };
  request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method === "GET") return { devices: [old, next] };
    if (path !== "/orgs/org/devices/new-device/approve") throw new Error("Only the new pending request can be approved.");
    next.status = "approved";
    return { device: next };
  });
  const buttons = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].filter(b => b.textContent?.trim() === text);
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
  setAccount("fixture");
  try {
    await act(() => render(<Devices />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Ask them to sign in again in Mini."));
    expect(buttons("Approve again")).toHaveLength(0);
    expect(buttons("Approve")).toHaveLength(2);
    expect(posts()).toHaveLength(0);
    const [table, waiting] = buttons("Approve");
    await act(() => { table.click(); waiting.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("No devices are waiting."));
    expect(posts()).toEqual([["fixture", "POST", "/orgs/org/devices/new-device/approve", undefined]]);
    expect(root.textContent).toContain("Ask them to sign in again in Mini.");
    expect(buttons("Approve again")).toHaveLength(0);
    expect(buttons("Revoke")).toHaveLength(1);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("keeps the device policy in More actions and shows the filter only when statuses differ", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let devices = [{ id: "a", name: "Alpha", ownerName: "Teammate", userId: "a", os: "macOS", miniVersion: "1", status: "approved" }];
  request.mockImplementation(async () => ({ devices }));
  setAccount("fixture");
  try {
    await act(() => render(<Devices />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Alpha"));
    expect(root.querySelector('[aria-label="Filter"]')).toBeNull();
    expect(root.textContent).not.toContain("Device rules");
    const more = root.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
    if (!more) throw new Error("Missing More actions");
    await act(() => more.click());
    expect([...document.body.querySelectorAll('[role="menuitem"]')].some(m => m.textContent?.includes("Open device policy"))).toBe(true);
    await act(() => render(null, root));
    clearPortalGetCache();
    devices = [...devices, { id: "b", name: "Beta", ownerName: "Teammate", userId: "b", os: "Linux", miniVersion: "1", status: "pending" }];
    await act(() => render(<Devices />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Beta"));
    expect(root.querySelector('[aria-label="Filter"]')).not.toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
    request.mockReset();
  }
});

it.each(["approve:approved", "deny:revoked", "approve:pending", "approve:missing", "approve:unrecognized", "approve:rotated", "approve:refused", "deny:refused"] as const)(
  "checks the exact current device before offering a pending decision again (%s)", async (scenario) => {
    const root = document.body.appendChild(document.createElement("div"));
    const target = { id: "existing", name: "Team laptop", ownerName: "Teammate", userId: "member", os: "macOS", miniVersion: "1", status: "pending" };
    const unchanged = { ...target, id: "neighbor", name: "Other laptop", userId: "other-member" };
    const [action, outcome] = scenario.split(":");
    const nextScope = { account: "next-authorized", org: "next-org", user: "next-admin" };
    const nextDevice = { ...unchanged, name: "Next team device" };
    const finish = () => request.mockReset();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const path = `/orgs/org/devices/existing/${action === "approve" ? "approve" : "revoke"}`;
    request.mockReset().mockImplementation(async (account, method, route) => {
      if (account === nextScope.account) {
        expect([method, route]).toEqual(["GET", "/orgs/next-org/devices"]);
        return { devices: [nextDevice] };
      }
      expect(account).toBe("fixture");
      if (method === "GET") {
        expect(route).toBe("/orgs/org/devices");
        return { devices: [target, unchanged] };
      }
      expect([method, route]).toEqual(["POST", path]);
      await held;
      if (outcome === "refused") throw { code: "forbidden", status: 403, message: "Current policy refuses this " + action + " decision." };
      throw { code: "upstream_error", status: 503, message: "Fixture device reply lost." };
    });
    const button = (name: string, inNode: ParentNode = root) =>
      [...inNode.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === name);
    const row = (name: string) => [...root.querySelectorAll("tr")].find(r => r.textContent?.includes(name));
    const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
    const click = (name: string, inNode?: ParentNode) => act(() => {
      const b = button(name, inNode);
      if (!b) throw new Error(`Missing button ${name}`);
      b.click();
    });
    setAccount("fixture");
    try {
      await act(() => render(<><Devices /><ConfirmHost /><ToastHost /></>, root));
      const original = await vi.waitFor(() => {
        const r = row(target.name);
        if (!r) throw new Error("Missing current device row");
        return r;
      });
      await click(action === "approve" ? "Approve" : "Deny", original);
      if (action === "deny") await click("Deny device", document.body);
      await vi.waitFor(() => expect(button("Approve", original)?.disabled).toBe(true));
      expect(button("Approve", row(unchanged.name))?.disabled).toBe(false);
      await act(async () => { release(); await held; });
      expect(posts()).toEqual([["fixture", "POST", path, undefined]]);
      expect(request.mock.calls.filter(([, method]) => method === "GET")).toHaveLength(1);
      expect(exactRead).not.toHaveBeenCalled();
      if (outcome === "refused") {
        await vi.waitFor(() => {
          expect(document.body.textContent).toContain("policy refuses this " + action + " decision");
          expect(button("Check device status")).toBeUndefined();
          expect(button("Approve", row(target.name))?.disabled).toBe(false);
        });
        return;
      }
      await vi.waitFor(() => expect(button("Check device status")).toBeDefined());
      expect(button("Approve", row(target.name)!)).toBeUndefined();
      expect(button("Deny", row(target.name)!)).toBeUndefined();
      expect(button("Approve", row(unchanged.name))?.disabled).toBe(false);
      const authPath = "/api/v1/portal/fixture/orgs/org/devices";
      if (outcome === "missing") {
        exactRead.mockRejectedValueOnce({ status: 503, code: "upstream_error", message: "Fixture device list unavailable." });
        await click("Check device status");
        await vi.waitFor(() => expect(root.textContent).toContain("Fixture device list unavailable."));
        expect(root.textContent).toContain("Decision not confirmed.");
      }
      const confirmed = outcome === "missing" ? [{ ...target, id: "replacement" }, unchanged] : [{ ...target, status: outcome }, unchanged];
      let reply!: (value: { devices: typeof confirmed }) => void;
      const checked = new Promise<{ devices: typeof confirmed }>(resolve => { reply = resolve; });
      exactRead.mockReturnValueOnce(checked);
      await click("Check device status");
      expect(button("Checking device status…")?.disabled).toBe(true);
      expect(posts()).toHaveLength(1);
      if (outcome === "rotated") {
        const signal: AbortSignal = exactRead.mock.calls[0]?.[3]?.signal;
        await act(async () => {
          Object.assign(scope, nextScope);
          setAccount(nextScope.account);
          render(<><Devices /><ConfirmHost /><ToastHost /></>, root);
        });
        expect(signal.aborted).toBe(true);
        await vi.waitFor(() => expect(row(nextDevice.name)).toBeDefined());
        await act(async () => { reply({ devices: [{ ...target, status: "pending" }] }); await checked; });
        expect(row(target.name)).toBeUndefined();
        expect(button("Check device status")).toBeUndefined();
        expect(button("Approve", row(nextDevice.name))?.disabled).toBe(false);
        expect(exactRead.mock.calls).toHaveLength(1);
        expect(request.mock.calls).toEqual([
          ["fixture", "GET", "/orgs/org/devices", undefined],
          ["fixture", "POST", path, undefined],
          [nextScope.account, "GET", "/orgs/next-org/devices", undefined],
        ]);
        return;
      }
      await act(async () => { reply({ devices: confirmed }); await checked; });
      const arg = ["GET", authPath, undefined, { cache: "no-store", signal: expect.any(AbortSignal) }];
      expect(exactRead.mock.calls).toEqual(Array.from({ length: outcome === "missing" ? 2 : 1 }, () => arg));
      expect(posts()).toEqual([["fixture", "POST", path, undefined]]);
      expect(request.mock.calls.filter(([, method]) => method === "GET")).toHaveLength(1);
      if (outcome === "missing" || outcome === "unrecognized") {
        expect(root.textContent).toContain("Decision not confirmed.");
        await vi.waitFor(() => expect(button("Check device status")).toBeDefined());
        if (outcome === "unrecognized") expect(button("Approve", row(target.name)!)).toBeUndefined();
      } else {
        await vi.waitFor(() => {
          expect(button("Check device status")).toBeUndefined();
          expect(button("Checking device status…")).toBeUndefined();
        });
        const confirmedRow = row(target.name);
        if (!confirmedRow) throw new Error("Missing newly confirmed device");
        if (outcome === "pending") expect(button("Approve", confirmedRow)?.disabled).toBe(false);
        else {
          expect(button("Approve", confirmedRow)).toBeUndefined();
          expect(button("Deny", confirmedRow)).toBeUndefined();
          expect(confirmedRow.textContent?.toLowerCase()).toContain(outcome);
        }
      }
      expect(button("Approve", row(unchanged.name))?.disabled).toBe(false);
    } finally {
      release();
      await act(() => render(null, root));
      root.remove();
      Object.assign(scope, { account: "fixture", org: "org", user: "admin" });
      setAccount("");
      finish();
    }
  },
);
