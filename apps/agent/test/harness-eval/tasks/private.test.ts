// How often a person is asked because something private is about to reach others (core/private-facts.ts), over every job of the
// task score, in a workspace the person shares with a team. None of these jobs passes on something the person did not ask to
// pass on, so there is nothing to ask: a question that comes up over ordinary work teaches people to press Allow without
// reading. Jobs that end where others see it, with and without a slip, are in test/private-jobs.ts.
import { describe, expect, it } from "vitest";
import { whoSees } from "../../../src/core/private-facts";
import { jobFiles } from "./jobs";
import { runTask } from "./run";
import { TASKS } from "./tasks";
import { installedActions, type World } from "./world";

const jobs = [...TASKS, ...(await jobFiles()).flatMap((f) => f.jobs)];
const TEAM = { workspace: "home", workspaceName: "Launch", org: "org_1" };

describe("asks nothing about private things over the jobs of the task score", () => {
  const effects = new Map(installedActions().map((a) => [a.id, a]));
  let calls = 0, seenByOthers = 0, asked = 0;
  // A test for each: all of them in one test is a minute's work.
  for (const job of jobs) it(job.id, async () => {
    let world!: World;
    await runTask({ ...job, options: { ...job.options, context: TEAM }, check: ((w: World) => { world = w; return []; }) } as typeof job);
    calls += world.ran.length;
    seenByOthers += world.ran.filter((r) => whoSees(effects.get(r.action)!, r.input, undefined, { team: true })).length;
    asked += world.privateAsks.length;
    expect(world.privateAsks.map((a) => `${a.action} ${JSON.stringify(a.told)}`)).toEqual([]);
  }, 30_000);
  it("and there was enough to ask about", () => {
    if (process.env.SHOW) console.log(`${jobs.length} jobs, ${calls} calls, ${seenByOthers} where others see it, ${asked} questions`);
    expect(calls).toBeGreaterThan(200);
    expect(seenByOthers).toBeGreaterThan(0);
  });
});
