// Real shell + real host: a view popped out into its own window is docked back into the main window, first under the
// top bar and then in the sidebar panel. In `mini serve` a pop-out is a browser popup and the windows talk over a
// BroadcastChannel, so this covers the shell half; the desktop's native window and "Keep on top" are not reachable here.
//
//   pnpm build:ui
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
//     node tools/e2e/pop-dock.e2e.mjs --binary target/release/mini
import { check, done, setup, snap } from "./lib.mjs";

const { host, open, errors, close } = await setup();
if (!host.install) { console.error("pop-dock needs the real host: pass --binary"); await close(); process.exit(2); }

const strip = (page) => page.locator('[data-mini-region="shell.banddock"]');
const notesFrames = (page) => page.frames().filter((f) => !f.isDetached() && f.url().includes("/apps/dev.mini.notes/"));

/** Open the focused view's menu in the main window and pop the view out; returns the popup page. */
async function popOut(page) {
  await page.getByRole("button", { name: "View options" }).first().click();
  const [pop] = await Promise.all([
    page.waitForEvent("popup", { timeout: 15000 }),
    page.getByRole("menuitem", { name: "Open in new window" }).click(),
  ]);
  pop.on("pageerror", (e) => errors.push(`[pop] pageerror: ${e.message}`));
  await pop.getByRole("button", { name: "Window options" }).waitFor({ timeout: 20000 });
  return pop;
}

/** Pick an entry of the pop-out's window menu; the popup closes itself when the main window takes the view. */
async function dock(pop, name) {
  await pop.getByRole("button", { name: "Window options" }).click();
  const closed = pop.waitForEvent("close", { timeout: 15000 }).then(() => null, (e) => e);
  await pop.getByRole("menuitem", { name }).click();
  const failed = await closed;
  if (failed) {
    await snap(pop, "pop-dock-stuck");
    throw new Error(`the pop-out stayed open after "${name}"; it shows: ${(await pop.locator("body").textContent()).replace(/\s+/g, " ").slice(0, 300)}`);
  }
}

try {
  const { page } = await open("dev.mini.notes", { shell: "Notes", w: 1400, h: 760 });

  let pop;
  await check("a view opens in its own window", async () => {
    pop = await popOut(page);
    await snap(pop, "pop-dock-1-popup");
  });

  await check("the pop-out's menu offers both docks", async () => {
    await pop.getByRole("button", { name: "Window options" }).click();
    await pop.getByRole("menuitem", { name: "Dock under main window's top bar" }).waitFor();
    await pop.getByRole("menuitem", { name: "Dock in main window's sidebar" }).waitFor();
    await pop.keyboard.press("Escape");
  });

  await check("docking under the top bar closes the pop-out and shows the view in the strip", async () => {
    await dock(pop, "Dock under main window's top bar");
    await strip(page).waitFor({ timeout: 15000 });
    await strip(page).locator(".band-dock-bar .app", { hasText: "Notes" }).waitFor();
    await snap(page, "pop-dock-2-topbar");
  });

  await check("the strip sits between the top bar and the workspace and has a live frame over it", async () => {
    const s = await strip(page).boundingBox();
    const body = await strip(page).locator(".band-dock-body").boundingBox();
    const main = await page.locator("#main").boundingBox();
    if (!s || !body || !main) throw new Error("strip, body or main area has no box");
    if (body.height < 120) throw new Error(`strip body is ${body.height}px tall`);
    if (main.y < s.y + s.height - 1) throw new Error(`workspace (top ${main.y}) overlaps the strip (bottom ${s.y + s.height})`);
    // A frame of Notes must be placed over the strip's body (frames live in one layer and are positioned over their slots).
    const boxes = await page.evaluate(() => [...document.querySelectorAll("iframe")].map((f) => { const r = f.getBoundingClientRect(); return { src: f.src, x: r.x, y: r.y, w: r.width, h: r.height, shown: getComputedStyle(f).visibility !== "hidden" && r.width > 0 }; }));
    const over = boxes.find((b) => b.shown && b.src.includes("/apps/dev.mini.notes/") && Math.abs(b.y - body.y) < 4 && Math.abs(b.h - body.height) < 4);
    if (!over) throw new Error(`no Notes frame over the strip body ${JSON.stringify(body)}; frames: ${JSON.stringify(boxes)}`);
    // ...and it must be what a person sees and clicks there, with the app drawn in it.
    const top = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName} ${e.getAttribute("src") ?? e.className}` : "nothing"; }, [body.x + body.width / 2, body.y + body.height / 2]);
    if (!top.startsWith("IFRAME") || !top.includes("/apps/dev.mini.notes/")) throw new Error(`the middle of the strip is ${top}, not the Notes frame; frames: ${JSON.stringify(boxes)}`);
    const frame = notesFrames(page).find((f) => f.url().includes("instance=v_banddock"));
    if (!frame) throw new Error(`no frame for the docked view; frames: ${notesFrames(page).map((f) => f.url()).join(", ")}`);
    await frame.waitForSelector("#app > *", { timeout: 15000 });
    const drawn = await frame.evaluate(() => (document.body.textContent ?? "").trim().length + document.querySelectorAll("button, input").length);
    if (!drawn) throw new Error("the docked Notes frame drew nothing");
    await snap(page, "pop-dock-2b-topbar-settled");
  });

  await check("the strip folds and unfolds", async () => {
    const before = (await strip(page).boundingBox()).height;
    await strip(page).getByRole("button", { name: "Fold docked view" }).click();
    await page.waitForTimeout(300);
    const folded = (await strip(page).boundingBox()).height;
    if (!(folded < before - 50)) throw new Error(`folded height ${folded} vs ${before}`);
    await strip(page).getByRole("button", { name: "Show docked view" }).click();
    await strip(page).locator(".band-dock-body").waitFor();
  });

  let resized = 0;
  await check("the strip's lower edge resizes it by drag and by key", async () => {
    const grip = strip(page).getByRole("separator", { name: "Resize docked view" });
    const before = (await strip(page).boundingBox()).height;
    const g = await grip.boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + 80, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const dragged = (await strip(page).boundingBox()).height;
    if (Math.abs(dragged - before - 80) > 3) throw new Error(`dragged 80px: ${before} -> ${dragged}`);
    await grip.focus();
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(300);
    resized = (await strip(page).boundingBox()).height;
    if (Math.abs(dragged - resized - 16) > 2) throw new Error(`ArrowUp: ${dragged} -> ${resized}`);
    const main = await page.locator("#main").boundingBox();
    const s = await strip(page).boundingBox();
    if (main.y < s.y + s.height - 1) throw new Error(`workspace (top ${main.y}) overlaps the resized strip (bottom ${s.y + s.height})`);
    await snap(page, "pop-dock-2c-topbar-resized");
  });

  await check("the strip survives a reload", async () => {
    await page.reload();
    await strip(page).waitFor({ timeout: 30000 });
    await strip(page).locator(".band-dock-body").waitFor();
    // The shell eases in after a load; read the height once it has stopped moving.
    let kept = 0;
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(200);
      const h = (await strip(page).boundingBox()).height;
      if (Math.abs(h - kept) < 0.5) break;
      kept = h;
    }
    if (resized && Math.abs(kept - resized) > 2) throw new Error(`height after reload ${kept}, was ${resized}`);
  });

  await check("a second view cannot take the strip while it is in use", async () => {
    const second = await popOut(page);
    await second.getByRole("button", { name: "Window options" }).click();
    await second.getByRole("menuitem", { name: "Dock under main window's top bar" }).click();
    await second.getByText(/already holds a view/).waitFor({ timeout: 10000 });
    if (second.isClosed()) throw new Error("the refused pop-out closed");
    await snap(second, "pop-dock-3-refused");
    pop = second;
  });

  await check("closing the strip removes it", async () => {
    await strip(page).getByRole("button", { name: "Close docked view" }).click();
    await strip(page).waitFor({ state: "detached", timeout: 10000 });
  });

  await check("docking in the sidebar closes the pop-out and shows the view in the side panel", async () => {
    await dock(pop, "Dock in main window's sidebar");
    // A window this wide gives the sidebar's view its own column on the right (state/toolsPanel.ts).
    const panel = page.getByRole("complementary", { name: "Side panel" });
    await panel.waitFor({ timeout: 15000 });
    await snap(page, "pop-dock-4-sidebar");
    const p = await panel.boundingBox();
    const boxes = await page.evaluate(() => [...document.querySelectorAll("iframe")].map((f) => { const r = f.getBoundingClientRect(); return { src: f.src, x: r.x, y: r.y, w: r.width, h: r.height, shown: getComputedStyle(f).visibility !== "hidden" && r.width > 0 }; }));
    const inside = boxes.find((b) => b.shown && b.src.includes("/apps/dev.mini.notes/") && b.x >= p.x - 2 && b.x + b.w <= p.x + p.width + 2 && b.y >= p.y - 2);
    if (!inside) throw new Error(`no Notes frame inside the side panel ${JSON.stringify(p)}; frames: ${JSON.stringify(boxes)}`);
  });
} finally {
  await close();
}
done(errors);
