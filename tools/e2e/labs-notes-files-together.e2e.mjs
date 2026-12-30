// Every Labs switch of Notes and of Files on at once, against the real host: the features that share the list, the note and the More
// menus stand beside each other. Each has its own script for what it does alone. `--binary <mini>`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const post = async (path, token, body) => {
  const r = await fetch(`${t.host.url}/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = await r.json();
  assert.ok(r.ok, `${path}: ${r.status} ${JSON.stringify(out).slice(0, 300)}`);
  return out;
};
const allOn = (app) => Object.fromEntries(JSON.parse(readFileSync(new URL(`../../apps/${app}/manifest.json`, import.meta.url), "utf8")).settings.filter((s) => s.key.startsWith("labs") && s.type === "boolean").map((s) => [s.key, true]));
const NOTES = "dev.mini.notes", FILES = "dev.mini.files", DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, "0"), iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const LIBRARY = [
  "# Insurance renewal\n\nPolicy ends in January. Two quotes in the blue folder.\n\n- [ ] Ask about the bicycles #home",
  "# Lisbon in spring\n\nFly on a Tuesday. The flat by the river has a **kitchen**.\n\n## Before we go\n\n- [ ] Trains to Sintra\n- [ ] Rain jackets #trip",
  "# An evening of short films\n\nTen people, one projector, soup. Ask the cafe downstairs about chairs.",
  "# Oak shelves\n\n- [ ] Measure the alcove\n\nTwo boards of 180 cm. #home",
  "# Letter to the neighbours\n\nWe drill on Tuesday and Wednesday, from nine to four.",
  "# Books to lend\n\nThe one about gardens, the one about bridges.",
];
/** The rows of the open menu, those that wait behind "More…" too. */
const menuRows = async (frame) => {
  const first = await frame.getByRole("menuitem").allTextContents(), more = frame.getByRole("menuitem", { name: "More…" });
  if (await more.count()) await more.click();
  return { first, all: await frame.getByRole("menuitem").allTextContents() };
};
const wide = async (frame) => assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "nothing stands past the pane");

try {
  assert.ok(t.host.install, "labs-notes-files-together.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install(FILES); await t.host.install(NOTES);
  const { token } = await post(`/apps/${NOTES}/token`, t.host.shellToken, { context: { workspace: t.host.workspaceId } });
  const set = (key, value) => post("/cap/storage.kv/set", token, { key, value });
  for (const [i, text] of LIBRARY.entries()) await set(`note:n_t${i}`, { id: `n_t${i}`, text, pinned: i === 4, createdAt: Date.now() - (i + 1) * DAY, updatedAt: Date.now() - (i + 1) * DAY / 4 });
  await set("back:n_t3", { id: "n_t3", day: iso(Date.now()), setAt: Date.now() - 3 * DAY, why: "The boards are in" });
  await set("back:n_t5", { id: "n_t5", day: iso(Date.now() + 4 * DAY), setAt: Date.now() - DAY });
  const notes = async (opts = {}) => {
    const v = await t.open(NOTES, { w: 1200, h: 800, settings: allOn("notes"), ...opts });
    await v.frame.waitForSelector(".list .item", { timeout: 20000 }); await v.frame.locator(".back-today").waitFor();
    return v;
  };
  const title = (f, words) => f.locator(".list .item .title", { hasText: words });

  await check("notes: what came back stands over the cards, once, and picking takes it with the cards", async () => {
    const { page, frame } = await notes();
    await snap(page, "notes-list-light");
    await frame.getByRole("button", { name: "Show as cards" }).click(); await frame.locator(".card-cell").first().waitFor();
    assert.equal(await title(frame, "Oak shelves").count(), 1, "a note that came back is not a card too");
    assert.equal(await frame.locator(".card-cell", { hasText: "Oak shelves" }).count(), 0);
    assert.equal(await frame.locator(".card-cell").count(), 5);
    await wide(frame); await snap(page, "notes-cards-light");
    // The view of what comes back later takes the cards' place, and gives it back.
    await frame.getByRole("button", { name: /^Coming back/ }).click();
    await title(frame, "Books to lend").waitFor(); assert.equal(await frame.locator(".card-cell").count(), 0);
    await snap(page, "notes-coming-back-over-cards");
    await frame.getByRole("button", { name: /^Coming back/ }).click(); await frame.locator(".card-cell").first().waitFor();
    // To a note that came back and to the cards again.
    await title(frame, "Oak shelves").click(); await frame.locator("textarea.body").waitFor();
    await frame.locator(".back-strip").waitFor(); await snap(page, "notes-back-open-from-cards");
    await frame.locator('.editor .bar [aria-label="Back to notes"]').click(); await frame.locator(".card-cell").first().waitFor();
    await frame.locator(".back-today").getByRole("button", { name: "Done" }).click();
    await frame.locator(".back-today").getByRole("button", { name: "Undo" }).click();
    await frame.locator(".back-today").getByRole("button", { name: "Done" }).waitFor();
    await page.close();
  });

  await check("notes: cards narrow and dark, with what came back above them", async () => {
    const { page, frame } = await notes({ w: 380, h: 720, theme: "dark" });
    await frame.locator(".card-cell").first().waitFor(); await wide(frame); await snap(page, "notes-cards-dark-380");
    await page.close();
  });

  await check("notes: ten rows in More, every action once, and the styled text beside the bar for chosen words", async () => {
    const { page, frame } = await notes();
    if (await frame.locator(".card-cell").count()) await frame.locator(".cards-strip, .list-head").getByRole("button", { name: "Show as cards" }).first().click();
    await title(frame, "Lisbon in spring").click(); await frame.locator("textarea.body").waitFor();
    await frame.locator('.editor .bar [aria-label="More"]').click(); await frame.getByRole("menuitem").first().waitFor();
    await snap(page, "notes-more");
    const { first, all } = await menuRows(frame);
    assert.ok(first.length <= 11, `the menu opens short: ${first.length} rows, ${first.join(" | ")}`);
    for (const name of ["Arrange the parts…", "Move to another note…", "Bring back…"]) assert.equal(all.filter((r) => r.startsWith(name)).length, 1, `${name} in ${all.join(" | ")}`);
    assert.equal(new Set(all).size, all.length, "no action stands there twice");
    await page.keyboard.press("Escape");
    await frame.locator("textarea.body").evaluate((el) => { el.focus(); const at = el.value.indexOf("river"); el.setSelectionRange(at, at + 5); el.dispatchEvent(new Event("select")); document.dispatchEvent(new Event("selectionchange")); });
    await page.waitForTimeout(400); await snap(page, "notes-styled-words-chosen"); await wide(frame);
    await page.close();
  });

  const put = (p, body = "x") => { const at = join(t.host.workspace, p); mkdirSync(join(at, ".."), { recursive: true }); writeFileSync(at, body); };
  put("Studio/Lease for the workshop.md", "# Lease\n\nBetween Harbour Property and the studio.\n"); put("Studio/Year plan.md", "# Year plan\n"); put("Studio/Invoice.csv", "Item,Amount\nSign,310\n"); put("Studio/Drafts/Logo A.md", "Round.\n"); put("Studio/Drafts/Logo B.md", "Square.\n");
  execFileSync("git", ["init"], { cwd: t.host.workspace, stdio: "ignore" });
  await fetch(`${t.host.url}/api/v1/apps/${FILES}/settings`, { method: "PUT", headers: { Authorization: `Bearer ${t.host.shellToken}`, "Content-Type": "application/json" }, body: JSON.stringify(allOn("files")) });
  const files = async (opts = {}) => {
    const v = await t.open(FILES, { w: 1200, h: 800, settings: allOn("files"), ...opts });
    // With everything on, Files opens on its start page: on to the top folder.
    await v.frame.getByRole("button", { name: "Go to folder" }).click();
    await v.frame.getByRole("option", { name: /^Workspace/ }).click();
    await v.frame.locator(".file-row", { hasText: "Studio" }).first().waitFor();
    return v;
  };
  const row = (f, name) => f.locator(".file-row:not([inert])", { hasText: name }).first();
  const more = async (f) => { await f.locator(".toolbar").first().getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem").first().waitFor(); };
  const openRow = async (f, name) => { await more(f); const item = f.getByRole("menuitem", { name }); if (!await item.count()) await f.getByRole("menuitem", { name: "More…" }).click(); await item.click(); };

  await check("files: a mark and what is new on one row, and one page at a time beside the list", async () => {
    const { page, frame } = await files();
    await row(frame, "Studio").click(); await row(frame, "Lease for the workshop").waitFor();
    await openRow(frame, "What is new here…"); await frame.getByRole("region", { name: "What is new here" }).waitFor();
    await frame.getByRole("region", { name: "What is new here" }).getByRole("button", { name: "Stop" }).waitFor({ state: "detached" });
    await snap(page, "files-new-first");
    // Something arrives after that look.
    put("Studio/Signed lease.md", "# Signed\n");
    await page.keyboard.press("Escape"); await row(frame, "Lease for the workshop").waitFor();
    await row(frame, "Lease for the workshop").click({ button: "right" }); await frame.getByRole("menuitem", { name: "Mark…" }).click();
    const form = frame.getByRole("dialog", { name: /^Mark/ }); await form.getByLabel("What it waits for").fill("Omar’s signature"); await page.keyboard.press("Enter"); await form.waitFor({ state: "detached" });
    await openRow(frame, "Marked"); await frame.getByRole("region", { name: "Marked files" }).waitFor();
    assert.equal(await frame.getByRole("region", { name: "What is new here" }).count(), 0, "one page at a time");
    await snap(page, "files-marked-page");
    await openRow(frame, "What is new here…"); await frame.getByRole("region", { name: "What is new here" }).waitFor();
    assert.equal(await frame.getByRole("region", { name: "Marked files" }).count(), 0, "one page at a time");
    await frame.getByRole("region", { name: "What is new here" }).getByText("Signed lease.md").waitFor();
    await snap(page, "files-new-page");
    await page.keyboard.press("Escape"); await row(frame, "Signed lease").locator(".fresh-dot").waitFor(); await snap(page, "files-list-marks-and-new"); await wide(frame);
    await page.close();
  });

  await check("files: every action once in the row's menu and the folder's, narrow and dark too", async () => {
    const { page, frame } = await files({ w: 380, h: 720, theme: "dark" });
    await row(frame, "Studio").click({ button: "right" }); await frame.getByRole("menuitem").first().waitFor();
    const one = (await menuRows(frame)).all; assert.equal(new Set(one).size, one.length, one.join(" | ")); await snap(page, "files-row-menu-dark-380");
    await page.keyboard.press("Escape"); await frame.getByRole("menuitem").first().waitFor({ state: "detached" });
    await more(frame); const { first, all } = await menuRows(frame);
    assert.equal(new Set(all).size, all.length, all.join(" | ")); assert.ok(first.length <= 14, `${first.length} rows: ${first.join(" | ")}`);
    await snap(page, "files-more-dark-380"); await wide(frame);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
