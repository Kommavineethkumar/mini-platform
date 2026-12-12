// LIB-10: which apps are on probation (GET /updates), the Library's line for one, the one report of an app's first start
// after an update (api.started, ok), and Roll back through the same request with ok false.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type ShellApp } from "../api/client";
import { hoursLeft, parseProbation, PROBATION_MS, probation, probationLine, probationOf, reportStarted, resetProbationForTest, rollBack, shouldReport } from "./probation";

const NOW = Date.UTC(2026, 11, 10, 12);
const app = (o: Partial<ShellApp> = {}): ShellApp => ({ id: "dev.buddy", version: "1.0.0", scope: { kind: "user" }, sha256: "s1", installedAt: NOW - 3_600_000,
  enabled: true, required: false, source: "local", dir: "/x", manifest: { name: "Buddy" }, ...o } as unknown as ShellApp);

beforeEach(() => resetProbationForTest());
afterEach(() => vi.restoreAllMocks());

describe("the probation list", () => {
  it("keeps the well-formed rows of GET /updates, with scope and start time", () => {
    expect(parseProbation({ probation: [{ appId: "a", version: "2", scope: { kind: "workspace", id: "w1" }, at: 5 }, { appId: 3 } as never, null as never] }))
      .toEqual([{ appId: "a", version: "2", scope: { kind: "workspace", id: "w1" }, at: 5 }]);
    expect(parseProbation(undefined)).toEqual([]);
  });
  it("matches the installed copy by app, version and scope", () => {
    const rows = [{ appId: "dev.buddy", version: "1.0.0", scope: { kind: "user" } }];
    expect(probationOf(app(), rows)).toBeTruthy();
    expect(probationOf(app({ version: "0.9.2" }), rows)).toBeUndefined();
    expect(probationOf(app({ scope: { kind: "workspace", id: "w" } as never }), rows)).toBeUndefined();
  });
  it("says how long is left, in plain words", () => {
    expect(hoursLeft({ at: NOW - 6 * 3_600_000 }, NOW)).toBe(18);
    expect(hoursLeft({}, NOW)).toBeUndefined();
    expect(probationLine("Buddy", { appId: "dev.buddy", version: "1.0.0", at: NOW - 6 * 3_600_000 }, NOW))
      .toBe("Buddy 1.0.0 is new. Mini is trying it out for 18 more hours and keeps the version before it ready, in case it fails to start.");
    expect(probationLine("Buddy", { appId: "dev.buddy", version: "1.0.0", at: NOW - PROBATION_MS + 60_000 }, NOW)).toContain("for less than an hour more");
    expect(probationLine("Buddy", { appId: "dev.buddy", version: "1.0.0" }, NOW)).toContain("for a day");
  });
});

describe("reporting the first start", () => {
  it("reports a copy updated within a day once, and a copy on probation however old", async () => {
    const started = vi.spyOn(api, "started").mockResolvedValue({ probation: true, kept: "1.0.0" });
    reportStarted(app(), NOW);
    reportStarted(app(), NOW);
    expect(started).toHaveBeenCalledTimes(1);
    expect(started).toHaveBeenCalledWith(expect.objectContaining({ id: "dev.buddy", sha256: "s1" }), true);
    await Promise.resolve(); await Promise.resolve();
    // the host says it is on probation: the Library lists it before GET /updates does
    expect(probation.value).toEqual([{ appId: "dev.buddy", version: "1.0.0", scope: { kind: "user" } }]);
    const old = app({ id: "dev.old", installedAt: NOW - 3 * PROBATION_MS });
    expect(shouldReport(old, [], NOW)).toBe(false);
    expect(shouldReport(old, [{ appId: "dev.old", version: "1.0.0" }], NOW)).toBe(true);
  });
  it("tries again on the next start when the report failed, and never throws into the frame", async () => {
    const started = vi.spyOn(api, "started").mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ probation: false });
    reportStarted(app(), NOW);
    await new Promise((r) => setTimeout(r, 0));
    reportStarted(app(), NOW);
    expect(started).toHaveBeenCalledTimes(2);
    vi.spyOn(api, "started").mockImplementation(() => { throw new Error("no such request"); });
    expect(() => reportStarted(app({ sha256: "s2" }), NOW)).not.toThrow();
  });
  it("does not report a copy with no install facts (a dev copy, an older host)", () => {
    const started = vi.spyOn(api, "started");
    reportStarted(app({ sha256: "" }), NOW);
    expect(started).not.toHaveBeenCalled();
  });
});

describe("Roll back", () => {
  it("reports the new version as not working, and drops it from the list when the host put the earlier one back", async () => {
    probation.value = [{ appId: "dev.buddy", version: "1.0.0", scope: { kind: "user" } }];
    const started = vi.spyOn(api, "started").mockResolvedValue({ probation: false, rolledBack: true, version: "0.9.2" });
    expect(await rollBack(app())).toBe("0.9.2");
    expect(started).toHaveBeenCalledWith(expect.objectContaining({ id: "dev.buddy" }), false, "you chose Roll back in the Library");
    expect(probation.value).toEqual([]);
  });
  it("changes nothing when the host had nothing to go back to", async () => {
    probation.value = [{ appId: "dev.buddy", version: "1.0.0" }];
    vi.spyOn(api, "started").mockResolvedValue({ probation: false });
    expect(await rollBack(app())).toBeUndefined();
    expect(probation.value).toHaveLength(1);
  });
});
