import { boot, setLab, shot, CHROME } from "./lib.mjs";
console.log("browser:", CHROME);
const MODS = ["Control", "Alt", "Shift", "Meta"];
const s = await boot({ permissions: [] });
const { page } = s;
const st = async () => { const t = (await page.locator("body").allInnerTexts()).join("\n"); return page.evaluate((t) => {
  return { map: !!document.querySelector("[data-testid=hyper-map]"), chips: document.querySelectorAll(".hm-chip").length,
    caps: !!document.querySelector('[role=switch][aria-label="Caps Lock is Hyper"]'), keep: /Keep the map lit/.test(t), pal: !!document.querySelector(".pal-item") };
}, t); };
const hold = async () => { for (const m of MODS) await page.keyboard.down(m); };
const release = async () => { for (const m of MODS.slice().reverse()) await page.keyboard.up(m); };
const gotoShortcuts = async () => {
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.waitForTimeout(500);
  // Shortcuts is a tab of General in the Settings side list (round 2 kept the list within ten items).
  await page.getByText("General", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole("tab", { name: "Shortcuts", exact: true }).first().click();
  await page.waitForTimeout(700);
};
let fails = 0;
const check = (n, c, d) => { console.log(c ? "ok  " : "FAIL", n, c ? "" : JSON.stringify(d)); if (!c) fails++; };
try {
  await setLab(page, "A spare key for shortcuts", false);
  await page.keyboard.press("Escape");
  await hold(); await page.waitForTimeout(700);
  let d = await st(); check("off: holding the four modifiers lights no map", !d.map && d.chips === 0, d);
  await page.keyboard.press("Space"); await page.waitForTimeout(300);
  d = await st(); check("off: Hyper+Space does not open the bar", !d.pal, d);
  await release();
  await page.keyboard.press("Escape");
  await gotoShortcuts(); d = await st(); await shot(page, "hy2-off-shortcuts");
  check("off: Shortcuts shows no Hyper controls", !d.caps && !d.keep, d);
  await setLab(page, "A spare key for shortcuts", true);
  await gotoShortcuts(); d = await st(); await shot(page, "hy2-on-shortcuts");
  check("on: Shortcuts shows Caps Lock and Keep the map lit", d.caps && d.keep, d);
  const sw = page.getByRole("switch", { name: "Keep the map lit" });
  await sw.click(); await page.waitForTimeout(400);
  d = await st(); await shot(page, "hy2-keep-lit");
  check("on: Keep the map lit shows the map with nothing held", d.map && d.chips > 0, d);
  await sw.click(); await page.waitForTimeout(400);
  d = await st(); check("on: turning Keep the map lit off removes the map", !d.map, d);
  await setLab(page, "A spare key for shortcuts", false); await page.waitForTimeout(300);
  await hold(); await page.waitForTimeout(700);
  d = await st(); check("off again: holding the modifiers lights no map", !d.map, d);
  await release();
  await gotoShortcuts(); d = await st();
  check("off again: Hyper controls are gone from Shortcuts", !d.caps && !d.keep, d);
} catch (e) { console.log("ERR", String(e).slice(0, 500)); fails++; await shot(page, "hy2-err").catch(() => {}); }
await s.close().catch(() => {});
console.log(fails ? `hyper: ${fails} failed` : "hyper: live checks passed");
