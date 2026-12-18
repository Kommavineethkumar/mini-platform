// The Browser's own question about using a person's tab must end before the host stops waiting for the Browser (30 s), or the
// agent hears only "Browser did not answer", and a late yes would close tabs after the step was reported as failed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCESS_WAIT_MS, accessRequests, accessTuning, requirePersonalAccess, revokeAccess } from "./access";
import type { Tab } from "./core/types";

vi.mock("./mini", () => ({ mini: { cap: vi.fn(async () => ({})) } }));

const HOST_WAIT_MS = 30_000;
const tab = { id: "t_b", url: "https://mine.example/", title: "Mine" } as Tab;

afterEach(() => { revokeAccess(); accessRequests.value = []; accessTuning.waitMs = ACCESS_WAIT_MS; vi.useRealTimers(); });

describe("the question about the person's own tab", () => {
  it("ends before the host gives up on the call", () => {
    expect(ACCESS_WAIT_MS).toBeLessThan(HOST_WAIT_MS);
    expect(accessTuning.waitMs).toBe(ACCESS_WAIT_MS);
  });

  it("when nobody answers, tells the agent who to ask, where and what to choose", async () => {
    vi.useFakeTimers();
    const p = requirePersonalAccess(tab, "run_x").then(() => { throw new Error("it should not have been allowed"); }, (e: { code: string; message: string }) => e);
    await vi.advanceTimersByTimeAsync(ACCESS_WAIT_MS + 1);
    const err = await p;
    expect(err.code).toBe("request_expired");
    expect(err.message).toMatch(/open the Browser/i);
    expect(err.message).toMatch(/Allow for this task/);
    expect(err.message).toMatch(/try again/i);
    expect(accessRequests.value).toHaveLength(0);
  });
});
