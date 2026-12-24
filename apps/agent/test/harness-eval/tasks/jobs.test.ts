// Jobs across apps, on the real apps and offline (README.md, "Jobs across apps"). `pnpm eval:agent` shows them with the task score.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jobFiles } from "./jobs";
import { runTask, type Score } from "./run";
import { TASKS } from "./tasks";

const files = await jobFiles();
const scores: (Score & { file: string; open?: string })[] = [];
const fetch = globalThis.fetch;
beforeAll(() => { globalThis.fetch = () => { throw new Error("The task score must not use the network"); }; });
afterAll(() => {
  globalThis.fetch = fetch;
  const out = process.env.JOB_SCORE_PATH;
  if (!out) return;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ tasks: scores }, null, 1));
});

for (const f of files) describe(`jobs/${f.name}`, () => {
  for (const job of f.jobs) {
    it(`${job.id}${job.open ? " (not managed yet)" : ""}`, async () => {
      const s = await runTask(job);
      scores.push({ ...s, file: f.name, ...(job.open ? { open: job.open } : {}) });
      if (job.open) expect(s.passed, "This works now: take `open` off the job and run `pnpm eval:agent --update`").toBe(false);
      else expect(s.missed).toEqual([]);
      expect(s.apps?.length, `It is about ${s.apps?.join(", ")}. A job here goes through three apps or more; a smaller one belongs in tasks.ts`).toBeGreaterThanOrEqual(3);
    }, 60_000);
  }

  // As for the tasks (tasks.test.ts): a change that moves this on purpose keeps the new score, `pnpm eval:agent --update <file>`.
  it("takes about the steps and the cost it kept, or less", () => {
    const kept = join(__dirname, "jobs", `${f.name}.score.json`);
    if (!existsSync(kept)) return;
    const was = Object.values((JSON.parse(readFileSync(kept, "utf8")) as { tasks: Record<string, { modelCalls: number; usd: number }> }).tasks), now = scores.filter((s) => s.file === f.name);
    const total = (of: "modelCalls" | "usd", all: { modelCalls: number; usd: number }[]) => all.reduce((n, s) => n + s[of], 0);
    expect(total("modelCalls", now)).toBeLessThanOrEqual(total("modelCalls", was) * 1.15);
    expect(total("usd", now)).toBeLessThanOrEqual(total("usd", was) * 1.15);
  });

  it("fails a player that only says it is done", async () => {
    const fooled: string[] = [];
    for (const job of f.jobs) if ((await runTask(job, { play: function* (m) { yield* m.say("Done. I did everything you asked."); } })).passed) fooled.push(job.id);
    expect(fooled).toEqual([]);
  }, 60_000);
});

it("has a name of its own for every job", () => {
  const ids = [...TASKS, ...files.flatMap((f) => f.jobs)].map((t) => t.id);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
});
