// End-to-end check of "A team note for today" (Labs, Notes setting `labsTeamToday`) with a small team on a real Portal: Asha, Ben and
// a viewer, each with a host and a browser page of their own. Off shows nothing new; two presses at once make one note; both people's
// lines are kept; what yesterday left open is counted and its note opens; a viewer is told when there is none yet.
//   CHROME=… MINI_SHOTS=/tmp/teamtoday node tools/e2e/labs-teamtoday.e2e.mjs --binary target/debug/mini     (after pnpm build)
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { loadTs } from "../team-window.mjs";
import { check, done, shellPage, snap } from "./lib.mjs";

const NOTES = "dev.mini.notes";
const at = process.argv.indexOf("--binary");
if (at > 0) process.env.MINI_E2E_BINARY = process.argv[at + 1];
const { team, until } = await loadTs("tools/e2e/two-people.ts");
const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [NOTES] });
const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
const errors = [];
const minis = {};
for (const name of ["Asha", "Ben", "Vic"]) minis[name] = await t.of(name).mini(NOTES);
const room = await minis.Asha.collab.room("notes");

/** Notes as `name` sees it, on their own host. */
const open = async (name, { settings = { labsTeamToday: true, labsToday: true }, theme = "light", w = 1100, h = 700 } = {}) => {
  const p = t.of(name), page = await browser.newPage({ viewport: { width: w + 40, height: h + 60 }, locale: name === "Ben" ? "en-US" : "en-GB" });
  page.setDefaultTimeout(8000);
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(`[${name}] ${m.type()}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  await page.route(`${p.url}/shell*`, (route) => route.fulfill({ contentType: "text/html", body: shellPage(p.context, null, settings, minis[name].collab.scope()) }));
  await page.goto(`${p.url}/shell?${new URLSearchParams({ app: NOTES, theme, slot: "pane", w, h, view: "main" })}`);
  const frame = await (await page.waitForSelector("#frame")).contentFrame();
  await frame.waitForSelector(".list-head");
  return { page, frame };
};
const text = (frame) => frame.evaluate(() => document.querySelector("textarea.body")?.value);
const reads = (frame, words) => frame.waitForFunction((s) => document.querySelector("textarea.body")?.value.includes(s), words);
const pad = (n) => String(n).padStart(2, "0");
const idOf = (d) => `n_day${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const now = new Date(), yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
const ID = idOf(now), YESTERDAY = idOf(yesterday);
const long = (d) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const add = (id, words, ago) => room.update(id, { id, text: words, pinned: false, createdAt: Date.now() - ago, updatedAt: Date.now() - ago });

try {
  await add("n_plan", "Spring launch plan\n\nShip the new home page on 14 January. Ben has the copy, Priya has the pictures.", 3 * 3600_000);
  await add("n_names", "Names we like\n\nHarbor, Lantern, Fieldwork", 50 * 3600_000);

  await check("switch off: nothing new", async () => {
    const { page, frame } = await open("Asha", { settings: { labsToday: true } });
    await frame.waitForSelector(".item");
    assert.equal(await frame.locator(".day-way, .day-strip").count(), 0);
    await page.close();
  });

  const vic = await open("Vic", { w: 420, h: 640 });
  await check("a viewer is told there is none yet, and makes none", async () => {
    await vic.frame.click(".day-way button");
    await vic.frame.waitForSelector(".day-said");
    await snap(vic.page, "viewer-none-yet-narrow");
    assert.equal(room.entries().length, 2);
  });

  await add(YESTERDAY, `${long(yesterday)}\n\n- Asha: chose the pictures for the first screen\n  - [ ] Ask the printer for a proof\n- Ben: second draft of the copy\n  - [x] Headline\n  - [ ] Check it on a phone`, 20 * 3600_000);
  const asha = await open("Asha"), ben = await open("Ben", { theme: "dark" });

  await check("both press at the same moment: one note, and both are in it", async () => {
    await Promise.all([asha.frame.click(".day-way button"), ben.frame.click(".day-way button")]);
    for (const p of [asha, ben]) await p.frame.waitForFunction((s) => document.querySelector("textarea.body")?.value.includes(s), String(now.getFullYear()));
    await until("three notes and today's", () => room.entries().length === 4);
    assert.ok(room.get(ID));
    await snap(asha.page, "fresh-wide-light");
  });

  await check("Undo takes back a line that was just added", async () => {
    await asha.frame.locator(".day-strip").getByRole("button", { name: "Write my line" }).click();
    await reads(asha.frame, "- Asha: ");
    await asha.page.keyboard.press("Control+z");
    await asha.frame.waitForFunction(() => !document.querySelector("textarea.body")?.value.includes("Asha"));
  });

  await check("both write their line at once, from the keyboard, and both are kept", async () => {
    for (const p of [asha, ben]) {
      await p.frame.locator(".day-strip").getByRole("button", { name: "Write my line" }).focus();
      await p.page.keyboard.press("Enter");
      await p.frame.waitForFunction(() => document.activeElement === document.querySelector("textarea.body"));
    }
    await Promise.all([asha.page.keyboard.type("pictures are in, proof comes at three"), ben.page.keyboard.type("copy is ready to read")]);
    for (const p of [asha, ben]) { await reads(p.frame, "proof comes at three"); await reads(p.frame, "copy is ready to read"); }
    await until("the same words for both", async () => (await text(asha.frame)) === (await text(ben.frame)) && (await text(ben.frame)) === room.get(ID)?.value.text);
    assert.equal(await asha.frame.locator('[data-testid="conflict-banner"]').count(), 0);
    assert.equal((await text(asha.frame)).split("\n").length, 4);
    await snap(asha.page, "lines-wide-light"); await snap(ben.page, "lines-wide-dark");
  });

  await check("Go to my line finds it again", async () => {
    await asha.frame.locator(".day-strip").getByRole("button", { name: "Go to my line" }).click();
    await asha.page.keyboard.type(", colours checked");
    await reads(ben.frame, "colours checked");
    assert.match(await text(asha.frame), /- Asha: pictures are in, proof comes at three, colours checked/);
  });

  await check("what yesterday left open is counted, and its note opens; the arrows go back", async () => {
    const strip = asha.frame.locator(".day-strip");
    assert.match(await strip.locator(".day-words").textContent(), /^2 to-dos left open yesterday$/);
    await strip.getByRole("button", { name: "Open that note" }).click();
    await reads(asha.frame, "Ask the printer");
    assert.equal(await strip.getByRole("button", { name: /my line/ }).count(), 0);
    await snap(asha.page, "yesterday-wide-light");
    await strip.getByRole("button", { name: "Next day" }).click();
    await reads(asha.frame, "proof comes at three");
  });

  await check("the viewer reads it, with nothing to press but the days", async () => {
    await vic.frame.waitForFunction(() => !document.querySelector(".day-said"));
    await vic.frame.click(".day-way button");
    // Who may only read gets the note laid out, not in the text box.
    await vic.frame.getByText("copy is ready to read").first().waitFor();
    assert.equal(await vic.frame.locator("textarea.body").count(), 0);
    assert.equal(await vic.frame.locator(".day-strip").getByRole("button", { name: /my line/ }).count(), 0);
    await snap(vic.page, "viewer-narrow");
  });

  for (const theme of ["light", "dark"]) await check(`narrow, ${theme}`, async () => {
    const { page, frame } = await open("Ben", { theme, w: 420, h: 640 });
    await snap(page, `list-narrow-${theme}`);
    await frame.click(".day-way button");
    await reads(frame, "copy is ready to read");
    await snap(page, `narrow-${theme}`);
    await page.close();
  });
} finally { await browser.close(); await t.end(); }
done(errors);
