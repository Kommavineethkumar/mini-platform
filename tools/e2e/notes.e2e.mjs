// End-to-end check of Notes against the dev host: real built package (packages/.local/dev.mini.notes.minipkg), real worker.js, sandboxed iframe, CSP.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
try {
  const { page, frame } = await t.open("dev.mini.notes");
  await check("starts empty with an empty state", async () => {
    await frame.waitForSelector("text=No notes yet");
    await snap(page, "notes-empty-light");
  });

  await check("typing in a new note creates it through notes.create.v1 and autosaves", async () => {
    await frame.click('button[aria-label="New note"]');
    await frame.fill("textarea.body", "# Weekly plan\nship the sdk\nwrite docs");
    await frame.waitForSelector("text=Saved", { timeout: 4000 });
    await frame.waitForSelector(".item .title:has-text('Weekly plan')");
    assert.equal(await frame.locator(".item").count(), 1);
  });

  await check("more notes, pin, ordering", async () => {
    for (const [title, body] of [["Groceries", "milk, eggs, bread"], ["Call dentist", "tuesday morning"]]) {
      await frame.click('button[aria-label="New note"]');
      await frame.fill("textarea.body", `${title}\n${body}`);
      await frame.waitForSelector("text=Saved");
    }
    await frame.waitForFunction(() => document.querySelectorAll(".item").length === 3);
    await frame.click('.item:has-text("Weekly plan")');
    await frame.click('button[aria-label="Pin note"]');
    await frame.waitForSelector('button[aria-label="Unpin note"]');
    const titles = await frame.locator(".item .title").allTextContents();
    assert.equal(titles[0], "Weekly plan");
    await snap(page, "notes-list-light");
  });

  await check("search goes through notes.search.v1 and highlights", async () => {
    await frame.fill('input[aria-label="Search notes"], input[placeholder="Search notes"]', "milk");
    await frame.waitForFunction(() => document.querySelectorAll(".item").length === 1);
    assert.equal(await frame.locator(".item mark").first().textContent(), "milk");
    await frame.fill('input[placeholder="Search notes"]', "zzzz");
    await frame.waitForSelector("text=No matches");
    await snap(page, "notes-nomatch-light");
    await frame.fill('input[placeholder="Search notes"]', "");
    await frame.waitForFunction(() => document.querySelectorAll(".item").length === 3);
  });

  await check("data is real: the host's storage.kv holds the notes; the headless actions see them", async () => {
    const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action: "notes.list.v1", input: {} }) });
    const body = await r.json();
    assert.equal(body.status, "ok");
    assert.deepEqual(body.output.notes.map((n) => n.title), ["Weekly plan", "Call dentist", "Groceries"]);
    const c = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action: "notes.create.v1", input: { text: "From the agent\nhello from outside the UI" } }) })).json();
    assert.match(c.output.id, /^n_/);
  });

  await check("external changes show up when the window is focused again", async () => {
    await page.evaluate(() => window.__shell.send({ type: "visibility", visible: true }));
    await frame.waitForSelector(".item .title:has-text('From the agent')");
  });

  await check("editing an existing note updates it in place", async () => {
    await frame.click('.item:has-text("Groceries")');
    // A row opens its note once the list has been read again; letters typed before that belong to the note still open.
    await frame.waitForFunction(() => document.querySelector("textarea.body")?.value === "Groceries\nmilk, eggs, bread");
    await frame.fill("textarea.body", "Groceries\nmilk, eggs, bread, tea");
    await frame.waitForSelector("text=Saved");
    const res = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action: "notes.search.v1", input: { query: "tea" } }) })).json();
    assert.equal(res.output.notes.length, 1);
    assert.equal(res.output.notes[0].title, "Groceries");
    await snap(page, "notes-edit-light");
  });

  await check("delete asks first, then removes the note", async () => {
    // Deleting is the last row of the open note's menu.
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Delete note" }).click();
    await frame.waitForSelector('[role="dialog"]');
    await snap(page, "notes-delete-dialog-light");
    // (Chrome can drop the next real mouse event after a screenshot of a backdrop-filter overlay; dispatch the click directly.)
    await frame.locator('[role="dialog"] button.danger').dispatchEvent("click");
    await frame.waitForFunction(() => document.querySelectorAll(".item").length === 3);
    assert.equal(await frame.locator('.item:has-text("Groceries")').count(), 0);
  });

  await check("dark theme is applied through the bridge", async () => {
    await page.evaluate(() => window.__shell.setTheme("dark"));
    await frame.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await snap(page, "notes-dark");
  });

  await check("narrow slots (sidebar-panel) get a single-column layout with a back button", async () => {
    const side = await t.open("dev.mini.notes", { slot: "sidebar-panel", w: 300, h: 520, theme: "light" });
    await side.frame.waitForSelector(".item");
    assert.equal(await side.frame.locator("textarea.body").count(), 0);
    await side.frame.click(".item >> nth=0");
    await side.frame.waitForSelector("textarea.body");
    await snap(side.page, "notes-sidebar-editor");
    await side.frame.click('button[aria-label="Back to notes"]');
    await side.frame.waitForSelector(".item");
  });

} finally {
  await t.close();
}
done(t.errors);
