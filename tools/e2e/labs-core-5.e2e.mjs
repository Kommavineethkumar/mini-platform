// Labs, group core-5, against the real binary: door, dashwrite, materials, focusdim, lanes, deskhour, spoken commands, grow, recdo.
// Each lab is checked the way a person meets it: absent while its switch is off, switched on in Settings › Labs, used once,
// then switched off again and gone. Any console error or uncaught page error that the all-off baseline did not show fails
// the run.
//
//   pnpm build:ui && pnpm build:apps
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_SHOTS=$PWD/.labs-live/shots node tools/e2e/labs-core-5.e2e.mjs --binary target/debug/mini
//
// Two things here are set up rather than lived: the invite's portal is a small local server that answers only the read-only
// preview, and the Dashboard's "opens on three days" record is written into this profile's local storage, because nobody can
// live three days inside one run. Speech cannot be driven in headless Chrome, so spoken commands are typed into the
// bar here; what happens with heard words is covered by the unit tests (ui/shell/src/state/sayItGate.test.ts).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, openLabsTab, openLibrary, openSettingsTab, snap, startRealHost } from "./lib.mjs";

const arg = (flag, fallback) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : fallback; };
const host = await startRealHost(resolve(arg("--binary", "target/debug/mini")));
const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });

// The invite's portal: only the preview the door reads. Everything else is refused, so a join can never succeed here.
const PREVIEW = {
  org: { id: "org_1", name: "Fieldwork Studio", slug: "fieldwork" }, inviter: { name: "Priya Nair", email: "priya@fieldwork.test" },
  email: "ana@fieldwork.test", role: "member", message: null, workspaces: [{ id: "ws_1", name: "Product" }], projects: [],
  expiresAt: Date.now() + 86_400_000, status: "pending",
};
const portalHits = [];
const portal = createServer((req, res) => {
  portalHits.push(`${req.method} ${req.url}`);
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "*");
  if (req.method === "GET" && /^\/portal\/v1\/invites\/[^/]+\/preview$/.test(req.url ?? "")) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(PREVIEW)); return; }
  res.statusCode = req.method === "OPTIONS" ? 204 : 404;
  res.end();
});
await new Promise((ok) => portal.listen(0, "127.0.0.1", ok));
const INVITE = `http://127.0.0.1:${portal.address().port}/invite/abcdefghijklmnop123`;

const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(10_000);

// Console problems, sorted by whether the all-off baseline already showed them.
const keyOf = (text, url) => `${text.replace(/\d{4,}/g, "N").slice(0, 120)} @ ${url.replace(/^https?:\/\/[^/]+/, "").replace(/\/apps\/[^/]+\//, "/apps/*/").split("?")[0]}`;
let phase = "baseline";
const baseline = new Set();
const fresh = [];
const note = (k) => { if (phase === "baseline") baseline.add(k); else if (!baseline.has(k)) fresh.push(`[${phase}] ${k}`); };
page.on("console", (m) => { if (m.type() === "error") note(keyOf(m.text(), m.location().url ?? "")); });
page.on("pageerror", (e) => note(keyOf(`pageerror: ${e.message}`, "")));

const count = (sel) => page.locator(sel).count();
const wait = (ms) => page.waitForTimeout(ms);
const until = async (what, fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await wait(120); }
};
const settle = async () => { for (let i = 0; i < 5 && (await count("[role=dialog], .pal-item")); i++) { await page.keyboard.press("Escape"); await wait(200); } };
const settings = async (section) => {
  await settle();
  if (section === "Labs") await openLabsTab(page);
  else if (section === "General") await openSettingsTab(page, "General", section);
  else if (section === "Accounts and organisations") await openSettingsTab(page, "Accounts", section);
  else await openSettingsTab(page, "Appearance", section);
  await wait(300);
};
const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
const labIs = async (id) => (await labSwitch(id).getAttribute("aria-checked")) === "true";
/** Flip a lab the way a person does: Settings › Labs, its own switch. */
const setLab = async (id, on) => {
  await settings("Labs");
  await labSwitch(id).scrollIntoViewIfNeeded();
  if ((await labIs(id)) !== on) await labSwitch(id).click();
  await until(`labs.${id} to read ${on ? "on" : "off"}`, async () => (await labIs(id)) === on);
  phase = on ? id : `${id} off`;
  await wait(400);
};
/** The palette's rows for what was typed (titles only). */
const palette = async (text) => {
  await settle();
  await page.getByRole("button", { name: /Search, open or ask/ }).first().click();
  await page.keyboard.type(text);
  await wait(800);
  return page.locator(".pal-item").evaluateAll((rows) => rows.map((r) => r.textContent.trim()));
};
const offers = async (text, title) => { const rows = await palette(text); await settle(); return rows.some((r) => r.startsWith(title)); };
const run = async (text, title) => {
  const rows = await palette(text);
  assert.ok(rows.some((r) => r.startsWith(title)), `the palette offers "${title}" (it showed: ${rows.slice(0, 4).join(" | ")})`);
  await page.locator(".pal-item").filter({ hasText: title, hasNotText: /^\s*Labs · / }).first().click();
  await wait(700);
};
const library = async () => {
  await settle();
  await openLibrary(page);
  await page.getByRole("tab", { name: /^Installed/ }).or(page.getByRole("button", { name: /^Installed/ })).first().click();
  await wait(900);
};
const dashboard = async () => {
  await settle();
  await page.getByRole("button", { name: "Dashboard", exact: true }).first().click();
  await until("the Dashboard's view", () => page.frames().some((f) => f.url().includes("/apps/dev.mini.dashboard/")), 20_000);
  const frame = page.frames().find((f) => f.url().includes("/apps/dev.mini.dashboard/"));
  await frame.waitForSelector("#app > *", { timeout: 20_000 });
  await wait(1500);
  return frame;
};
const quickStyle = async (open) => {
  if (!!(await count(".qs-sec")) !== open) await page.keyboard.press("ControlOrMeta+Shift+l");
  await until(`Quick Style ${open ? "open" : "closed"}`, async () => !!(await count(".qs-sec")) === open);
};
const inviteForm = async () => {
  await settings("Accounts and organisations");
  await page.getByRole("button", { name: "Join an organisation", exact: true }).first().click();
  await page.locator('[aria-label="How to connect"]').getByText("I have an invite", { exact: true }).click();
  await page.locator('input[name="invite"]').fill(INVITE);
  await page.locator('input[name="name"]').fill("Ana Ruiz");
  await page.locator('input[name="email"]').fill("ana@fieldwork.test");
  await page.locator('input[name="password"]').fill("correct horse battery");
};

try {
  for (const id of ["dev.mini.notes", "dev.mini.recipes", "dev.mini.dashboard", "dev.mini.voice", "dev.mini.focus"]) await host.install(id);
  await page.goto(host.url);
  const skip = page.getByRole("button", { name: "Skip for now", exact: true });
  await skip.or(page.getByRole("button", { name: "Settings", exact: true }).first()).first().waitFor({ timeout: 30_000 });
  if (await skip.isVisible()) await skip.click();
  // What the Dashboard would have noticed after a working week: Notes opened once a day, at this hour.
  await page.evaluate(() => {
    const day = 86_400_000, now = Date.now();
    localStorage.setItem("mini.dashWrite.v1", JSON.stringify({ opens: [1, 2, 3, 4, 5].map((d) => ({ app: "dev.mini.notes", at: now - d * day })) }));
  });
  await page.reload();
  await page.getByRole("button", { name: /Search, open or ask/ }).first().waitFor();
  await wait(1500);

  // ------------------------------------------------------------------ everything off
  await check("all eight are off by default, and nothing of them is on screen", async () => {
    await settings("Labs");
    for (const id of ["door", "dashwrite", "materials", "focusdim", "lanes", "deskhour", "grow", "recdo"]) assert.equal(await labIs(id), false, `labs.${id} starts off`);
    // The Dashboard first, so the panes split after it stay empty for the desk.
    const dash = await dashboard();
    assert.equal(await dash.locator('[data-testid="dashwrite"]').count(), 0, "no Written for you row on the Dashboard");
    await settings("Labs");
    await page.keyboard.press("ControlOrMeta+3");
    await wait(600);
    assert.ok(await count(".slot-empty"), "there is an empty pane to look at");
    assert.equal(await count(".dh-hour, .dh-light"), 0, "no light of the hour on the home page");
    await library();
    assert.equal(await count(".grow-garden"), 0, "no garden in Library › Installed");
    assert.equal(await count("[data-grow]"), 0, "no size marks on the sidebar's app buttons");
    await quickStyle(true);
    assert.equal(await count(".mt-tray"), 0, "no material tray in Quick Style");
    await quickStyle(false);
    assert.equal(await offers("focus on this pane", "Focus on this pane"), false, "no focus block command");
    assert.equal(await offers("record a recipe", "Record a recipe"), false, "no Record a recipe command");
    await snap(page, "core5-all-off");
  });

  await check("door off: the invite form joins at once, with no door first", async () => {
    await inviteForm();
    assert.equal(await page.getByRole("button", { name: "Continue", exact: true }).count(), 0, "no Continue step");
    const before = portalHits.length;
    await page.getByRole("button", { name: "Join and register", exact: true }).click();
    await wait(2500);
    assert.equal(await count(".door"), 0, "no door");
    assert.ok(!portalHits.slice(before).some((h) => h.includes("/preview")), "no preview is read with the lab off");
    await snap(page, "core5-door-off");
    await settle();
  });

  // ------------------------------------------------------------------ door
  await check("door on: the invite opens a door that only reads, and Not now goes back with nothing joined", async () => {
    await setLab("door", true);
    await inviteForm();
    const before = portalHits.length;
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.locator(".door").first().waitFor();
    const text = await page.locator(".door").first().textContent();
    assert.match(text, /Fieldwork Studio/, "the organisation's name is on the door");
    assert.match(text, /Priya Nair/, "who invited you");
    assert.equal(await count(".door-list"), 3, "three equal lists");
    const hits = portalHits.slice(before);
    assert.ok(hits.length > 0 && hits.every((h) => /^(GET|OPTIONS) \/portal\/v1\/invites\/[^/]+\/preview$/.test(h)), `only the preview was read (${hits.join(", ")})`);
    await snap(page, "core5-door-on");
    await page.getByRole("button", { name: "Not now", exact: true }).click();
    await page.locator('input[name="invite"]').waitFor();
    assert.equal(await page.locator('input[name="email"]').inputValue(), "ana@fieldwork.test", "the form comes back as it was typed");
    assert.equal(await count(".door"), 0, "the door is closed");
    assert.ok(!portalHits.slice(before).some((h) => !h.includes("/preview")), "nothing was joined or sent");
    await settle();
    await settings("Accounts and organisations");
    assert.match(await page.locator("body").textContent(), /Just you, on this computer/, "no account was added");
    await setLab("door", false);
    await inviteForm();
    assert.equal(await page.getByRole("button", { name: "Continue", exact: true }).count(), 0, "off again: the form's own Join button is back");
    assert.equal(await page.getByRole("button", { name: "Join and register", exact: true }).count(), 1);
    await settle();
  });

  // ------------------------------------------------------------------ deskhour
  await check("deskhour: the home page takes the light of this hour, and loses it when off", async () => {
    await setLab("deskhour", true);
    await page.keyboard.press("ControlOrMeta+3");
    await until("the hour", async () => (await count(".dh-hour")) === 1);
    const hour = new Date().getHours();
    const want = hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 17 ? "afternoon" : hour >= 17 && hour < 21 ? "evening" : "night";
    assert.equal(await page.locator(".dh-hour").getAttribute("data-phase"), want, "the light follows this device's clock");
    assert.match(await page.locator(".dh-time").textContent(), /\d{1,2}:\d{2}/, "it says the time");
    assert.ok(await page.locator(".slot-empty .home-app").count(), "the page keeps its apps");
    await snap(page, "core5-deskhour-on");
    await setLab("deskhour", false);
    await until("the light to go", async () => (await count(".dh-hour, .dh-light")) === 0);
    assert.ok(await count(".slot-empty .home"), "the home page stays");
  });

  // ------------------------------------------------------------------ grow
  await check("grow: Library › Installed is a garden with a sentence per tile; the sidebar marks follow; off removes both", async () => {
    await setLab("grow", true);
    await library();
    await page.locator(".grow-garden").waitFor();
    const tiles = await page.locator(".grow-tile").evaluateAll((ts) => ts.map((t) => ({ size: t.dataset.size, why: t.querySelector(".grow-why")?.textContent ?? "" })));
    assert.ok(tiles.length >= 5, `a tile per installed app (${tiles.length})`);
    assert.ok(tiles.every((t) => t.size && /because/i.test(t.why)), "each tile has a size and one sentence saying why");
    assert.ok(await count("[data-grow]"), "the sidebar's app buttons carry a size mark");
    await snap(page, "core5-grow-on");
    await setLab("grow", false);
    assert.equal(await count("[data-grow]"), 0, "the sidebar marks are gone");
    await library();
    assert.equal(await count(".grow-garden"), 0, "the plain Installed list is back");
  });

  // ------------------------------------------------------------------ materials
  await check("materials: Quick Style gets the tray, a pressed material goes on the window with Undo; off takes the tray and the material away", async () => {
    await setLab("materials", true);
    await quickStyle(true);
    await page.locator(".mt-tray").waitFor();
    const names = await page.locator(".mt-tray [role=radio]").evaluateAll((rs) => rs.map((r) => r.textContent.replace(/^Aa/, "").trim()));
    assert.deepEqual(names, ["Plain", "Paper", "Slate", "Linen"]);
    const bg = () => page.evaluate(() => document.documentElement.getAttribute("data-chrome-material") ?? "none");
    const plain = await bg();
    await page.locator(".mt-tray [role=radio]", { hasText: "Slate" }).click();
    await page.locator(".mt-undo").waitFor();
    assert.notEqual(await bg(), plain, "pressing Slate changes the window");
    await snap(page, "core5-materials-slate");
    await page.locator(".mt-undo").getByRole("button", { name: "Undo" }).click();
    await wait(600);
    assert.equal(await bg(), plain, "Undo puts the old look back");
    assert.equal(await count(".mt-tray"), 1, "Quick Style stays open after Undo");
    await page.locator('.mt-tray [role=radio][data-material="linen"]').click();
    await wait(500);
    assert.equal(await bg(), "linen");
    await quickStyle(false);
    await setLab("materials", false);
    assert.equal(await bg(), "none", "with the lab off the window is plain again");
    await quickStyle(true);
    assert.equal(await count(".mt-tray"), 0, "no tray with the lab off");
    await quickStyle(false);
  });

  // ------------------------------------------------------------------ focusdim
  await check("focusdim: a block lights one pane and holds notices; ending shows the digest; off ends a running block", async () => {
    // The top bar says a running block with the dot on Controls and in its name.
    const focusOn = page.getByRole("button", { name: /^Controls: .*Focus block.* on$/ });
    await setLab("focusdim", true);
    await run("focus on this pane", "Focus on this pane");
    await focusOn.waitFor();
    assert.equal(await count("section.pane[data-focus-lit]"), 1, "exactly one pane is lit");
    await snap(page, "core5-focusdim-on");
    await run("end the focus block now", "End the focus block now");
    const digest = page.locator('[data-testid="focus-digest"]');
    await digest.waitFor();
    assert.match(await digest.textContent(), /Nothing here was answered, approved or declined for you/, "the digest says nothing was answered for you");
    assert.equal(await focusOn.count(), 0, "the block is over");
    await snap(page, "core5-focusdim-digest");
    await settle();
    await run("focus on this pane", "Focus on this pane");
    await focusOn.waitFor();
    await setLab("focusdim", false);
    await until("the block to end with the lab", async () => (await focusOn.count()) + (await count("section.pane[data-focus-lit]")) + (await count('[data-testid="focus-digest"]')) === 0);
    assert.equal(await offers("focus on this pane", "Focus on this pane"), false, "the commands are gone");
  });

  // ------------------------------------------------------------------ recdo
  await check("recdo: Record a recipe shows the pill, Stop shows cards and runs nothing; off removes the command", async () => {
    await setLab("recdo", true);
    await run("record a recipe", "Record a recipe");
    const pill = page.locator('[data-testid="recdo-pill"]');
    await pill.waitFor();
    await snap(page, "core5-recdo-recording");
    await page.getByRole("button", { name: "Notes", exact: true }).first().click();
    await wait(1500);
    await run("stop recording the recipe", "Stop recording the recipe");
    await page.locator(".rd-cards, .rd-empty").first().waitFor();
    assert.ok(await count(".rd-card"), "opening Notes became a card");
    await snap(page, "core5-recdo-draft");
    await settle();
    await setLab("recdo", false);
    assert.equal(await count('[data-testid="recdo-pill"]'), 0, "no pill");
    assert.equal(await offers("record a recipe", "Record a recipe"), false, "the command is gone");
  });

  // ------------------------------------------------------------------ sayit
  // Out of Labs and on for everyone: the setting is Settings › General › Spoken commands (kept as labs.sayit).
  const spoken = async (on) => {
    await settings("General");
    const sw = page.locator('[data-setting="spoken-commands"]').getByRole("switch");
    await sw.waitFor();
    if ((await sw.getAttribute("aria-checked")) !== String(on)) await sw.click();
    await until(`spoken commands ${on ? "on" : "off"}`, async () => (await sw.getAttribute("aria-checked")) === String(on));
  };
  await check("spoken commands: on from the start; typed words make a plan, a delete stops at its question, Return does not answer it; off removes it", async () => {
    await run("say a command", "Say a command");
    const bar = page.locator(".palette.si").first();
    await bar.waitFor();
    assert.equal(await count(".si-plan"), 0, "no plan before any words");
    const type = async (words) => {
      await bar.getByRole("button", { name: /^(Edit what was heard|Type it instead)$/ }).click();
      await bar.getByRole("textbox", { name: "Command" }).fill(words);
      await page.keyboard.press("Enter");
    };
    await type("create a note saying from the spoken bar");
    await bar.locator(".si-plan[data-final]").waitFor();
    assert.match(await bar.locator(".si-gate").textContent(), /Nothing runs until/);
    await snap(page, "core5-spoken-plan");
    await bar.getByRole("button", { name: "Do it", exact: true }).click();
    await until("the bar to close", async () => (await count(".si")) === 0);
    await run("say a command", "Say a command");
    // A yes in the same breath is no yes, and neither is Return on the question.
    await type("delete the note from the spoken bar do it");
    const ask = bar.getByRole("button", { name: "Check it first" });
    await until("the note to be found by its name", async () => await ask.isEnabled().catch(() => false));
    await ask.click();
    await bar.locator(".si-check").waitFor();
    assert.match(await bar.locator(".si-check").textContent(), /from the spoken bar/, "the question names the note");
    await page.keyboard.press("Enter");
    await wait(300);
    assert.equal(await bar.locator(".si-check").count(), 1, "Return is no answer to the question");
    await snap(page, "core5-spoken-check");
    await page.keyboard.press("Escape");
    await until("the bar to close", async () => (await count(".si")) === 0);
    await spoken(false);
    assert.equal(await offers("say a command", "Say a command"), false, "the command is gone");
    await spoken(true);
  });

  // ------------------------------------------------------------------ dashwrite
  await check("dashwrite: the Dashboard proposes a widget with its reason; Add places it with Undo; off removes the row", async () => {
    await setLab("dashwrite", true);
    const dash = await dashboard();
    const row = dash.locator('[data-testid="dashwrite"]');
    await row.waitFor({ timeout: 15_000 });
    assert.match(await row.textContent(), /Notes/, "the proposal is for the app that was opened");
    assert.ok((await dash.locator(".dw-because").first().textContent()).length > 8, "with a line saying why");
    await snap(page, "core5-dashwrite-ghost");
    await dash.getByRole("button", { name: "Why?" }).first().click();
    assert.ok(await dash.locator(".dw-why").count(), "Why? lists what it noticed");
    await dash.getByRole("button", { name: /^Add/ }).first().click();
    await dash.locator(".dw-undo").waitFor();
    await snap(page, "core5-dashwrite-added");
    await dash.locator(".dw-undo").getByRole("button", { name: "Undo" }).click();
    await until("the Undo line to go", async () => (await dash.locator(".dw-undo").count()) === 0);
    await setLab("dashwrite", false);
    const again = await dashboard();
    await until("the row to go", async () => (await again.locator('[data-testid="dashwrite"]').count()) === 0);
  });

  // ------------------------------------------------------------------ lanes
  await check("lanes: a room can be shown as lanes; off puts the room's list back", async () => {
    await settings("Look");
    await page.locator('select[aria-label="Sidebar layout"]').selectOption({ label: "Rooms" });
    await page.getByRole("button", { name: "Save as room" }).click();
    await wait(600);
    if (await count(".rm-rename, input.rm-rename")) await page.keyboard.press("Enter");
    await wait(400);
    assert.equal(await count(".rm-lanes-tgl"), 0, "no lanes button with the lab off");
    await setLab("lanes", true);
    await page.locator(".rm-lanes-tgl").click();
    await page.locator(".rm-lanes").waitFor();
    const lanes = await page.locator(".rm-lane-name").evaluateAll((ls) => ls.map((l) => l.textContent.trim()));
    assert.ok(lanes.length >= 2, `the room is sorted into named lanes (${lanes.join(", ")})`);
    await snap(page, "core5-lanes-on");
    await setLab("lanes", false);
    assert.equal(await count(".rm-lanes"), 0, "the lanes are gone");
    assert.equal(await count(".rm-lanes-tgl"), 0, "and so is their button");
  });
} finally {
  await browser.close();
  portal.close();
  await host.close();
}
done(fresh);
