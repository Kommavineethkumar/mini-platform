import { expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";

it("logs water and remembers it", async () => {
  const host = createTestHost({ manifest, settings: { goalMl: 3000 } });
  expect(await worker["water.log.v1"]({ ml: 250 }, host.ctx)).toEqual({ todayMl: 250, goalMl: 3000 });
  expect([...host.kv.values()]).toEqual([250]);
});
