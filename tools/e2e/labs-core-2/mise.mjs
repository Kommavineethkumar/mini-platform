// Live check of the Mise en place lab: empty pane off/on, "Set the desk for", Set it up, Put it back (one undo restores exactly).
import { boot, shot, setLab, openLabs } from "./lib.mjs";

const s = await boot();
const { page } = s;
const log = (...a) => console.log(...a);
let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); if (!ok) failed++; };
const palette = async (q) => {
  await page.keyboard.press("Meta+k");
  const box = page.getByRole("combobox", { name: /Search, open or ask/ });
  await box.waitFor();
  const chip = page.locator(".pal-scope, [class*=scope]").filter({ hasText: /^in / }).first();
  if (await chip.count()) { await chip.click().catch(() => {}); await page.waitForTimeout(150); }
  await box.fill(q);
  await page.waitForTimeout(500);
  return box;
};
const rows = async () => (await page.locator(".pal-item").allInnerTexts()).map((x) => x.replace(/\n/g, " | ").slice(0, 120));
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
// What the stage looks like: the panes (aria-label of each region / pane) and the grid.
const layoutSig = () => page.evaluate(() => {
  const st = document.querySelector('[role=group][aria-label="Workspace"], .panes');
  const cols = st ? getComputedStyle(st).gridTemplateColumns : "";
  const panes = [...document.querySelectorAll('[role=region][aria-label^="Empty pane"], [data-item], iframe[data-item]')].map((e) => e.getAttribute("aria-label") || e.getAttribute("data-item") || e.tagName);
  const titles = [...document.querySelectorAll(".panes .ph .app, .panes .ph .ttl")].map((e) => e.textContent.trim());
  return JSON.stringify({ cols, panes, titles, mode: document.querySelector("[data-surface]")?.getAttribute("data-surface") || null });
});
const miseText = async () => ((await page.locator("section.mise").count()) ? ((await page.locator("section.mise").first().allInnerTexts())[0] ?? "").replace(/\n/g, " | ") : null);
const openLayout = async (n) => { await page.getByRole("button", { name: `${n} pane${n > 1 ? "s" : ""}`, exact: true }).first().click(); await page.waitForTimeout(800); };

try {
  await install("Notes");
  await install("Schedule");

  // A real meeting in ~20 minutes, made through Schedule's own New event form.
  await palette("Schedule"); await page.keyboard.press("Enter"); await page.waitForTimeout(2500);
  const f = page.frames().find((x) => x !== page.mainFrame() && x.url().includes("_grant"));
  await f.getByRole("button", { name: "New event" }).click();
  await page.waitForTimeout(600);
  const t = await page.evaluate(() => {
    const p = (n) => String(n).padStart(2, "0");
    const a = new Date(Date.now() + 20 * 60_000), b = new Date(Date.now() + 80 * 60_000);
    return { d: `${a.getFullYear()}-${p(a.getMonth() + 1)}-${p(a.getDate())}`, s: `${p(a.getHours())}:${p(a.getMinutes())}`, e: `${p(b.getHours())}:${p(b.getMinutes())}`, db: `${b.getFullYear()}-${p(b.getMonth() + 1)}-${p(b.getDate())}` };
  });
  log("meeting", JSON.stringify(t));
  await f.locator("input[type=text]").nth(1).fill("Design review");
  await f.locator("input[type=date]").first().fill(t.d);
  await f.locator("input[type=time]").nth(0).fill(t.s);
  await f.locator("input[type=time]").nth(1).fill(t.e);
  await shot(page, "mise-1-event-form");
  await f.getByRole("button", { name: "Create event" }).click();
  await page.waitForTimeout(1200);
  await shot(page, "mise-2-event-created");

  // Notes in pane 1, then 2 panes: pane 2 is empty.
  await palette("Notes"); await page.keyboard.press("Enter"); await page.waitForTimeout(1500);
  await openLayout(2);
  await shot(page, "mise-3-off-empty-pane");

  // 1. OFF
  check("OFF: no mise card in an empty pane", (await page.locator("section.mise").count()) === 0);
  await palette("Set the desk for");
  const offRows = await rows();
  log("OFF palette rows:", JSON.stringify(offRows));
  check("OFF: no 'Set the desk for' / 'Put the panes back' palette command", !offRows.some((r) => /^(Set the desk for|Put the panes back)/.test(r)));
  await closePal();
  check("OFF: nothing stored", (await page.evaluate(() => Object.keys(localStorage).filter((k) => /mise/i.test(k)))).length === 0);

  // 2. ON
  await openLabs(page);
  await setLab(page, "Mise en place", true);
  await shot(page, "mise-4-labs-on");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await openLayout(1); await openLayout(2);
  await page.waitForTimeout(2500);
  await shot(page, "mise-5-on-empty-pane");
  const card = await miseText();
  log("ON card:", card);
  check("ON: the card is in the empty pane with a reason", !!card && /Design review|meeting/i.test(card));
  const empties = await page.locator('[role=region][aria-label^="Empty pane"]').count();
  check("ON: card only appears inside an empty pane", empties >= 1 && (await page.locator('[role=region][aria-label^="Empty pane"] section.mise').count()) === 1);

  await palette("Set the desk for");
  const onRows = await rows();
  log("ON palette rows:", JSON.stringify(onRows));
  check("ON: 'Set the desk for' palette command is there", onRows.some((r) => /Set the desk for/.test(r)));
  await shot(page, "mise-6-palette");
  await closePal();

  // 3. Set it up, then Put it back: one undo restores the previous layout exactly
  const before = await layoutSig();
  log("layout before:", before);
  await page.getByRole("button", { name: /Set it up/ }).first().click();
  await page.waitForTimeout(1500);
  await shot(page, "mise-7-set-up");
  const after = await layoutSig();
  log("layout after set-up:", after);
  check("Set it up changed the layout in one step", after !== before);
  check("Set it up only arranged panes (no dialog, no event created)", (await page.locator("[role=dialog]").count()) === 0);

  await palette("Put the panes back");
  const pb = await rows();
  log("Put back rows:", JSON.stringify(pb));
  check("'Put the panes back' is in the palette after set-up", pb.some((r) => /Put the panes back/.test(r)));
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1200);
  await shot(page, "mise-8-put-back");
  const restored = await layoutSig();
  log("layout after put-back:", restored);
  check("ONE Put it back restores the previous layout exactly", restored === before);

  // 4. OFF again
  await openLabs(page);
  await setLab(page, "Mise en place", false);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await openLayout(1); await openLayout(2);
  await page.waitForTimeout(1500);
  check("OFF again: card gone", (await page.locator("section.mise").count()) === 0);
  await palette("Set the desk for");
  const off2 = await rows();
  check("OFF again: palette command gone", !off2.some((r) => /^(Set the desk for|Put the panes back)/.test(r)));
  await shot(page, "mise-9-off-again");
  await closePal();
} finally { await s.close(); }
console.log(failed ? `${failed} FAILED` : "ALL PASS");
