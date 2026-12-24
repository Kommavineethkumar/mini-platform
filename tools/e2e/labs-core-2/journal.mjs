// Live check for the Journal lab (labs.journal, off by default).
import { openSettingsTab } from "../lib.mjs";
import { assert, boot, labIsOn, openLabs, reload, run, setLab, shot } from "./lib.mjs";

const s = await boot();
const { page } = s;

const menuItems = async () => {
  await page.getByRole("button", { name: "Sidebar menu: layout" }).click();
  await page.locator("button.mi", { hasText: /^Layout: / }).click();
  await page.waitForTimeout(300);
  const items = await page.evaluate(() => [...document.querySelectorAll("[role=menuitem],[role=menuitemradio],[role=option],[role=dialog] button")].map((b) => (b.getAttribute("aria-label") || b.textContent || "").trim()).filter(Boolean));
  return items;
};
const closeMenu = async () => { await page.keyboard.press("Escape"); await page.waitForTimeout(200); };
const pickJournal = async () => {
  await page.getByRole("button", { name: "Sidebar menu: layout" }).click();
  await page.locator("button.mi", { hasText: /^Layout: / }).click();
  await page.waitForTimeout(300);
  await page.locator("button, [role=menuitem], [role=menuitemradio]").filter({ hasText: "A diary of your day" }).first().click();
  await page.waitForTimeout(500);
};
const journalShown = () => page.locator(".jr, [data-entry], .jr-empty").first().isVisible().catch(() => false);
const entries = () => page.evaluate(() => [...document.querySelectorAll("[data-entry]")].map((e) => ({
  id: e.getAttribute("data-entry"), time: e.querySelector(".jr-t")?.textContent ?? "", text: e.querySelector(".jr-x p")?.textContent ?? "",
  buttons: [...e.querySelectorAll("button")].map((b) => b.textContent.trim()),
})));
// A draft that stood for under 20 seconds is replaced by the next one, so each stop has to last longer than that.
const stops = ["Library", "Agent", "Settings"];
const wander = async () => {
  for (const n of stops) {
    await page.getByRole("button", { name: n, exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(21500);
  }
};
const screen = () => page.evaluate(() => [...document.querySelectorAll("[data-pane]")].map((e) => `${e.getAttribute("data-pane")}:${(e.textContent || "").trim().slice(0, 30)}`).join(" / "));
const toasts = () => page.evaluate(() => [...document.querySelectorAll("[role=status],[role=alert]")].map((t) => t.textContent.trim()).filter(Boolean));

await run("journal", s, [
  ["off by default and no Journal layout in the sidebar menu", async () => {
    await openLabs(page);
    assert(!(await labIsOn(page, "Journal")), "journal was on in a fresh profile");
    const items = await menuItems();
    console.log("      menu while off:", JSON.stringify(items));
    await shot(page, "journal-off-menu");
    await closeMenu();
    assert(!items.some((i) => /^Journal/.test(i)), "Journal offered while the flag is off");
    const stored = await page.evaluate(() => Object.keys(localStorage).filter((k) => /journal/i.test(k)));
    console.log("      journal storage keys while off:", JSON.stringify(stored));
  }],
  ["turn on, pick Journal layout, diary lines appear after moving through panes", async () => {
    await setLab(page, "A diary of your day", true);
    await page.keyboard.press("Escape");
    const items = await menuItems();
    console.log("      menu while on:", JSON.stringify(items));
    await closeMenu();
    assert(items.some((i) => /^Journal/.test(i)), "Journal missing from the sidebar menu while on");
    await pickJournal();
    await shot(page, "journal-on-empty");
    assert(await journalShown(), "Journal layout not showing");
    await wander();
    await page.waitForTimeout(2500);
    const es = await entries();
    console.log("      entries:", JSON.stringify(es.map((e) => [e.time, e.text])));
    await shot(page, "journal-on-lines");
    assert(es.length >= 2, `expected several diary lines, saw ${es.length}`);
    for (const e of es) assert(e.time && e.text && /\d/.test(e.time), "a line lacks time or sentence");
    const joined = es.map((e) => e.text).join(" ");
    assert(/Library/.test(joined) && /Settings/.test(joined), `lines do not name the apps visited: ${joined}`);
    const order = es.map((e) => e.time);
    console.log("      times in order:", JSON.stringify(order));
  }],
  ["Reopen puts the moment back: the panes really change back", async () => {
    const es = await entries();
    const target = es.find((e) => /Library/.test(e.text));
    assert(target, "no line about Library to put back");
    await page.getByRole("button", { name: "Settings", exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(1500);
    const before = await screen();
    await page.locator(`[data-entry="${target.id}"] button`, { hasText: "Reopen" }).click();
    await page.waitForTimeout(1500);
    const after = await screen();
    await shot(page, "journal-reopen");
    const t = await toasts();
    console.log("      screen before:", before, "\n      screen after: ", after, "\n      status:", JSON.stringify(t));
    assert(before !== after, "Reopen changed nothing on screen");
    assert(/Library/i.test(after), `Library is not on screen after Reopen: ${after}`);
    assert(t.some((x) => /^Reopened/.test(x)), "Reopen gave no confirmation");
  }],
  ["a line for an app that no longer exists says so and does not crash", async () => {
    await page.getByRole("button", { name: "Agent", exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(1500);
    const key = await page.evaluate(() => Object.keys(localStorage).find((k) => k.startsWith("mini.journal.v1")));
    assert(key, "no journal storage key to edit");
    page.on("console", (m) => { if (m.text().startsWith("ENTRY")) console.log(`      ${m.text()}`); });
    const goneId = await page.evaluate((k) => {
      const j = JSON.parse(localStorage.getItem(k));
      const e = j.entries.find((x) => /Library/.test(x.sentence));
      console.log("ENTRY", JSON.stringify(e).slice(0, 700));
      const s = JSON.stringify(e).replaceAll('"core"', '"dev.gone.app"');
      j.entries = j.entries.map((x) => (x.id === e.id ? { ...JSON.parse(s), roomId: undefined, id: e.id } : x));
      localStorage.setItem(k, JSON.stringify(j));
      window.dispatchEvent(new StorageEvent("storage", { key: k, newValue: localStorage.getItem(k), storageArea: localStorage }));
      return e.id;
    }, key);
    await page.waitForTimeout(500);
    const es = await entries();
    const target = es.find((e) => e.id === goneId);
    assert(target, "edited line vanished");
    // The "Restored N panes" strip is the session-resume banner from the reload, not from Reopen. Wait it out, then record.
    await page.waitForTimeout(500);
    const stale = await toasts();
    const scr0 = await screen();
    await page.locator(`[data-entry="${target.id}"] button`, { hasText: "Reopen" }).click();
    await page.waitForTimeout(1500);
    const t = await toasts();
    const scr1 = await screen();
    await shot(page, "journal-gone-app");
    console.log("      toasts before Reopen:", JSON.stringify(stale), "\n      toasts after:", JSON.stringify(t), "\n      panes before:", scr0, "\n      panes after: ", scr1);
    assert(t.some((x) => /Nothing from that moment/.test(x)), "nothing said when the app is gone");
    assert(scr0 === scr1, "a failed Reopen changed the panes");
    assert(!t.filter((x) => !stale.includes(x)).some((x) => /^Reopened/.test(x)), "claimed Reopened for an app that is gone");
  }],
  ["receipt: Journal line count is true, Forget empties it and the diary", async () => {
    await setLab(page, "A diary of your day", true);
    await openSettingsTab(page, "Privacy and security", "Privacy and data");
    await page.locator("[data-line]").first().waitFor();
    const read = () => page.evaluate(() => ({
      lines: [...document.querySelectorAll("[data-line]")].map((l) => [l.getAttribute("data-line"), l.querySelector(".rcpt-amt")?.textContent ?? ""]),
      foot: [...document.querySelectorAll(".rcpt-tot, [class*=rcpt-tot]")].map((e) => e.textContent.trim()).join(" | "),
    }));
    const stored = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith("mini.journal.v1")); return k ? JSON.parse(localStorage.getItem(k)).entries.filter((e) => e.kind !== "gap").length : 0; });
    const a = await read();
    console.log("      stored entries:", stored, "receipt:", JSON.stringify(a));
    await shot(page, "journal-receipt");
    const j = a.lines.find(([id]) => id === "journal");
    assert(j, "no Journal line in the receipt");
    assert(Number.parseInt(j[1], 10) === stored, `Journal line says ${j[1]}, store holds ${stored}`);
    await page.locator('[data-line="journal"] button', { hasText: /Forget/ }).click();
    const confirm = page.getByRole("dialog").getByRole("button", { name: /^Forget/ });
    if (await confirm.count()) await confirm.first().click();
    await page.waitForTimeout(1500);
    const b = await read();
    console.log("      after Forget:", JSON.stringify(b));
    await shot(page, "journal-receipt-after");
    const j2 = b.lines.find(([id]) => id === "journal");
    assert(!j2 || Number.parseInt(j2[1], 10) === 0, `Journal line still says ${j2?.[1]}`);
    assert(a.foot !== b.foot, `footer did not change: ${a.foot}`);
    const left = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith("mini.journal.v1")); return k ? JSON.parse(localStorage.getItem(k)).entries.length : 0; });
    assert(left === 0, `${left} diary entries still stored`);
  }],
  ["lines survive a reload", async () => {
    const a = (await entries()).map((e) => e.id);
    await reload(page);
    if (!(await journalShown())) await pickJournal();
    const b = (await entries()).map((e) => e.id);
    console.log("      before:", a.length, "after:", b.length);
    await shot(page, "journal-after-reload");
    assert(a.length > 0 && b.length >= a.length - 0 && a.every((id) => b.includes(id)), "lines lost on reload");
  }],
  ["flag off while Journal is selected falls back to a normal layout", async () => {
    await openLabs(page);
    await setLab(page, "A diary of your day", false);
    await page.waitForTimeout(500);
    await shot(page, "journal-flag-off-selected");
    const shown = await journalShown();
    const seg = await page.evaluate(() => [...document.querySelectorAll("[aria-label*='chosen for this app'],[aria-pressed=true]")].map((b) => b.textContent.trim()));
    console.log("      journal visible:", shown, "selected:", JSON.stringify(seg));
    assert(!shown, "Journal layout still drawn after the flag went off");
    const items = await menuItems(); await closeMenu();
    assert(!items.some((i) => /^Journal/.test(i)), "Journal still in the menu while off");
    await reload(page);
    assert(!(await journalShown()), "Journal layout came back after reload with the flag off");
  }],
]);
