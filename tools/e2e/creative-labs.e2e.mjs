// Every Creative lab on at once, in a real browser: the few things only a real page can show. The rest of the labs have their own unit
// tests; a session between people is tools/team-live.mjs. The dev host has no portal, so the host is alone in a personal room here.
//
//   - More stays two short views, however many labs add a row, and its groups open;
//   - what a card's menu opens stays open once the menu has closed;
//   - Find and Find groups stand over the lanes, never beside them;
//   - a game's cards are drawn with every other lab's looks on, and stay as they are while the board is rewound;
//   - an idea link is drawn from card to card, also when the board is zoomed out;
//   - with nothing going on, nothing measures the board frame after frame, and turning the labs off leaves none of them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.creative";
const manifest = JSON.parse(readFileSync(new URL("../../apps/creative/manifest.json", import.meta.url), "utf8"));
const keys = manifest.settings.map((x) => x.key).filter((k) => /^labs[A-Z]/.test(k));
// Every one but the tips, which would stand over what is pressed here.
const ON = { ...Object.fromEntries(keys.map((k) => [k, true])), labsTips: false };
const PARAMS = { session: "ev1.20261230", title: "Spring open studio", kind: "brainstorm" };
const IDEAS = ["Open the studio to neighbours", "Bread from the bakery next door", "Lantern walk at dusk", "Short talks at noon"];

const t = await setup();
try {
  assert.ok(keys.length > 70, `${keys.length} labs in the manifest`);
  const { page, frame } = await t.open(APP, { w: 1280, h: 820, params: PARAMS, settings: ON });
  const lane = (name) => frame.locator(`section.lane[aria-label="${name}"]`);
  const card = (text) => frame.locator("li.card", { hasText: text }).first();
  const box = async (l) => { const b = await l.boundingBox(); assert.ok(b, "it is on the page"); return b; };
  const more = () => frame.locator("header.bar").getByRole("button", { name: "More", exact: true }).click();
  const rows = () => frame.locator("[role=menu] [role=menuitem]");
  /** A row of the session's menu, wherever it stands: in the first view, or in one of the second's groups. */
  async function sessionMenu(name) {
    await more();
    const row = frame.getByRole("menuitem", { name });
    if (!(await row.count())) await rows().filter({ hasText: /^More for this session/ }).click();
    for (const head of await frame.locator(".mi-group-head").all()) {
      if (await row.count()) break;
      if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
      await page.waitForTimeout(80);
    }
    await row.first().click();
  }
  async function cardMenu(text, name) {
    await card(text).hover();
    await card(text).getByRole("button", { name: `More for ${text}`, exact: true }).click();
    const row = frame.getByRole("menuitem", { name });
    if (!(await row.count())) await rows().filter({ hasText: /^More/ }).last().click();
    await row.first().click();
  }

  await lane("Ideas").waitFor();
  for (const text of IDEAS) {
    await lane("Ideas").getByRole("textbox").first().fill(text);
    await page.keyboard.press("Enter");
    await card(text).waitFor();
  }
  await frame.getByRole("button", { name: /^Start session/ }).first().click();
  await frame.locator(".live-bar").first().waitFor();

  await check("More is two short views, and every group in the second has rows", async () => {
    await more();
    assert.ok((await rows().count()) <= 10, `${await rows().count()} rows in the first view`);
    await rows().filter({ hasText: /^More for this session/ }).click();
    const heads = frame.locator(".mi-group-head");
    await heads.first().waitFor();
    assert.ok((await rows().count()) <= 10, `${await rows().count()} rows in the second view`);
    await heads.first().click();
    assert.equal(await heads.first().getAttribute("aria-expanded"), "true");
    await snap(page, "creative-labs-more");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await frame.locator("[role=menu]").first().waitFor({ state: "detached" });
  });

  await check("the Add pill over the board can be pressed, and Escape closes it", async () => {
    await frame.locator(".pour-pill").click();
    await frame.locator(".pour-dock[data-open]").waitFor();
    await snap(page, "creative-labs-add");
    await page.keyboard.press("Escape");
    await frame.locator(".pour-dock[data-open]").waitFor({ state: "detached" });
  });

  await check("what a card's menu opens stays once the menu has closed", async () => {
    await cardMenu(IDEAS[3], /action/i);
    const who = frame.getByRole("dialog", { name: "Action item" });
    await who.waitFor();
    await page.waitForTimeout(500);
    assert.equal(await who.count(), 1, "who and when is still open");
    await who.getByRole("button", { name: "Not an action" }).click();
  });

  await check("a link is drawn from card to card, and keeps to them zoomed out", async () => {
    await cardMenu(IDEAS[0], /^Connect to/);
    await frame.getByRole("menuitem", { name: new RegExp(IDEAS[2]) }).first().click();
    const line = frame.locator(".link-line").first();
    await line.waitFor({ state: "attached" });
    const ends = async () => {
      await page.waitForTimeout(700);
      const l = await box(line), a = await box(card(IDEAS[0])), b = await box(card(IDEAS[2]));
      assert.ok(l.y >= a.y - 4 && l.y <= a.y + a.height + 4, `starts beside the first card (${Math.round(l.y)} by ${Math.round(a.y)})`);
      assert.ok(l.y + l.height >= b.y - 4 && l.y + l.height <= b.y + b.height + 12, "ends beside the second");
    };
    await ends();
    await frame.getByRole("button", { name: /^Zoom out/ }).click();
    await ends();
    await frame.getByRole("button", { name: /^Zoom in/ }).click();
  });

  await check("Find and Find groups stand over the lanes, never beside them", async () => {
    const over = async (what) => {
      await what.waitFor();
      await page.waitForTimeout(400);
      const f = await box(what), l = await box(lane("Ideas"));
      assert.ok(l.y >= f.y + f.height - 2, "the lanes start under it");
      assert.ok(l.width > 180, `a lane keeps its width (${Math.round(l.width)})`);
    };
    await sessionMenu(/^Find on the board/);
    await page.keyboard.type("the");
    await over(frame.locator(".find-slot"));
    await snap(page, "creative-labs-find");
    await page.keyboard.press("Escape");
    await frame.locator(".find-slot").waitFor({ state: "detached" });
    await sessionMenu(/^Find groups/);
    await over(frame.locator(".find-groups"));
    await frame.locator(".find-groups").getByRole("button", { name: /Close/ }).click();
  });

  await check("a game shows its two cards, and keeps them while the board is rewound", async () => {
    await sessionMenu(/^Play a game/);
    await frame.getByRole("dialog").getByRole("button", { name: /^Start idea battle/ }).click();
    const duel = frame.locator(".game-stage .duel-card");
    await duel.first().waitFor();
    assert.equal(await duel.count(), 2);
    for (const face of await duel.all()) assert.ok((await box(face)).height > 40, "a card to press");
    await sessionMenu(/^Rewind the session/);
    await frame.locator(".rewind-bar").waitFor();
    assert.deepEqual(await duel.filter({ hasText: "taken off the board" }).count(), 0);
    await snap(page, "creative-labs-game");
    await frame.getByRole("button", { name: "Back to now" }).click();
    await frame.getByRole("button", { name: "End the game" }).click();
    await frame.locator(".game-stage").waitFor({ state: "detached" });
  });

  await check("with nothing going on, nothing runs frame after frame", async () => {
    await page.mouse.move(2, 2);
    await page.waitForTimeout(1500);
    const frames = await frame.evaluate(async () => {
      let n = 0;
      const was = window.requestAnimationFrame;
      window.requestAnimationFrame = (f) => { n += 1; return was(f); };
      await new Promise((r) => setTimeout(r, 1500));
      window.requestAnimationFrame = was;
      return n;
    });
    assert.ok(frames < 15, `${frames} frames asked for in 1.5 s`);
  });

  await check("with the labs off again the board is there, and nothing of theirs is", async () => {
    await page.close();
    const off = await t.open(APP, { w: 1280, h: 820, params: PARAMS, settings: {} });
    await off.frame.locator("li.card", { hasText: IDEAS[3] }).waitFor();
    assert.equal(await off.frame.locator("li.card").count(), IDEAS.length);
    assert.equal(await off.frame.locator(".links-layer, .game-stage, .board-map, .pour-dock, .host-line, .find-slot, .occasion-lights, .kd-chip").count(), 0);
    await off.page.close();
  });
} finally {
  await t.close();
}
// The dev host has no list of actions, which Creative asks for and goes on without; and headless Chrome keeps a frame nobody has pressed
// from taking the focus.
done(t.errors.filter((e) => !/status of 404 \(Not Found\)$|Blocked autofocusing/.test(e)));
