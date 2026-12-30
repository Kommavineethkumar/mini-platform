// Creative in the fake shell: open a session, fill its board, vote, run it live as the host, and be sent to a session
// the way Schedule's "Join in Mini" does. The dev host has no portal, so the rooms are personal (they live in
// storage.kv) and the host is alone; a session between people is covered by the live layer's own tests
// (sdk/js/test/live.test.ts) and the room's (tools/e2e/collab.e2e.mjs).
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.creative";
const HOUR = 3_600_000;

const t = await setup();
try {
  const { page, frame } = await t.open(APP, { w: 1180, h: 760 });
  const lane = (name) => frame.getByRole("region", { name, exact: true });
  const card = (text) => frame.locator(".card", { hasText: text });
  // The order of the board and each card's actions sit behind a More menu: the session's in the header, a card's on the card.
  async function sessionMenu(item) {
    await frame.locator("header.bar").getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: item, exact: true }).click();
  }
  async function cardMenu(text, item) {
    await card(text).getByRole("button", { name: `More for ${text}`, exact: true }).click();
    await frame.getByRole("menuitem", { name: item, exact: true }).click();
  }
  async function add(laneName, placeholder, text) {
    await lane(laneName).getByRole("textbox", { name: placeholder }).fill(text);
    await lane(laneName).getByRole("button", { name: placeholder }).click();
    await card(text).waitFor();
  }

  await check("starts with no sessions and opens one", async () => {
    await frame.getByText("No sessions yet").waitFor();
    await snap(page, "creative-home-empty-light");
    // An empty title is allowed: the session opens under its default title.
    assert.equal(await frame.getByRole("button", { name: "Open session" }).isDisabled(), false);
    await frame.getByLabel("New session").fill("Offsite ideas");
    await frame.getByRole("button", { name: "Open session" }).click();
    await frame.getByRole("heading", { name: "Offsite ideas" }).waitFor();
    for (const name of ["Ideas", "Shortlist", "Decided"]) await lane(name).waitFor();
  });

  await check("adds cards to a lane", async () => {
    await add("Ideas", "Add an idea", "Team offsite in Lisbon");
    await add("Ideas", "Add an idea", "Hack week");
    await add("Ideas", "Add an idea", "Customer day");
    assert.equal(await lane("Ideas").locator(".card").count(), 3);
    assert.equal(await lane("Ideas").getByRole("textbox", { name: "Add an idea" }).inputValue(), "");
  });

  await check("counts a vote, takes it back, and orders by votes", async () => {
    await card("Hack week").getByRole("button", { name: /^Vote for Hack week, 0 votes/ }).click();
    const voted = card("Hack week").getByRole("button", { name: /^Take back your vote for Hack week, 1 vote/ });
    await voted.waitFor();
    assert.equal(await voted.getAttribute("aria-pressed"), "true");
    await sessionMenu("Most votes first");
    await frame.waitForFunction(() => document.querySelector(".lane .card .card-text")?.textContent === "Hack week");
    await sessionMenu("Oldest first");
    await frame.waitForFunction(() => document.querySelector(".lane .card .card-text")?.textContent === "Team offsite in Lisbon");
    await card("Customer day").getByRole("button", { name: /^Vote for Customer day/ }).click();
    await card("Customer day").getByRole("button", { name: /^Take back your vote for Customer day/ }).click();
    await card("Customer day").getByRole("button", { name: /^Vote for Customer day, 0 votes/ }).waitFor();
  });

  await check("moves, edits and deletes a card", async () => {
    await cardMenu("Team offsite in Lisbon", "Move to Shortlist");
    await lane("Shortlist").locator(".card", { hasText: "Team offsite in Lisbon" }).waitFor();
    await cardMenu("Customer day", "Edit");
    await frame.getByLabel("Card text").fill("Customer day in spring");
    await frame.getByRole("button", { name: "Save" }).click();
    await card("Customer day in spring").waitFor();
    await cardMenu("Customer day in spring", "Delete");
    await card("Customer day in spring").waitFor({ state: "detached" });
    assert.equal(await frame.locator(".card").count(), 2);
  });

  await check("runs the session live: host, a card on screen, a countdown", async () => {
    await card("Hack week").getByRole("button", { name: "More for Hack week" }).click();
    assert.equal(await frame.getByRole("menuitem", { name: "Put on screen" }).count(), 0);
    await page.keyboard.press("Escape");
    await frame.getByText("This session has not started.").waitFor();
    await frame.getByRole("button", { name: "Start session" }).click();
    await frame.getByRole("region", { name: "Live session: Offsite ideas" }).waitFor();
    await frame.getByText("This session has not started.").waitFor({ state: "detached" });

    // Alone in a session of your own there is nobody to raise a hand to; the host's own controls are there.
    assert.equal(await frame.getByRole("button", { name: "Raise hand" }).count(), 0);
    await frame.getByRole("button", { name: "End", exact: true }).waitFor();

    await cardMenu("Hack week", "Put on screen");
    const stage = frame.getByRole("region", { name: "On screen for everyone" });
    await stage.getByText("Hack week").waitFor();
    await card("Hack week").getByText("On screen").waitFor();

    await frame.getByRole("button", { name: "Timer" }).click();
    await frame.getByRole("menuitem", { name: "5 minutes", exact: true }).click();
    await frame.getByRole("timer", { name: /^Timer: / }).waitFor();
    await snap(page, "creative-session-live-light");

    await stage.getByRole("button", { name: "Take off screen" }).click();
    await stage.waitFor({ state: "detached" });
  });

  await check("ends the session only after confirming, and keeps the board", async () => {
    await frame.getByRole("button", { name: "End", exact: true }).click();
    await frame.getByRole("button", { name: "Keep going" }).click();
    await frame.getByRole("region", { name: "Live session: Offsite ideas" }).waitFor();
    await frame.getByRole("button", { name: "End", exact: true }).click();
    await frame.getByRole("button", { name: "End session" }).click();
    await frame.getByText("This session has ended.").waitFor();
    await frame.getByRole("button", { name: "Start again" }).waitFor();
    assert.equal(await frame.locator(".card").count(), 2);
  });

  await check("lists the session again from All sessions", async () => {
    await frame.getByRole("button", { name: "All sessions" }).click();
    const row = frame.getByRole("region", { name: "Earlier" }).getByRole("button", { name: /^Offsite ideas/ });
    await row.waitFor();
    await row.click();
    await card("Hack week").waitFor();
    await card("Hack week").getByRole("button", { name: /^Take back your vote for Hack week, 1 vote/ }).waitFor();
  });
  await page.close();

  const now = Date.now();
  const sent = { session: "ev1.20240205", title: "Design review: planner", kind: "review", starts: now - HOUR / 2, ends: now + HOUR / 2 };
  await check("opens the session another app sends it to, and lists it as on now", async () => {
    const dark = await t.open(APP, { theme: "dark", w: 1180, h: 760, params: sent });
    await dark.frame.getByRole("heading", { name: "Design review: planner" }).waitFor();
    for (const name of ["Works well", "Questions", "To change"]) await dark.frame.getByRole("region", { name, exact: true }).waitFor();
    await dark.frame.getByRole("region", { name: "Questions" }).getByRole("textbox", { name: "Add a question" }).fill("Does the week start on Monday for everyone?");
    await dark.frame.getByRole("region", { name: "Questions" }).getByRole("button", { name: "Add a question" }).click();
    await dark.frame.locator(".card", { hasText: "Does the week start" }).waitFor();
    await dark.frame.getByRole("button", { name: "Start session" }).click();
    await dark.frame.getByRole("region", { name: "Live session: Design review: planner" }).waitFor();
    await snap(dark.page, "creative-session-dark");
    await dark.frame.getByRole("button", { name: "All sessions" }).click();
    await dark.frame.getByRole("region", { name: "On now" }).getByRole("button", { name: /^Design review: planner/ }).waitFor();
    await dark.frame.getByRole("region", { name: "Earlier" }).getByRole("button", { name: /^Offsite ideas/ }).waitFor();
    await snap(dark.page, "creative-home-dark");
    await dark.page.close();
  });

  await check("asks which session the words another app sent go into, and adds them there with the way back", async () => {
    const source = "Source: [On budgets](https://example.com/budgets)";
    const words = { intent: "share.text", from: "dev.mini.notes", data: { title: "Reading list", text: `- Latency is a budget\n- Measure first\n- Lunch\n\n${source}` } };
    const into = await t.open(APP, { w: 1180, h: 760, params: words });
    const sheet = into.frame.getByRole("dialog", { name: "Add to a session" });
    await sheet.getByText("From Notes: Reading list").waitFor();
    await sheet.locator("label", { hasText: "Lunch" }).click();
    assert.equal(await sheet.getByRole("checkbox", { name: "Lunch" }).isChecked(), false);
    // The one that is on is chosen first; the person picks another, and its second lane.
    assert.equal(await sheet.getByRole("radio", { name: /^Design review: planner/ }).isChecked(), true);
    await sheet.getByText("Offsite ideas").click();
    await sheet.getByRole("radio", { name: "Shortlist" }).click();
    await snap(into.page, "creative-add-to-session-light");
    await sheet.getByRole("button", { name: "Add 2 cards" }).click();
    const lane = into.frame.getByRole("region", { name: "Shortlist", exact: true });
    await lane.locator(".card", { hasText: "Measure first" }).waitFor();
    assert.equal(await lane.locator(".card", { hasText: "Lunch" }).count(), 0);
    await into.frame.getByText("2 cards from Notes added to Shortlist.").waitFor();
    await lane.getByRole("button", { name: "Open where this came from: On budgets · example.com" }).first().waitFor();
    await snap(into.page, "creative-card-sources-light");
    // One step to take back.
    await into.frame.getByRole("button", { name: "Undo" }).click();
    await lane.locator(".card", { hasText: "Measure first" }).waitFor({ state: "detached" });
    await into.page.close();
  });

  await check("refuses a session id it does not understand and says so", async () => {
    const bad = await t.open(APP, { w: 900, h: 600, params: { session: "../Not An Id", title: "Nope" } });
    await bad.frame.locator('.mini-banner-text[aria-live="assertive"]').getByText("could not be opened").waitFor();
    await bad.frame.getByRole("heading", { name: "Creative" }).waitFor();
    await bad.page.close();
  });

  const narrow = await t.open(APP, { w: 340, h: 640, params: sent });
  // A narrow window shows one lane at a time behind lane tabs: the card is in Questions, the second lane.
  await narrow.frame.getByRole("tablist", { name: "Lanes" }).getByRole("tab", { name: /^Questions/ }).click();
  await narrow.frame.locator(".card", { hasText: "Does the week start" }).waitFor();
  await snap(narrow.page, "creative-narrow-light");
} finally { await t.close(); }
done(t.errors);
