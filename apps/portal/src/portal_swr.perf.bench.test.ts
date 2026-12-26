// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { requestMock } = vi.hoisted(() => ({
  requestMock: vi.fn(),
}));

vi.mock("./host", async (orig) => {
  const actual = await orig<typeof import("./host")>();
  return {
    ...actual,
    mini: {
      portal: {
        request: requestMock,
      },
    },
  };
});

import { clearPortalGetCache, me, messageById, orgTasks, people, setAccount, withFreshPortalReads } from "./portal";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Wave 5 Portal SWR & in-flight dedup guards", () => {
  beforeEach(() => {
    requestMock.mockReset();
    clearPortalGetCache();
    setAccount("acct_bench");
    try { sessionStorage.clear(); } catch { /* noop */ }
  });
  afterEach(() => {
    clearPortalGetCache();
    setAccount("");
  });

  it("asks for one message each time, so a correction is seen at once", async () => {
    const says = (body: string) => ({ message: { id: "m9", conversation: "c7", seq: 4, from: "user:bea", body, mentions: [], hops: 0, at: 4 } });
    requestMock.mockResolvedValueOnce(says("Monday")).mockResolvedValueOnce(says("Tuesday"));
    expect((await messageById("acct_bench", "org1", "c7", "m9"))?.body).toBe("Monday");
    expect((await messageById("acct_bench", "org1", "c7", "m9"))?.body).toBe("Tuesday");
  });

  it("keeps a late pre-invalidation success out of the current cache", async () => {
    let finish!: (value: unknown) => void;
    const held = new Promise(resolve => { finish = resolve; });
    const current = { user: { id: "current" }, orgs: [] };
    requestMock.mockReturnValueOnce(held).mockResolvedValueOnce(current);

    const older = me();
    window.dispatchEvent(new CustomEvent("mini:portal.invalidate"));
    const newer = me();
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(await newer).toEqual(current);
    finish({ user: { id: "older" }, orgs: [] });
    await older;
    expect(await me()).toEqual(current);
    expect(requestMock).toHaveBeenCalledTimes(2);
  });

  it("invalidates pending reads only for the named account, without breaking deduplication", async () => {
    let finishOld!: (value: unknown) => void, finishNew!: (value: unknown) => void;
    const old = new Promise(resolve => { finishOld = resolve; });
    const replacement = new Promise(resolve => { finishNew = resolve; });
    requestMock.mockReturnValueOnce(old).mockReturnValueOnce(old).mockReturnValueOnce(replacement);

    const first = me("a");
    const other = me("b");
    clearPortalGetCache("a");
    const current = me("a");
    const shared = me("b");
    expect(requestMock.mock.calls.map(([account]) => account)).toEqual(["a", "b", "a"]);
    finishOld({ orgs: [] });
    await Promise.all([first, other, shared]);

    // Finishing the old read must neither populate a's cache nor detach its replacement.
    const joined = me("a");
    const latest = { user: { id: "latest" }, orgs: [] };
    finishNew(latest);
    expect(await Promise.all([current, joined])).toEqual([latest, latest]);
    expect(await me("b")).toEqual({ orgs: [] });
    expect(requestMock).toHaveBeenCalledTimes(3);
  });

  it("deduplicates concurrent GETs and serves sub-ms SWR cache hits on revisit", async () => {
    let calls = 0;
    requestMock.mockImplementation(async (_acct: string, method: string, path: string) => {
      calls++;
      await delay(40);
      if (path.includes("tasks")) return [{ id: "t1", title: "Ship Wave 5" }];
      if (path.includes("people")) return [{ id: "u1", name: "Ada" }];
      return { ok: true, method, path };
    });

    // 1) Concurrent duplicate calls share one in-flight request.
    const tDup0 = performance.now();
    await Promise.all([
      orgTasks("org_1"),
      orgTasks("org_1"),
      orgTasks("org_1"),
    ]);
    const dupMs = performance.now() - tDup0;
    const callsAfterDup = calls;
    expect(callsAfterDup).toBe(1);

    // 2) First load of second resource.
    const tRev0 = performance.now();
    await Promise.all([
      orgTasks("org_1"),
      people("org_1"),
    ]);
    const cold2Ms = performance.now() - tRev0;
    expect(calls).toBe(2);

    // 3) Revisit (Home -> Projects -> Home) hits SWR cache in sub-ms with 0 network calls.
    const tRev1 = performance.now();
    await Promise.all([
      orgTasks("org_1"),
      people("org_1"),
    ]);
    const revisitMs = performance.now() - tRev1;

    console.log(
      `[WAVE5 GUARD portal/SWR] concurrent3Calls=${callsAfterDup} dupMs=${dupMs.toFixed(2)} cold2Ms=${cold2Ms.toFixed(2)} revisitMs=${revisitMs.toFixed(2)} totalCalls=${calls}`
    );
    expect(calls).toBe(2);
    expect(revisitMs).toBeLessThan(10);

    // 4) Explicit reload (withFreshPortalReads) and mini:portal.invalidate bypass/clear cache.
    await withFreshPortalReads(() => orgTasks("org_1"));
    expect(calls).toBe(3);

    window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } }));
    await orgTasks("org_1");
    expect(calls).toBe(4);
  });
});
