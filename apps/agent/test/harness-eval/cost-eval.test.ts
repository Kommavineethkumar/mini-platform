import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { measure, renderCosts } from "./cost-eval";

describe("cost eval", () => {
  it("prices the same jobs", async () => {
    const rows = await measure();
    if (process.env.EVAL_REPORT) {
      const dir = join(__dirname, "../../../../tmp/agent-evals");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "cost.md"), `${renderCosts(rows)}\n`);
      console.log(renderCosts(rows));
    }
    expect(rows.every((r) => r.cost.requests > 1)).toBe(true);
  });
});
