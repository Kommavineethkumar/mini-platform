// "See your notes as cards" (labs, Notes `labsCards`) against the real built packages and host: the way in and what is remembered,
// the groups, to a note and back, the keyboard, a to-do ticked on its card, search, picking, and 5,000 notes. `--binary <mini>`.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsCards: true, labsPictures: true };
const only = process.env.MINI_ONLY;
const t = await setup();
const post = async (path, token, body) => {
  const r = await fetch(`${t.host.url}/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = await r.json();
  assert.ok(r.ok, `${path}: ${r.status} ${JSON.stringify(out).slice(0, 300)}`);
  return out;
};
const act = async (action, input) => { const r = await post("/actions/invoke", t.host.shellToken, { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Text, how long ago in hours, and what else is stored with it. */
const LIBRARY = [
  ["# Studio week\n\n- [x] Send the proofs to Maya\n- [ ] Pick up the frames before five\n- [ ] Call the printer about the grey\n- [ ] Book the van for Saturday\n\nKeys are with the café downstairs. #studio", .2, { pinned: true }],
  ["# House rules for the summer flat\n\n> Leave it as you would like to find it.\n\n1. Water the lemon tree on Sundays\n2. Close the shutters at noon\n3. Bins go out on Tuesday night\n\n#home", 200, { pinned: true }],
  ["# Lisbon, four days\n\n![The street up to the castle](Pictures/Lisbon.png)\n\nArrive Thursday late. Tram 28 early on Friday, before the queue. Dinner with **Inês** on Saturday at eight.\n\n#trip #trip/lisbon", 1],
  ["# Kitchen budget\n\n| What | Cost | Paid |\n| --- | --- | --- |\n| Oak boards | 340 | Yes |\n| Sink and tap | 305 | No |\n| Tiles, 6 m² | 228 | No |\n| Paint | 64 | Yes |\n\nStill under what we said. #home #kitchen", 3],
  ["Buy bread, oat milk, the good olives", 5],
  ["# Call with Noor\n\nShe likes the second cover best, the quiet one. Wants the type a little larger and the spine text turned the other way. Final files by the 14th, and she will send the new blurb herself.\n\n## Next\n\n- [ ] Larger title, two versions\n- [ ] Ask about paper weight\n\n#studio #covers", 27],
  ["# Lemon and thyme chicken\n\n- 8 chicken thighs\n- 2 lemons\n- A handful of thyme\n- 4 garlic cloves\n\nOven at 200, fifty minutes. Rest ten.\n\n#recipes", 29],
  ["# Why old maps put east at the top\n\nhttps://www.example.org/maps/orientation\n\n> To *orient* a map once meant exactly that: to turn it towards the sunrise.", 30, { kind: "clip" }],
  ["# Backup the site\n\n```sh\nrsync -av --delete ./site/ studio:/srv/www/\nssh studio 'systemctl reload caddy'\n```\n\nRun it from the project folder. #studio #howto", 50],
  ["# Birthday ideas for Theo\n\nThe small telescope. Tickets for the night train. A year of the bird magazine.", 54],
  ["# Garden, what grew\n\n![Tomatoes](Pictures/Garden.png)\n\nThe tomatoes did best against the wall. Beans too early, frost took them. #home #garden", 170],
  ["# Interview, Ana, 12 minutes\n\nAna: I never planned to run a bakery. I planned to run away from an office.\n\nMe: And then?\n\nAna: Then the oven came with the flat.", 180, { kind: "transcript" }],
  ["# Reading list\n\n- [x] The Summer Book\n- [ ] Invisible Cities\n- [ ] A Field Guide to Getting Lost\n- [ ] The Living Mountain\n- [ ] Pilgrim at Tinker Creek\n- [ ] Four Seasons in Rome\n- [ ] The Peregrine\n- [ ] Findings\n- [ ] Waterlog\n- [ ] The Old Ways", 190],
  ["# Rent and bills\n\nRent on the 1st, electricity on the 9th, internet on the 15th. Split three ways since May. #home", 400],
  ["# ملاحظات السفر\n\nقطار الساعة التاسعة من المحطة الشرقية، ثم سيارة أجرة إلى الفندق.\n\n- [ ] طباعة التذاكر\n\n#trip", 420],
  ["# Pasta water rule\n\nSalt it more than feels right. Keep a cup back. #recipes", 700],
  ["# Opening night, who comes\n\nForty said yes, nine maybe. **Soup and bread**, two kinds of wine, no speeches. Lena brings the speakers. #studio #launch", 720],
  ["# 京都の宿\n\n駅から歩いて十分。朝食は七時半から。自転車を借りられる。\n\n#trip", 1000],
  ["# A very long title about everything we agreed we would do before the summer opening of the studio\n\nAnd then some.", 1050],
  ["# Bike service\n\nNew chain, new brake pads, 74 in all. Next one in spring.", 1500],
  ["# Neighbours\n\nMr. Okafor, second floor, keeps the spare key. The baby on three sleeps from one to three.", 2300, { agentAccess: "read" }],
  ["# Notes on a slow morning\n\nThere is a kind of light that only the kitchen has, before eight, in October. I keep meaning to paint it and I keep making coffee instead, which may be the same thing. The pan is still warm. Somebody on the stairs is singing the wrong words to the right song, and I would not correct them for anything.\n\nWrite this down properly some day.", 9000],
];
const ID = (i) => `n_e2e${String(i).padStart(5, "0")}`;
const appToken = async () => (await post(`/apps/${APP}/token`, t.host.shellToken, { context: { workspace: t.host.workspaceId } })).token;
const put = (token, id, text, hours, more = {}) => {
  const at = Date.now() - Math.round(hours * HOUR);
  return post("/cap/storage.kv/set", token, { key: `note:${id}`, value: { id, text, pinned: false, createdAt: at, updatedAt: at, ...more } });
};
const cell = (f, title) => f.locator(".card-cell", { has: f.locator(".title", { hasText: title }) }).first();
const card = (f, title) => cell(f, title).locator(".note-card");
const heads = (f) => f.locator(".cards-name").allTextContents();
const onCard = (f) => f.evaluate(() => document.activeElement?.querySelector?.(".title")?.textContent ?? document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);
const text = async (id) => (await act("notes.get.v1", { id })).note.text;

try {
  assert.ok(t.host.install, "labs-notecards.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install("dev.mini.files"); await t.host.install(APP);
  // Two pictures, drawn here.
  mkdirSync(join(t.host.workspace, "Pictures"), { recursive: true });
  const easel = await t.browser.newPage();
  for (const [name, sky, far, land] of [["Lisbon", ["#f7c59f", "#efefd0"], "#c8553d", "#588b8b"], ["Garden", ["#cfe8ef", "#f4f1de"], "#81b29a", "#3d5a45"]]) {
    const url = await easel.evaluate(([[a, b], f, l]) => {
      const c = document.createElement("canvas"); c.width = 1200; c.height = 800;
      const g = c.getContext("2d"), s = g.createLinearGradient(0, 0, 0, 800);
      s.addColorStop(0, a); s.addColorStop(1, b); g.fillStyle = s; g.fillRect(0, 0, 1200, 800);
      g.fillStyle = "rgba(255,255,255,.75)"; g.beginPath(); g.arc(860, 240, 70, 0, 7); g.fill();
      for (const [col, base, amp] of [[f, 470, 60], [l, 600, 40]]) { g.fillStyle = col; g.beginPath(); g.moveTo(0, 800); for (let x = 0; x <= 1200; x += 20) g.lineTo(x, base + Math.sin(x / 140 + base) * amp + Math.sin(x / 51) * 12); g.lineTo(1200, 800); g.fill(); }
      return c.toDataURL("image/png");
    }, [sky, far, land]);
    writeFileSync(join(t.host.workspace, "Pictures", `${name}.png`), Buffer.from(url.split(",")[1], "base64"));
  }
  await easel.close();
  const token = await appToken();
  for (const [i, [words, hours, more]] of LIBRARY.entries()) await put(token, ID(i), words, hours, more);
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: on, ...opts });
    await v.frame.waitForSelector(".list .item", { timeout: 20000 });
    return v;
  };

  // One part on its own starts with the choice already made.
  if (only) await post("/cap/storage.kv/set", token, { key: "cards:view", value: { on: true, by: "day" } });
  const step = async (name, fn) => { if (!only || name.startsWith(only)) await check(name, async () => { try { await fn(); } catch (e) { if (only) console.log(String(e.message).slice(0, 5000)); throw e; } }); };
  const settled = (f) => f.waitForFunction(() => !document.getAnimations().some((a) => a.playState === "running"));

  await step("off: no choice in the header, and nothing is read", async () => {
    const { page, frame } = await open({ settings: {} });
    assert.equal(await frame.getByRole("button", { name: "Show as cards" }).count(), 0);
    assert.equal(await frame.locator(".cards, .cards-strip").count(), 0);
    await page.close();
  });

  await step("way in: one press, the groups by day, and it is remembered", async () => {
    const { page, frame } = await open();
    await frame.getByRole("button", { name: "Show as cards" }).click();
    await frame.locator(".card-pic.ready").first().waitFor();
    assert.equal(await frame.locator(".editor").count(), 0, "the cards have the whole pane");
    assert.deepEqual((await heads(frame)).slice(0, 2), ["Pinned", "Today"]);
    assert.equal(await cell(frame, "Studio week").getAttribute("aria-setsize"), "2");
    await snap(page, "cards-light-wide");
    await frame.locator(".scroll").evaluate((el) => { el.scrollTop = 500; });
    await snap(page, "cards-more-light-wide");
    await page.close();
    const again = await open();
    await again.frame.locator(".note-card").first().waitFor();
    await again.frame.getByRole("button", { name: /^Arrange the cards/ }).click();
    await snap(again.page, "arrange-light-wide");
    await again.frame.locator(".cards-picks label", { hasText: "Tag" }).click();
    await again.frame.locator(".cards-name", { hasText: "#home" }).waitFor();
    assert.equal((await heads(again.frame))[0], "Pinned");
    await snap(again.page, "by-tag-light-wide");
    await again.frame.locator(".cards-picks label", { hasText: "Kind" }).click();
    await again.frame.locator(".scroll").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await again.frame.locator(".cards-name", { hasText: "Transcripts" }).waitFor();
    if (!await again.frame.locator(".cards-picks").count()) await again.frame.getByRole("button", { name: /^Arrange the cards/ }).click();
    await again.frame.locator(".cards-picks label", { hasText: "Day" }).click();
    await again.page.keyboard.press("Escape");
    await again.frame.getByRole("button", { name: "Show as cards" }).click();
    await again.frame.locator(".editor").waitFor();
    await again.frame.getByRole("button", { name: "Show as cards" }).click();
    await again.frame.locator(".note-card").first().waitFor();
    await again.page.close();
  });

  await step("to a note and back: the same place, the same card, also after an edit", async () => {
    const { page, frame } = await open();
    const scroller = frame.locator(".scroll");
    await frame.locator(".note-card").first().waitFor();
    await scroller.evaluate((el) => { el.scrollTop = 620; });
    await card(frame, "Garden, what grew").waitFor();
    await card(frame, "Garden, what grew").scrollIntoViewIfNeeded();
    const top = await scroller.evaluate((el) => el.scrollTop), at = await cell(frame, "Garden, what grew").boundingBox();
    await card(frame, "Garden, what grew").click();
    await frame.locator("textarea.body").waitFor();
    assert.equal(await frame.locator(".list").count(), 0);
    await snap(page, "open-light-wide");
    await page.keyboard.press("Escape");
    await frame.locator(".note-card").first().waitFor(); await settled(frame);
    assert.equal(await scroller.evaluate((el) => el.scrollTop), top);
    assert.deepEqual(await cell(frame, "Garden, what grew").boundingBox(), at);
    assert.equal(await onCard(frame), "Garden, what grew");
    await snap(page, "back-light-wide");
    await page.keyboard.press("Enter");
    await frame.locator("textarea.body").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" Try again in May.");
    await page.keyboard.press("Escape");
    assert.equal(await onCard(frame), "Back to notes");
    await page.keyboard.press("Escape");
    await frame.locator(".note-card").first().waitFor(); await settled(frame);
    assert.match(await text(ID(10)), /in May\.$/);
    assert.equal(await onCard(frame), "Garden, what grew");
    const now = await cell(frame, "Garden, what grew").boundingBox();
    assert.deepEqual([now.x, now.y], [at.x, at.y], "an edited note keeps its place for now");
    await page.close();
    await put(token, ID(10), LIBRARY[10][0], LIBRARY[10][1]);
  });

  await step("keyboard: by row and column, Home and End, and / to the search", async () => {
    const { page, frame } = await open();
    await frame.locator(".note-card").first().waitFor();
    await frame.locator('.note-card[tabindex="0"]').focus();
    const said = [];
    for (const k of ["ArrowRight", "ArrowDown", "ArrowRight", "ArrowRight", "ArrowUp", "End", "Home"]) { await page.keyboard.press(k); await page.waitForTimeout(60); said.push(await onCard(frame)); }
    assert.deepEqual(said, ["House rules for the summer flat", "Kitchen budget", "Buy bread, oat milk, the good olives", "Call with Noor", "Lisbon, four days", "Notes on a slow morning", "Studio week"]);
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown");
    const box = await frame.evaluate(() => { const r = document.activeElement.getBoundingClientRect(), s = document.querySelector(".scroll").getBoundingClientRect(); return r.top >= s.top && r.bottom <= s.bottom; });
    assert.ok(box, "the card with the keyboard is whole on the screen");
    await snap(page, "focus-light-wide");
    await page.keyboard.press("/");
    assert.equal(await frame.evaluate(() => document.activeElement.tagName), "INPUT");
    await page.close();
  });

  await step("ticks a to-do on its card: with its box, and with Space", async () => {
    const { page, frame } = await open();
    await cell(frame, "Studio week").locator(".cb-box").nth(1).click();
    await frame.waitForFunction(() => document.querySelectorAll('.note-card')[0].querySelectorAll('.cb-task[data-done]').length === 2);
    assert.equal(await frame.locator("textarea.body").count(), 0, "the note was not opened");
    assert.match(await text(ID(0)), /- \[x\] Pick up the frames/);
    await cell(frame, "Reading list").scrollIntoViewIfNeeded();
    await card(frame, "Reading list").focus();
    const at = await cell(frame, "Reading list").boundingBox();
    await page.keyboard.press("Space");
    await frame.locator('[role="status"]', { hasText: "Ticked “Invisible Cities”." }).waitFor({ state: "attached" });
    assert.match(await text(ID(12)), /- \[x\] Invisible Cities/);
    await page.waitForTimeout(500);
    assert.deepEqual(await cell(frame, "Reading list").boundingBox(), at, "the card stays where it is");
    assert.equal(await onCard(frame), "Reading list");
    await snap(page, "ticked-light-wide");
    await page.evaluate(() => window.__shell.send({ type: "command", name: "toast.action", id: crypto.randomUUID(), args: { action: "Undo" } }));
    await frame.locator('[role="status"]', { hasText: "Unticked “Invisible Cities”." }).waitFor({ state: "attached" });
    assert.match(await text(ID(12)), /- \[ \] Invisible Cities/);
    await page.close();
    for (const i of [0, 12]) await put(token, ID(i), LIBRARY[i][0], LIBRARY[i][1], LIBRARY[i][2]);
  });

  await step("search and filters: matching words are marked, and a match far down is what the card shows", async () => {
    const { page, frame } = await open();
    await frame.locator(".note-card").first().waitFor();
    await frame.getByPlaceholder("Search notes").fill("studio");
    await frame.waitForFunction(() => document.querySelectorAll(".note-card mark").length > 3 && !document.querySelector(".cards[data-stale]"));
    await snap(page, "search-light-wide");
    await frame.getByPlaceholder("Search notes").fill("singing");
    await frame.locator(".note-card mark", { hasText: "singing" }).waitFor();
    await frame.getByPlaceholder("Search notes").fill("zebra");
    await frame.getByText("No matches").waitFor();
    await snap(page, "none-light-wide");
    await frame.getByPlaceholder("Search notes").fill("");
    await frame.getByRole("button", { name: /^#trip / }).click();
    await frame.waitForFunction(() => document.querySelectorAll(".note-card").length === 3);
    await page.close();
  });

  await step("picks cards as in the list", async () => {
    const { page, frame } = await open({ settings: { ...on, labsPickNotes: true } });
    await frame.locator(".note-card").first().waitFor();
    await card(frame, "Kitchen budget").click({ modifiers: ["Control"] });
    await card(frame, "Call with Noor").click({ modifiers: ["Shift"] });
    await frame.getByText("3 picked", { exact: true }).waitFor();
    await page.keyboard.press("Shift+ArrowRight");
    await frame.getByText("4 picked", { exact: true }).waitFor();
    await snap(page, "picked-light-wide");
    await page.keyboard.press("Escape");
    assert.equal(await frame.locator(".card-cell[data-picked]").count(), 0);
    await page.close();
  });

  await step("Trash stays a list, and a new note comes back as the first card", async () => {
    const { page, frame } = await open();
    await frame.locator(".note-card").first().waitFor();
    await frame.getByRole("button", { name: /^Trash/ }).click();
    await frame.getByText("Trash is empty").waitFor();
    await frame.getByRole("button", { name: "Show all notes" }).click();
    await frame.locator(".note-card").first().waitFor();
    await frame.getByRole("button", { name: "New note" }).click();
    await frame.locator("textarea.body").waitFor();
    await page.keyboard.type("Order more boxes");
    await frame.getByRole("button", { name: "Back to notes" }).click();
    await card(frame, "Order more boxes").waitFor(); await settled(frame);
    assert.equal(await onCard(frame), "Order more boxes");
    const id = await card(frame, "Order more boxes").getAttribute("data-row");
    await act("notes.delete.v1", { id }); await act("notes.delete.v1", { id, permanent: true });
    await card(frame, "Order more boxes").waitFor({ state: "detached" });
    await page.close();
  });

  for (const [theme, w, h] of [["dark", 1100, 760], ["light", 380, 760], ["dark", 380, 760], ["light", 1700, 1000]]) await step(`looks right: ${theme}, ${w} px`, async () => {
    const v = await open({ theme, w, h });
    await v.frame.locator(".card-pic.ready").first().waitFor();
    await snap(v.page, `cards-${theme}-${w}`);
    await v.frame.locator(".scroll").evaluate((el) => { el.scrollTop = 560; });
    await snap(v.page, `cards-more-${theme}-${w}`);
    await v.page.close();
  });

  await step("every other way in stands beside the filters", async () => {
    for (const w of [1100, 380]) {
      const v = await open({ w, settings: { ...on, labsPickNotes: true, labsTodos: true, labsAsk: true, labsConnections: true, labsTags: true, labsToday: true } });
      await v.frame.locator(".note-card").first().waitFor();
      await snap(v.page, `ways-light-${w}`);
      if (w > 600) {
        await v.frame.getByRole("button", { name: /^To-dos/ }).click();
        await v.frame.locator(".editor").waitFor();
        await snap(v.page, "beside-page-light-wide");
        await v.frame.getByRole("button", { name: "Show as cards" }).click();
        await v.frame.locator(".note-card").first().waitFor();
        assert.equal(await v.frame.locator(".editor").count(), 0);
      }
      await v.page.close();
    }
  });

  await step("large: 5,000 notes open fast, and older ones come without a jump", async () => {
    const KINDS = ["Site visit", "Invoice", "Idea", "Call", "Shopping", "Recipe", "Walk"];
    const entries = Array.from({ length: 5000 }, (_, i) => {
      const at = Date.now() - 2 * DAY - i * 2.4 * HOUR;
      return { key: `note:${ID(90000 - i)}`, value: { id: ID(90000 - i), text: `# ${KINDS[i % 7]} ${5000 - i}\n\n${"A line about what was said and what to do next. ".repeat(i % 5)}\n\n${i % 3 ? "- [ ] One thing left\n- [x] One thing done\n" : ""}#${KINDS[i % 7].toLowerCase().replace(" ", "-")}`, pinned: false, createdAt: at, updatedAt: at } };
    });
    for (let i = 0; i < entries.length; i += 50) await Promise.all(entries.slice(i, i + 50).map((e) => post("/cap/storage.kv/set", token, e)));
    const { page, frame } = await open();
    await frame.locator(".note-card").first().waitFor();
    const drawn = () => frame.locator(".note-card").count();
    const scroller = frame.locator(".scroll"), end = () => scroller.evaluate((el) => el.scrollHeight);
    const began = await end();
    console.log(`    drawn at first: ${await drawn()} cards, page ${began} px`);
    assert.ok(await drawn() < 80);
    // Down to near the end of what is listed: the rest is read, and what is on the screen does not move.
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight - el.clientHeight * 3; });
    await page.waitForTimeout(80);
    const mid = await frame.evaluate(() => { const s = document.querySelector(".scroll").getBoundingClientRect(); const c = [...document.querySelectorAll(".card-cell")].find((x) => x.getBoundingClientRect().top > s.top + 60); return [c.dataset.card, c.getBoundingClientRect().top]; });
    const t0 = Date.now();
    await frame.waitForFunction((was) => document.querySelector(".scroll").scrollHeight > was * 5, began, { timeout: 30000 });
    console.log(`    older notes read in ${Date.now() - t0} ms, page ${await end()} px, ${await drawn()} cards drawn`);
    const after = await frame.evaluate((key) => [...document.querySelectorAll(".card-cell")].find((x) => x.dataset.card === key)?.getBoundingClientRect().top, mid[0]);
    assert.ok(Math.abs(after - mid[1]) < 1.5, `moved from ${mid[1]} to ${after}`);
    const slow = await frame.evaluate(async () => {
      const el = document.querySelector(".scroll"), gaps = []; let last = performance.now(), blank = 0;
      for (let i = 0; i < 90; i++) {
        el.scrollTop += 420; await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now(); gaps.push(now - last); last = now;
        const r = el.getBoundingClientRect(), mid = document.elementFromPoint(r.left + r.width / 3, r.top + r.height / 2);
        if (!mid?.closest(".cards-group") && !mid?.closest(".cards-page")) blank++;
      }
      gaps.sort((a, b) => a - b);
      return { median: gaps[45], p95: gaps[85], worst: gaps[89], blank };
    });
    console.log(`    scrolling: ${JSON.stringify(slow)}`);
    assert.equal(slow.blank, 0);
    await frame.getByRole("button", { name: /^Arrange the cards/ }).click();
    const t1 = Date.now();
    await frame.locator(".cards-picks label", { hasText: "Tag" }).click();
    await frame.locator(".cards-name", { hasText: /^#/ }).first().waitFor();
    console.log(`    by tag in ${Date.now() - t1} ms`);
    await snap(page, "large-by-tag-light-wide");
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
