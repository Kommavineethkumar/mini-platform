import { describe, expect, it, vi } from "vitest";
import { teamSearch, type TeamSearchOptions } from "../src/core/team-search";

const base = (): TeamSearchOptions<number> => ({
  teams: 2, members: 2, timeoutMs: 1000, tokenBudget: 40,
  runMember: async ({ team }) => team,
  verify: async (candidate) => ({ valid: true, score: candidate }),
});

describe("teamSearch", () => {
  it("runs all members concurrently and isolates each team's forum", async () => {
    let arrived = 0;
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    const seen: string[][] = [];
    const result = await teamSearch({ ...base(),
      runMember: async ({ team, member, forum, tokenBudget }) => {
        expect(tokenBudget).toBe(10);
        forum.post(`${team}:${member}`);
        if (++arrived === 4) release();
        await barrier;
        const snapshot = forum.read();
        seen.push(snapshot.map((entry) => entry.text));
        snapshot[0].text = "changed";
        expect(forum.read()[0].text).not.toBe("changed");
        return team;
      },
    });
    expect(arrived).toBe(4);
    expect(seen).toEqual([["0:0", "0:1"], ["0:0", "0:1"], ["1:0", "1:1"], ["1:0", "1:1"]]);
    expect(result).toMatchObject({ status: "ok", candidate: 1, team: 1, score: 1 });
  });

  it("reports invalid candidates, verifier errors and leader errors honestly", async () => {
    expect((await teamSearch({ ...base(), verify: async () => ({ valid: false }) })).status).toBe("no_valid_candidate");
    expect(await teamSearch({ ...base(), verify: async (n) => { if (n === 0) throw new Error("verifier failed"); return { valid: true, score: n }; } })).toMatchObject({ status: "error", errors: ["Team 0 verifier: verifier failed", "Team 0 verifier: verifier failed"] });
    expect((await teamSearch({ ...base(), verify: async () => ({ valid: true, score: NaN }) })).status).toBe("error");
    expect((await teamSearch({ ...base(), runMember: async ({ team, member }) => { if (!team && !member) throw new Error("leader failed"); return team; } })).status).toBe("ok");
  });

  it("collects unverified candidates without selecting or scoring a winner", async () => {
    const candidates: number[] = [];
    const result = await teamSearch({ ...base(), verify: undefined, onCandidate: (n) => candidates.push(n) });
    expect(result.status).toBe("no_valid_candidate");
    expect(candidates.sort()).toEqual([0, 0, 1, 1]);
    expect(result).not.toHaveProperty("candidate");
  });

  it("validates all limits before launching anything", async () => {
    const runMember = vi.fn(base().runMember);
    for (const invalid of [{ teams: 5 }, { members: 0 }, { timeoutMs: 120001 }, { tokenBudget: 3 }, { teams: NaN }]) {
      await expect(teamSearch({ ...base(), ...invalid, runMember })).rejects.toThrow(RangeError);
    }
    expect(runMember).not.toHaveBeenCalled();
  });

  it("aborts callbacks and returns promptly even when they ignore cancellation", async () => {
    const abort = new AbortController();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    let observed: AbortSignal | undefined;
    const result = teamSearch({ ...base(), signal: abort.signal, runMember: async ({ signal }) => {
      observed = signal; started(); return new Promise<number>(() => {});
    } });
    await ready;
    abort.abort();
    expect(await result).toEqual({ status: "aborted", errors: [] });
    expect(observed?.aborted).toBe(true);
  });

  it("times out a stuck verifier and aborts its signal", async () => {
    let observed: AbortSignal | undefined;
    const result = await teamSearch({ ...base(), timeoutMs: 30, verify: async (_, { signal }) => {
      observed = signal; return new Promise<never>(() => {});
    } });
    expect(result.status).toBe("timeout");
    expect(observed?.aborted).toBe(true);
  });
  it("verifies fast members before a peer times out", async () => {
    const seen: number[] = [];
    const result = await teamSearch({ ...base(), timeoutMs: 30,
      runMember: async ({ member }) => member ? new Promise<number>(() => {}) : 7,
      verify: async (candidate) => { seen.push(candidate); return { valid: false }; },
    });
    expect(result.status).toBe("timeout");
    expect(seen).toEqual([7, 7]);
  });

});
