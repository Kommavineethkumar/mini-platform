// Open a commit git printed (Labs, `labsCommitLinks`): which words may be one, and which git says are.
import { expect, it, vi } from "vitest";
import type { GitFileCommit, GitLogOptions } from "@mini/types";
import { commitLinks, maybeCommits } from "../src/commitLinks";

const ids = (line: string) => maybeCommits(line).map((c) => c.id);

it("finds ids where git prints them: log, graph, blame, commit, merge, fetch, reflog", () => {
  const sha = "3f2a9c1d5e6b7a8091a2b3c4d5e6f708192a3b4c";
  expect(ids(`commit ${sha} (HEAD -> main, origin/main)`)).toEqual([sha]);
  expect(ids("3f2a9c1 Take lunch out of the hours")).toEqual(["3f2a9c1"]);
  expect(ids("* | 3f2a9c1 (tag: v1) Take lunch")).toEqual(["3f2a9c1"]);
  expect(ids("[main 3f2a9c1] Take lunch out")).toEqual(["3f2a9c1"]);
  expect(ids("[main (root-commit) 3f2a9c1] Start")).toEqual(["3f2a9c1"]);
  expect(ids("^3f2a9c1d (Aiko Tan 2026-01-02 12) one")).toEqual(["3f2a9c1d"]);
  expect(ids("Merge: 3f2a9c1 81bc220")).toEqual(["3f2a9c1", "81bc220"]);
  expect(ids("Updating 3f2a9c1..81bc220")).toEqual(["3f2a9c1", "81bc220"]);
  expect(ids("   3f2a9c1...81bc220  main -> origin/main")).toEqual(["3f2a9c1", "81bc220"]);
  expect(ids("HEAD is now at 3f2a9c1 Take lunch")).toEqual(["3f2a9c1"]);
  // Only digits, or only letters: where git puts an id, and nowhere else.
  expect([ids("1234567 A number that is an id"), ids("commit 1234567"), ids("[main 1234567] x"), ids("Compiled 1234567 rows, defaced"), ids("deadbee Odd")]).toEqual([["1234567"], ["1234567"], ["1234567"], [], ["deadbee"]]);
  const at = maybeCommits("[main 3f2a9c1] x")[0];
  expect([at?.start, at?.end]).toEqual([6, 13]);
});

it("leaves paths, addresses, longer names and short words alone, and asks about a few of a line at most", () => {
  for (const line of ["dist/3f2a9c1.js", "app-3f2a9c1.css", "3f2a9c1d-5e6b-7a80-91a2-b3c4d5e6f708", "https://example.com/commit/3f2a9c1", "#3f2a9c1", "abc123", "x3f2a9c1", "3f2a9c1z", "git@3f2a9c1", "3f2a9c1.js:12", "0x3f2a9c1", "src:3f2a9c1", "3f2a9c1:12"]) expect(ids(line), line).toEqual([]);
  expect(ids(Array.from({ length: 9 }, (_, i) => `a1b2c3${i}`).join(" ")).length).toBe(4);
});

const SHA = "3f2a9c1d5e6b7a8091a2b3c4d5e6f708192a3b4c";
const commit = (sha: string): GitFileCommit => ({ sha, short: sha.slice(0, 7), author: "A", email: "", at: 0, parents: [], subject: "" });
const refusal = (code: string, reason?: string) => Object.assign(new Error("no"), { code, detail: { reason } });

it("is a link only where git has such a commit in the session's own folder, and asks once", async () => {
  let clock = 0;
  const log = vi.fn(async (o: GitLogOptions) => {
    if (o.repo === "/outside") throw refusal("forbidden");
    if (o.repo === "/plain") throw refusal("not_found", "not_a_repository");
    if (o.ref === "3f2a9c1") return [commit(SHA)];
    if (o.ref === "beef123") return [commit(SHA)]; // a branch of that name
    throw refusal("conflict");
  }), links = commitLinks(log, () => clock);
  expect(await Promise.all([links.whole("3f2a9c1", "/shop"), links.whole("3f2a9c1", "/shop"), links.whole("beef123", "/shop"), links.whole("81bc220", "/shop"), links.whole("3f2a9c1", "")])).toEqual([SHA, SHA, null, null, null]);
  expect(log).toHaveBeenCalledTimes(3);
  expect(log).toHaveBeenCalledWith({ repo: "/shop", ref: "3f2a9c1", limit: 1 });
  // What was none is asked about again after a while: it may have been fetched since.
  await links.whole("81bc220", "/shop"); expect(log).toHaveBeenCalledTimes(3);
  clock = 31_000;
  await links.whole("81bc220", "/shop"); expect(log).toHaveBeenCalledTimes(4);
  await links.whole("3f2a9c1", "/shop"); expect(log).toHaveBeenCalledTimes(4);
  // A folder that is out of reach, or in no repository, is not asked about line after line.
  for (const cwd of ["/outside", "/plain"]) { log.mockClear(); await links.whole("3f2a9c1", cwd); await links.whole("81bc220", cwd); expect(log, cwd).toHaveBeenCalledTimes(1); }
});
