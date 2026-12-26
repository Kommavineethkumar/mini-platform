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
  // The card is the button that opens a recipe; its sheet has the steps, the inputs, Run and the menu.
  const openRecipe = async (title) => { await card(title).click(); await frame.waitForSelector(`aside h2:text-is("${title}")`); };
  const tab = (name) => frame.getByRole("tab", { name }).click();
  const newRecipe = async () => { await frame.getByRole("button", { name: "New", exact: true }).click(); await frame.waitForSelector("aside >> text=New recipe"); };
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

  await check("the gallery is grouped by chore, search narrows it (the old category names too), and an empty search says so", async () => {
    assert.ok((await frame.locator(".rc-gal h2").allTextContents()).includes("Code"));
    await frame.fill('input[placeholder="Search recipes"]', "developer");
    await frame.waitForSelector('section[aria-label="Recipes found"]');
    const found = await titles();
    for (const t of ["Explain the last terminal error", "Review a file"]) assert.ok(found.includes(t), `developer: ${found}`);
    await frame.fill('input[placeholder="Search recipes"]', "standup");
    await frame.waitForFunction(() => document.querySelector(".rc-card .title")?.textContent.includes("standup"));
    await frame.fill('input[placeholder="Search recipes"]', "zzzzz");
    await frame.waitForSelector("text=No matches");
    await frame.fill('input[placeholder="Search recipes"]', "");
    await frame.waitForFunction(() => document.querySelectorAll(".rc-card").length >= 6);
  });

  await check("preview shows the steps and a recipe missing its app is told so", async () => {
    // Board is not installed, so its recipes stand folded away under their chore: the fold says so, and opens them.
    const fold = frame.locator("section", { has: frame.locator('h2:text-is("Plan and share")') }).locator(".rc-foldb", { hasText: "need other apps, such as Board" });
    await fold.click();
    await openRecipe("Board standup");
    const said = await frame.locator("aside").innerText();
    assert.match(said, /What it does\s+1\s+Collect activity/);
    assert.ok(said.includes("It needs Board, which is not ready here."), said);
    assert.equal(await frame.locator('aside button:has-text("Get Board")').count(), 1);
    await frame.click("aside button[aria-label=Close]");
    await frame.waitForSelector("aside", { state: "detached" });
    await fold.click();
  });

  await check("creating a recipe validates the title, then saves and lists it", async () => {
    await newRecipe();
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector("aside >> text=Give the recipe a title.");
    await frame.getByLabel("Title", { exact: true }).fill("E2E recipe");
    await frame.getByLabel("Description", { exact: true }).fill("Made by the e2e");
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector('aside [role=alert]:has-text("Add a step, or write below what the agent should do.")');
    await frame.fill("aside textarea", "Say hello to {{name}}");
    // Inputs are questions, under "More options"; the name a prompt uses is made from the question.
    await frame.click('aside summary:has-text("More options")');
    await frame.click('aside button:has-text("Add a question")');
    await frame.getByLabel("What should it ask you?", { exact: true }).fill("Name");
    await frame.click('aside summary:text-is("Advanced")');
    assert.equal(await frame.getByLabel("Name", { exact: true }).inputValue(), "name");
    await frame.click('aside button:has-text("Save")');
    // Saving opens the new recipe's detail.
    await frame.waitForSelector("aside >> text=Made by the e2e");
    await frame.click("aside button[aria-label=Close]");
    await frame.waitForSelector("aside", { state: "detached" });
    await frame.waitForFunction(() => [...document.querySelectorAll(".rc-card .title")].some((e) => e.textContent === "E2E recipe"));
    assert.deepEqual(await frame.locator("section", { has: frame.locator('h2:text-is("Yours")') }).locator(".title").allTextContents(), ["E2E recipe"]);
  });

  await check("a saved recipe survives reopening the app and can be edited", async () => {
    const again = await t.open("dev.mini.recipes");
    const f2 = again.frame;
    await f2.waitForFunction(() => [...document.querySelectorAll(".rc-card .title")].some((e) => e.textContent === "E2E recipe"));
    const c = f2.locator(".rc-card", { has: f2.locator(".title", { hasText: "E2E recipe" }) });
    await c.click();
    await f2.click('aside button[aria-label="More for this recipe"]'); await f2.click('[role="menuitem"]:has-text("Edit")');
    await f2.getByLabel("Description", { exact: true }).fill("Edited by the e2e");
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
    await openRecipe("Daily standup note");
    // Today's activity: the apps were installed today, so there is something for every step to do.
    await frame.getByLabel("Activity from").selectOption("today");
    await frame.click('aside button:text-is("Run")');
    await frame.waitForSelector('aside [role=status] >> text=Every step worked', { timeout: 20000 });
    // What each step did stands under it: the note it wrote, and the steps that read.
    const did = frame.getByRole("region", { name: "What this run did" });
    assert.match(await did.innerText(), /Write the note Standup, /);
    await did.locator('summary:has-text("Read 2 things")').click();
    assert.deepEqual(await did.locator(".rdid-read li").allTextContents(), ["Collect activity", "Put it together"]);
    const notes = (await invoke("notes.list.v1", {})).body.output.notes;
    assert.equal(notes.filter((n) => n.title.startsWith("Standup, ")).length, 1, JSON.stringify(notes));
    await snap(page, "recipes-run");
  });

  await check("a recipe becomes a routine that can be paused, resumed and run now", async () => {
    await frame.click('aside button:has-text("Make it a routine")');
    await frame.waitForSelector("aside >> text=New routine");
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector("aside", { state: "detached" });
    await tab("Routines");
    // Pause and resume are the switch on the routine's row, which shows with the pointer over it.
    const row = frame.locator(".rc-row", { hasText: "Daily standup note" });
    const onIs = (v) => frame.waitForSelector(`button[role=switch][aria-label="Run Daily standup note on its schedule"][aria-checked="${v}"]`);
    await onIs(true);
    await row.hover();
    await row.getByRole("switch").click();
    await onIs(false);
    await row.locator('text=Paused').first().waitFor();
    await row.hover();
    await row.getByRole("switch").click();
    await onIs(true);
    await row.locator("text=/Next run/").waitFor();
    await row.hover();
    await row.locator('button:has-text("Run now")').click();
    await frame.waitForSelector("text=1 run", { timeout: 20000 });
    await snap(page, "recipes-routines");
  });

  await check("deleting your own recipe asks first, pauses its routine and removes it; built-ins cannot be deleted", async () => {
    await tab("Recipes");
    await newRecipe();
    await frame.getByLabel("Description", { exact: true }).fill("Goes away");
    await frame.getByLabel("Title", { exact: true }).fill("Doomed");
    await frame.fill("aside textarea", "Say goodbye");
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector('aside button:has-text("Make it a routine")');
    await frame.click('aside button:has-text("Make it a routine")');
    await frame.waitForSelector("aside >> text=New routine");
    await frame.click('aside button:has-text("Save")');
    await frame.waitForSelector("aside", { state: "detached" });
    await tab("Recipes");
    await openRecipe("Doomed");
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
    await tab("Routines");
    await frame.waitForSelector("text=was deleted");
    // A built-in has nothing to delete.
    await tab("Recipes");
    await openRecipe("Daily standup note");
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

// Without the Agent app, the routine sheet says Bots cannot be listed and logs no failed request.
const bare = await setup();
try {
  await check("without the Agent app, the routine sheet says that it is not available", async () => {
    const { frame } = await bare.open("dev.mini.recipes");
    // Nothing else is installed, so every recipe waits behind the line that says which apps it needs.
    await frame.locator("section", { has: frame.locator('h2:text-is("Look back")') }).locator(".rc-foldb").click();
    await frame.locator(".rc-card", { hasText: "Daily standup note" }).click();
    await frame.click('aside button:has-text("Make it a routine")');
    await frame.waitForSelector("aside >> text=New routine");
    await frame.click('aside summary:has-text("More options"), aside button:has-text("More options")');
    await frame.waitForSelector("aside >> text=The Agent app isn't available", { timeout: 15000 });
  });
} finally {
  await bare.close();
}
// Once, at the very end: done() exits.
done([...t.errors, ...bare.errors]);
