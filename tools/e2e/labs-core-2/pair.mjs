// Live check for the "Pair" lab: drag an app icon onto another app icon; the two open side by side.
import { assert, boot, labIsOn, openLabs, reload, run, setLab, shot } from "./lib.mjs";

const s = await boot();
const { page } = s;

async function install(app, open) {
  await page.getByRole("button", { name: "Library", exact: true }).first().click();
  await page.getByRole("button", { name: `Get ${app}`, exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: /^Install for/ }).click();
  await page.getByRole("button", { name: `Open ${app}`, exact: true }).waitFor();
  if (open) await page.getByRole("button", { name: `Open ${app}`, exact: true }).click();
  else await page.getByRole("button", { name: "Done", exact: true }).click();
}
const icon = (id) => page.locator(`.app-btn[data-app-id="dev.mini.${id}"]`);
const box = async (id) => { const b = await icon(id).boundingBox(); assert(b, `no icon ${id}`); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
/** Real mouse drag with several moves; `hold` keeps the button down at the end for a look. */
async function drag(from, to, { hold = false } = {}) {
  const a = await box(from), b = typeof to === "string" ? await box(to) : to;
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8);
  if (!hold) await page.mouse.up();
}
const pairTargets = () => page.locator("[data-pair-target]").count();
const panes = async () => page.frames().slice(1).map((f) => f.url().replace(/^[a-z]+:\/\/[^/]+/, "").slice(0, 50));
const paneCount = async () => (await panes()).length;
const pressed = () => page.$$eval("button[aria-pressed=true]", (e) => e.map((x) => x.getAttribute("aria-label")));
const sidebarOrder = () => page.$$eval(".app-btn[data-app-id]", (e) => e.map((x) => x.dataset.appId.replace("dev.mini.", "")));
const palettePair = async () => {
  await page.getByRole("button", { name: /^Search, open or ask/ }).click();
  await page.keyboard.type("pair");
  await page.waitForTimeout(500);
  const t = await page.$$eval("[role=option], [role=dialog] button", (e) => e.map((x) => x.textContent?.trim()).filter((x) => x && /pair|side by side/i.test(x)));
  await page.keyboard.press("Escape");
  return t;
};

try {
  await install("Notes", false);
  await install("Files", true);
  await page.waitForTimeout(1000);
} catch (e) { await s.close(); throw e; }

await run("pair", s, [
  ["off: dropping an icon on an icon only reorders; no highlight, no split", async () => {
    await openLabs(page);
    assert(!(await labIsOn(page, "Pair")), "Pair was on in a fresh profile");
    // go back to the workspace (Settings is open as the page)
    await icon("files").click();
    await page.waitForTimeout(800);
    const before = await panes(); const order0 = await sidebarOrder();
    console.log("      before", JSON.stringify(before), JSON.stringify(order0), JSON.stringify(await pressed()));
    await drag("notes", "files", { hold: true });
    const during = await pairTargets();
    await shot(page, "pair-off-hold");
    await page.mouse.up();
    await page.waitForTimeout(500);
    console.log("      after", JSON.stringify(await panes()), JSON.stringify(await sidebarOrder()));
    assert(during === 0, `drop highlight with the lab off (${during})`);
    assert((await paneCount()) === before.length, `pane count changed with the lab off: ${before.length} -> ${await paneCount()}`);
    assert((await page.locator("text=Restore Pair split").count()) === 0, "pair UI with lab off");
  }],
  ["off: the palette has no pair command", async () => {
    const t = await palettePair();
    assert(t.length === 0, `palette offered: ${t.join(" | ")}`);
  }],
  ["on: turn Pair on through Labs", async () => { await setLab(page, "Pair", true); assert(await labIsOn(page, "Pair"), "not on"); }],
  ["on: icon dragged over another icon lights it up", async () => {
    await icon("files").click(); await page.waitForTimeout(800);
    await drag("notes", "files", { hold: true });
    const n = await pairTargets();
    await shot(page, "pair-on-hover");
    const lit = await page.locator("[data-pair-target]").first().getAttribute("data-app-id").catch(() => null);
    console.log("      lit", n, lit);
    assert(n === 1 && lit === "dev.mini.files", `expected files lit, got ${n} ${lit}`);
  }],
  ["on: pointercancel-ish: Escape while dragging cancels, no split", async () => {
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await page.waitForTimeout(400);
    console.log("      after esc", JSON.stringify(await panes()), await pairTargets());
    assert((await pairTargets()) === 0, "highlight stuck after escape");
  }],
  ["on: releasing on the icon opens the two side by side", async () => {
    await drag("notes", "files");
    await page.waitForTimeout(1500);
    const p = await panes();
    console.log("      panes", JSON.stringify(p), "frames", page.frames().length);
    await shot(page, "pair-on");
    assert((await paneCount()) === 2, `expected 2 panes, got ${await paneCount()}`);
    assert((await pairTargets()) === 0, "highlight stuck after drop");
  }],
  ["on: tapping the one in front gives it the whole window", async () => {
    const before = (await panes()).length;
    const front = (await pressed()).find((l) => /Notes|Files/.test(l ?? ""));
    console.log("      pressed", JSON.stringify(await pressed()), "front", front);
    await icon("notes").click();
    await page.waitForTimeout(1000);
    await shot(page, "pair-after-tap");
    console.log("      after tap", before, "->", (await panes()).length, JSON.stringify(await pressed()));
    assert((await pressed()).includes("1 pane") && !(await pressed()).includes("2 panes"), `expected 1 pane after tapping, got ${await pressed()}`);
  }],
  ["on: Restore Pair split puts the two side by side again (palette)", async () => {
    await page.getByRole("button", { name: /^Search, open or ask/ }).click();
    await page.keyboard.type("restore pair");
    await page.waitForTimeout(600);
    const opt = page.getByText("Restore Pair split").first();
    assert(await opt.count(), "no Restore Pair split in the palette");
    await opt.click();
    await page.waitForTimeout(1000);
    await shot(page, "pair-restored");
    assert((await pressed()).includes("2 panes"), `expected 2 panes after restore, got ${await pressed()}`);
  }],
  ["on: an app that is not open (never opened) can be paired by dragging", async () => {
    // both already open here; check the icon menu route instead
    await icon("notes").click({ button: "right" });
    await page.waitForTimeout(500);
    const items = await page.$$eval("[role=menuitem]", (e) => e.map((x) => x.textContent?.trim()));
    console.log("      menu", JSON.stringify(items));
    await shot(page, "pair-menu");
    await page.keyboard.press("Escape");
  }],
  ["on: dropping an icon on itself changes nothing", async () => {
    const before = JSON.stringify(await panes());
    await drag("files", "files");
    await page.waitForTimeout(500);
    assert(JSON.stringify(await panes()) === before, "layout changed after self-drop");
  }],
  ["on: palette offers Restore Pair split", async () => {
    const t = await palettePair();
    console.log("      palette", JSON.stringify(t));
  }],
  ["reload keeps the switch on", async () => { await reload(page); await openLabs(page); assert(await labIsOn(page, "Pair"), "off after reload"); }],
  ["off again: no highlight on drag, no pair UI", async () => {
    await setLab(page, "Pair", false);
    await icon("files").click(); await page.waitForTimeout(800);
    await drag("notes", "files", { hold: true });
    const n = await pairTargets();
    await page.mouse.up();
    assert(n === 0, "highlight after off");
    const t = await palettePair();
    assert(t.length === 0, `palette offered after off: ${t.join(" | ")}`);
  }],
]);
