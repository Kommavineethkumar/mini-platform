// Live check of the Cairn lab: off -> on -> stone drafted on leaving a pane -> reload and reopen -> off.
import { boot, shot, setLab, openLabs, reload } from "./lib.mjs";

const s = await boot();
const { page } = s;
const log = (...a) => console.log(...a);
const palette = async (q) => {
  await page.keyboard.press("Meta+k");
  const box = page.getByRole("combobox", { name: /Search, open or ask/ });
  await box.waitFor();
  const chip = page.locator(".pal-scope, [class*=scope]").filter({ hasText: /^in / }).first();
  if (await chip.count()) { await chip.click().catch(() => {}); await page.waitForTimeout(150); }
  await box.fill(q);
  await page.waitForTimeout(400);
  return box;
};
const rows = async () => (await page.locator(".pal-item").allInnerTexts()).map((x) => x.replace(/\n/g, " | ").slice(0, 90));
const closePal = async () => { for (let i = 0; i < 3; i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(150); } };
const install = async (name) => {
  await page.locator('button[aria-label="Library"]').click();
  await page.getByPlaceholder("Search library").waitFor();
  await page.getByPlaceholder("Search library").fill(name);
  await page.waitForTimeout(500);
  await page.locator(`button[aria-label="Get ${name}"]`).first().click();
  await page.getByRole("button", { name: "Continue", exact: true }).click().catch(() => {});
  await page.getByRole("button", { name: /^Install for/ }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
};
const stonesStorage = () => page.evaluate(() => Object.entries(localStorage).filter(([k]) => /cairn/i.test(k)).map(([k, v]) => `${k}=${v.slice(0, 400)}`));
try {
  await install("Notes");
  await install("Schedule");
  await install("Files");

  // 1. OFF
  await palette("Stones");
  log("OFF palette rows for Stones:", JSON.stringify(await rows()));
  await shot(page, "cairn-1-off-palette");
  await closePal();
  log("OFF storage:", JSON.stringify(await stonesStorage()));

  // 2. ON
  await openLabs(page);
  await setLab(page, "Cairn", true);
  await shot(page, "cairn-2-labs-on");
  await page.clock.install();
  await closePal();

  // open Notes in the pane, dwell, then go to Schedule (leaving Notes)
  await palette("Files"); await page.keyboard.press("Enter"); await page.waitForTimeout(1500);
  await page.clock.runFor(31_000);
  await shot(page, "cairn-3-notes-open");
  log("top buttons:", JSON.stringify(await page.locator("header button, .topbar button, [class*=top] button").evaluateAll((b) => b.map((x) => x.getAttribute("aria-label") || x.title).filter(Boolean).slice(0, 30))));
  await page.getByRole("button", { name: "2 panes", exact: true }).first().click();
  await page.waitForTimeout(800);
  await shot(page, "cairn-3b-split");
  log("regions:", JSON.stringify(await page.locator("[role=region]").evaluateAll((r) => r.map((x) => x.getAttribute("aria-label")))));
  await page.getByRole("region", { name: /Empty pane 2/ }).getByRole("button", { name: /Notes/ }).first().click();
  await page.waitForTimeout(1500);
  // make sure focus really moved to the second pane: click inside it
  await page.mouse.click(1250, 700);
  await page.waitForTimeout(300);
  log("focused pane label:", await page.evaluate(() => document.activeElement?.closest("[aria-label]")?.getAttribute("aria-label")));
  await page.clock.runFor(25_000);
  await page.waitForTimeout(500);
  await shot(page, "cairn-4-after-leaving");
  log("ON storage after leaving Notes:", JSON.stringify(await stonesStorage()));
  await palette("Stones");
  log("ON palette rows:", JSON.stringify(await rows()));
  await shot(page, "cairn-5-palette-stones");
  await page.keyboard.press("Enter"); await page.waitForTimeout(700);
  await shot(page, "cairn-6-stones-list");
  log("dialog:", (await page.locator("[role=dialog]").first().allInnerTexts())[0] ?? "(none)");
  await page.keyboard.press("Escape");

  // 3. reload, still listed?
  await reload(page);
  await palette("Stones"); await page.keyboard.press("Enter"); await page.waitForTimeout(700);
  log("after reload dialog:", (await page.locator("[role=dialog]").first().allInnerTexts())[0] ?? "(none)");
  await shot(page, "cairn-7-after-reload");
  const reopen = page.getByRole("button", { name: "Reopen" }).first();
  if (!process.env.NOREOPEN && await reopen.count()) { await reopen.click(); await page.waitForTimeout(1500); await shot(page, "cairn-8-reopened"); log("reopened"); } else log("no Reopen button");
  await page.keyboard.press("Escape");

  // 4. OFF again
  await openLabs(page);
  await setLab(page, "Cairn", false);
  await page.keyboard.press("Escape");
  await palette("Stones");
  log("OFF-again palette rows:", JSON.stringify(await rows()));
  await shot(page, "cairn-9-off-again");
  await closePal();
  const stored0 = JSON.stringify(await stonesStorage());
  log("OFF-again storage:", stored0.slice(0, 200));
  log("OFF-again chip count:", await page.locator(".cn-chip").count());
  await palette("Schedule"); await page.keyboard.press("Enter"); await page.waitForTimeout(1200);
  await page.clock.runFor(35_000);
  await page.mouse.click(300, 700); await page.waitForTimeout(300);
  await page.clock.runFor(35_000);
  await page.mouse.click(1250, 700); await page.waitForTimeout(300);
  await page.clock.runFor(35_000);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForTimeout(500);
  const stored1 = JSON.stringify(await stonesStorage());
  log("OFF-again leaving panes adds no stone:", stored1 === stored0 ? "PASS" : "FAIL");
  await shot(page, "cairn-10-off-again-after-leaving");
  await page.getByRole("button", { name: "Settings", exact: true }).first().click(); await page.waitForTimeout(800);
  const nav = async (name) => { await page.getByRole("button", { name }).or(page.getByRole("link", { name })).first().click(); await page.waitForTimeout(700); };
  const text = async () => (await page.locator("body").allInnerTexts()).join("\n");
  const hoNav = await page.getByRole("button", { name: /Hand-off/ }).or(page.getByRole("link", { name: /Hand-off/ })).count();
  log("OFF Settings has Hand-off entry:", hoNav ? "FAIL (present)" : "PASS (absent)");
  await shot(page, "cairn-11-off-settings");
  await nav(/Privacy/); const pr = await text();
  log("OFF Privacy receipt Cairn line:", /Cairn stones/i.test(pr) ? "FAIL (shown)" : "PASS (absent)");
  await shot(page, "cairn-12-off-privacy");
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  await openLabs(page);
  await setLab(page, "Cairn", true);
  await page.keyboard.press("Escape");
  await palette("Stones"); await page.keyboard.press("Enter"); await page.waitForTimeout(700);
  const back = (await page.locator("[role=dialog]").first().allInnerTexts())[0] ?? "(none)";
  log("ON-again dialog:", back.replace(/\n/g, " | ").slice(0, 300), "=>", /Come back|Put the stone back/.test(back) ? "PASS stored stones return (a reopened one as Put the stone back)" : "FAIL");
  await shot(page, "cairn-13-on-again-stones");
} finally { await s.close(); }
