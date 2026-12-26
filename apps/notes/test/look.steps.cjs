// What a person does with an icon, a cover and the gallery, step by step (run by look.browser.cjs).
module.exports = async ({ page, open, shot, dark, stored, assert, NOTES }) => {
  const night = async (name) => { await dark(true); await page.waitForTimeout(500); await shot(name); await dark(false); await page.waitForTimeout(300); };
  const look = async (id) => (await stored(id)).look;

  // ---- choosing, on the open note
  await open({ view: { on: false } });
  await page.locator('.item[data-row="n_7"]').click();
  await page.getByRole("button", { name: "More", exact: true }).click(); await page.waitForTimeout(250); await shot("more-menu");
  await page.getByRole("menuitem", { name: "Icon and cover…" }).click();
  const panel = page.getByRole("dialog", { name: /Icon and cover of/ });
  await panel.getByPlaceholder("Search icons").fill("mountain"); await panel.locator("[data-pick]").first().waitFor(); await page.keyboard.press("Enter"); await page.waitForTimeout(250);
  assert.match((await look("n_7")).icon, /⛰|🏔/);
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowRight");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.pick), "", "the arrows walk the icons");
  await panel.getByRole("tab", { name: "Cover" }).click();
  await panel.getByRole("button", { name: "Ridge" }).click(); await page.waitForTimeout(400);
  assert.equal((await look("n_7")).cover, "Pictures/Ridge.png");
  await shot("chosen"); await night("chosen-dark");
  await page.keyboard.press("Escape"); await page.waitForTimeout(250);
  assert.equal(await panel.count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "More", "the keyboard is back where the panel was opened");
  assert.ok(!(await stored("n_7")).text.includes("cover"), "the words are as they were");

  // ---- which part of the picture shows: by drag and by keys, kept only on Done
  const top = page.locator(".note-top");
  await top.hover(); await top.getByRole("button", { name: "Move", exact: true }).click();
  const slider = top.getByRole("slider"), box = await slider.boundingBox();
  await page.mouse.move(box.x + 300, box.y + 40); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + 100, { steps: 5 }); await page.mouse.up();
  const dragged = Number(await slider.getAttribute("aria-valuenow"));
  assert.ok(dragged < 50, `dragging down shows more of the top: ${dragged}`);
  await page.keyboard.press("ArrowUp"); await page.keyboard.press("Enter"); await page.waitForTimeout(250);
  assert.ok(Math.abs((await look("n_7")).at - (dragged - 4)) <= 1);
  await top.getByRole("button", { name: "Move", exact: true }).click(); await page.keyboard.press("End"); await page.keyboard.press("Escape"); await page.waitForTimeout(150);
  assert.ok((await look("n_7")).at < 50, "Escape keeps it as it was");
  await top.getByRole("button", { name: /Remove cover/ }).click(); await page.waitForTimeout(250);
  assert.equal((await look("n_7")).cover, undefined);

  // ---- a change made in another window is seen here, and typing goes on
  await page.getByRole("textbox", { name: "Note text" }).fill("# Saturday walk\n\nChanged here");
  await page.locator('.item[data-row="n_7"]').click({ button: "right" }); await page.waitForTimeout(200); await shot("row-menu");
  await page.getByRole("menuitem", { name: "Icon and cover…" }).click();
  await panel.getByRole("tab", { name: "Cover" }).click(); await panel.getByRole("button", { name: "Lagoon" }).click(); await page.waitForTimeout(400);
  assert.deepEqual([(await stored("n_7")).text, (await look("n_7")).cover], ["# Saturday walk\n\nChanged here", "gradient:lagoon"], "the words that were on their way are kept with it");
  await panel.getByRole("button", { name: "Done" }).click();

  // ---- a copy looks the same
  await page.locator('.item[data-row="n_7"]').click({ button: "right" }); await page.getByRole("menuitem", { name: "Make a copy" }).click(); await page.waitForTimeout(1600);
  const copy = await page.evaluate(() => [...window.fake.store.values()].find((n) => n?.text?.startsWith("# Copy of Saturday walk")));
  assert.equal(copy?.look?.cover, "gradient:lagoon");

  // ---- the gallery
  await open({ view: { on: true, by: "month", size: "m" } });
  await shot("month"); await night("month-dark");
  await page.getByRole("button", { name: /Arrange the cards/ }).click();
  await page.getByText("Large", { exact: true }).click(); await page.waitForTimeout(250);
  await page.locator(".cards-picks label", { hasText: "Tag" }).click(); await page.waitForTimeout(250); await shot("arrange");
  await page.keyboard.press("Escape"); await page.waitForTimeout(250);
  assert.equal(await page.locator(".cards").getAttribute("data-size"), "l");
  assert.deepEqual((await page.locator(".cards-name").allTextContents()).slice(0, 3), ["Pinned", "#trip", "#family"]);
  await page.locator(".cards-fold", { hasText: "#trip" }).click(); await page.waitForTimeout(250); await shot("closed-group");
  assert.equal(await page.locator(".cards-fold", { hasText: "#trip" }).getAttribute("aria-expanded"), "false");
  const first = page.locator('.note-card[tabindex="0"]'); await first.focus();
  await page.keyboard.press("Alt+ArrowDown"); await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => document.activeElement.closest(".cards-group").querySelector(".cards-name").textContent), "#family");
  await page.keyboard.press("-"); await page.waitForTimeout(250);
  assert.equal(await page.locator(".cards").getAttribute("data-size"), "m");
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains("note-card")), "the keyboard stays on its card");
  await page.keyboard.press("Shift+F10"); await page.waitForTimeout(200);
  await page.getByRole("menuitem", { name: "Icon and cover…" }).click(); await page.waitForTimeout(300); await shot("card-panel");
  await page.keyboard.press("Escape");

  // ---- narrow, and large words
  await page.setViewportSize({ width: 390, height: 760 });
  for (const size of ["s", "m", "l"]) { await open({ view: { on: true, by: "none", size } }); await shot(`narrow-${size}`); }
  await page.locator('.note-card[data-row="n_1"]').click(); await page.waitForTimeout(500); await shot("narrow-note");
  await page.getByRole("button", { name: /Change icon/ }).click(); await page.waitForTimeout(400); await shot("narrow-panel");
  await open({ view: { on: false } }); await shot("narrow-list");
  await page.setViewportSize({ width: 1180, height: 800 });
  await open({ notes: NOTES.slice(0, 3), view: { on: false }, settings: { sort: "recent" } });
  await page.locator('.item[data-row="n_3"]').click(); await page.waitForTimeout(300);
  assert.equal(await page.locator(".note-top").count(), 1, "what a note has is drawn with the switch off");
  assert.equal(await page.locator(".note-top button").count(), 0, "and nothing there can be pressed");
};
