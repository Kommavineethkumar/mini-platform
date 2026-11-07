// Browser check of Water in the dev host's fake shell. Run from the repo root after `pnpm --filter @mini-app/water build`
// and `node tools/pack-apps.mjs --apps water`:   node apps/water/e2e/water.e2e.mjs
import assert from "node:assert/strict";
import { check, done, setup, snap } from "../../../tools/e2e/lib.mjs";

const t = await setup();
try {
  const { page, frame } = await t.open("dev.acme.water");

  await check("starts empty, with a next step", async () => {
    await frame.waitForSelector("text=Nothing logged yet");
    await snap(page, "water-empty");
  });

  await check("a glass is logged through water.log.v1 and shown", async () => {
    await frame.click("button:has-text('+ Glass 250 ml')");
    await frame.waitForSelector("text=250");
    assert.match(await frame.locator(".num").first().innerText(), /250/);
    await snap(page, "water-250");
  });

  await check("a custom amount needs a positive number", async () => {
    assert.equal(await frame.getByRole("button", { name: "Log", exact: true }).isDisabled(), true);
    await frame.getByLabel("Other amount (ml)").fill("400");
    await frame.getByRole("button", { name: "Log", exact: true }).click();
    await frame.waitForSelector("text=650");
  });
} finally {
  await t.close();
}
done(t.errors);
