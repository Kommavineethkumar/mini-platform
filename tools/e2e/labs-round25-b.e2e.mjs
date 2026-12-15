// Labs live walk for three steps of round twenty-five, against the real host and the built shell:
//   paper      a pane dragged by its header onto another Room's row opens "Pass this pane" with that Room picked (labs.paper)
//   copycall   a pasted line's confirm step names the control that sends the same call, and Mini rings it after the run (labs.copycall)
//   pointlive  in-place Undo reads the saved value first; a Labs switch only opens its page (labs.pointlive, needs labs.point)
// Each lab is switched from Settings > Labs as a person would. Not in gate-list.txt. Needs the built shell and the packed apps:
//   pnpm build:ui && pnpm build:apps
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_SHOTS=$PWD/.labs-live/shots node tools/e2e/labs-round25-b.e2e.mjs --binary target/debug/mini
// LABS=paper,copycall runs only those.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost, openLabsMore } from "./lib.mjs";

const arg = (flag, fallback) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : fallback; };
const only = (process.env.LABS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const wants = (id) => !only.length || only.includes(id);
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const NOTES = "dev.mini.notes";
const ELSEWHERE = "manual";
const BROWSER = "dev.mini.browser";
const CANVAS = "dev.mini.canvas";

const packages = resolve(arg("--packages-dir", "packages/.local"));
const host = await startRealHost(resolve(arg("--binary", "target/debug/mini")), packages);
const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const install = async (id) => {
  const r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve(packages, `${id}.minipkg`) } });
  if (r.status === "review") await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
};
const appSettings = (id) => api("GET", `/api/v1/apps/${id}/settings`);
const saveSetting = (id, values) => api("PUT", `/api/v1/apps/${id}/settings`, values);

const errors = [];
let browser;
try {
  for (const id of [NOTES, "dev.mini.agent", BROWSER, CANVAS]) await install(id);
  browser = await chromium.launch({ executablePath: process.env.CHROME || chromePath(), args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url().replace(host.url, "")}`); });

  const settle = (ms = 500) => page.waitForTimeout(ms);
  const boot = async () => {
    await page.waitForSelector("aside.sidebar");
    await settle(800);
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await settle(); }
  };
  const openApp = async (name) => { await page.locator(`button.app-btn[aria-label="${name}"]:visible`).first().click(); await settle(1500); };
  const openLabs = async () => {
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.getByText("Labs", { exact: true }).first().click();
    await openLabsMore(page);
    await page.waitForSelector('[data-setting="lab-kin"] [role=switch]:not([disabled])');
  };
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
  const setLab = async (id, on) => {
    await openLabs();
    await labSwitch(id).scrollIntoViewIfNeeded();
    if ((await labSwitch(id).getAttribute("aria-checked")) !== String(on)) await labSwitch(id).click();
    await page.waitForSelector(`[data-setting="lab-${id}"] [role=switch][aria-checked="${on}"]:not([disabled])`);
    await settle(400);
  };
  const palette = page.locator(".palette");
  const frameTitled = async (title) => {
    for (const f of page.frames()) if (f !== page.mainFrame() && await f.title().catch(() => "") === title) return f;
    throw new Error(`no app frame titled ${title}`);
  };
  const sidebarLayout = async (name) => {
    await page.getByRole("button", { name: /Sidebar menu: layout/ }).click();
    await page.locator("button.mi", { hasText: /^Layout: / }).click();
    await page.locator("button.mi", { hasText: name }).first().click();
    await settle(900);
  };

  await page.goto(host.url);
  await boot();

  // ---------------------------------------------------------------- paper
  if (wants("paper")) {
    const rename = page.locator('input[aria-label^="Rename"]');
    const makeRoom = async (name) => {
      await page.getByRole("button", { name: "Save as room" }).click();
      await rename.fill(name); await rename.press("Enter");
      await settle(800);
    };
    const leaveRoom = async () => { await page.getByRole("button", { name: /^Leave .*, keep the panes on screen/ }).click(); await settle(800); };
    const rowOf = (name) => page.locator(`.rm-row[aria-label^="${name},"]`).first();
    const dialog = page.locator(".sl-dialog[role=dialog]");
    const strip = page.locator("[data-pp-strip]");
    /** A point on the first pane's header that is not on one of its buttons. */
    const headPoint = () => page.evaluate(() => {
      const head = document.querySelector(".panes [data-pane] .phead") ?? document.querySelector(".phead");
      if (!head) return null;
      const r = head.getBoundingClientRect();
      for (let x = r.left + 12; x < r.right - 8; x += 8) {
        const y = r.top + r.height / 2;
        const el = document.elementFromPoint(x, y);
        if (el && head.contains(el) && !el.closest("button,a,input,select")) return { x, y };
      }
      return null;
    });
    /** Lift the pane by its header and carry it over a Room's row; the caller lets go. */
    const carryTo = async (name) => {
      const from = await headPoint();
      assert.ok(from, "a pane header to drag by");
      const box = await rowOf(name).boundingBox();
      assert.ok(box, `${name} has a row`);
      const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 30, from.y + 30, { steps: 4 });
      await page.mouse.move(to.x, to.y, { steps: 12 });
      await settle(300);
      return to;
    };
    const kept = () => page.evaluate(() => Object.keys(localStorage).filter((k) => /paper/i.test(k)).map((k) => `${k}=${localStorage.getItem(k)}`).join("\n"));

    await openApp("Notes");
    await sidebarLayout(/^Rooms/);
    await makeRoom("Alpha room");
    await leaveRoom();
    await makeRoom("Beta room");

    await check("paper off (as shipped): dragging a pane over another Room's row marks nothing and opens nothing", async () => {
      await carryTo("Alpha room");
      assert.equal(await page.locator(".rm-row[data-pp-drop]").count(), 0, "no row is a place to drop");
      await snap(page, "labs-round25-b-paper-off-drag");
      await page.mouse.up();
      await settle(700);
      assert.equal(await dialog.count(), 0, "no dialog");
      await page.keyboard.press("Escape");
      await settle(300);
    });

    await check("paper on: the row lights under the pane, and letting go opens Pass this pane with that Room picked", async () => {
      await setLab("paper", true);
      await page.keyboard.press("Escape");
      await openApp("Notes");
      const before = await kept();
      await carryTo("Alpha room");
      assert.equal(await rowOf("Alpha room").getAttribute("data-pp-drop"), "hot", "the row under the pointer is lit");
      assert.match(await rowOf("Alpha room").textContent() ?? "", /Let go to pass it to Alpha room/, "the row says what letting go does");
      await snap(page, "labs-round25-b-paper-over-row");
      await page.mouse.up();
      await dialog.waitFor();
      await settle(500);
      const picked = await dialog.locator('[role=radiogroup][aria-label="Rooms"] label.sl-opt').evaluateAll((ls) => ls.filter((l) => l.querySelector("input")?.checked).map((l) => l.textContent?.trim()));
      assert.deepEqual(picked, ["Alpha room"], "Alpha room is the one picked");
      assert.equal(await strip.count(), 0, "nothing lent yet");
      assert.equal(await kept(), before, "nothing recorded before Hand across");
      assert.equal(await rowOf("Alpha room").getAttribute("data-pp-drop"), null, "the row is no longer marked once the drag ended");
      await snap(page, "labs-round25-b-paper-dialog");
    });

    await check("paper on: Escape leaves the dialog with nothing passed and the pane where it was", async () => {
      const before = await kept();
      await page.keyboard.press("Escape");
      await settle(500);
      assert.equal(await dialog.count(), 0, "dialog gone");
      assert.equal(await strip.count(), 0, "nothing lent");
      assert.equal(await kept(), before, "nothing recorded");
      assert.equal(await page.locator(".panes [data-pane]").count(), 1, "the pane did not move or tear off");
    });

    await check("paper on: Escape while carrying drops nothing, and a drop on the room's own heading opens nothing", async () => {
      await carryTo("Alpha room");
      await page.keyboard.press("Escape");
      await settle(300);
      await page.mouse.up();
      await settle(600);
      assert.equal(await dialog.count(), 0, "no dialog after Escape mid-drag");
      assert.equal(await page.locator(".rm-row[data-pp-drop]").count(), 0, "no row left marked");
      assert.equal(await page.locator(".panes [data-pane]").count(), 1, "the pane stays");
    });

    await check("paper on: only the press of Hand across passes it", async () => {
      await carryTo("Alpha room");
      await page.mouse.up();
      await dialog.waitFor();
      await dialog.getByRole("button", { name: "Hand across" }).click();
      await strip.first().waitFor();
      assert.equal(await strip.first().getAttribute("aria-label"), "Lent to Alpha room");
      await snap(page, "labs-round25-b-paper-lent");
      await strip.first().getByRole("button", { name: "End lend" }).click();
      await settle(600);
      for (let i = 0; i < 3 && await dialog.count(); i++) { await page.keyboard.press("Escape"); await settle(300); }
    });

    await check("paper off again: the row stops being a place to drop", async () => {
      await setLab("paper", false);
      await page.keyboard.press("Escape");
      await openApp("Notes");
      await carryTo("Alpha room");
      assert.equal(await page.locator(".rm-row[data-pp-drop]").count(), 0, "no row marked");
      await page.mouse.up();
      await settle(700);
      assert.equal(await dialog.count(), 0, "no dialog");
      await page.keyboard.press("Escape");
      await snap(page, "labs-round25-b-paper-off-again");
    });
  }

  // ---------------------------------------------------------------- copycall
  if (wants("copycall")) {
    const type = async (text) => {
      await page.keyboard.press(`${MOD}+k`);
      await palette.waitFor();
      await page.keyboard.insertText(text);
      await settle(800);
    };
    const close = async () => { for (let i = 0; i < 4 && await palette.count(); i++) { await page.keyboard.press("Escape"); await settle(250); } };
    const toConfirm = async () => {
      await palette.locator("button.pal-item", { hasText: "Run the pasted line" }).first().waitFor();
      for (let i = 0; i < 3 && !await palette.locator(".pal-confirm").count(); i++) { await page.keyboard.press("Enter"); await settle(600); }
      await palette.locator(".pal-confirm").waitFor();
    };
    const where = palette.locator('[data-testid="pal-pasted-control"]');
    const ring = page.locator("[data-pasted-hand]");
    const noteBox = page.locator(".pasted-hand-chip");
    const NEW = `mini call notes.new.v1 '{}'`;
    const CREATE = `mini call notes.create.v1 '{"text":"Pasted by round twenty-five"}'`;
    const listed = async () => JSON.stringify(await api("POST", "/api/v1/actions/invoke", { action: "notes.list.v1", input: {}, waitMs: 20000 }));
    const runIt = async () => { await palette.locator(".pal-confirm").getByRole("button", { name: /^Run / }).click(); };

    await check("copycall on: the confirm step names the top-bar button that sends the same call, and nothing has run", async () => {
      await setLab("copycall", true);
      await page.keyboard.press("Escape");
      await openApp("Notes");
      await type(NEW);
      await toConfirm();
      assert.equal(await where.textContent(), "The New note button in the top bar sends this same call. Mini points to it once the line has run.");
      assert.equal(await ring.count(), 0, "no ring before the run");
      await snap(page, "labs-round25-b-copycall-confirm");
    });

    await check("copycall on: Back and Escape leave the step with no ring", async () => {
      await close();
      await settle(500);
      assert.equal(await ring.count(), 0, "no ring when nothing ran");
      assert.equal(await noteBox.count(), 0, "no note");
    });

    await check("copycall on: after the step's own press Mini rings that button with a note, and presses nothing", async () => {
      await type(NEW);
      await toConfirm();
      await runIt();
      await ring.first().waitFor();
      assert.equal(await ring.count(), 1, "one ringed control");
      assert.equal(await ring.first().getAttribute("data-tbact"), "new", "it is Notes' New note button");
      await noteBox.waitFor();
      assert.match(await noteBox.textContent() ?? "", /The New note button in the top bar sends this same call\./);
      const pulse = await ring.first().evaluate((el) => { const s = getComputedStyle(el); return { name: s.animationName, count: s.animationIterationCount, outline: s.outlineStyle }; });
      assert.deepEqual(pulse, { name: "pasted-hand-pulse", count: "3", outline: "solid" }, "three pulses on a solid ring");
      await snap(page, "labs-round25-b-copycall-ring");
    });

    // After a line ran the palette hands the keyboard back to the app's page, a frame of its own: a key or a press that
    // lands in it never reaches Mini's window. While the ring is up the frame says so (`shell.dismiss`, the kind only),
    // and keeps the event; with no ring up it says nothing.
    const said = () => page.evaluate(() => window.__dismissSaid ?? []);
    const heard = () => notesFrame.evaluate(() => window.__heard ?? []);
    let notesFrame = null;
    await check("copycall on: Escape in the app's page takes the ring and note away, and the app still gets its key", async () => {
      notesFrame = await frameTitled("Notes");
      await page.evaluate(() => {
        window.__dismissSaid = [];
        window.addEventListener("message", (e) => { if (e.data?.mini === 1 && e.data.type === "shell.dismiss") window.__dismissSaid.push(`${Object.keys(e.data).sort().join(",")}:${e.data.by}`); });
      });
      await notesFrame.evaluate(() => {
        window.__heard = [];
        window.addEventListener("keydown", (e) => window.__heard.push(`key:${e.key}:${e.defaultPrevented}`));
        window.addEventListener("pointerdown", (e) => window.__heard.push(`press:${e.defaultPrevented}`));
      });
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), "IFRAME", "the keyboard went back to the app's page");
      await page.keyboard.press("a");
      await settle(300);
      assert.equal(await ring.count(), 1, "another key in the app's page leaves the ring");
      assert.deepEqual(await said(), [], "and the frame says nothing about it");
      await page.keyboard.press("Escape");
      await settle(400);
      assert.equal(await ring.count(), 0, "Escape in the app's page takes the ring");
      assert.equal(await noteBox.count(), 0, "and the note");
      assert.deepEqual(await said(), ["by,mini,type:escape"], "the frame said the kind and nothing else");
      assert.deepEqual(await heard(), ["key:a:false", "key:Escape:false"], "the app got both keys, unprevented");
    });

    await check("copycall on: a press in the app's page takes the ring and note away, and the app still gets the press", async () => {
      await type(NEW); await toConfirm(); await runIt();
      await noteBox.waitFor();
      await page.evaluate(() => { window.__dismissSaid = []; });
      await notesFrame.evaluate(() => { window.__heard = []; });
      assert.equal(await page.evaluate(() => document.elementFromPoint(700, 860)?.tagName), "IFRAME");
      await page.mouse.click(700, 860);
      await settle(400);
      assert.equal(await ring.count(), 0, "a press in the app's page takes the ring");
      assert.equal(await noteBox.count(), 0, "and the note");
      assert.deepEqual(await said(), ["by,mini,type:press"], "the frame said the kind and nothing else");
      assert.deepEqual(await heard(), ["press:false"], "the app got the press, unprevented");
    });

    await check("copycall on: with no ring up a frame says nothing for Escape or a press", async () => {
      await page.evaluate(() => { window.__dismissSaid = []; });
      await page.mouse.click(700, 860);
      await page.keyboard.press("Escape");
      await settle(400);
      assert.deepEqual(await said(), [], "nothing forwarded");
      assert.deepEqual((await heard()).slice(-2), ["press:false", "key:Escape:false"], "the app got both");
    });

    await check("copycall on: Escape with the keyboard in Mini's own frame takes the ring and note away", async () => {
      await type(NEW); await toConfirm(); await runIt();
      await noteBox.waitFor();
      await noteBox.getByRole("button", { name: "Got it" }).focus();
      await page.keyboard.press("Escape");
      await settle(400);
      assert.equal(await ring.count(), 0, "ring gone");
      assert.equal(await noteBox.count(), 0, "note gone");
    });

    await check("copycall on: Got it takes it away, and so does a press on Mini's own frame", async () => {
      await type(NEW); await toConfirm(); await runIt();
      await noteBox.waitFor();
      await noteBox.getByRole("button", { name: "Got it" }).click();
      await settle(300);
      assert.equal(await ring.count(), 0, "gone on Got it");
      await type(NEW); await toConfirm(); await runIt();
      await noteBox.waitFor();
      // A spot of the sidebar that is no control, so the press does nothing but land in Mini's own frame.
      const spot = await page.evaluate(() => {
        const r = document.querySelector("aside.sidebar").getBoundingClientRect();
        for (let y = r.bottom - 6; y > r.top; y -= 6) for (let x = r.left + 4; x < r.right; x += 12) {
          const el = document.elementFromPoint(x, y);
          if (el?.closest("aside.sidebar") && !el.closest("button,a,input,select,[role=option],[role=button],[tabindex]")) return { x, y };
        }
        return null;
      });
      assert.ok(spot, "the sidebar has a spot that is no control");
      await page.mouse.click(spot.x, spot.y);
      await settle(300);
      assert.equal(await ring.count(), 0, "gone on a press elsewhere in Mini's frame");
      assert.equal(await noteBox.count(), 0, "note gone too");
    });

    await check("copycall on: under reduced motion the ring holds still, and it leaves by itself after 8 seconds", async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await type(NEW); await toConfirm(); await runIt();
      await ring.first().waitFor();
      const t0 = Date.now();
      assert.equal(await ring.first().evaluate((el) => getComputedStyle(el).animationName), "none", "no pulse");
      assert.equal(await ring.first().evaluate((el) => getComputedStyle(el).outlineStyle), "solid", "still ringed");
      await snap(page, "labs-round25-b-copycall-reduced");
      await page.waitForTimeout(6000 - (Date.now() - t0));
      assert.equal(await ring.count(), 1, "still there at 6 seconds");
      await page.waitForTimeout(3000);
      assert.equal(await ring.count(), 0, "gone after 8 seconds");
      assert.equal(await noteBox.count(), 0, "note gone after 8 seconds");
      await page.emulateMedia({ reducedMotion: "no-preference" });
    });

    await check("copycall on: a line no control on screen sends gets no sentence and no ring, and still runs only on the press", async () => {
      await type(CREATE);
      await toConfirm();
      assert.equal(await where.count(), 0, "no control named");
      assert.ok(!(await listed()).includes("Pasted by round twenty-five"), "nothing ran before the press");
      await runIt();
      await settle(1500);
      assert.ok((await listed()).includes("Pasted by round twenty-five"), "the line ran on the press");
      assert.equal(await ring.count(), 0, "no ring");
      await close();
    });

    await check("copycall off mid-ring: the ring and note go at once, and the line is plain text again", async () => {
      await type(NEW); await toConfirm(); await runIt();
      await ring.first().waitFor();
      await api("PUT", "/api/v1/settings", { "labs.copycall": false });
      await page.waitForFunction(() => !document.querySelector(".pasted-hand-chip"), null, { timeout: 5000 });
      await settle(300);
      assert.equal(await noteBox.count(), 0, "note gone with the lab off");
      const left = await ring.count();
      await snap(page, "labs-round25-b-copycall-off-mid");
      assert.equal(left, 0, "ring gone with the lab off");
      await type(NEW);
      assert.equal(await palette.locator("button.pal-item", { hasText: "Run the pasted line" }).count(), 0, "no pasted-line row");
      await close();
    });
  }

  // ---------------------------------------------------------------- pointlive
  if (wants("pointlive")) {
    const panel = page.locator(".pt-panel[role=dialog]");
    const leave = async () => { for (let i = 0; i < 4 && (await panel.count() || await page.locator(".pt-layer, .pt-veil").count()); i++) { await page.keyboard.press("Escape"); await settle(300); } };
    const pointAt = async (app, selector) => {
      await openApp(app);
      const frame = await frameTitled(app);
      if (!await frame.locator(selector).count()) {
        const seen = [];
        for (const f of page.frames()) seen.push(`${await f.title().catch(() => "?")}: ${await f.evaluate(() => [...document.querySelectorAll("[data-mini-region]")].map((e) => e.getAttribute("data-mini-region")).join(",")).catch(() => "?")}`);
        throw new Error(`${app} has no ${selector}; frames: ${seen.join(" | ")}`);
      }
      const box = await frame.locator(selector).first().boundingBox();
      assert.ok(box, `${app} shows ${selector}`);
      await page.getByRole("button", { name: /Search, open or ask/ }).first().click();
      await palette.waitFor();
      await page.keyboard.type("Change it by pointing");
      await settle(600);
      await page.keyboard.press("Enter");
      await settle(800);
      const x = box.x + Math.min(box.width / 2, 80), y = box.y + Math.min(box.height / 2, 60);
      await page.mouse.move(x - 20, y - 10, { steps: 3 });
      await page.mouse.move(x, y, { steps: 5 });
      await settle(900);
      await page.mouse.click(x, y);
      await panel.waitFor();
      await settle(900);
    };

    const SORT = '[data-mini-region="note-list"]';
    // "Changed somewhere else since, so Undo left it" needs a value that is neither the panel's nor the one before it. The
    // parts a running Mini can point at with a plain choice have two options (Notes' Sort), the host refuses a third (400
    // "has the wrong type"), and the Browser's three-option rows sit on parts its frame does not draw while its bar is in
    // the shell's band. That sentence is checked in pointAppControls.ui.test.ts; here: the host does refuse, and Undo reads first.
    await check("pointlive on: the host refuses a value outside a setting's options, so only its two values can be saved elsewhere", async () => {
      await setLab("pointlive", true);
      await page.keyboard.press("Escape");
      const r = await fetch(`${host.url}/api/v1/apps/${NOTES}/settings`, { method: "PUT", headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ sort: ELSEWHERE }) });
      assert.equal(r.status, 400);
      assert.equal((await appSettings(NOTES)).sort ?? "recent", "recent");
    });

    await check("pointlive on: Undo still puts back a value nobody else touched, and one already back saves nothing", async () => {
      await pointAt("Notes", SORT);
      const select = panel.locator('[data-point-setting="sort"] select');
      await select.waitFor();
      await select.selectOption("title");
      await settle(900);
      await panel.getByRole("button", { name: /^Undo / }).click();
      await settle(1200);
      assert.equal((await appSettings(NOTES)).sort, "recent", "back to the value before");
      await select.selectOption("title");
      await settle(900);
      await saveSetting(NOTES, { sort: "recent" });
      await page.keyboard.press(`${MOD}+z`);
      await settle(1200);
      assert.equal((await appSettings(NOTES)).sort, "recent", "already back: left as it is");
      assert.doesNotMatch(await panel.textContent() ?? "", /changed somewhere else/, "nothing to say when it is already back");
      await leave();
    });

    await check("pointlive on: an Agent setting only opens its page, with the reason", async () => {
      await pointAt("Agent", "textarea, [contenteditable=true]");
      assert.equal(await panel.locator("[role=switch]").count(), 0, "no switch in the panel");
      assert.equal(await panel.locator("select").count(), 0, "no list");
      assert.ok(await panel.locator("button.pt-link").count() >= 1, "the row is a link");
      assert.match(await panel.textContent() ?? "", /Changes only in Agent settings, because it decides what the Agent may do\./);
      await snap(page, "labs-round25-b-pointlive-held");
      await leave();
    });

    await check("pointlive off: the Notes row is a link again", async () => {
      await page.reload(); await boot();
      await setLab("pointlive", false);
      await page.keyboard.press("Escape");
      await pointAt("Notes", SORT);
      assert.equal(await panel.locator("select").count(), 0, "no list");
      assert.equal(await panel.locator('button.pt-link[data-point-setting="sort"]').count(), 1, "a link");
      await leave();
    });
  }
} catch (e) {
  await check("the walk ran to its end", () => { throw e; });
} finally {
  await browser?.close();
  await host.close();
}
done(errors);
