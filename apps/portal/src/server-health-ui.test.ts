// @vitest-environment happy-dom
import { request as http } from "node:http";
import { writeFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HealthReport, RestoreReceipt } from "./portal";

const shellViews = vi.hoisted(() => ({ cbs: new Set<(v: boolean) => void>(), drive: (_visible: boolean): void => {} }));
/** What the shell does when it parks or shows this frame: tells `mini.on("visibility")` listeners and the SDK's own frame state. */
const setShown = (visible: boolean) => { shellViews.drive(visible); for (const cb of [...shellViews.cbs]) cb(visible); };
const fixture = vi.hoisted(() => ({
  account: "first", org: "org-one", operator: true, health: vi.fn(), stats: vi.fn(), orgs: vi.fn(), bundle: vi.fn(), export: vi.fn(), record: vi.fn(), download: vi.fn(),
}));
vi.mock("@mini/sdk", async (orig) => {
  const real = await orig<typeof import("@mini/sdk")>();
  const on = (type: string, cb: (v: boolean) => void) => {
    if (type !== "visibility") return () => {};
    shellViews.cbs.add(cb); return () => { shellViews.cbs.delete(cb); };
  };
  // The real `activeInterval` on a mini whose shell is this test, so a park reaches it as a `visibility` message.
  const listeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const deliver = (m: Record<string, unknown>) => { for (const cb of [...listeners]) cb({ mini: 1, ...m }, true); };
  const init = { hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: "dev.test.portal", version: "0.0.0" },
    view: { id: "main", instance: "i1", slot: "pane", params: {} }, context: { workspace: "local:ws_1" }, theme: "dark", settings: {} };
  const shell = real.createMini({
    bridge: {
      parent: { postMessage: (m) => { if ((m as { type?: string })?.type === "hello") queueMicrotask(() => deliver({ type: "init", ...init })); } },
      isTop: false,
      listen: (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    },
    fetch: async () => new Response("{}"),
    root: null,
    document,
  });
  await shell.ready();
  shellViews.drive = (visible) => deliver({ type: "visibility", visible });
  const driven = new Set<PropertyKey>(["visible", "onActive", "activeInterval"]);
  return { ...real, mini: new Proxy(real.mini, {
    get: (target, key, recv) => key === "on" ? on : key === "request" ? (...args: unknown[]) =>
      String(args[1]).endsWith("/catalog/bundle") ? fixture.bundle(...args) : fixture.orgs(...args) : driven.has(key) ? Reflect.get(shell, key) : Reflect.get(target, key, recv),
  }) };
});
vi.mock("./session", async (orig) => ({
  ...(await orig<typeof import("./session")>()),
  useSession: () => ({ account: fixture.account, org: { id: fixture.org }, me: { user: { id: "operator" } }, portalHost: "Fixture Portal", isOperator: fixture.operator, nav: { section: "server", params: {} } }),
}));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  getAccount: () => fixture.account, adminHealth: fixture.health, adminStats: fixture.stats, adminHealthExport: fixture.export, recordRestoreReceipt: fixture.record,
}));
vi.mock("./kitx", async (orig) => ({
  ...(await orig<typeof import("./kitx")>()), downloadText: fixture.download,
}));
const { Server } = await import("./sections/Server");
const root = document.createElement("div");
document.body.append(root);
const health = () => root.querySelector('section[aria-label="Service health"]');
const refresh = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Refresh health");
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const sample = (label: string, ttl = 60_000): HealthReport => ({
  generatedAt: Date.now(), freshWithinMs: ttl, overall: "healthy", attention: [],
  components: [{ id: "test", label, affectedWorkflow: "Service", status: "healthy", observedAt: Date.now(),
    ageMs: 0, detail: "Test component is healthy.", nextCheck: "Check again" }],
});
beforeEach(() => {
  shellViews.cbs.clear();
  fixture.account = "first"; fixture.org = "org-one"; fixture.operator = true;
  fixture.bundle.mockReset().mockResolvedValue({ origins: {}, lastImport: null, highestBundleVersion: null });
  fixture.health.mockReset(); fixture.stats.mockResolvedValue({}); fixture.orgs.mockReset().mockResolvedValue({ orgs: [] }); fixture.export.mockReset(); fixture.record.mockReset(); fixture.download.mockReset().mockReturnValue(true);
});
afterEach(() => { render(null, root); vi.useRealTimers(); vi.restoreAllMocks(); });
const open = async () => { await act(async () => { render(h(Server, {}), root); }); await settle(); };

const directory = () => root.querySelector('section[aria-label="Organisations on this server"]');
const directoryCheck = () => directory()?.querySelector<HTMLButtonElement>("button");
const organisation = (name: string) => ({ id: "o_fixture", name, slug: "fixture", members: 1, createdAt: 1000 });

it("keeps a failed signed-bundle status check visible and retries only that operator's exact read", async () => {
  fixture.health.mockResolvedValue(sample("Healthy"));
  const expected = ["GET", "/api/v1/portal/first/catalog/bundle", undefined, { cache: "no-store" }];
  const catalog = () => root.querySelector('section[aria-label="Private catalog"]');
  const check = () => [...(catalog()?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Check bundle status");
  let finish!: (value: unknown) => void;
  const held = new Promise(resolve => { finish = resolve; });
  fixture.bundle.mockRejectedValueOnce({ status: 503, message: "Waiting for service" })
    .mockResolvedValueOnce({ origins: {} }).mockReturnValueOnce(held);
  try {
    await open();
    expect(catalog()?.textContent, "An unavailable import-status read must leave a visible recovery").toContain("Could not check the last signed-bundle import");
    expect(catalog()?.textContent).not.toContain("No app here");
    expect(fixture.bundle.mock.calls).toEqual([expected]);
    await act(async () => { check()?.click(); });
    await settle();
    expect(catalog()?.textContent).toContain("Could not check the last signed-bundle import");
    expect(catalog()?.textContent).not.toContain("No app here");
    await act(async () => { const button = check(); button?.click(); button?.click(); });
    expect(fixture.bundle.mock.calls).toEqual([expected, expected, expected]);
    expect(catalog()?.textContent).toContain("Checking the last signed-bundle import");
    expect(catalog()?.textContent).not.toContain("No app here");
    await act(async () => { finish({
      origins: { "fixture.notes@2.0.0": {} }, highestBundleVersion: 2,
      lastImport: { outcome: "valid", reason: "Signed import recorded", checkedAt: 1000, packages: [{ appId: "fixture.notes", version: "2.0.0" }] },
    }); });
    await settle();
    expect(catalog()?.textContent).toContain("Signed import recorded");
    expect(catalog()?.textContent).toContain("fixture.notes 2.0.0");
    expect(catalog()?.textContent).not.toContain("Checking");
    expect(fixture.health).toHaveBeenCalledTimes(1);
    expect(fixture.stats).toHaveBeenCalledTimes(1);
    expect(fixture.orgs).toHaveBeenCalledTimes(1);
  } finally { finish({}); }
});

it("checks the organisation directory independently and replaces an unconfirmed result with Retry", async () => {
  fixture.health.mockResolvedValue(sample("Healthy"));
  let release!: (value: unknown) => void;
  const next = new Promise(resolve => { release = resolve; });
  fixture.orgs.mockResolvedValueOnce({ orgs: [] }).mockReturnValueOnce(next)
    .mockRejectedValueOnce({ status: 503, message: "Directory connection interrupted" })
    .mockResolvedValueOnce({ unexpected: [] })
    .mockResolvedValueOnce({ orgs: [organisation("First organisation")] });
  try {
    await open();
    expect(directory()?.textContent ?? "").toContain("No organisations");
    const check = directoryCheck();
    expect(check?.textContent).toBe("Check organisations");
    await act(async () => { check?.click(); check?.click(); });
    expect(fixture.orgs).toHaveBeenCalledTimes(2);
    expect(directory()?.textContent ?? "").not.toContain("No organisations");
    await act(async () => { release({ orgs: [organisation("First organisation")] }); });
    await settle();
    expect(directory()?.textContent ?? "").toContain("First organisation");
    await act(async () => { directoryCheck()?.click(); });
    await settle();
    expect(directory()?.textContent ?? "").toContain("Organisation list unavailable");
    expect(directory()?.textContent ?? "").not.toContain("First organisation");
    expect(directoryCheck()?.textContent).toBe("Retry organisation list");
    await act(async () => { directoryCheck()?.click(); });
    await settle();
    expect(directory()?.textContent ?? "").toContain("Organisation list unavailable");
    expect(directory()?.textContent ?? "").not.toContain("No organisations");
    await act(async () => { directoryCheck()?.click(); });
    await settle();
    expect(directory()?.textContent ?? "").toContain("First organisation");
    expect(fixture.orgs.mock.calls).toEqual(Array.from({ length: 5 }, () =>
      ["GET", "/api/v1/portal/first/admin/orgs", undefined, { cache: "no-store" }]));
    expect(fixture.health).toHaveBeenCalledTimes(1);
    expect(fixture.stats).toHaveBeenCalledTimes(1);
  } finally { release({ orgs: [] }); }
});

it("shows neither a late organisation list from the previous operator account nor a directory for members", async () => {
  fixture.health.mockResolvedValue(sample("Healthy"));
  let release!: (value: unknown) => void;
  fixture.orgs.mockReturnValueOnce(new Promise(resolve => { release = resolve; }))
    .mockResolvedValueOnce({ orgs: [organisation("Second organisation")] });
  try {
    await open();
    fixture.account = "second";
    await open();
    await act(async () => { release({ orgs: [organisation("Previous organisation")] }); });
    expect(directory()?.textContent ?? "").toContain("Second organisation");
    expect(directory()?.textContent ?? "").not.toContain("Previous organisation");
    expect(fixture.orgs.mock.calls.map(([, p]) => p)).toEqual([
      "/api/v1/portal/first/admin/orgs", "/api/v1/portal/second/admin/orgs",
    ]);
    fixture.operator = false;
    await open();
    expect(directory()).toBeNull();
    expect(fixture.orgs).toHaveBeenCalledTimes(2);
  } finally { release({ orgs: [] }); }
});

it("polls after 30 seconds, expires an old healthy report during a held refresh, and never overlaps", async () => {
  vi.useFakeTimers();
  let finish: (v: HealthReport) => void = () => {};
  fixture.health.mockResolvedValueOnce(sample("Original signal", 45_000)).mockImplementationOnce(() => new Promise((r) => { finish = r; }));
  await open();
  expect(health()?.textContent).toContain("Original signal");
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(fixture.health).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(fixture.health).toHaveBeenCalledTimes(2);
  expect(health()?.textContent).toContain("Last report (not current)");
  expect(health()?.textContent).toContain("stale report");
  finish(sample("Fresh signal"));
  await settle();
  expect(health()?.textContent).not.toContain("stale report");
  expect(health()?.textContent).toContain("Fresh signal");
  expect(fixture.export).not.toHaveBeenCalled();
});

it("does not show the previous account's late report or keep data after operator access is refused", async () => {
  let finish: (v: HealthReport) => void = () => {};
  fixture.health.mockImplementation((account) => account === "first" ? new Promise((r) => { finish = r; }) : Promise.resolve(sample("Second Portal")));
  await open();
  fixture.account = "second";
  await open();
  finish(sample("Old Portal"));
  await settle();
  expect(health()?.textContent).toContain("Second Portal");
  expect(health()?.textContent).not.toContain("Old Portal");
  fixture.health.mockRejectedValueOnce({ status: 403, code: "forbidden" });
  await act(async () => { refresh()?.click(); });
  await settle();
  expect(health()?.textContent).toContain("No current health report.");
  expect(health()?.textContent).not.toContain("Second Portal");
});

it("does not poll a hidden view and refreshes promptly when it becomes visible", async () => {
  vi.useFakeTimers();
  const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  fixture.health.mockResolvedValue(sample("Current Portal"));
  await open();
  expect(fixture.health).toHaveBeenCalledTimes(1);
  vis.mockReturnValue("hidden"); hidden.mockReturnValue(true);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(fixture.health).toHaveBeenCalledTimes(1);
  vis.mockReturnValue("visible"); hidden.mockReturnValue(false);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(fixture.health).toHaveBeenCalledTimes(2);
});

it("keeps no poll timer while the shell has the frame parked (document.hidden stays false), and reads once when it is shown", async () => {
  vi.useFakeTimers();
  fixture.health.mockResolvedValue(sample("Current Portal"));
  await open();
  expect(fixture.health).toHaveBeenCalledTimes(1);
  await act(async () => { setShown(false); });
  await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
  expect(document.hidden).toBe(false);
  expect(fixture.health).toHaveBeenCalledTimes(1); // the old gate polled 20 more times here
  await act(async () => { setShown(true); });
  expect(fixture.health).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(fixture.health).toHaveBeenCalledTimes(3);
});

it("does not query server endpoints for a non-operator", async () => {
  fixture.operator = false;
  await open();
  expect(fixture.health).not.toHaveBeenCalled();
  expect(fixture.stats).not.toHaveBeenCalled();
  expect(fixture.orgs).not.toHaveBeenCalled();
});

it.skipIf(!process.env.MINI_P49_PORTAL_BASE)("reflects changing backup evidence on the same screen against a real Portal", async () => {
  const request = (): Promise<HealthReport> => new Promise((resolve, reject) => {
    const url = new URL("/portal/v1/admin/health", process.env.MINI_P49_PORTAL_BASE);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") { reject(new Error("Not a loopback fixture")); return; }
    const req = http(url, { headers: { Authorization: `Bearer ${process.env.MINI_P49_OPERATOR_TOKEN ?? ""}` } }, (res) => {
      let body = "";
      res.on("data", (s) => { body += String(s); });
      res.on("end", () => {
        if (res.statusCode !== 200) reject(new Error(`Fixture Portal returned ${res.statusCode}`));
        else { try { resolve(JSON.parse(body) as HealthReport); } catch (e) { reject(e); } }
      });
    });
    req.on("error", reject);
    req.setTimeout(5000, () => req.destroy(new Error("Fixture Portal timed out")));
    req.end();
  });
  const backup = process.env.MINI_P49_BACKUP_PATH;
  if (!backup) throw new Error("No synthetic backup report path");
  fixture.health.mockImplementation(request);
  await open();
  await vi.waitFor(() => expect(health()?.textContent).toContain("No backup has been recorded."));
  writeFileSync(backup, JSON.stringify({ takenAt: Date.now() - 48 * 60 * 60 * 1000 }));
  await act(async () => { refresh()?.click(); });
  await vi.waitFor(() => expect(health()?.textContent).toContain("The last backup is 48 h old"));
  expect(health()?.textContent).toContain("stale");
  writeFileSync(backup, JSON.stringify({ takenAt: Date.now() }));
  await act(async () => { refresh()?.click(); });
  await vi.waitFor(() => expect(health()?.textContent).toContain("The last backup is 0 h old"));
  expect(fixture.health.mock.calls).toEqual([["first"], ["first"], ["first"]]);
  expect(fixture.export).not.toHaveBeenCalled();
});

it.skipIf(!process.env.MINI_P49_PORTAL_BASE)("distinguishes a stopped subscriber from an outage and recovers on the same screen", async () => {
  const url = (path: string) => {
    const value = new URL(`/portal/v1${path}`, process.env.MINI_P49_PORTAL_BASE);
    if (value.hostname !== "127.0.0.1" || value.protocol !== "http:") throw new Error("Not a loopback fixture");
    return value;
  };
  const operator = process.env.MINI_P49_OPERATOR_TOKEN ?? "";
  const member = process.env.MINI_P49_MEMBER_TOKEN ?? "";
  const org = process.env.MINI_P49_ORG ?? "";
  const request = (token: string): Promise<{ status: number; body: HealthReport }> => new Promise((resolve, reject) => {
    const conn = http(url("/admin/health"), { headers: { Authorization: `Bearer ${token}` } }, (res) => {
      let body = "";
      res.on("data", (s) => { body += String(s); });
      res.on("end", () => {
        try { resolve({ status: res.statusCode ?? 500, body: JSON.parse(body) as HealthReport }); }
        catch (e) { reject(e); }
      });
    });
    conn.on("error", reject);
    conn.setTimeout(5000, () => conn.destroy(new Error("Health request timed out")));
    conn.end();
  });
  const subscribe = (): Promise<() => void> => new Promise((resolve, reject) => {
    const conn = http(url(`/orgs/${org}/events`), { headers: { Authorization: `Bearer ${member}`, Accept: "text/event-stream" } }, (res) => {
      if (res.statusCode !== 200) { res.destroy(); reject(new Error("Fixture subscriber could not connect")); return; }
      let opening = "";
      res.on("data", (s) => {
        opening += String(s);
        if (opening.includes("ready")) {
          opening = "";
          conn.setTimeout(0);
          resolve(() => { res.destroy(); conn.destroy(); });
        }
      });
    });
    conn.on("error", reject);
    conn.setTimeout(5000, () => conn.destroy(new Error("Event stream did not become ready")));
    conn.end();
  });
  expect((await request(member)).status).toBe(403);
  fixture.health.mockImplementation(async () => {
    const r = await request(operator);
    if (r.status !== 200) throw new Error("Fixture operator could not read health");
    return r.body;
  });
  const events = () => [...(health()?.querySelectorAll("tbody tr") ?? [])].find((r) => r.textContent?.includes("Collaboration events"));
  const reload = async () => { await act(async () => { refresh()?.click(); }); };
  let stream = await subscribe();
  try {
    await open();
    await vi.waitFor(() => expect(events()?.textContent).toContain("open and delivering"));
    stream();
    await vi.waitFor(async () => {
      await reload(); await settle();
      expect(events()?.textContent).toContain("No client is subscribed");
    }, { interval: 350, timeout: 23000 });
    expect(events()?.textContent).toContain("stale");
    expect(events()?.textContent).not.toContain("down");
    stream = await subscribe();
    await reload();
    await vi.waitFor(() => expect(events()?.textContent).toContain("open and delivering"));
    expect(events()?.textContent).toContain("healthy");
    expect(fixture.export).not.toHaveBeenCalled();
  } finally { stream(); }
}, 29000);

const restore = () => root.querySelector('section[aria-label="Restore rehearsal"]');
const receipt = {
  backupId: "a".repeat(32), checkedAt: 1_800_000_000_000, outcome: "passed" as const,
  portalBinarySha256: "1".repeat(64), checks: ["archive_identity", "point_in_time_task"],
};

it("does not count an older verified backup or a timestamp-only report as restore evidence", async () => {
  const base = sample("Backup freshness");
  fixture.health.mockResolvedValueOnce(base).mockResolvedValueOnce({
    ...base, restoreProof: { status: "neverRehearsed", currentBackupId: "b".repeat(32), lastRehearsal: receipt, freshWithinMs: 60_000 },
  });
  await open();
  expect(restore()?.textContent).toContain("Restore not verified");
  await act(async () => { refresh()?.click(); });
  await settle();
  expect(restore()?.textContent).toContain("Current backup not rehearsed");
  expect(restore()?.textContent).toContain("Latest rehearsal was for a different backup");
  expect(restore()?.textContent).not.toContain("Restore verified");
  expect(restore()?.textContent).toContain(receipt.backupId);
});

it("does not attach a passing rehearsal to different contents with the same backup ID", async () => {
  fixture.health.mockResolvedValue({ ...sample("Backup checks"), restoreProof: {
    status: "neverRehearsed", currentBackupId: receipt.backupId, lastRehearsal: receipt, freshWithinMs: 60_000,
  } });
  await open();
  expect(restore()?.textContent).toContain("Current backup not rehearsed");
  expect(restore()?.textContent).toContain("Latest rehearsal does not match the current backup");
  expect(restore()?.textContent).toContain("does not verify every team’s work");
});

it("distinguishes stale diagnostics, expired verification and a failed rehearsal", async () => {
  vi.useFakeTimers();
  const base = sample("Backup freshness", 5000);
  const proof = { currentBackupId: receipt.backupId, lastRehearsal: receipt, freshWithinMs: 60_000 };
  fixture.health.mockResolvedValueOnce({ ...base, restoreProof: { ...proof, status: "verified" } })
    .mockImplementationOnce(async () => ({ ...base, generatedAt: Date.now(), restoreProof: { ...proof, status: "stale" } }))
    .mockImplementationOnce(async () => ({ ...base, generatedAt: Date.now(), restoreProof: {
      ...proof, status: "failed", lastRehearsal: { ...receipt, outcome: "failed" },
    } }));
  await open();
  expect(restore()?.textContent).toContain("Restore verified");
  expect(restore()?.textContent).toContain("The saved task version was restored");
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(restore()?.textContent).toContain("Last report only");
  expect(restore()?.textContent).not.toContain("Restore verified");
  await act(async () => { refresh()?.click(); });
  await settle();
  expect(restore()?.textContent).toContain("Restore verification expired");
  await act(async () => { refresh()?.click(); });
  await settle();
  expect(restore()?.textContent).toContain("Restore rehearsal failed");
});

it.skipIf(!process.env.MINI_P84_PORTAL_BASE)("shows a real Portal restore receipt, then the same screen shows a newer unrehearsed backup", async () => {
  const url = new URL("/portal/v1/admin/health", process.env.MINI_P84_PORTAL_BASE);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("Not a loopback fixture");
  const next = process.env.MINI_P84_NEXT_BACKUP_REPORT;
  const reportPath = process.env.MINI_P84_BACKUP_REPORT;
  if (!next || !reportPath) throw new Error("Missing synthetic backup files");
  fixture.health.mockImplementation(() => new Promise((resolve, reject) => {
    const req = http(url, { headers: { Authorization: `Bearer ${process.env.MINI_P84_OPERATOR_TOKEN ?? ""}` } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (v) => { body += v; });
      res.on("end", () => {
        if (res.statusCode !== 200) reject(new Error(`Fixture gave ${res.statusCode}`));
        else { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } }
      });
      res.on("error", reject);
    });
    req.setTimeout(5000, () => req.destroy(new Error("Fixture request timed out")));
    req.on("error", reject);
    req.end();
  }));
  await open();
  await vi.waitFor(() => expect(restore()?.textContent).toContain("Restore verified"));
  expect(restore()?.textContent).toContain("The saved task version was restored");
  expect(restore()?.textContent).toContain(process.env.MINI_P84_REHEARSED_ID);
  writeFileSync(reportPath, next);
  await act(async () => { refresh()?.click(); });
  await vi.waitFor(() => expect(restore()?.textContent).toContain("Current backup not rehearsed"));
  expect(restore()?.textContent).toContain("Latest rehearsal was for a different backup");
  expect(restore()?.textContent).not.toContain("Restore verified");
  expect(fixture.health.mock.calls).toEqual([["first"], ["first"]]);
});

const clickNamed = async (name: string) => {
  const button = [...root.querySelectorAll("button")].find((b) => b.textContent === name);
  if (!button || button.disabled) throw new Error(`Button unavailable: ${name}`);
  await act(async () => { button.click(); });
  await settle();
};
const diagnostic = (label: string) => ({ ...sample(label), kind: "portal-health-export", redacted: true });

it.each(["account", "organisation", "operator role"])("discards a held diagnostic export when the %s changes", async (switching) => {
  fixture.health.mockResolvedValue(sample("Visible health"));
  let finish!: (v: ReturnType<typeof diagnostic>) => void;
  fixture.export.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(diagnostic("Second Portal"));
  await open();
  await clickNamed("Save diagnostic report");
  expect(fixture.export).toHaveBeenCalledExactlyOnceWith("first");
  if (switching === "account") fixture.account = "second";
  else if (switching === "organisation") fixture.org = "org-two";
  else fixture.operator = false;
  await open();
  const staleReport = { ...diagnostic("First Portal"), portalVersion: "9.1.0" };
  await act(async () => { finish(staleReport); });
  await settle();
  expect(fixture.download).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain("Portal server version in this report");

  if (switching === "account") {
    await clickNamed("Save diagnostic report");
    expect(fixture.export.mock.calls).toEqual([["first"], ["second"]]);
    expect(fixture.download).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^portal-health-.*\.json$/), expect.stringContaining("Second Portal"), "application/json");
  }
});

it("shows only the version from an existing confirmed diagnostic download receipt", async () => {
  fixture.health.mockResolvedValue(sample("Visible health"));
  const report = { ...diagnostic("Safe report"), portalVersion: "1.23.4-beta.2+build.5" };
  fixture.export.mockResolvedValueOnce(report)
    .mockRejectedValueOnce(new Error("Fixture diagnostics are offline."))
    .mockResolvedValueOnce({ ...report, portalVersion: "1.2.3\nuntested" })
    .mockResolvedValueOnce(report);
  await open();
  expect(fixture.export).not.toHaveBeenCalled();
  expect(fixture.download).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain("Portal server version in this report");
  await clickNamed("Save diagnostic report");
  expect(root.textContent).toContain("Portal server version in this report: 1.23.4-beta.2+build.5.");
  expect(fixture.download).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^portal-health-.*\.json$/), JSON.stringify(report, null, 2), "application/json");
  await clickNamed("Save diagnostic report");
  expect(root.textContent).toContain("Fixture diagnostics are offline.");
  expect(root.textContent).not.toContain("Portal server version in this report");
  await clickNamed("Save diagnostic report");
  expect(root.textContent).toContain("Diagnostic download started.");
  expect(root.textContent).not.toContain("Portal server version in this report");
  fixture.download.mockReturnValueOnce(false);
  await clickNamed("Save diagnostic report");
  expect(root.textContent).toContain("Could not start the diagnostic download");
  expect(root.textContent).not.toContain("Portal server version in this report");
  expect(fixture.export.mock.calls).toEqual([["first"], ["first"], ["first"], ["first"]]);
  expect(fixture.download).toHaveBeenCalledTimes(3);
});

it("does not save an unmarked report or claim that a refused download was saved", async () => {
  fixture.health.mockResolvedValue(sample("Visible health"));
  fixture.export.mockResolvedValueOnce(sample("Not a redacted export")).mockResolvedValueOnce(diagnostic("Ready to save"));
  await open();
  await clickNamed("Save diagnostic report");
  expect(fixture.download).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Portal did not confirm a redacted diagnostic report");
  fixture.download.mockReturnValueOnce(false);
  await clickNamed("Save diagnostic report");
  expect(root.textContent).toContain("Could not start the diagnostic download");
  expect(root.textContent).not.toContain("Saved the diagnostic report");
});

const enterReceipt = async (text: string) => {
  const field = root.querySelector<HTMLTextAreaElement>("textarea");
  if (!field) throw new Error("Receipt field not open");
  await act(async () => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
};
const reviewReceipt: RestoreReceipt = {
  schemaVersion: 1, backupId: "c".repeat(32), contentSha256: "c".repeat(64),
  checkedAt: 1_800_000_000_000, portalBinarySha256: "b".repeat(64), outcome: "passed",
  checks: ["archive_identity", "isolated_start", "teammate_session", "point_in_time_task"],
};

const reportWithBackup = (label: string, generatedAt = Date.now(), ttl = 60_000): HealthReport => ({
  ...sample(label, ttl), generatedAt, restoreProof: {
    status: "neverRehearsed", currentBackupId: reviewReceipt.backupId, currentBackupContentSha256: reviewReceipt.contentSha256,
    lastRehearsal: null, freshWithinMs: ttl,
  },
});
const healthButton = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);

it("shows an expired health response as history and does not renew it when refreshed", async () => {
  vi.useFakeTimers();
  const old = reportWithBackup("Aged backup report", Date.now() - 61_000);
  fixture.health.mockResolvedValue(old);
  await open();
  expect(health()?.textContent).toContain("Aged backup report");
  expect(health()?.textContent).toContain("Last report (not current)");
  expect(healthButton("Review restore receipt")?.disabled).toBe(true);
  await clickNamed("Refresh health");
  expect(healthButton("Review restore receipt")?.disabled).toBe(true);
  fixture.health.mockResolvedValue(reportWithBackup("Genuinely fresh backup report"));
  await clickNamed("Refresh health");
  expect(health()?.textContent).toContain("Genuinely fresh backup report");
  expect(healthButton("Review restore receipt")?.disabled).toBe(false);
  expect(fixture.record).not.toHaveBeenCalled();
});

it("does not replace a newer health report with one that arrived out of order", async () => {
  vi.useFakeTimers();
  const now = Date.now();
  fixture.health.mockResolvedValueOnce(reportWithBackup("Newest report", now))
    .mockResolvedValueOnce(reportWithBackup("Earlier report", now - 1_000))
    .mockImplementationOnce(async () => reportWithBackup("Later valid report", Date.now()));
  await open();
  await clickNamed("Refresh health");
  expect(health()?.textContent).toContain("Newest report");
  expect(health()?.textContent).not.toContain("Earlier report");
  expect(healthButton("Review restore receipt")?.disabled).toBe(true);
  vi.setSystemTime(now + 1_000);
  await clickNamed("Refresh health");
  expect(health()?.textContent).toContain("Later valid report");
  expect(healthButton("Review restore receipt")?.disabled).toBe(false);
});

it("flags a report too far in the future and never extends the deadline of a repeated report", async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const slightlyAhead = reportWithBackup("Small clock lead", now + 15_000, 20_000);
  fixture.health.mockResolvedValueOnce(reportWithBackup("Implausible time", now + 60_000)).mockResolvedValue(slightlyAhead);
  await open();
  expect(health()?.textContent).toContain("Check the Portal and device clocks");
  expect(healthButton("Review restore receipt")?.disabled).toBe(true);
  await clickNamed("Refresh health");
  expect(healthButton("Review restore receipt")?.disabled).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  await clickNamed("Refresh health");
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(health()?.textContent).toContain("Last report (not current)");
  expect(healthButton("Review restore receipt")?.disabled).toBe(true);
});

it("refuses a reviewed receipt when the report elapsed while its expiry timer was delayed", async () => {
  vi.useFakeTimers();
  const now = Date.now();
  fixture.health.mockResolvedValueOnce(reportWithBackup("Backup report", now, 45_000))
    .mockImplementation(async () => reportWithBackup("New backup report", Date.now()));
  fixture.record.mockResolvedValue({ changed: true });
  await open();
  await clickNamed("Review restore receipt");
  await enterReceipt(JSON.stringify(reviewReceipt));
  await clickNamed("Preview receipt");
  expect(healthButton("Record reviewed receipt")?.disabled).toBe(false);
  vi.setSystemTime(now + 45_001);
  await clickNamed("Record reviewed receipt");
  expect(fixture.record).not.toHaveBeenCalled();
  expect(health()?.textContent).toContain("Refresh health before recording");
  await clickNamed("Refresh health");
  await clickNamed("Record reviewed receipt");
  expect(fixture.record).toHaveBeenCalledExactlyOnceWith("first", reviewReceipt);
});

it("requires a fresh backup check after Portal does not confirm recording a receipt", async () => {
  let finish!: (report: HealthReport) => void;
  const first = reportWithBackup("First report");
  fixture.health.mockResolvedValueOnce(first)
    .mockImplementationOnce(() => new Promise<HealthReport>(resolve => { finish = resolve; }));
  fixture.record.mockRejectedValueOnce(new Error("Connection interrupted"));
  await open();
  await clickNamed("Review restore receipt");
  await enterReceipt(JSON.stringify(reviewReceipt));
  await clickNamed("Preview receipt");
  await clickNamed("Record reviewed receipt");
  expect(health()?.textContent).toContain("Portal did not confirm recording this receipt.");
  expect(fixture.health).toHaveBeenCalledTimes(2);
  expect(healthButton("Record reviewed receipt")?.disabled).toBe(true);
  await act(async () => { healthButton("Record reviewed receipt")?.click(); });
  expect(fixture.record).toHaveBeenCalledTimes(1);

  finish(first);
  await settle();
  expect(healthButton("Record reviewed receipt")?.disabled).toBe(true);
  const newer = reportWithBackup("Current backup report", first.generatedAt + 1);
  newer.restoreProof!.currentBackupId = "d".repeat(32);
  fixture.health.mockResolvedValueOnce(newer);
  await clickNamed("Refresh health");
  expect(health()?.textContent).toContain("This receipt is not for the current backup.");
  expect(healthButton("Record reviewed receipt")?.disabled).toBe(true);
  expect(fixture.record).toHaveBeenCalledTimes(1);
});

it.each(["exact", "different binary", "historical"] as const)("recognizes only an exact current restore receipt in a fresh report (%s)", async (variant) => {
  const first = reportWithBackup("First report");
  const report = reportWithBackup("Rechecked backup", first.generatedAt + 1);
  report.restoreProof!.status = variant === "historical" ? "neverRehearsed" : "verified";
  report.restoreProof!.lastRehearsal = {
    backupId: reviewReceipt.backupId, checkedAt: reviewReceipt.checkedAt, outcome: reviewReceipt.outcome,
    portalBinarySha256: variant === "different binary" ? "f".repeat(64) : reviewReceipt.portalBinarySha256,
    checks: [...reviewReceipt.checks].sort(),
  };
  fixture.health.mockResolvedValueOnce(first).mockResolvedValueOnce(report);
  fixture.record.mockRejectedValueOnce(new Error("Confirmation interrupted"));
  await open();
  await clickNamed("Review restore receipt");
  await enterReceipt(JSON.stringify(reviewReceipt));
  await clickNamed("Preview receipt");
  await clickNamed("Record reviewed receipt");
  const confirmed = "Portal reports this exact restore receipt was recorded.";
  if (variant === "exact") {
    expect(health()?.textContent).toContain(confirmed);
    expect(health()?.textContent).not.toContain("did not confirm recording");
    expect(healthButton("Record reviewed receipt")?.disabled).toBe(true);
    await act(async () => { healthButton("Record reviewed receipt")?.click(); });
  } else {
    expect(health()?.textContent).not.toContain(confirmed);
    expect(health()?.textContent).toContain("did not confirm recording");
  }
  expect(fixture.record).toHaveBeenCalledTimes(1);
});

it("previews the latest restore receipt but never records a superseded review", async () => {
  fixture.health.mockResolvedValue(reportWithBackup("Backup checks", Date.now()));
  fixture.record.mockResolvedValue({ changed: true });
  await open();
  await clickNamed("Review restore receipt");
  const textarea = root.querySelector<HTMLTextAreaElement>('section[aria-label="Record restore receipt"] textarea');
  if (!textarea) throw new Error("Restore receipt editor missing");
  const replace = (receipt: RestoreReceipt) => {
    textarea.value = JSON.stringify(receipt);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const next = { ...reviewReceipt, portalBinarySha256: "a".repeat(64) };
  await enterReceipt(JSON.stringify(reviewReceipt));
  await act(() => { replace(next); healthButton("Preview receipt")?.click(); });
  expect(root.querySelector('[aria-label="Restore receipt preview"]')?.textContent).toContain(next.portalBinarySha256);
  const earlierRecord = healthButton("Record reviewed receipt");
  if (!earlierRecord || earlierRecord.disabled) throw new Error("Missing record control");
  await act(() => { replace(reviewReceipt); earlierRecord.click(); });
  expect(fixture.record).not.toHaveBeenCalled();
  await clickNamed("Preview receipt");
  const record = healthButton("Record reviewed receipt");
  if (!record || record.disabled) throw new Error("Missing reviewed record control");
  await act(() => { healthButton("Cancel receipt")?.click(); record.click(); });
  expect(fixture.record).not.toHaveBeenCalled();
  await clickNamed("Review restore receipt");
  await enterReceipt(JSON.stringify(next));
  await clickNamed("Preview receipt");
  await clickNamed("Record reviewed receipt");
  expect(fixture.record).toHaveBeenCalledExactlyOnceWith("first", next);
});

it("reviews locally, rejects extra fields, and discards a confirmation on account switch", async () => {
  fixture.health.mockResolvedValue({ ...sample("Backup checks"), restoreProof: {
    status: "neverRehearsed", currentBackupId: reviewReceipt.backupId, lastRehearsal: null, freshWithinMs: 60_000,
  } });
  await open();
  await clickNamed("Review restore receipt");
  await enterReceipt(JSON.stringify({ ...reviewReceipt, privateNote: "Do not transfer" }));
  await clickNamed("Preview receipt");
  expect(root.textContent).toContain("Use a supported restore receipt");
  expect(fixture.record).not.toHaveBeenCalled();
  await enterReceipt(JSON.stringify({ ...reviewReceipt, backupId: "d".repeat(32) }));
  await clickNamed("Preview receipt");
  expect(root.textContent).toContain("This receipt is not for the current backup.");
  expect([...root.querySelectorAll("button")].find((b) => b.textContent === "Record reviewed receipt")?.disabled).toBe(true);
  await enterReceipt(JSON.stringify(reviewReceipt));
  await clickNamed("Preview receipt");
  expect(root.querySelector('[aria-label="Restore receipt preview"]')?.textContent).toContain("Teammate session still worked");
  expect(fixture.record).not.toHaveBeenCalled();
  fixture.account = "second";
  await open();
  expect(root.querySelector('[aria-label="Restore receipt preview"]')).toBeNull();
  expect(fixture.record).not.toHaveBeenCalled();
});

it.each(["id", "contents"])("waits for refreshed backup %s before letting the operator record a receipt", async (changed) => {
  const reportFor = (backupId: string, currentBackupContentSha256: string): HealthReport => ({ ...sample("Backup checks"), restoreProof: {
    status: "neverRehearsed", currentBackupId: backupId, currentBackupContentSha256, lastRehearsal: null, freshWithinMs: 60_000,
  } });
  let finish = (_report: HealthReport) => {};
  const refreshed = new Promise<HealthReport>((resolve) => { finish = resolve; });
  const nextId = changed === "id" ? "d".repeat(32) : reviewReceipt.backupId;
  const nextDigest = "d".repeat(64);
  fixture.health.mockResolvedValue(reportFor(nextId, nextDigest))
    .mockResolvedValueOnce(reportFor(reviewReceipt.backupId, reviewReceipt.contentSha256)).mockReturnValueOnce(refreshed);
  fixture.record.mockResolvedValue({ changed: true });
  await open();
  await clickNamed("Review restore receipt");
  await enterReceipt(JSON.stringify(reviewReceipt));
  await clickNamed("Preview receipt");
  await clickNamed("Refresh health");
  try {
    const record = [...root.querySelectorAll("button")].find((b) => b.textContent === "Record reviewed receipt");
    expect(record?.disabled).toBe(true);
    await act(async () => { record?.click(); });
    expect(fixture.record).not.toHaveBeenCalled();
  } finally {
    finish(reportFor(nextId, nextDigest));
    await settle();
  }
  expect(root.textContent).toContain("This receipt is not for the current backup.");
  expect(fixture.record).not.toHaveBeenCalled();
  const nextReceipt = { ...reviewReceipt, backupId: nextId, contentSha256: nextDigest };
  await enterReceipt(JSON.stringify(nextReceipt));
  await clickNamed("Preview receipt");
  await clickNamed("Record reviewed receipt");
  expect(fixture.record).toHaveBeenCalledExactlyOnceWith("first", nextReceipt);
});

it.skipIf(!process.env.MINI_P84_REVIEW_RECEIPT)("records an actual restore receipt only after review and explicit confirmation", async () => {
  const base = process.env.MINI_P84_PORTAL_BASE;
  const token = process.env.MINI_P84_OPERATOR_TOKEN;
  const doc = JSON.parse(process.env.MINI_P84_REVIEW_RECEIPT ?? "{}") as RestoreReceipt;
  const request = <T,>(method: string, route: string, body?: RestoreReceipt): Promise<T> => new Promise((resolve, reject) => {
    const url = new URL(`/portal/v1${route}`, base);
    if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") throw new Error("Not a loopback fixture");
    const req = http(url, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { data += c; });
      res.on("end", () => {
        if (res.statusCode !== 200) reject({ status: res.statusCode, code: "fixture_refused" });
        else { try { resolve(JSON.parse(data) as T); } catch (e) { reject(e); } }
      });
      res.on("error", reject);
    });
    req.setTimeout(5000, () => req.destroy(new Error("Receipt fixture timed out")));
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  const replayFixture = process.env.MINI_P166_HEALTH_REPLAY;
  const replay = replayFixture ? JSON.parse(replayFixture) as {
    path: string; nextEvidence: object; nextReceipt: RestoreReceipt;
  } : undefined;
  const readHealth = () => request<HealthReport>("GET", "/admin/health");
  const earlierReport = replay ? await readHealth() : undefined;
  let replayEarlier = false;
  fixture.health.mockImplementation(() => replayEarlier && earlierReport ? Promise.resolve(earlierReport) : readHealth());
  if (earlierReport) fixture.health.mockResolvedValueOnce(earlierReport);
  fixture.record.mockImplementation((account, body: RestoreReceipt) => {
    expect(account).toBe("first");
    return request<{ changed: boolean }>("POST", "/admin/health/restore-proof", body);
  });
  await open();
  await vi.waitFor(() => expect(restore()?.textContent).toContain("Current backup not rehearsed"));
  await clickNamed("Review restore receipt");
  await enterReceipt(JSON.stringify(doc));
  await clickNamed("Preview receipt");
  expect(restore()?.textContent).not.toContain("Restore verified");
  expect(fixture.record).not.toHaveBeenCalled();
  await clickNamed("Cancel receipt");
  expect(fixture.record).not.toHaveBeenCalled();

  await clickNamed("Review restore receipt");
  await enterReceipt(JSON.stringify(doc));
  await clickNamed("Preview receipt");
  expect(root.querySelector('[aria-label="Restore receipt preview"]')?.textContent).toContain(doc.backupId);
  if (replay && earlierReport) {
    expect(earlierReport.restoreProof?.currentBackupId).toBe(doc.backupId);
    writeFileSync(replay.path, JSON.stringify(replay.nextEvidence));
    expect((await readHealth()).restoreProof?.currentBackupId).toBe(replay.nextReceipt.backupId);
    // Replay the actual earlier response unchanged. Move only the client clock; Portal keeps real time.
    const clock = vi.spyOn(Date, "now").mockReturnValue(earlierReport.generatedAt + 6 * 60_000);
    replayEarlier = true;
    try {
      await clickNamed("Refresh health");
      expect(health()?.textContent).toContain("Last report (not current)");
      expect(restore()?.textContent).toContain(doc.backupId);
      expect(healthButton("Record reviewed receipt")?.disabled).toBe(true);
      await act(async () => healthButton("Record reviewed receipt")?.click());
      expect(fixture.record).not.toHaveBeenCalled();
    } finally { replayEarlier = false; clock.mockRestore(); }
    await clickNamed("Refresh health");
    await vi.waitFor(() => expect(restore()?.textContent).toContain(replay.nextReceipt.backupId));
    expect(root.textContent).toContain("This receipt is not for the current backup.");
    expect(healthButton("Record reviewed receipt")?.disabled).toBe(true);
    await enterReceipt(JSON.stringify(replay.nextReceipt));
    await clickNamed("Preview receipt");
  }
  await clickNamed("Record reviewed receipt");
  await vi.waitFor(() => expect(restore()?.textContent).toContain("Restore verified"));
  expect(fixture.record.mock.calls).toEqual([["first", replay?.nextReceipt ?? doc]]);
  expect(root.textContent).toContain("Restore receipt recorded.");
});

if (process.env.MINI_P49_EXPORT_FIRST && process.env.MINI_P49_EXPORT_SECOND) {
  it("saves only the current operator’s report across two real Portals", async () => {
    let ready!: () => void;
    let release!: () => void;
    const arrived = new Promise<void>(resolve => { ready = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    const reports: Record<string, HealthReport & { kind: string; redacted: boolean }> = {};
    fixture.health.mockResolvedValue(sample("Synthetic panel health"));
    fixture.export.mockImplementation(async (account: string) => {
      const first = account === "first";
      const base = first ? process.env.MINI_P49_EXPORT_FIRST : process.env.MINI_P49_EXPORT_SECOND;
      const token = first ? process.env.MINI_P49_EXPORT_FIRST_TOKEN : process.env.MINI_P49_EXPORT_SECOND_TOKEN;
      const endpoint = new URL("/portal/v1/admin/health/export", base);
      if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || !endpoint.port || !token) throw new Error("Not a loopback fixture");
      const report = await new Promise<(typeof reports)[string]>((resolve, reject) => {
        const req = http(endpoint, { headers: { Authorization: `Bearer ${token}` } }, res => {
          let bytes = "";
          res.setEncoding("utf8"); res.on("data", part => { bytes += part; });
          res.on("end", () => {
            try { res.statusCode === 200 ? resolve(JSON.parse(bytes)) : reject(new Error("Portal refused the export")); }
            catch (e) { reject(e); }
          });
        });
        req.setTimeout(2000, () => req.destroy(new Error("Loopback report timed out")));
        req.on("error", reject); req.end();
      });
      reports[account] = report;
      if (first) { ready(); await held; }
      return report;
    });

    await open();
    await clickNamed("Save diagnostic report");
    await arrived;
    try {
      expect(fixture.download).not.toHaveBeenCalled();
      expect([...root.querySelectorAll("button")].find(b => b.textContent === "Preparing report…")?.disabled).toBe(true);
      fixture.account = "second";
      await open();
    } finally {
      await act(async () => { release(); });
    }
    await settle();
    expect(fixture.download).not.toHaveBeenCalled();
    await clickNamed("Save diagnostic report");
    await vi.waitFor(() => expect(fixture.download).toHaveBeenCalledTimes(1));
    const saved = JSON.parse(fixture.download.mock.calls[0]?.[1]);
    expect(saved).toEqual(reports.second);
    expect(saved).toMatchObject({ kind: "portal-health-export", redacted: true });
    expect(saved.components.find((component: { id: string }) => component.id === "backup").detail).toContain("2 h old");
    expect(reports.first?.components.find(component => component.id === "backup")?.detail).toContain("72 h old");
    expect(fixture.export.mock.calls).toEqual([["first"], ["second"]]);
    expect(root.textContent).toContain("Diagnostic download started.");
  });
}
