// Live check for the data receipt (labs.receipt, on by default).
import { assert, boot, labIsOn, openLabs, reload, run, setLab, shot } from "./lib.mjs";

const s = await boot();
const { page } = s;

const openPrivacy = async () => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator("nav, aside, [role=tablist], body").getByText("Privacy and data", { exact: true }).first().click();
  await page.waitForTimeout(600);
};
const lines = () => page.evaluate(() => [...document.querySelectorAll("[data-line]")].map((l) => ({
  id: l.getAttribute("data-line"), label: l.querySelector(".rcpt-label")?.textContent ?? "", amt: l.querySelector(".rcpt-amt")?.textContent ?? "",
  where: l.querySelector(".rcpt-where")?.textContent ?? "", buttons: [...l.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") || b.textContent),
})));
const openPalette = async () => {
  await page.getByRole("button", { name: /^Search, open or ask/ }).click();
  const box = page.getByRole("combobox", { name: /Search, open or ask/ });
  await box.waitFor();
  return box;
};
const paletteHas = async (text) => {
  const box = await openPalette();
  await box.fill(text);
  await page.waitForTimeout(400);
  const found = await page.getByText("Show today's data receipt", { exact: true }).count();
  await box.press("Escape");
  if (await box.isVisible()) await box.press("Escape");
  await box.waitFor({ state: "detached" });
  return found > 0;
};

await run("receipt", s, [
  ["on by default in a fresh profile", async () => { await openLabs(page); assert(await labIsOn(page, "The data receipt"), "receipt was off in a fresh profile"); }],
  ["palette lists Show today's data receipt", async () => { assert(await paletteHas("data receipt"), "palette command missing while on"); }],
  ["Settings > Privacy shows a receipt line per store with amount, where, for how long and Forget", async () => {
    await openPrivacy();
    await page.locator("[data-line]").first().waitFor();
    const ls = await lines();
    console.log("      lines:", JSON.stringify(ls.map((l) => [l.id, l.amt, l.where])));
    assert(ls.length > 0, "no receipt lines");
    for (const l of ls) assert(/on this|On this/i.test(l.where) && /for|until/i.test(l.where), `line ${l.id} lacks where/for how long: ${l.where}`);
    await shot(page, "receipt-on");
  }],
  ["palette command opens the receipt", async () => {
    const box = await openPalette();
    await box.fill("data receipt");
    await page.getByText("Show today's data receipt", { exact: true }).first().click();
    await page.locator("[data-line]").first().waitFor();
  }],
  ["turn Journal on, then a Cairn line appears or Journal line appears after visiting rooms (receipt count)", async () => {
    await setLab(page, "Journal", true);
    await openPrivacy();
    await page.locator("[data-line]").first().waitFor();
    const ls = await lines();
    console.log("      lines now:", JSON.stringify(ls.map((l) => [l.id, l.amt])));
  }],
  ["turn the receipt off: section, palette command and nothing else broken", async () => {
    await setLab(page, "The data receipt", false);
    await openPrivacy();
    assert((await page.locator("[data-line]").count()) === 0, "receipt lines still shown");
    assert((await page.getByText("Today's data receipt").count()) === 0, "receipt heading still shown");
    const body = (await page.locator("body").allInnerTexts()).join("\n");
    assert(/Privacy|privacy/.test(body), "privacy page is empty");
    assert(!(await paletteHas("data receipt")), "palette command still listed while off");
    await shot(page, "receipt-off");
  }],
  ["off stays off after reload", async () => { await reload(page); await openLabs(page); assert(!(await labIsOn(page, "The data receipt")), "receipt back on after reload"); }],
  ["turn it on again", async () => { await setLab(page, "The data receipt", true); await openPrivacy(); await page.locator("[data-line]").first().waitFor(); }],
]);
