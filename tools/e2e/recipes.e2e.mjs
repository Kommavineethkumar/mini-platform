// End-to-end check of Recipes against the dev host: real built package (packages/.local/dev.mini.recipes.minipkg), real worker.js, sandboxed iframe, CSP.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
try {
  await t.host.install("dev.mini.notes");
  // The routine sheet lists Bots through the Agent app; without it the app degrades quietly but logs a failed action call.
  await t.host.install("dev.mini.agent");
  const { page, frame } = await t.open("dev.mini.recipes", );
  const titles = () => frame.locator(".rc-card .title").allTextContents();
  const card = (title) => frame.locator(".rc-card", { has: frame.locator(".title", { hasText: title }) }).first();
  const hoverBtn = async (title, name) => { const c = card(title); await c.hover(); await c.locator(`button:has-text("${name}")`).click(); };
  const invoke = async (action, input) => {
    const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
    return { status: r.status, body: await r.json().catch(() => undefined) };
  };

  await check("shows the built-in gallery", async () => {
    await frame.waitForSelector(".rc-card");
    const all = await titles();
    assert.ok(all.length >= 6, `built-ins: ${all}`);
    assert.ok(all.includes("Daily standup note"));
    await snap(page, "recipes-gallery");
  });

  await check("category filter and search narrow the gallery, empty search says so", async () => {
    await frame.click('[aria-label="Category"] button:has-text("Developer")');
    await frame.waitForFunction(() => document.querySelectorAll(".rc-card").length === 2);
    assert.deepEqual((await titles()).sort(), ["Explain the last terminal error", "Review a file"]);
    await frame.click('[aria-label="Category"] button:has-text("All")');
    await frame.fill('input[placeholder="Search recipes"]', "standup");
    await frame.waitForFunction(() => document.querySelectorAll(".rc-card").length === 2);
    await frame.fill('input[placeholder="Search recipes"]', "zzzzz");
    await frame.waitForSelector("text=No matches");
    await frame.fill('input[placeholder="Search recipes"]', "");
    await frame.waitForFunction(() => document.querySelectorAll(".rc-card").length >= 6);
  });

  await check("preview shows the steps and a recipe missing its app is told so", async () => {
    await hoverBtn("Board standup", "Preview");
    await frame.waitForSelector("aside >> text=Board standup");
    assert.ok((await frame.locator("aside").textContent()).includes("Install"));
    await frame.click("aside button[aria-label=Close]");
    await frame.waitForSelector("aside", { state: "detached" });
  });

  await check("creating a recipe validates the title, then saves and lists it", async () => {
    await frame.click('button:has-text("New")');
    await frame.waitForSelector("aside >> text=New recipe");
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector("aside >> text=Give the recipe a title.");
    await frame.fill('aside input[placeholder="Summarise this page into a note"]', "E2E recipe");
    await frame.fill('aside input[placeholder="One line on what it does"]', "Made by the e2e");
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector("aside >> text=needs a prompt for the agent, steps, or both");
    await frame.fill("aside textarea", "Say hello to {{name}}");
    await frame.click('aside button:has-text("Add input")');
    await frame.getByLabel("Name", { exact: true }).fill("name");
    await frame.click('aside button:has-text("Save")');
    // Saving opens the new recipe's detail.
    await frame.waitForSelector("aside >> text=Made by the e2e");
    await frame.click("aside button[aria-label=Close]");
    await frame.waitForSelector("aside", { state: "detached" });
    await frame.waitForFunction(() => [...document.querySelectorAll(".rc-card .title")].some((e) => e.textContent === "E2E recipe"));
    await frame.click('[aria-label="Category"] button:has-text("Yours")');
    assert.deepEqual(await titles(), ["E2E recipe"]);
  });

  await check("a saved recipe survives reopening the app and can be edited", async () => {
    const again = await t.open("dev.mini.recipes");
    const f2 = again.frame;
    await f2.waitForFunction(() => [...document.querySelectorAll(".rc-card .title")].some((e) => e.textContent === "E2E recipe"));
    const c = f2.locator(".rc-card", { has: f2.locator(".title", { hasText: "E2E recipe" }) });
    await c.hover();
    await c.locator('button:has-text("Preview")').click();
    await f2.click('aside button[aria-label="More for this recipe"]'); await f2.click('[role="menuitem"]:has-text("Edit")');
    await f2.fill('aside input[placeholder="One line on what it does"]', "Edited by the e2e");
    await f2.click('aside button:has-text("Save")');
    await f2.waitForSelector("text=Edited by the e2e");
    await again.page.close();
  });

  await check("host sees the recipe through the action API", async () => {
    const r = await invoke("recipes.list.v1", {});
    assert.equal(r.status, 200);
    assert.ok(r.body.output.recipes.some((x) => x.title === "E2E recipe"));
  });

  await check("running a recipe shows its steps done", async () => {
    await frame.click('[aria-label="Category"] button:has-text("All")');
    await hoverBtn("Daily standup note", "Use");
    await frame.waitForSelector('aside button:has-text("Run")');
    await frame.click('aside button:has-text("Run")');
    await frame.waitForSelector("aside >> text=2/2 steps done", { timeout: 20000 });
    await snap(page, "recipes-run");
  });

  await check("a recipe becomes a routine that can be paused, resumed and run now", async () => {
    await frame.click('aside button:has-text("Make it a routine")');
    await frame.waitForSelector("aside >> text=New routine");
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector("aside", { state: "detached" });
    await frame.click('button:has-text("Routines")');
    await frame.waitForSelector('button[aria-label="Pause Daily standup note"]');
    await frame.click('button[aria-label="Pause Daily standup note"]');
    await frame.waitForSelector('button[aria-label="Resume Daily standup note"]');
    await frame.click('button[aria-label="Resume Daily standup note"]');
    await frame.waitForSelector('button[aria-label="Pause Daily standup note"]');
    await frame.click('button:has-text("Run now")');
    await frame.waitForSelector("text=1 run", { timeout: 20000 });
    await snap(page, "recipes-routines");
  });

  await check("deleting your own recipe asks first, pauses its routine and removes it; built-ins cannot be deleted", async () => {
    await frame.click('button:has-text("Recipes")');
    await frame.click('button:has-text("New")');
    await frame.fill('aside input[placeholder="One line on what it does"]', "Goes away");
    await frame.getByLabel("Title", { exact: true }).fill("Doomed");
    await frame.fill("aside textarea", "Say goodbye");
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector('aside button:has-text("Make it a routine")');
    await frame.click('aside button:has-text("Make it a routine")');
    await frame.waitForSelector("aside >> text=New routine");
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector("aside", { state: "detached" });
    await frame.click('button:has-text("Recipes")');
    await frame.click('[aria-label="Category"] button:has-text("Yours")');
    await hoverBtn("Doomed", "Preview");
    await frame.click('aside button[aria-label="More for this recipe"]'); await frame.click('[role="menuitem"]:has-text("Edit")');
    // Cancel keeps it.
    await frame.click('aside button:has-text("Delete recipe")');
    await frame.waitForSelector('.mini-dialog >> text=The routine that runs it is paused');
    await frame.click('.mini-dialog button:has-text("Cancel")');
    await frame.waitForSelector('.mini-dialog', { state: "detached" });
    assert.ok((await invoke("recipes.list.v1", {})).body.output.recipes.some((x) => x.title === "Doomed"));
    // Confirm removes it, reports it, and the routine stays, paused with the reason.
    await frame.click('aside button:has-text("Delete recipe")');
    await frame.click('.mini-dialog button:has-text("Delete recipe")');
    await frame.waitForSelector("aside", { state: "detached" });
    await frame.waitForFunction(() => ![...document.querySelectorAll(".rc-card .title")].some((e) => e.textContent === "Doomed"));
    const list = (await invoke("recipes.list.v1", {})).body.output.recipes;
    assert.ok(!list.some((x) => x.title === "Doomed"));
    await frame.click('button:has-text("Routines")');
    await frame.waitForSelector("text=was deleted");
    // A built-in has nothing to delete.
    await frame.click('button:has-text("Recipes")');
    await frame.click('[aria-label="Category"] button:has-text("All")');
    await hoverBtn("Daily standup note", "Preview");
    await frame.click('aside button[aria-label="More for this recipe"]'); await frame.click('[role="menuitem"]:has-text("Edit")');
    await frame.waitForSelector('aside button:has-text("Save")');
    assert.equal(await frame.locator('aside button:has-text("Delete recipe")').count(), 0);
    await frame.click('aside button:has-text("Cancel")');
  });
  // Named time zones in the real worker engine (its Intl comes from the bundled zone database; Node's own Intl is the independent reference).
  const wall = (ms, zone) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(ms).filter((p) => p.type !== "literal").map((p) => [p.type, p.value]));
  const withRoutine = async (input, fn) => {
    const made = await invoke("recipes.routine.create.v1", { recipeId: "daily-standup", daily: "08:30", ...input });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const out = made.body.output;
    try { await fn(out); } finally { await invoke("recipes.routine.delete.v1", { id: out.routine.id }); }
  };
  const nextIsDailyAt = (out, zone) => {
    const at = out.schedule.nextAt;
    const now = Date.now();
    assert.ok(Number.isFinite(at) && at > now && at <= now + 25 * 3_600_000, `next firing ${at} is not within the next day`);
    const w = wall(at, zone);
    assert.deepEqual([w.hour, w.minute], ["08", "30"], `${new Date(at).toISOString()} reads ${JSON.stringify(w)} in ${zone}`);
    // The right date: today in the zone if 08:30 is still ahead there, otherwise tomorrow.
    const n = wall(now, zone);
    const day = (w) => `${w.year}-${w.month}-${w.day}`;
    const passed = `${n.hour}:${n.minute}` >= "08:30";
    const tomorrow = wall(now + 24 * 3_600_000, zone);
    assert.equal(day(w), passed ? day(tomorrow) : day(n), `date ${day(w)} (now ${day(n)} ${n.hour}:${n.minute})`);
    return `${new Date(at).toISOString()} = ${w.year}-${w.month}-${w.day} ${w.hour}:${w.minute} ${zone}`;
  };
  for (const zone of ["America/Los_Angeles", "Asia/Kolkata"]) {
    await check(`a daily routine with the named zone ${zone} and no offset is stored in that zone, 08:30 on its wall clock`, async () => {
      await withRoutine({ timeZone: zone }, (out) => {
        assert.equal(out.timeZone.source, "given");
        assert.equal(out.timeZone.zone, zone);
        assert.equal(out.routine.schedule.timeZone, zone);
        assert.equal(out.note, undefined);
        console.log(`  ${zone}: ${JSON.stringify(out.timeZone)} next ${nextIsDailyAt(out, zone)}`);
      });
    });
  }
  await check("a name that is not a zone is ignored: the offset applies, nothing throws, and the response does not claim the zone", async () => {
    await withRoutine({ timeZone: "Nope/Zone", tzOffsetMinutes: 330 }, (out) => {
      assert.equal(out.routine.schedule.timeZone, undefined);
      assert.equal(out.timeZone.zone, undefined);
      assert.equal(out.timeZone.offsetMinutes, 330);
      assert.notEqual(out.timeZone.source, "device");
      console.log(`  Nope/Zone with offset 330: ${JSON.stringify(out.timeZone)} next ${nextIsDailyAt(out, "Asia/Kolkata")}`);
    });
    // No offset either: the device's recorded zone, else assumed UTC with the note. Never the name that was given.
    await withRoutine({ timeZone: "Nope/Zone" }, (out) => {
      assert.notEqual(out.timeZone.zone, "Nope/Zone");
      assert.notEqual(out.routine.schedule.timeZone, "Nope/Zone");
      assert.notEqual(out.timeZone.source, "given");
      if (out.timeZone.source === "assumed-utc") assert.match(out.note, /UTC/);
      console.log(`  Nope/Zone alone: ${JSON.stringify(out.timeZone)} note ${out.note ? "yes" : "no"}`);
    });
  });
  // The create and list actions expose only the next firing (schedule.nextAt); the later date-exact slots stay inside the host, so a daylight-saving crossing cannot be read from them here.
} finally {
  await t.close();
}
done(t.errors);

// Without the Agent app, the routine sheet says Bots cannot be listed and logs no failed request.
const bare = await setup();
try {
  const { frame } = await bare.open("dev.mini.recipes");
  await frame.waitForSelector(".rc-card");
  await frame.click('button:has-text("Recipes")');
  await frame.hover(".rc-card");
  await frame.locator('.rc-card button:has-text("Use")').first().click();
  await frame.click('aside button:has-text("Make it a routine")');
  await frame.waitForSelector("aside >> text=The Agent app isn't available", { timeout: 15000 });
} finally {
  await bare.close();
}
done(bare.errors);
