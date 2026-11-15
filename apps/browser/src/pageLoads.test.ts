import { describe, expect, it } from "vitest";
import { PageLoads } from "./pageLoads";

describe("load fencing", () => {
  it("rejects old host versions and accepts current ones", () => {
    const loads = new PageLoads();
    expect(loads.accepts("a", 5)).toBe(true);
    expect(loads.accepts("a", 4)).toBe(false);
    expect(loads.accepts("a", 5)).toBe(true);
    loads.resetHost("a"); expect(loads.accepts("a", 1)).toBe(true);
  });
  it("does not confuse idle with the next document load", async () => {
    const loads = new PageLoads();
    loads.begin("a");
    const idle = loads.wait("a", false, 100), next = loads.wait("a", true, 20);
    loads.finish("a", false);
    expect(await idle).toBe(true); expect(await next).toBe(false);
  });
  it("ignores duplicate completion events while waiting for a future load", async () => {
    const loads = new PageLoads();
    loads.begin("a"); loads.finish("a");
    const wait = loads.wait("a", true, 20);
    loads.finish("a");
    expect(await wait).toBe(false);
  });
  it("resolves next-load waiters on a complete navigation and cancels on detach", async () => {
    const loads = new PageLoads();
    const complete = loads.wait("a", true, 100);
    loads.begin("a"); loads.finish("a");
    expect(await complete).toBe(true);
    const detached = loads.wait("a", false, 100);
    loads.drop("a"); expect(await detached).toBe(false);
  });
});
