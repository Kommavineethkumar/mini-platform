// End-to-end check of Files' lab "Open and make zip files" (`labsZip`) against the real Mini host: real worker, real folder on disk,
// zips made by Python and by zip, and the ones made here opened by both. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-zipfiles.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace;
  const at = (p) => join(ws, p), on = (p) => existsSync(at(p));
  const put = (p, body, days = 3) => { mkdirSync(at(join(p, "..")), { recursive: true }); writeFileSync(at(p), body); const when = new Date(Date.now() - days * 86_400_000); utimesSync(at(p), when, when); };
  const picture = (hue, words) => `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="hsl(${hue} 70% 78%)"/><stop offset="1" stop-color="hsl(${hue + 30} 55% 52%)"/></linearGradient></defs><rect width="900" height="600" fill="url(#g)"/><circle cx="660" cy="190" r="80" fill="#fff" opacity=".85"/><path d="M0 460q220-130 450-20t450-40v200H0z" fill="hsl(${hue + 60} 35% 32%)"/><text x="50" y="560" font-family="sans-serif" font-size="34" fill="#fff">${words}</text></svg>`;
  // What a studio would get by mail: photos, a plan, a contract that needs a password, and the odd name a careless program leaves.
  const src = join(ws, "..", "mail");
  const mail = (p, body, days) => { mkdirSync(join(src, p, ".."), { recursive: true }); writeFileSync(join(src, p), body); const when = new Date(Date.now() - days * 86_400_000); utimesSync(join(src, p), when, when); };
  mail("Lisbon trip/Day by day.md", "# Lisbon, day by day\n\n**Friday.** Arrive 14:20, tram 28 to the flat. Dinner at seven in Alfama.\n\n**Saturday**\n\n- 9:30 Tile museum, tickets are paid\n- 12:00 Lunch by the river\n- 16:00 Meet Inês at the printer\n\n**Sunday.** Market, then the 18:05 flight.\n", 2);
  mail("Lisbon trip/Costs.csv", "what,who,euro\nFlat,Asha,310\nTrain,Noor,46\nTile museum,Asha,24\n", 2);
  mail("Lisbon trip/Packing list.txt", "Raincoat\nSketchbook\nTwo adapters\n", 5);
  for (const [i, w] of ["Alfama from the terrace", "Tram 28", "Tiles, second floor", "River at noon"].entries()) mail(`Lisbon trip/Photos/${String(i + 1)} ${w}.svg`, picture(i * 80 + 10, w), 9 + i);
  mail("Lisbon trip/Photos/Raw/IMG_2204.dng", randomBytes(2_300_000), 12);
  mail("Lisbon trip/Tickets/Flight home.pdf", randomBytes(181_000), 20);
  mail("Lisbon trip/Tickets/بطاقة المتحف.txt", "Two adults, Saturday 9:30", 20);
  mail("Lisbon trip/.DS_Store", "x", 1);
  execFileSync("zip", ["-qr", at("Lisbon trip.zip"), "Lisbon trip"], { cwd: src });
  execFileSync("python3", ["-I", "-c", `
import zipfile,sys
z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)
z.writestr('Offer.txt','Printing, 400 copies: 1,240 euro\\n')
z.writestr('../../startup.sh','echo no')
z.writestr('old packing.bin',b'a'*5000,zipfile.ZIP_LZMA)
z.close()
z=zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED)
for i in range(1200): z.writestr('scans/page %d.txt'%(i+1),'Page %d of the archive\\n'%(i+1)*20)
z.close()`, at("From the printer.zip"), at("Archive scans.zip")]);
  writeFileSync(join(src, "Contract.txt"), "Signed copy");
  execFileSync("zip", ["-q", "-P", "secret", at("From the printer.zip"), "Contract.txt"], { cwd: src });
  put("Broken download.zip", "PK\u0003\u0004 this one was cut off half way");
  put("Studio/Brand/Logo.svg", picture(200, "Studio"));
  put("Studio/Brand/Colours.md", "# Colours\n\nInk, paper, and one blue.\n");
  put("Studio/Invoices/2026-11.csv", "client,euro\nLima,900\n");
  put("Studio/Film.mp4", randomBytes(9_500_000));
  put("Studio/Log of the plotter.txt", "ready\n".repeat(2_000_000));
  put("Studio/.DS_Store", "x"); put("Studio/.env", "KEY=1");
  put("Notes.md", "# Notes\n\nCall the printer on Monday.\n");
  put("Price list.csv", "item,price\nTea,3\n");
  const loose = readdirSync(ws);

  const open = async (opts = {}) => { const v = await t.open(APP, { w: 1100, h: 700, settings: { labsZip: true }, ...opts }); await v.frame.waitForSelector(".file-row", { timeout: 20000 }); return v; };
  const row = (f, name) => f.locator(".file-list .file-row", { has: f.locator(".file-name", { hasText: new RegExp(`^${name.replace(/[.*+?()]/g, "\\$&")}$`) }) });
  const entry = (f, name) => f.locator(".zip-list .zip-row", { has: f.locator(".file-name", { hasText: new RegExp(`^${name.replace(/[.*+?()]/g, "\\$&")}$`) }) });
  const line = (f) => f.locator('[data-mini-region="zip/job-result"]:visible');
  const see = async (f, name) => { await row(f, name).click(); await f.locator(".zip-list").waitFor(); };

  await check("switch off: a zip is a file like any other", async () => {
    const { page, frame } = await open({ settings: {} });
    await row(frame, "Lisbon trip.zip").click();
    await page.waitForTimeout(300);
    assert.equal(await frame.locator(".zip").count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("shows what is inside, opens folders in place and filters", async () => {
    await see(frame, "Lisbon trip.zip");
    await frame.locator(".zip-sum").getByText("10 files, ").waitFor();
    await frame.locator(".zip-sum").getByText("Into a new folder “Lisbon trip”").waitFor();
    assert.equal(await entry(frame, ".DS_Store").count(), 0);
    await entry(frame, "Photos").click();
    await entry(frame, "2 Tram 28.svg").waitFor();
    await snap(page, "zip-inside-light-wide");
    await frame.getByLabel("Filter the files in Lisbon trip.zip").fill("photos tram");
    assert.equal(await frame.locator(".zip-row").count(), 1);
    await snap(page, "zip-filter-light-wide");
    await frame.getByLabel("Filter the files in Lisbon trip.zip").fill("");
  });
  await check("looks at a page, a picture and a table without taking them out", async () => {
    await entry(frame, "Day by day.md").click();
    await frame.locator(".zip-look h1").getByText("Lisbon, day by day").waitFor();
    await snap(page, "zip-look-page-light-wide");
    await page.keyboard.press("Escape");
    await entry(frame, "2 Tram 28.svg").click();
    await frame.locator(".zip-look img").waitFor();
    await snap(page, "zip-look-picture-light-wide");
    await frame.getByRole("button", { name: "Back to Lisbon trip.zip" }).click();
    await entry(frame, "Costs.csv").click();
    await frame.locator(".zip-look td").first().waitFor();
    await frame.getByRole("button", { name: "Back to Lisbon trip.zip" }).click();
    assert.deepEqual(readdirSync(ws).filter((n) => !n.startsWith(".")), loose);
  });
  await check("takes out what is ticked, then all of it, and Undo puts the new folder in Trash", async () => {
    await entry(frame, "Costs.csv").locator("[data-tick]").click();
    await entry(frame, "Tickets").locator("[data-tick]").click();
    await frame.locator(".zip-sum").getByText("2 ticked, ").waitFor();
    await snap(page, "zip-ticked-light-wide");
    await frame.getByRole("button", { name: "Take out 2" }).click();
    await line(frame).getByText("Took out 3 files.").waitFor();
    assert.ok(on("Costs.csv") && on("Tickets/بطاقة المتحف.txt"));
    await frame.getByRole("button", { name: "Let go of ticked items" }).click();
    await frame.getByRole("button", { name: "Take out all" }).click();
    await line(frame).getByText("Took out 10 files into “Lisbon trip”.").waitFor();
    assert.equal(Buffer.compare(readFileSync(at("Lisbon trip/Photos/Raw/IMG_2204.dng")), readFileSync(join(src, "Lisbon trip/Photos/Raw/IMG_2204.dng"))), 0);
    await frame.locator(".zip-list:focus").waitFor({ timeout: 3000 });
    assert.ok(!on("Lisbon trip/Lisbon trip") && !on("Lisbon trip/.DS_Store"));
    await snap(page, "zip-out-done-light-wide");
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("Moved “Lisbon trip” to Trash.").waitFor();
    await frame.locator(".zip-list:focus").waitFor({ timeout: 3000 });
    assert.ok(!on("Lisbon trip"));
  });
  await check("says in words what can't come out, and that a broken zip is broken", async () => {
    await see(frame, "From the printer.zip");
    await frame.locator(".zip-note").getByText("3 files can't be taken out").waitFor();
    await snap(page, "zip-stuck-light-wide");
    await frame.getByRole("button", { name: "Take out all" }).click();
    await line(frame).getByText("Took out 1 file into “From the printer”. 3 files stay in the zip.").waitFor();
    assert.ok(!existsSync(join(ws, "..", "startup.sh")) && !existsSync(join(ws, "..", "..", "startup.sh")));
    await row(frame, "Broken download.zip").click();
    await frame.getByText("This zip can't be opened", { exact: true }).waitFor();
    await snap(page, "zip-broken-light-wide");
  });
  await check("a zip with 1,200 files: rows in steps, the keyboard, and all of it out", async () => {
    await see(frame, "Archive scans.zip");
    await frame.getByRole("button", { name: "Show 400 more" }).waitFor();
    await frame.locator(".zip-list").focus();
    await page.keyboard.press("End");
    await frame.locator(".at-cursor").getByText("page 1200.txt").waitFor();
    const began = Date.now();
    await frame.getByRole("button", { name: "Take out all" }).click();
    await line(frame).getByText("Took out 1,200 files into “Archive scans”.").waitFor({ timeout: 60000 });
    console.log(`      1,200 files in ${Date.now() - began} ms`);
    assert.equal(readdirSync(at("Archive scans")).length, 1200);
  });
  await check("makes a zip of a folder that other programs open, and says what stays out", async () => {
    await row(frame, "Studio").click({ button: "right" });
    await snap(page, "zip-menu-light-wide");
    await frame.getByRole("menuitem", { name: "Make a zip…" }).click();
    const dialog = frame.getByRole("dialog", { name: "Make a zip of Studio" });
    await dialog.getByText("5 files").waitFor();
    await dialog.getByText("Left out: 1 system file and 1 protected item.").waitFor();
    await snap(page, "zip-make-light-wide");
    await dialog.getByLabel("Name").fill("Studio for Inês");
    await dialog.getByRole("button", { name: "Make zip" }).click();
    await line(frame).getByText("Made “Studio for Inês.zip”: 5 files").waitFor({ timeout: 60000 });
    await snap(page, "zip-made-light-wide");
    assert.match(execFileSync("unzip", ["-t", at("Studio for Inês.zip")], { encoding: "utf8" }), /No errors detected/);
    const py = JSON.parse(execFileSync("python3", ["-I", "-c", "import zipfile,sys,json;z=zipfile.ZipFile(sys.argv[1]);print(json.dumps([z.testzip(),{i.filename:[i.compress_type,i.file_size,i.compress_size] for i in z.infolist()}]))", at("Studio for Inês.zip")], { encoding: "utf8" }));
    assert.equal(py[0], null);
    assert.equal(py[1]["Studio/Film.mp4"][0], 0);
    assert.ok(py[1]["Studio/Log of the plotter.txt"][2] < 100_000);
    assert.ok(!readdirSync(ws).some((n) => n.startsWith(".mini-part-")));
    await see(frame, "Studio for Inês.zip");
    await frame.locator(".zip-sum").getByText("5 files, ").waitFor();
  });
  await check("Stop in the middle of a large zip leaves nothing behind", async () => {
    put("Large/one.bin", randomBytes(60_000_000)); put("Large/two.txt", randomBytes(60_000_000));
    await page.waitForTimeout(800);
    await row(frame, "Large").click({ button: "right" });
    await frame.getByRole("menuitem", { name: "Make a zip…" }).click();
    await frame.getByRole("dialog").getByText("2 files").waitFor();
    await frame.getByRole("button", { name: "Make zip" }).click();
    await page.waitForTimeout(700);
    await snap(page, "zip-progress-light-wide");
    await frame.locator('[data-mini-region="zip/job"]').getByRole("button", { name: "Stop" }).click();
    await line(frame).getByText("Stopped. No zip was made.").waitFor({ timeout: 20000 });
    assert.ok(!on("Large.zip") && !readdirSync(ws).some((n) => n.startsWith(".mini-part-")));
    await line(frame).getByRole("button", { name: "Dismiss" }).click();
    await row(frame, "Large").click({ button: "right" });
    await frame.getByRole("menuitem", { name: "Make a zip…" }).click();
    await frame.getByRole("dialog").getByText("2 files").waitFor();
    const began = Date.now();
    await frame.getByRole("button", { name: "Make zip" }).click();
    await line(frame).getByText("Made “Large.zip”: 2 files").waitFor({ timeout: 90000 });
    console.log(`      ${statSync(at("Large.zip")).size} bytes in ${Date.now() - began} ms`);
    execFileSync("unzip", ["-tq", at("Large.zip")]);
    await see(frame, "Large.zip");
    await frame.getByRole("button", { name: "Take out all" }).click();
    await line(frame).getByText("Took out 2 files into “Large 2”.").waitFor({ timeout: 90000 });
    assert.equal(Buffer.compare(readFileSync(at("Large 2/two.txt")), readFileSync(at("Large/two.txt"))), 0);
    await page.close();
  });
  await check("Make a zip in the pick bar, with Pick several files on", async () => {
    const v = await open({ settings: { labsZip: true, labsPick: true } });
    for (const n of ["Notes.md", "Price list.csv"]) await row(v.frame, n).click({ modifiers: ["Control"] });
    await snap(v.page, "zip-pick-light-wide");
    await v.frame.getByRole("button", { name: "Make a zip…" }).click();
    await v.frame.getByRole("dialog", { name: "Make a zip of 2 items" }).getByText("2 files").waitFor();
    await v.frame.getByRole("button", { name: "Make zip" }).click();
    await line(v.frame).getByText("Made “Picked files.zip”: 2 files").waitFor();
    await v.page.close();
  });
  for (const [theme, w, h] of [["dark", 1100, 700], ["light", 380, 680], ["dark", 380, 680]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const v = await open({ theme, w, h }), name = `${theme}-${w > 600 ? "wide" : "narrow"}`;
      await see(v.frame, "Lisbon trip.zip");
      await entry(v.frame, "Photos").click();
      await entry(v.frame, "Costs.csv").locator("[data-tick]").click();
      await entry(v.frame, "3 Tiles, second floor.svg").locator("[data-tick]").click();
      await snap(v.page, `zip-ticked-${name}`);
      await entry(v.frame, "Day by day.md").click();
      await v.frame.locator(".zip-look h1").waitFor();
      await snap(v.page, `zip-look-page-${name}`);
      await v.page.keyboard.press("Escape");
      await v.frame.getByRole("button", { name: "Let go of ticked items" }).click();
      await v.frame.getByRole("button", { name: "Take out all" }).click();
      await line(v.frame).getByText("Took out 10 files").waitFor();
      await snap(v.page, `zip-out-done-${name}`);
      await line(v.frame).getByRole("button", { name: "Undo" }).click();
      await line(v.frame).getByText("to Trash.").waitFor();
      if (w < 600) await v.frame.getByRole("button", { name: "Back to files" }).click();
      await see(v.frame, "From the printer.zip");
      await snap(v.page, `zip-stuck-${name}`);
      if (w < 600) await v.frame.getByRole("button", { name: "Back to files" }).click();
      await row(v.frame, "Studio").click({ button: "right" });
      await v.frame.getByRole("menuitem", { name: "Make a zip…" }).click();
      await v.frame.getByRole("dialog").getByText("5 files").waitFor();
      await snap(v.page, `zip-make-${name}`);
      await v.page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
