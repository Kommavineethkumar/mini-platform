// What helpers save and what they cost (helpers-eval.ts). EVAL_REPORT=1 prints the table in docs/design/agent-helpers.md.
import { expect, it } from "vitest";
import { JOBS, WAYS, measure, render, type Measured } from "./helpers-eval";

it("helpers finish a big job of separate parts much sooner, and are not worth starting for a small one", async () => {
  const rows = [];
  for (const job of JOBS) {
    const ways: Measured[] = [];
    for (const way of WAYS) ways.push(await measure(job, way));
    rows.push({ job, ways });
  }
  if (process.env.EVAL_REPORT) console.log(render(rows));
  const [quick, , areas, changes] = rows.map((r) => ({ alone: r.ways[0], batched: r.ways[1], helpers: r.ways[2], parts: r.job.parts }));
  for (const big of [areas, changes]) {
    expect(big.helpers.atOnce).toBe(big.parts);
    expect(big.helpers.seconds).toBeLessThan(big.alone.seconds / 2);
    expect(big.helpers.inChat).toBeLessThan(big.alone.inChat / 3);
  }
  expect(quick.helpers.seconds).toBeGreaterThan(quick.batched.seconds);
  expect(quick.helpers.usd).toBeGreaterThan(quick.batched.usd);
}, 60_000);
