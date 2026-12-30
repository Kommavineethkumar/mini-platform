// A card's details in Creative against the built app: opened with a mouse, a key and a finger, notes that are stored as they are typed, a
// checklist that is ticked, put in another order and taken back, a cover, and where they go: the card, the search, the recap, the report,
// and Delete with its Undo. Pictures of all of it, light and dark, wide and narrow.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.creative", KIND = "brainstorm", SESSION = "spring-fair", T = Date.parse("2026-12-26T09:00:00Z"), MIN = 60_000;
const [ana, ben, chi] = [["u1", "Ana Lindqvist"], ["u2", "Ben Okafor"], ["u3", "Chiyo Tanaka"]].map(([id, name]) => ({ id, name }));
const t = await setup();
const post = async (path, body, token) => (await fetch(`${t.host.url}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json();

const entries = [], put = (id, value) => entries.push({ id, value });
const card = (id, lane, by, text, more = {}) => put(id, { t: "card", text, lane, by, at: T + entries.length * MIN, ...more });
card("stall", "ideas", ana, "A seed swap stall by the gate, run by whoever is there first");
card("lamps", "ideas", ben, "Lanterns along the path, lit at dusk", { label: "idea" });
card("rain", "ideas", chi, "What do we do if it rains?", { label: "question" });
card("music", "shortlist", ana, "Two short sets of music, one before lunch and one after");
card("bread", "decided", ben, "The bakery brings bread and we make the soup", { label: "action" });
put("v:bread:u1", { t: "vote", card: "bread", by: ana, at: T }); put("v:bread:u3", { t: "vote", card: "bread", by: chi, at: T });
const detail = (part, cardId, more, by) => ({ t: "detail", part, card: cardId, ...more, ...(by ? { by } : {}), at: T + 30 * MIN });
put("cd:n:bread", detail("notes", "bread", { text: "Two soups: one with leeks, one without anything from milk.\nThe bakery closes at three, so the last bread has to leave by half past two.\n\nPrices from last year: https://example.com/fair/prices" }, ben));
put("cd:c:bread", detail("cover", "bread", { cover: "amber" }, ben));
[["Ask how many loaves they can bake", true], ["Borrow the two big pots", true], ["Find four people to serve from eleven to two, and two more to wash up after", false], ["Write the board with what is in each soup", false]]
  .forEach(([text, isDone], i) => { put(`cd:s:step00000${i}:bread`, detail("step", "bread", { text, done: isDone, pos: i + 1 }, i % 2 ? ana : ben)); });
put("cd:c:lamps", detail("cover", "lamps", { cover: "violet" }));
put("cd:n:music", detail("notes", "music", { text: "Ask Mira first." }, ana));
put("a:rain:u1", { t: "answer", card: "rain", text: "The school hall is ours until six", by: ana, at: T + 20 * MIN });

// The real host (--binary) has no app until it is installed; the dev host has every one.
await t.host.install?.(APP);
const { token } = await post(`/api/v1/apps/${APP}/token`, {}, t.host.shellToken);
const rows = (room, list) => Promise.all(list.map((e, i) => post("/api/v1/cap/storage.kv/set", { key: `collab/v1/p/${room}/e/${e.id}`, value: { value: e.value, seq: i + 1, by: "me", at: e.value.at ?? T } }, token)));
await rows("sessions", [{ id: SESSION, value: { title: "Spring fair", kind: KIND, by: ana, at: T } }]);
await rows(`s.${SESSION}`, entries);
const open = (o = {}) => t.open(APP, { w: 1280, h: 860, params: { session: SESSION, title: "Spring fair", kind: KIND }, ...o });
const on = (frame, id) => frame.locator(`[data-card="${id}"]`);
const dialog = (frame) => frame.locator(".detail-dialog");
/** Closed, and gone from the page: keys go to the board again. */
const closed = (frame) => dialog(frame).waitFor({ state: "detached" });
const settled = (frame) => frame.locator(".detail-said", { hasText: /^Saved/ }).waitFor();
const steps = (frame) => frame.locator(".detail-step-text").evaluateAll((l) => l.map((x) => x.value ?? x.textContent));

try {
  const { page, frame } = await open();
  await on(frame, "bread").waitFor();

  await check("a card shows its cover, how far its checklist is and that it has notes", async () => {
    assert.match(await on(frame, "bread").locator(".detail-marks").textContent(), /2\/4\s*Notes/);
    assert.equal(await on(frame, "bread").locator('.card-cover[data-cover="amber"]').count(), 1);
    assert.equal(await on(frame, "stall").locator(".detail-marks, .card-cover").count(), 0);
    await snap(page, "details-board-light");
  });

  await check("the marks open the whole card", async () => {
    await on(frame, "bread").locator(".detail-marks").click();
    await dialog(frame).waitFor();
    assert.equal((await steps(frame)).length, 4);
    assert.match(await frame.locator(".detail-notes").inputValue(), /^Two soups/);
    await snap(page, "details-open-light");
  });

  await check("steps are added, ticked, moved and taken back", async () => {
    await frame.getByRole("textbox", { name: "Add a step" }).fill("Buy the bowls");
    await page.keyboard.press("Enter");
    await frame.locator(".detail-step").nth(4).waitFor();
    await frame.locator(".detail-step").nth(4).locator("input").click();
    await frame.getByText("3 of 5 done").waitFor();
    // With the keys: the last step to the place before it. With the mouse: the first one to the end.
    await frame.locator(".detail-grip").nth(4).focus();
    await page.keyboard.press("ArrowUp");
    await frame.waitForFunction(() => [...document.querySelectorAll(".detail-step-text")].findIndex((x) => x.value === "Buy the bowls") === 3);
    const from = await frame.locator(".detail-grip").nth(0).boundingBox(), to = await frame.locator(".detail-step").nth(4).boundingBox();
    await page.mouse.move(from.x + 5, from.y + 10); await page.mouse.down();
    await page.mouse.move(from.x + 5, from.y + 60, { steps: 4 }); await page.mouse.move(from.x + 5, to.y + to.height - 4, { steps: 6 });
    await snap(page, "details-dragging-light");
    await page.mouse.up();
    await frame.waitForFunction(() => [...document.querySelectorAll(".detail-step-text")].at(-1).value.startsWith("Ask how many"));
    await frame.locator(".detail-step").nth(0).hover();
    await frame.locator(".detail-step").nth(0).getByRole("button", { name: /^Remove/ }).click();
    await frame.locator(".detail-said", { hasText: "Step removed" }).waitFor();
    assert.equal((await steps(frame)).length, 4);
    await frame.locator(".detail-said").getByRole("button", { name: "Undo" }).click();
    await frame.locator(".detail-step").nth(4).waitFor();
    assert.equal((await steps(frame))[0], "Borrow the two big pots");
  });

  await check("the words of a step are written where they stand", async () => {
    await frame.locator(".detail-step-text").nth(0).fill("Borrow the three big pots");
    await page.keyboard.press("Enter");
    assert.equal(await frame.getByRole("textbox", { name: "Add a step" }).evaluate((x) => x === document.activeElement), true);
    await frame.getByRole("checkbox", { name: "Borrow the three big pots" }).waitFor();
  });

  await check("notes and the cover are stored as they are chosen, and the card says so", async () => {
    await frame.locator(".detail-notes").press("Control+End");
    await page.keyboard.type("\nMira has the ladles.", { delay: 12 });
    await settled(frame);
    await frame.getByRole("radio", { name: "Teal" }).click();
    await frame.locator('.detail-card[data-cover="teal"]').waitFor();
    await frame.getByRole("button", { name: "Done", exact: true }).click();
    await closed(frame);
    assert.equal(await on(frame, "bread").locator('.card-cover[data-cover="teal"]').count(), 1);
    assert.match(await on(frame, "bread").locator(".detail-marks").textContent(), /3\/5/);
  });

  await check("a card without details opens with D, at its notes", async () => {
    await on(frame, "stall").focus();
    await page.keyboard.press("d");
    await dialog(frame).waitFor();
    await page.waitForTimeout(200);
    assert.match(await frame.evaluate(() => document.activeElement.className), /detail-notes/);
    await snap(page, "details-empty-light");
    await page.keyboard.press("Escape");
    await closed(frame);
    assert.equal(await frame.evaluate(() => document.activeElement.dataset.card), "stall");
  });

  await check("a question shows its answers in the same window", async () => {
    await on(frame, "rain").focus();
    await page.keyboard.press("d");
    await dialog(frame).getByText("The school hall is ours until six").waitFor();
    await snap(page, "details-question-light");
    await page.keyboard.press("Escape");
    await closed(frame);
  });

  await check("deleting the card takes its details along, and Undo brings them back", async () => {
    await on(frame, "bread").focus();
    await page.keyboard.press("Delete");
    await on(frame, "bread").waitFor({ state: "detached" });
    // The notice opens as the card leaves; pressed once it is at rest.
    const undo = frame.locator(".creative-undo").getByRole("button", { name: "Undo" });
    await undo.waitFor(); await page.waitForTimeout(350);
    await undo.click();
    await on(frame, "bread").locator(".detail-marks").waitFor();
    assert.match(await on(frame, "bread").locator(".detail-marks").textContent(), /3\/5\s*Notes/);
  });

  await check("the recap and the report tell the notes and the checklist", async () => {
    if (await frame.locator(".recap-toggle[aria-expanded=false]").count()) await frame.locator(".recap-toggle").click();
    await frame.getByText("Mira has the ladles.").first().waitFor();
    const said = await frame.locator(".recap").first().textContent();
    assert.ok(said.includes("Mira has the ladles.") && said.includes("Borrow the three big pots"), said);
    await snap(page, "details-recap-light");
    await frame.getByRole("button", { name: "Send or save" }).click();
    await frame.getByRole("menuitem", { name: "Make a report…" }).click();
    await frame.getByRole("dialog", { name: "Make a report" }).waitFor();
    const paper = await frame.locator(".report-paper").evaluate((el) => ({ said: el.shadowRoot.textContent, steps: el.shadowRoot.querySelectorAll(".steps li").length, cover: el.shadowRoot.querySelectorAll(".card[data-cover=teal]").length }));
    assert.ok(paper.said.includes("Mira has the ladles.") && paper.steps >= 5 && paper.cover >= 1, JSON.stringify(paper).slice(0, 300));
    await snap(page, "details-report-light");
    await page.keyboard.press("Escape");
  });

  await check("it is all there when the session is opened again, in the dark", async () => {
    const again = await open({ theme: "dark" });
    await on(again.frame, "bread").locator(".detail-marks").waitFor();
    await snap(again.page, "details-board-dark");
    await on(again.frame, "bread").locator(".detail-marks").click();
    assert.match(await again.frame.locator(".detail-notes").inputValue(), /Mira has the ladles\.$/);
    assert.equal((await steps(again.frame))[0], "Borrow the three big pots");
    await snap(again.page, "details-open-dark");
    await again.page.close();
  });

  await check("on a phone it is one column, and nothing runs off the side", async () => {
    for (const theme of ["light", "dark"]) {
      const small = await open({ w: 390, h: 800, theme });
      await small.frame.getByRole("tab", { name: /Decided/ }).click();
      await on(small.frame, "bread").locator(".detail-marks").click();
      await dialog(small.frame).waitFor();
      await snap(small.page, `details-phone-${theme}`);
      assert.equal(await small.frame.evaluate(() => { const d = document.querySelector(".detail-dialog .db"); return d.scrollWidth <= d.clientWidth + 1; }), true);
      await small.frame.locator(".detail-side").scrollIntoViewIfNeeded();
      await snap(small.page, `details-phone-foot-${theme}`);
      await small.page.close();
    }
  });
} finally { await t.close(); }
// The dev host has no list of actions, which Creative asks for and goes on without.
done(t.errors.filter((e) => !e.endsWith("the server responded with a status of 404 (Not Found)")));
