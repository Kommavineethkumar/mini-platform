// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import { ConfirmHost, ToastHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";
import { Devices } from "./sections/Devices";

const { request, refreshBadges, scope } = vi.hoisted(() => ({ request: vi.fn(), refreshBadges: vi.fn(async () => {}), scope: { account: "fixture", org: "org", user: "admin" } }));
vi.mock("./session", () => ({ useSession: () => ({
  account: scope.account, me: { user: { id: scope.user } }, org: { id: scope.org, name: "Fixture Portal" }, role: "admin", refreshBadges, nameOf: () => "Teammate",
}) }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { portal: { request } } }));

beforeEach(() => clearPortalGetCache());

it("shows a waiting device once, above the list, and approves it once", async () => {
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
    await vi.waitFor(() => expect(approvals()).toHaveLength(2));
    // Every device waits: they stand once, with no empty list under them.
    expect(root.textContent?.match(/first/g)).toHaveLength(1);
    expect(root.querySelector("table")).toBeNull();
    expect(root.textContent).toContain("2 waiting for approval");
    const [first, other] = approvals();
    expect(first.getAttribute("aria-label")).toBe("Approve first");
    await act(() => { first.click(); first.click(); });
    expect(posts()).toEqual(["/orgs/org/devices/first/approve"]);
    expect(first.disabled).toBe(true);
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
    await vi.waitFor(() => expect(buttons("Approve")).toHaveLength(1));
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
    await vi.waitFor(() => expect(buttons("Approve")).toHaveLength(2));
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
    await vi.waitFor(() => expect(approvals()).toHaveLength(1));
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
    expect(buttons("Approve")).toHaveLength(1);
    expect(posts()).toHaveLength(0);
    // The other device is in the list, and the count says what each number is of.
    expect(root.textContent).toContain("1 waiting for approval · 1 other device");
    const [waiting] = buttons("Approve");
    await act(() => { waiting.click(); waiting.click(); });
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
    devices = [...devices, { id: "b", name: "Beta", ownerName: "Teammate", userId: "b", os: "Linux", miniVersion: "1", status: "revoked" }];
    await act(() => render(<Devices />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Beta"));
    expect(root.querySelector('[aria-label="Filter"]')).not.toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
    request.mockReset();
  }
});

it("finds a device by its name, owner or OS once the list is long", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const devices = ["Studio iMac", "Ana laptop", "Field phone", "Desk PC", "Spare Mac", "Old tablet"].map((name, i) => ({ id: `d${i}`, name, ownerName: i === 2 ? "Rosa" : "Teammate", userId: `u${i}`, os: i === 3 ? "Windows" : "macOS", miniVersion: "1", status: "approved" }));
  request.mockImplementation(async () => ({ devices }));
  setAccount("fixture");
  try {
    await act(() => render(<Devices />, root));
    const field = await vi.waitFor(() => { const f = root.querySelector<HTMLInputElement>("input[aria-label='Find a device']"); if (!f) throw new Error("no field"); return f; });
    const names = () => [...root.querySelectorAll("tbody b")].map((b) => b.textContent);
    await act(() => { field.value = "rosa"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(names()).toEqual(["Field phone"]);
    await act(() => { field.value = "windows"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(names()).toEqual(["Desk PC"]);
    await act(() => { field.value = "zzz"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain("No devices match");
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("puts one person's waiting devices together, approves all after one question, and points out a name already in use", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const device = (id: string, name: string, userId: string, status = "pending") => ({ id, name, userId, ownerName: userId === "ben" ? "Ben" : "Cleo", os: "macOS", miniVersion: "1", status });
  const devices = [device("a", "Laptop", "ben"), device("b", "Tablet", "ben"), device("c", "Cleo's laptop", "cleo"), device("d", "laptop", "ben", "approved")];
  request.mockImplementation(async (_account, method, path) => {
    if (method !== "POST") return { devices: devices.map((d) => ({ ...d })) };
    const target = devices.find((d) => path.endsWith(`/${d.id}/approve`));
    if (!target || target.id === "b") throw new Error("Fixture refusal");
    target.status = "approved";
    return {};
  });
  const buttons = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label);
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST").map(([, , path]) => path);
  setAccount("fixture");
  try {
    await act(() => render(<><Devices /><ConfirmHost /><ToastHost /></>, root));
    await vi.waitFor(() => expect(buttons("Approve")).toHaveLength(3));
    // Cleo has one device, so there is nothing to approve together.
    expect(buttons("Approve all").map((b) => b.getAttribute("aria-label"))).toEqual(["Approve all devices for Ben"]);
    expect(root.textContent?.match(/already uses a device with this name/g)).toHaveLength(1);
    await act(() => buttons("Approve all")[0].click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("Laptop, Tablet. Ben can then use Fixture Portal on each of them."));
    expect(posts()).toEqual([]);
    await act(async () => buttons("Approve all").at(-1)?.click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("1 of 2 devices approved. Try again for the rest."));
    expect(posts()).toEqual(["/orgs/org/devices/a/approve", "/orgs/org/devices/b/approve"]);
    // The one that was refused keeps waiting, on its own now.
    await vi.waitFor(() => expect(buttons("Approve").map((b) => b.getAttribute("aria-label"))).toEqual(["Approve Tablet", "Approve Cleo's laptop"]));
    expect(buttons("Approve all")).toEqual([]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});
