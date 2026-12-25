import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { NO_PROJECT, logAnswer, logPlan } from "../src/commits";

const at = (day: number, hour = 9) => new Date(2026, 11, day, hour).getTime();
const NOW = at(24, 15);
const commit = (subject: string, when: number, author = "Priya", email = "priya@acme.test") => ({ sha: "abc", short: "a", author, email, at: when, parents: [], subject });
const found = { commits: [commit("# Fix the export", at(24)), commit("Add a\u2028guide", at(23), "Sam", "sam@acme.test"), commit("Old", at(1))] };
const refused = (input: object) => { try { logPlan(input, NOW); } catch (e) { return (e as { code?: string }).code; } return "allowed"; };

describe("platform.git.log.v1", () => {
  it("asks the host what it always did when there is no filter", () => {
    expect(logPlan({}, NOW)).toMatchObject({ ask: 20, limit: 20, since: null });
    expect(logPlan({ limit: 5000 }, NOW)).toMatchObject({ ask: 100, limit: 100 });
  });
  it("lists subjects under their day, never as a heading", () => {
    const out = logAnswer(found, logPlan({}, NOW));
    expect(out).toMatchObject({ count: 3, commits: found.commits });
    expect(out.text).toBe("Thu 24 Dec\n- Fix the export\n\nWed 23 Dec\n- Add a guide\n\nTue 1 Dec\n- Old");
  });
  it("keeps the commits since a day or a time, and those of one author", () => {
    const some = (input: object) => logAnswer(found, logPlan(input, NOW)).commits.length;
    expect(some({ days: 1 })).toBe(1);
    expect(some({ days: 2 })).toBe(2);
    expect(some({ sinceMs: at(23) })).toBe(2);
    expect(some({ author: "SAM@" })).toBe(1);
    expect(logAnswer(found, logPlan({ author: "nobody" }, NOW)).text).toBe("No commits found.");
    expect(logAnswer(found, logPlan({ days: 7, limit: 1 }, NOW)).text).toMatch(/\n\n1 more is not listed here\.$/);
    expect(logPlan({ days: 7 }, NOW)).toMatchObject({ ask: 500, limit: 100 });
  });
  it("refuses what makes no sense, and an empty value is no filter", () => {
    for (const bad of [{ days: 0 }, { days: 1, sinceMs: 1 }, { sinceMs: -1 }, { author: 4 }, { days: "7" }]) expect(refused(bad)).toBe("invalid_input");
    expect(logPlan({ days: null, author: "" } as never, NOW)).toMatchObject({ ask: 20, since: null });
  });
  it("only reads the log", async () => {
    const calls: unknown[] = [];
    const c = { cap: async (...a: unknown[]) => { calls.push(a); return found; } } as unknown as WorkerCtx;
    expect(await worker["platform.git.log.v1"]({ sinceMs: at(24, 0) }, c)).toMatchObject({ count: 1 });
    expect(calls).toEqual([["host.git", "log", { limit: 500 }]]);
  });
  it("a folder that is no Git project is said so in words, and any other problem stays as it is", async () => {
    const failing = (detail: object) => ({ cap: async () => { throw Object.assign(new Error("that folder is not inside a git repository"), { code: "not_found", detail }); } }) as unknown as WorkerCtx;
    await expect(worker["platform.git.log.v1"]({}, failing({ reason: "not_a_repository" }))).rejects.toMatchObject({ code: "not_found", message: NO_PROJECT });
    await expect(worker["platform.git.log.v1"]({}, failing({}))).rejects.toThrow("that folder is not inside a git repository");
  });
});
