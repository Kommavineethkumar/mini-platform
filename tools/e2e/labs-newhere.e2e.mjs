// End-to-end check of Files' lab "What is new here" (`labsNewHere`) against the real Mini host: real worker, real folder on disk, real storage.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", DAY = 86_400_000;
try {
  assert.ok(t.host.install, "labs-newhere.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const at = (p) => join(t.host.workspace, p);
  /** A file, how many days ago it changed, and its size when that matters. */
  const put = (p, ago, body = "x", size) => {
    mkdirSync(join(at(p), ".."), { recursive: true });
    writeFileSync(at(p), body);
    if (size) truncateSync(at(p), Math.round(size));
    const when = new Date(Date.now() - ago * DAY - 60_000);
    utimesSync(at(p), when, when);
  };
  const KB = 1024;
  put("Shared studio/Clients/Harbour cafe/Menu board.psd", 12, "8BPS", 4200 * KB);
  put("Shared studio/Clients/Harbour cafe/Letter about the sign.md", 9, "# The sign\n\nDear Ines,\n\nThe lettering is brass.\n");
  put("Shared studio/Clients/North bakery/Bread van.png", 30, "PNG", 610 * KB);
  put("Shared studio/Inbox/Scan 0012.pdf", 5, "%PDF-1.4", 240 * KB);
  put("Shared studio/Old quotes/Quote 2023.docx", 400, "PK", 31 * KB);
  put("Shared studio/Old quotes/Quote 2024.docx", 200, "PK", 29 * KB);
  put("Shared studio/Year plan.xlsx", 6, "PK", 61 * KB);
  put("Shared studio/IMG_2041.jpg", 8, "\xff\xd8", 7400 * KB);
  put("Shared studio/Notes for the accountant.txt", 26, "Ask about the late fee.\n");
  put("Shared studio/Price list.csv", 11, "Item,Price\nSign,310\n");
  put("Shared studio/تقرير الشقة.docx", 9, "PK", 30 * KB);
  put("Shared studio/Thumbs.db", 1); put("Shared studio/.DS_Store", 1);
  put("Home/Recipe.md", 90, "Beans, sage, a lemon.\n");

  /** `ago`: the days before now that this visit takes place on. */
  const open = async ({ ago = 0, settings = {}, ...opts } = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: { labsNewHere: true, labsPreviews: true, ...settings }, ...opts, onPage: (page) => page.addInitScript((back) => {
      if (!back) return;
      const Real = Date;
      globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() - back); } static now() { return Real.now() - back; } };
    }, ago * DAY) });
    await v.frame.locator(".file-row", { hasText: "Shared studio" }).waitFor();
    return v;
  };
  const enter = async (f, name) => { await f.locator(".file-row", { hasText: name }).first().click(); await f.getByRole("button", { name: "Go to parent folder" }).waitFor(); };
  const panel = (f) => f.getByRole("region", { name: "What is new here" });
  const start = async (f) => {
    await f.getByRole("button", { name: "More", exact: true }).click();
    const row = f.getByRole("menuitem", { name: "What is new here…" }), more = f.getByRole("menuitem", { name: "More…" });
    await f.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    if (!await row.count()) await more.click();
    await row.click(); await panel(f).waitFor();
    await panel(f).getByRole("button", { name: "Stop" }).waitFor({ state: "detached", timeout: 60_000 });
  };
  const rows = (f) => panel(f).locator(".fresh-row").evaluateAll((all) => all.map((r) => `${r.querySelector(".finder-name").textContent}: ${r.querySelector(".fresh-what").textContent}`));
  const dots = (f) => f.locator(".file-row:has(.fresh-dot) .file-name").allTextContents();

  await check("switch off: no row, no dot, nothing kept", async () => {
    const { page, frame } = await open({ settings: { labsNewHere: false } });
    await enter(frame, "Shared studio");
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "What is new here…" }).count(), 0);
    await page.close();
  });

  await check("the first time, two days ago: from now on", async () => {
    const { page, frame } = await open({ ago: 2 });
    await enter(frame, "Shared studio");
    await frame.locator(".file-row", { hasText: "Year plan" }).waitFor();
    assert.deepEqual(await dots(frame), []);
    await start(frame);
    await panel(frame).getByRole("heading", { name: "From now on" }).waitFor();
    await snap(page, "first-light-1100");
    await frame.waitForTimeout(900); // kept half a second after the last change
    await page.close();
  });

  // What came in over two days, from a colleague and from the sync.
  put("Shared studio/Invoice 2042 North bakery.pdf", 0.05, "%PDF-1.4", 88 * KB);
  put("Shared studio/Shopfront in the morning.jpg", 0.9, "\xff\xd8", 5100 * KB);
  put("Shared studio/Clients/Harbour cafe/Letter about the sign.md", 0.1, "# The sign\n\nDear Ines,\n\nThe lettering is brass, and the wall needs two days to dry.\n");
  put("Shared studio/Clients/North bakery/A very long name for a scan of the second page of the letter from the housing association about the roof.pdf", 0.95, "%PDF-1.4", 800 * KB);
  put("Shared studio/Clients/Old photo from the archive.tif", 900, "II", 9000 * KB);
  put("Shared studio/Year plan.xlsx", 0.03, "PK", 74 * KB);
  renameSync(at("Shared studio/IMG_2041.jpg"), at("Shared studio/Harbour at dusk.jpg"));
  renameSync(at("Shared studio/Inbox/Scan 0012.pdf"), at("Shared studio/Clients/Scan 0012.pdf"));
  rmSync(at("Shared studio/Old quotes"), { recursive: true });
  rmSync(at("Shared studio/Price list.csv"));

  for (const [theme, w] of [["light", 1100], ["dark", 1100], ["light", 380], ["dark", 380]]) {
    await check(`the marks in the list, and the page: ${theme}, ${w} px`, async () => {
      const { page, frame } = await open({ theme, w });
      await enter(frame, "Shared studio");
      await frame.locator(".file-row", { hasText: "Clients" }).locator(".fresh-dot").waitFor();
      const marked = await dots(frame);
      for (const name of ["Clients", "Invoice 2042 North bakery.pdf", "Year plan.xlsx", "Harbour at dusk.jpg", "Shopfront in the morning.jpg"]) assert.ok(marked.includes(name), `${name} has its dot`);
      assert.equal(marked.length, 5);
      await frame.getByRole("option", { name: /Year plan\.xlsx.*Changed since you last looked/ }).waitFor();
      await snap(page, `list-${theme}-${w}`);
      await frame.locator(".fresh-strip").getByRole("button", { name: "Show" }).click();
      await panel(frame).getByRole("heading", { name: /^4 files came in since .+, 2 changed, 2 were renamed or moved and 2 are gone$/ }).waitFor();
      const all = await rows(frame);
      for (const line of ["Year plan.xlsx: Changed, 13.0 KB larger", "Harbour at dusk.jpg: Likely renamed, was IMG_2041.jpg", "Scan 0012.pdf: Likely moved, was in Inbox", "Old quotes: Folder gone, with 2 files", "Price list.csv: Gone", "Old photo from the archive.tif: Added"]) assert.ok(all.includes(line), `${line} in ${all.join(" | ")}`);
      await snap(page, `page-${theme}-${w}`);
      await panel(frame).getByRole("option", { name: /Letter about the sign/ }).click();
      await frame.getByRole("heading", { name: "Letter about the sign.md" }).waitFor();
      if (w > 620) assert.equal(await panel(frame).isVisible(), true, "the page is still there");
      else { await frame.getByRole("button", { name: "Back to files" }).click(); await panel(frame).getByRole("option", { name: /Letter about the sign/ }).waitFor(); }
      await panel(frame).getByRole("button", { name: "Show in its folder" }).waitFor();
      await snap(page, `open-${theme}-${w}`);
      await panel(frame).getByRole("option", { name: /Price list/ }).click();
      await panel(frame).getByRole("button", { name: "Look in Trash" }).click();
      await panel(frame).getByText("It is not in Files’ Trash").waitFor();
      await snap(page, `gone-${theme}-${w}`);
      await panel(frame).getByRole("button", { name: /^Since when/ }).click();
      await frame.getByRole("menuitem", { name: /This week/ }).waitFor();
      await snap(page, `since-${theme}-${w}`);
      await page.close();
    });
  }

  await check("keys: down the list, to its folder, and the page from there", async () => {
    const { page, frame } = await open();
    await enter(frame, "Shared studio");
    await start(frame);
    const list = panel(frame).getByRole("listbox");
    await list.focus();
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    assert.equal(await panel(frame).locator(".fresh-row.at").count(), 1);
    await panel(frame).getByRole("button", { name: /^Gone/ }).click();
    assert.equal((await rows(frame)).length, 2);
    await panel(frame).getByRole("button", { name: /^All/ }).click();
    await panel(frame).getByRole("option", { name: /Letter about the sign/ }).click();
    await panel(frame).getByRole("button", { name: "Show in its folder" }).click();
    await frame.locator(".file-row.selected", { hasText: "Letter about the sign" }).waitFor();
    assert.equal(await panel(frame).count(), 0);
    await page.close();
  });

  await check("since a day, and this week", async () => {
    const { page, frame } = await open();
    await enter(frame, "Shared studio");
    await start(frame);
    await panel(frame).getByRole("button", { name: /^Since when/ }).click();
    await frame.getByRole("menuitem", { name: "Since a day…" }).click();
    await frame.getByLabel("Since the start of").fill(new Date(Date.now() - 20 * DAY).toISOString().slice(0, 10));
    await snap(page, "day-light");
    await frame.getByRole("button", { name: "Show since this day" }).click();
    await panel(frame).getByText(/Files has kept track here since/).waitFor();
    assert.ok((await rows(frame)).some((r) => r === "Menu board.psd: New or changed"), "by its date alone");
    await snap(page, "sinceday-light");
    await page.close();
  });

  await check("git's own marks beside these: a word and a dot", async () => {
    const git = (...a) => execFileSync("git", ["-c", "user.name=Ines", "-c", "user.email=ines@example.com", ...a], { cwd: t.host.workspace, stdio: "ignore" });
    git("init"); git("add", "Shared studio/Notes for the accountant.txt", "Shared studio/Year plan.xlsx"); git("commit", "-m", "Plan");
    put("Shared studio/Year plan.xlsx", 0.01, "PK", 75 * KB);
    const { page, frame } = await open({ settings: { labsGitMarks: true } });
    await enter(frame, "Shared studio");
    const row = frame.locator(".file-row", { hasText: "Year plan" });
    await row.locator(".git-mark").waitFor(); await row.locator(".fresh-dot").waitFor();
    await frame.locator(".file-row", { hasText: "Notes for the accountant" }).waitFor();
    await snap(page, "git-light-1100");
    await page.close();
    rmSync(at(".git"), { recursive: true });
  });

  await check("what I do here is not new, what comes in is; then all is seen, also next time", async () => {
    const { page, frame } = await open();
    await enter(frame, "Shared studio");
    await frame.locator(".fresh-strip").getByRole("button", { name: "Mark all as seen" }).click();
    await frame.locator(".fresh-dot").first().waitFor({ state: "detached" });
    await frame.getByRole("button", { name: "New file", exact: true }).click();
    await frame.getByRole("textbox", { name: "Name" }).fill("My own list.txt"); await page.keyboard.press("Enter");
    await frame.locator(".file-row", { hasText: "My own list" }).waitFor();
    await frame.waitForTimeout(900);
    assert.deepEqual(await dots(frame), []);
    put("Shared studio/From Ines.pdf", 0, "%PDF-1.4");
    await frame.locator(".file-row", { hasText: "From Ines" }).locator(".fresh-dot").waitFor();
    assert.deepEqual(await dots(frame), ["From Ines.pdf"]);
    await snap(page, "comes-in-light");
    // Seen for a moment, then left: gone the next time.
    await page.mouse.move(300, 300); await page.mouse.move(320, 320); await frame.waitForTimeout(1800);
    await frame.getByRole("button", { name: "Workspace", exact: true }).click();
    await frame.locator(".file-row", { hasText: "Home" }).waitFor(); await frame.waitForTimeout(900);
    await page.close();
    const next = await open();
    await enter(next.frame, "Shared studio");
    await next.frame.locator(".file-row", { hasText: "From Ines" }).waitFor(); await next.frame.waitForTimeout(700);
    assert.deepEqual(await dots(next.frame), []);
    await next.page.close();
  });

  await check("20,000 files in 400 folders", async () => {
    for (let i = 0; i < 20_000; i++) put(`Archive/Box ${i % 400}/Receipt ${i}.${i % 3 ? "txt" : "pdf"}`, 40 + i % 700, `Paid ${i}`);
    const first = await open();
    await enter(first.frame, "Archive");
    let began = Date.now();
    await start(first.frame);
    await panel(first.frame).getByRole("heading", { name: "From now on" }).waitFor({ timeout: 60_000 });
    console.log(`  looked through 20,000 files and kept them in ${Date.now() - began} ms`);
    await first.frame.waitForTimeout(3000);
    await first.page.close();
    for (let i = 0; i < 3000; i++) put(`Archive/Box ${i % 400}/New receipt ${i}.pdf`, 0, `Paid ${i} again`);
    const { page, frame } = await open();
    await enter(frame, "Archive");
    began = Date.now();
    await start(frame);
    await panel(frame).getByRole("heading", { name: /^3,000 files came in/ }).waitFor({ timeout: 60_000 });
    console.log(`  3,000 new among 23,000 after ${Date.now() - began} ms`);
    assert.ok(await panel(frame).locator(".fresh-row").count() < 60, "only the rows in sight are on the page");
    await snap(page, "many-light");
    began = Date.now();
    await panel(frame).getByRole("button", { name: "Mark all as seen" }).click();
    await panel(frame).getByRole("heading", { name: /^Nothing is new/ }).waitFor();
    console.log(`  marked as seen in ${Date.now() - began} ms`);
    await page.close();
  });
} finally { await t.close(); }
// The folder stopped being a git repository while Files was looking at it: its question about that answers 404.
done(t.errors.filter((e) => !e.includes("404 (Not Found)")));
