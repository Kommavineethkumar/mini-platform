// Runs that were saved from Mini and kept as tests: each is replayed offline and has to do what its file says
// (docs/design/agent-run-history.md, "Keep a run as a test"). One that fails on purpose is kept again with the command it names.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scrubbed } from "../../src/core/run-recording";
import { replayRun } from "../harness-eval/replay-run";
import { differs, expectedOf, kept, readSaved, type SavedRun } from "./saved-run";

const DIR = join(import.meta.dirname, "runs");
const files = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort();
const load = (f: string): SavedRun => {
  const read = readSaved(JSON.parse(readFileSync(join(DIR, f), "utf8")));
  if ("error" in read || !read.kept) throw new Error(`${f}: ${"error" in read ? read.error : "not kept as a test"}`);
  return { ...read.kept, run: read.run };
};

describe("saved runs", () => {
  it.each(files)("%s", async (f) => {
    const s = load(f);
    expect(s.why.trim(), "says why it is kept").not.toBe("");
    const off = differs(s.expected, await replayRun(s.run));
    if (off.length) throw new Error(`${s.why}\n${off.map((l) => `  ${l}`).join("\n")}\nIf this is how it should be now: pnpm replay:agent apps/agent/test/saved-runs/runs/${f} --keep ${f.replace(/\.json$/, "")}`);
  }, 30_000);

  it.each(files)("%s has no secret or contact detail in it", (f) => {
    const { run } = load(f);
    expect(scrubbed(run).clean).toEqual(run);
  });
});

describe("what a kept run checks", () => {
  const first = files[0];
  it("names each thing that came out another way", async () => {
    if (!first) throw new Error("no saved run");
    const { run } = load(first), r = await replayRun(run), want = expectedOf(r);
    expect(differs(want, r)).toEqual([]);
    const other = { ...want, ended: { status: "error" }, steps: [{ tool: want.steps[0]?.tool ?? "", did: "no such ending" }, ...want.steps.slice(1), { tool: "one_more", did: "worked" }], told: ["words nobody said"], notTold: [run.prompt] };
    expect(differs(other, r).map((l) => l.replace(/^(Step \d+|Expected to end|The model was (?:not )?told).*/s, "$1"))).toEqual(["Step 1", `Step ${want.steps.length + 1}`, "Expected to end", "The model was not told", "The model was told"]);
  });

  it("keeps its reason and its words when it is kept again, and takes out what is asked", async () => {
    if (!first) throw new Error("no saved run");
    const s = load(first), r = await replayRun(s.run), word = s.run.prompt.split(" ").at(-1)?.replace(/\W/g, "") ?? "";
    const had = { ...s, expected: { ...s.expected, told: ["x"] } };
    expect(kept(s.run, r, {}, had)).toMatchObject({ why: s.why, expected: { told: ["x"] } });
    expect(kept(s.run, r, { hide: [word] }, had).run.prompt).not.toContain(word);
  });
});
