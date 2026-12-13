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

import { clearPortalGetCache, orgTasks, people, setAccount, withFreshPortalReads } from "./portal";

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
