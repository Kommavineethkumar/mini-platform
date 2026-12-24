// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { EnvironmentView, LinkState } from "../api/client";

type Win = Window & { __MINI__?: unknown; ipc?: unknown; __MINI_SHELL__?: { environmentResult?: (r: unknown) => boolean } };
const w = window as Win;
const LOCAL = { id: "local", name: "This Mac", kind: "local", link: { state: "connected" } } as const;
const remote = (link: LinkState): EnvironmentView => ({ id: "env_1", name: "Studio", kind: "remote", link });

let post: ReturnType<typeof vi.fn>;
let apiEnvironments: ReturnType<typeof vi.fn>;

/** A fresh module per test: the signals, the pending switch and the poll loop all live at module level. */
async function load(opts: { desktop?: boolean; environment?: unknown } = {}) {
  const desktop = opts.desktop ?? true;
  w.__MINI__ = { token: "t", hostUrl: "http://h", desktop, ...(opts.environment ? { environment: opts.environment } : {}) };
  w.ipc = desktop ? { postMessage: post } : undefined;
  vi.resetModules();
  vi.doMock("../api/client", async (orig) => ({ ...await orig<typeof import("../api/client")>(), api: { environments: apiEnvironments } }));
  return import("./environments");
}

// The first load reads and compiles the whole module tree. On a busy machine that alone takes longer than one test may.
beforeAll(async () => { await import("./environments"); }, 60_000);
beforeEach(() => {
  vi.useFakeTimers();
  post = vi.fn();
  apiEnvironments = vi.fn().mockResolvedValue({ environments: [LOCAL] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock("../api/client");
  delete w.__MINI__;
  delete w.ipc;
  delete w.__MINI_SHELL__;
});

test("current is local when __MINI__ has no environment", async () => {
  const m = await load();
  expect(m.current.value).toEqual({ id: "local", name: "This computer", kind: "local" });
});

test("current reads the environment from __MINI__", async () => {
  const env = { id: "env_1", name: "Studio", kind: "remote" };
  const m = await load({ environment: env });
  expect(m.current.value).toEqual(env);
});

test("currentLink follows the list for a remote and is connected for local", async () => {
  const local = await load();
  expect(local.currentLink.value).toEqual({ state: "connected" });
  const m = await load({ environment: { id: "env_1", name: "Studio", kind: "remote" } });
  expect(m.currentLink.value).toEqual({ state: "connecting" });
  m.environments.value = [LOCAL, remote({ state: "offline" })];
  expect(m.currentLink.value).toEqual({ state: "offline" });
});

test("linkLabel maps each state", async () => {
  const m = await load();
  const cases: [LinkState, string][] = [
    [{ state: "connected" }, "connected"],
    [{ state: "connecting" }, "connecting…"],
    [{ state: "offline" }, "offline"],
    [{ state: "revoked" }, "pair again"],
    [{ state: "mismatch", message: "Update the other Mini." }, "update needed"],
    [{ state: "port-in-use", port: 7430 }, "port in use"],
  ];
  for (const [link, label] of cases) expect(m.linkLabel(link)).toBe(label);
});

test("switchEnvironment posts environment.switch and resolves with the desktop's result", async () => {
  const m = await load();
  const result = m.switchEnvironment("env_1");
  expect(post).toHaveBeenCalledWith(JSON.stringify({ type: "environment.switch", id: "env_1" }));
  expect(w.__MINI_SHELL__?.environmentResult?.({ ok: false, code: "port_in_use", message: "Taken." })).toBe(true);
  await expect(result).resolves.toEqual({ ok: false, code: "port_in_use", message: "Taken." });
  const next = m.switchEnvironment("env_2");
  w.__MINI_SHELL__?.environmentResult?.({ ok: true });
  await expect(next).resolves.toEqual({ ok: true });
});

test("switchEnvironment to the current environment still reaches the desktop", async () => {
  // The window may be mid-restore to another environment (or its restore failed): only the desktop knows.
  const m = await load();
  const result = m.switchEnvironment("local");
  expect(post).toHaveBeenCalledWith(JSON.stringify({ type: "environment.switch", id: "local" }));
  w.__MINI_SHELL__?.environmentResult?.({ ok: true });
  await expect(result).resolves.toEqual({ ok: true });
});

test("outside the desktop, the current environment is ok and another fails, posting nothing", async () => {
  const m = await load({ desktop: false });
  await expect(m.switchEnvironment("local")).resolves.toEqual({ ok: true });
  await expect(m.switchEnvironment("env_1")).resolves.toMatchObject({ ok: false, code: "failed" });
  expect(post).not.toHaveBeenCalled();
});

test("a newer switch settles the older one as superseded", async () => {
  const m = await load();
  const older = m.switchEnvironment("env_1");
  const newer = m.switchEnvironment("env_2");
  await expect(older).resolves.toEqual({ ok: false, code: "superseded", message: "" });
  expect(post).toHaveBeenCalledTimes(2);
  w.__MINI_SHELL__?.environmentResult?.({ ok: true });
  await expect(newer).resolves.toEqual({ ok: true });
});

test("a result with nothing pending is ignored", async () => {
  const m = await load();
  expect(w.__MINI_SHELL__?.environmentResult?.({ ok: true })).toBe(false);
  const result = m.switchEnvironment("env_1");
  w.__MINI_SHELL__?.environmentResult?.({ ok: true });
  await expect(result).resolves.toEqual({ ok: true });
  expect(w.__MINI_SHELL__?.environmentResult?.({ ok: false, code: "failed", message: "late" })).toBe(false);
});

test("environmentsAvailable is false without the desktop bridge", async () => {
  expect((await load({ desktop: false })).environmentsAvailable.value).toBe(false);
  expect((await load()).environmentsAvailable.value).toBe(true);
});

test("a failed refresh keeps the last list", async () => {
  const m = await load();
  await m.refreshEnvironments();
  expect(m.environments.value).toEqual([LOCAL]);
  apiEnvironments.mockRejectedValueOnce(new Error("down"));
  await m.refreshEnvironments();
  expect(m.environments.value).toEqual([LOCAL]);
});

test("polling runs while the menu is open and stops when it closes", async () => {
  const m = await load();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(apiEnvironments).not.toHaveBeenCalled();
  m.setEnvironmentMenuOpen(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(apiEnvironments).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(apiEnvironments).toHaveBeenCalledTimes(2);
  m.setEnvironmentMenuOpen(false);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(apiEnvironments).toHaveBeenCalledTimes(2);
});

test("polling is faster while the current remote is not connected", async () => {
  apiEnvironments.mockResolvedValue({ environments: [LOCAL, remote({ state: "offline" })] });
  await load({ environment: { id: "env_1", name: "Studio", kind: "remote" } });
  await vi.advanceTimersByTimeAsync(0);
  const start = apiEnvironments.mock.calls.length;
  await vi.advanceTimersByTimeAsync(4000);
  expect(apiEnvironments.mock.calls.length - start).toBe(2);
});

test("polling never runs off the desktop", async () => {
  const off = await load({ desktop: false, environment: { id: "env_1", name: "Studio", kind: "remote" } });
  off.setEnvironmentMenuOpen(true);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(apiEnvironments).not.toHaveBeenCalled();
});
