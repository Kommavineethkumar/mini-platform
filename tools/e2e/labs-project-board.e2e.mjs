// Labs, Projects: a project laid out on a board (docs/design/projects.md, "On a board"), against the real binary in Mini's own shell. With the
// lab off nothing of it is there. On: "Lay out on a board" in the project's menu makes a board of the person's own in Canvas, the project keeps
// it, what joins the project later is offered there and added only on a press, a board made in Canvas goes in the project, a deleted one is made
// again, and nothing is told to Canvas while Mini is presenting.
//
//   pnpm build && cargo build -p mini
//   MINI_SHOTS=/tmp/shots-project node tools/e2e/labs-project-board.e2e.mjs --binary target/debug/mini [--theme dark]
//
// The project is written into this profile's own storage, as putting rows in it one by one would leave it. The pages and files in it are only
// names and addresses: nothing here opens the network.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost } from "./lib.mjs";

const arg = (flag, fallback) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : fallback; };
const theme = arg("--theme", "light");
const host = await startRealHost(resolve(process.env.MINI_E2E_BINARY ?? arg("--binary", "target/debug/mini")));
const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  assert.ok(r.ok, `${method} ${path}: ${r.status}`);
};

const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, colorScheme: theme });
page.setDefaultTimeout(40_000); // long enough for a computer that is busy with other things
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

const wait = (ms) => page.waitForTimeout(ms);
const until = async (what, fn, ms = 40_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await wait(120); } };

// ------------------------------------------------------------------ a project as a person would have it
const CANVAS = "dev.mini.canvas", TRIP = "pj_lisbon01", KEY = `mini.projects.v1.${host.workspaceId}`;
let at = 1_700_000_000_000;
const tab = (id, title, url) => ({ appId: "dev.mini.browser", id, kind: "tab", title, url, addedAt: ++at });
const item = (app, id, title, kind = "item") => ({ appId: `dev.mini.${app}`, id, kind, title, addedAt: ++at });
const ITEMS = [
  tab("t1", "Tram 28 route and stops", "https://www.carris.test/en/tram/28"), tab("t2", "Where to stay in Alfama", "https://lisbonguide.test/alfama/stay"),
  tab("t3", "Belém Tower opening hours", "https://museums.test/belem"), tab("t4", "Trains to Sintra, times and fares", "https://trains.test/sintra?day=sat"),
  tab("t5", "Best pastéis de nata, by people who live there", "https://foodmap.test/lisbon/nata"), tab("t6", "Weather in Lisbon in March", "https://weather.test/lisbon"),
  item("notes", "n1", "Packing list"), item("notes", "n2", "Day by day, first draft with times and places to eat"), item("notes", "n3", "Questions for Ana"),
  item("agent", "conv_plan0001", "Plan four days in Lisbon", "chat"), item("agent", "conv_flight01", "Compare the two flights", "chat"),
  item("reader", "open:Trip/hotel-booking.pdf", "Hotel booking"), item("files", "Trip", "Trip"), item("editor", "/home/me/trip/budget.csv", "budget.csv"), item("builder", "prj_split", "Split the bill"),
];
const readProjects = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), KEY);
const trip = async () => (await readProjects()).projects.find((p) => p.id === TRIP);
/** Put things in the project from "another window": the storage event is how this window hears of it. */
const join = (items) => page.evaluate(([k, id, more]) => {
  const s = JSON.parse(localStorage.getItem(k));
  s.projects.find((p) => p.id === id).items.push(...more);
  const now = JSON.stringify(s);
  localStorage.setItem(k, now);
  window.dispatchEvent(new StorageEvent("storage", { key: k, newValue: now }));
}, [KEY, TRIP, items]);

const canvasFrame = () => until("Canvas on screen", async () => {
  for (const el of await page.locator(`iframe[src*="/apps/${CANVAS}/"]`).elementHandles()) {
    const box = await el.boundingBox(), f = box && box.width > 200 && box.height > 200 ? await el.contentFrame() : null;
    if (f && await f.locator("canvas").count()) return f;
  }
  return null;
}, 25_000);
const label = (f) => f.locator("canvas").first().getAttribute("aria-label");
const shapes = (f, n) => until(`${n} shapes on the board`, async () => new RegExp(`with ${n} shapes`).test((await label(f)) ?? ""));
const menu = async (row) => { await page.getByRole("button", { name: "More for Trip" }).first().click(); await wait(250); return page.getByRole("menuitem", { name: row }); };
const closeMenu = async () => { await page.keyboard.press("Escape"); await wait(200); };
const offer = (f) => f.locator(".project-offer");
const BOARD = ITEMS.length + 1 + new Set(ITEMS.map((i) => i.appId)).size;

try {
  for (const id of [CANVAS, "dev.mini.notes", "dev.mini.browser", "dev.mini.agent", "dev.mini.reader", "dev.mini.files", "dev.mini.editor", "dev.mini.builder"]) await host.install(id);
  await page.goto(host.url);
  const skip = page.getByRole("button", { name: "Skip for now", exact: true });
  await skip.or(page.getByRole("button", { name: "Settings", exact: true }).first()).first().waitFor({ timeout: 30_000 });
  if (await skip.isVisible()) await skip.click();
  await page.evaluate(([k, ws, p]) => {
    localStorage.setItem(k, JSON.stringify({ v: 1, projects: [p] }));
    sessionStorage.setItem("mini.projects.cur", JSON.stringify({ ws, id: p.id }));
  }, [KEY, host.workspaceId, { id: TRIP, name: "Trip", color: "blue", about: "Four days in Lisbon in March, with Ana and Rui", apps: [], items: ITEMS, envAsked: true, openedAt: at, createdAt: at }]);

  await check("with the lab off there is no project, no command and no offer", async () => {
    await page.reload();
    await page.getByRole("button", { name: /Search, open or ask/ }).first().waitFor();
    await wait(1200);
    assert.equal(await page.locator(".pj-head").count(), 0);
    await page.getByRole("button", { name: /Search, open or ask/ }).first().click();
    await page.keyboard.type("on a board");
    await wait(800);
    assert.equal(await page.locator(".pal-item", { hasText: "Lay out Trip" }).count(), 0);
    await page.keyboard.press("Escape");
  });

  await api("PUT", "/api/v1/settings", { "labs.projects": true });
  await page.reload();
  await page.locator(".pj-head").waitFor({ timeout: 20_000 });
  let canvas;

  await check("the project's menu lays it out: a board of the person's own, named after it, with everything on it", async () => {
    const row = await menu(/^Lay out on a board/);
    await row.waitFor();
    assert.ok((await page.getByRole("menuitem").count()) <= 10, "the menu keeps to its size");
    await snap(page, `project-menu-${theme}`);
    await row.click();
    canvas = await canvasFrame();
    await shapes(canvas, BOARD);
    await until("the board's name", async () => (await canvas.locator(".board-name").textContent().catch(() => "")) === "Trip");
    const p = await until("the project to keep its board", async () => { const x = await trip(); return x.board ? x : null; });
    assert.match(p.board, /^canvas\.copy\.[a-z0-9-]+$/);
    assert.deepEqual(p.items.at(-1), { ...p.items.at(-1), appId: CANVAS, id: p.board, title: "Trip" });
    assert.equal(p.items.filter((i) => i.appId === CANVAS).length, 1);
    await wait(900);
    assert.equal(await offer(canvas).count(), 0, "nothing is new on a board just made");
    await snap(page, `project-board-wide-${theme}`);
  });

  await check("what joins the project is offered in one line, and goes on the board only with Add, in one step of Undo", async () => {
    await join([tab("t7", "Fado houses in Alfama", "https://music.test/fado"), item("notes", "n4", "Presents to bring back")]);
    await offer(canvas).waitFor();
    assert.match(await offer(canvas).textContent(), /2 new in Trip/);
    assert.match(await offer(canvas).textContent(), /Fado houses in Alfama, Presents to bring back/);
    await wait(700);
    await shapes(canvas, BOARD);
    await snap(page, `project-offer-wide-${theme}`);
    await offer(canvas).getByRole("button", { name: "Add" }).click();
    await shapes(canvas, BOARD + 2);
    await until("the offer to go", async () => !(await offer(canvas).count()));
    await wait(600);
    await snap(page, `project-added-wide-${theme}`);
    await page.keyboard.press("Control+z");
    await shapes(canvas, BOARD);
    await wait(700);
    assert.equal(await offer(canvas).count(), 0, "what was taken off again is not offered again");
    await page.keyboard.press("Control+Shift+z");
    await shapes(canvas, BOARD + 2);
  });

  await check("Not now is kept, also after a reload", async () => {
    await join([tab("t8", "Car hire at the airport", "https://cars.test/lis")]);
    await offer(canvas).waitFor();
    assert.match(await offer(canvas).textContent(), /1 new in Trip/);
    await offer(canvas).getByRole("button", { name: "Not now" }).click();
    await until("the offer to go", async () => !(await offer(canvas).count()));
    await page.reload();
    await page.locator(".pj-head").waitFor({ timeout: 20_000 });
    await (await menu(/^Open its board/)).click();
    canvas = await canvasFrame();
    await shapes(canvas, BOARD + 2);
    await wait(1200);
    assert.equal(await offer(canvas).count(), 0);
  });

  await check("while Mini is presenting Canvas is told nothing and the project offers no board", async () => {
    await join([tab("t9", "Ferry to Cacilhas", "https://ferries.test/cacilhas")]);
    await offer(canvas).waitFor();
    await api("PUT", "/api/v1/settings", { "privacy.presenting": true });
    await until("the offer to go", async () => !(await offer(canvas).count()));
    await (await menu(/Rename/)).waitFor();
    assert.equal(await page.getByRole("menuitem", { name: /board/i }).count(), 0);
    await closeMenu();
    await api("PUT", "/api/v1/settings", { "privacy.presenting": false });
    await offer(canvas).waitFor();
    await offer(canvas).getByRole("button", { name: "Not now" }).click();
  });

  await check("New board in Canvas goes in the project, once, and is no board of the project's own", async () => {
    await canvas.locator('.bar button[aria-label="More"]').click();
    await wait(400);
    const rows = () => canvas.getByRole("menuitem", { name: "New board" });
    if (!(await rows().count())) { await canvas.getByRole("menuitem", { name: /^More/ }).last().click(); await wait(300); }
    await rows().click();
    await shapes(canvas, 0);
    await page.keyboard.press("Escape");
    const p = await until("the new board in the project", async () => { const x = await trip(); return x.items.filter((i) => i.appId === CANVAS).length === 2 ? x : null; });
    assert.notEqual(p.items.at(-1).id, p.board);
    await page.getByText("Added to Trip.").first().waitFor();
    await wait(800);
    assert.equal((await trip()).items.filter((i) => i.appId === CANVAS).length, 2);
    assert.equal(await offer(canvas).count(), 0, "nothing is offered on another board");
  });

  await check("the plus beside Canvas in the project makes one too, once and without a word", async () => {
    await page.getByRole("button", { name: "New board in Trip" }).click();
    await until("the third board", async () => (await trip()).items.filter((i) => i.appId === CANVAS).length === 3);
    await wait(900);
    assert.equal((await trip()).items.filter((i) => i.appId === CANVAS).length, 3);
    await page.keyboard.press("Escape");
  });

  await check("a board that was deleted is made again on the next press, in the place of the old one", async () => {
    const was = (await trip()).board;
    const row = page.locator(`[data-entry*="${was}"]`).first();
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete board" }).click();
    await until("the board to leave the sidebar", async () => (await page.locator(`[data-entry*="${was}"]`).count()) === 0);
    await (await menu(/^Open its board/)).click();
    const p = await until("another board", async () => { const x = await trip(); return x.board && x.board !== was ? x : null; });
    canvas = await canvasFrame();
    await shapes(canvas, p.items.length - 1 + new Set(p.items.filter((i) => i.id !== p.board).map((i) => i.appId)).size + 1);
    assert.ok(!p.items.some((i) => i.id === was));
  });

  await check("narrow: the board, the offer and its buttons fit", async () => {
    await join([tab("t10", "Viewpoints for the sunset, and how to walk to each", "https://views.test/sunset"), item("files", "Tickets", "Tickets")]);
    await page.setViewportSize({ width: 420, height: 820 });
    await wait(900);
    canvas = await canvasFrame();
    await offer(canvas).waitFor();
    const { w, right, left } = await offer(canvas).evaluate((el) => { const r = el.getBoundingClientRect(); return { w: innerWidth, left: r.left, right: r.right }; });
    assert.ok(left >= 0 && right <= w, `the line is inside the pane (${left} to ${right} of ${w})`);
    await canvas.locator("canvas").first().focus();
    await page.keyboard.press("Shift+1");
    await wait(600);
    await snap(page, `project-offer-narrow-${theme}`);
  });
} finally {
  await browser.close().catch(() => {});
  await host.close();
}
done(errors);
