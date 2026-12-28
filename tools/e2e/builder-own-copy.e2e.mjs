// A change to one's own copy of an app that others have too (docs/design/builder-says-first.md, "In a copy of one's own"): Asha shows an
// app, Ben builds it with her and Mina goes on with a copy. What either tells Builder changes only their own, and Builder says what the
// others have that they don't before the two drift apart.
//   CHROME=/path/to/chromium node tools/e2e/builder-own-copy.e2e.mjs [--binary target/debug/mini] [--out DIR] [--bail]
// Not exercised: a model writing the app (a stand-in on this computer answers with fixed changes).
import { answer, BUILDER, check, must, plan, replies, run, team, until, words } from "./builder-rig.mjs";

const edit = (from, to) => `@@SAY Done.\n<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE\n`;
const FORM = `<form id="add" class="toolbar">`;

await run(async () => {
  const { all: [asha, ben, mina] } = await team(["Asha", "Ben", "Mina"]);
  const builder = (p) => p.frame(BUILDER), button = (p, name) => builder(p).getByRole("button", { name, exact: true });
  const chat = async (p) => (await words(builder(p).getByRole("log"))).replace(/\s+/g, " "), header = (p) => words(builder(p).locator("header").first());
  const box = (p) => builder(p).getByLabel("Ask for a change");
  const says = async (p, text) => { let seen = ""; await until(`${p.name}'s Builder to say "${text}"`, async () => { seen = (await words(builder(p).locator("body"))).replace(/\s+/g, " "); return seen.includes(text); }).catch((e) => { throw new Error(`${e.message}; it says "${seen.slice(0, 1500)}"`); }); };
  const ask = async (p, text, answers = []) => { replies(answers); await box(p).fill(text); await box(p).press("Enter"); };
  const version = (p, n) => until(`${p.name}'s version ${n}`, async () => (await header(p)).includes(`Version ${n}`));
  /** What the app on screen in Builder says. */
  const page = async (p) => { for (const f of p.view.frames()) if (f.parentFrame() && f.parentFrame() !== p.view.mainFrame() && (await f.locator("h1").count().catch(() => 0))) return (await words(f.locator("body"))).replace(/\s+/g, " "); return ""; };
  const toStart = async (p) => { await p.view.getByRole("button", { name: "Builder", exact: true }).first().click(); await until("Builder", () => builder(p)); };
  /** Opens Asha's app from Builder's first screen, and presses `then` there. */
  const fromTeam = async (p, then) => { await toStart(p); const card = builder(p).getByRole("button", { name: /Orders/ }).first(); await card.waitFor({ timeout: 20000 }); await card.click(); await button(p, then).waitFor(); await until(then, () => button(p, then).isEnabled()); await button(p, then).click(); };

  await check("Asha shows an app and opens it to build together; Ben builds it with her, Mina makes a copy", async () => {
    await asha.build("Track the orders", [plan("Orders"), answer("Orders", "Orders")], 1);
    await button(asha, "More").click(); await builder(asha).getByRole("menuitem", { name: "Show to the team…" }).click();
    await button(asha, "Show it").click();
    await button(asha, "Build it together…").click(); await button(asha, "Build it together").click();
    await says(asha, "You have the newest version.");
    await fromTeam(ben, "Build it with Asha"); await says(ben, "You have the newest version.");
    await fromTeam(mina, "Make my own copy"); await until("Mina's copy", async () => (await header(mina)).includes("Version 1"));
  });

  await check("Ben's change goes on while nothing is new, with one line on whose app it changes", async () => {
    await ask(ben, "Put a line under the title", [edit(FORM, `<p>What we still have to send.</p>\n${FORM}`)]);
    await version(ben, 2); await until("the change in his app", async () => (await page(ben)).includes("still have to send"));
    await says(ben, "Add mine to the app"); await button(ben, "Add mine to the app").click();
    await until("it to be in", async () => !(await button(ben, "Add mine to the app").isVisible()));
  });

  await check("Asha asks before she has Ben's change: Builder says so, brings it in, and makes hers by itself", async () => {
    await ask(asha, "Call it Our orders", [edit("<h1>Orders</h1>", "<h1>Our orders</h1>")]);
    await says(asha, "Ben added “Put a line under the title”. Your app doesn't have it yet.");
    must(!(await button(asha, "Bring it in").isVisible()), "two places offer the same");
    await asha.picture("1-waits");
    await asha.view.setViewportSize({ width: 720, height: 820 }); await asha.picture("1-waits-narrow");
    must(await button(asha, "Bring it in first").isVisible(), "the narrow window hides the question");
    await asha.view.setViewportSize({ width: 1280, height: 820 });
    await button(asha, "Bring it in first").focus(); await asha.view.keyboard.press("Enter");
    await version(asha, 3);
    await until("both in her app", async () => { const t = await page(asha); return t.includes("Our orders") && t.includes("still have to send"); });
    await asha.picture("2-both");
  });

  await check("Not now gives the words back, and nothing changes", async () => {
    await says(asha, "Add mine to the app"); await button(asha, "Add mine to the app").click();
    await says(ben, "Asha added");
    await ask(ben, "Say thanks at the end");
    await says(ben, "Asha added “Call it Our orders”. Your app doesn't have it yet.");
    await button(ben, "Not now").click();
    await until("the words", async () => (await box(ben).inputValue()) === "Say thanks at the end");
    must((await header(ben)).includes("Version 2"), "it changed the app");
    await box(ben).fill("");
  });

  await check("Ben asks for what Asha made and did not add: Builder shows him hers", async () => {
    await button(ben, "Bring it in").click(); await version(ben, 3);
    await ask(asha, "Add a due date", [edit(FORM, `<p>Due on Friday</p>\n${FORM}`)]); await version(asha, 4);
    await says(ben, "Asha made “Add a due date”");
    await ask(ben, "Show the due date");
    await says(ben, "which sounds like this. It isn't in the app yet."); await ben.picture("3-same");
    await builder(ben).getByRole("log").getByRole("button", { name: "See it", exact: true }).click();
    await says(ben, "Not in the app yet"); await ben.picture("4-hers");
    await button(ben, "Back to your app").click();
    must((await box(ben).inputValue()) === "Show the due date", "the words are gone");
  });

  await check("Mina's copy: after her first change Builder says that Asha can have it too", async () => {
    await ask(mina, "Say who it is for", [edit(FORM, `<p>For the shop</p>\n${FORM}`)]);
    await version(mina, 2); await says(mina, "Only your copy has this. Asha can have it too."); await mina.picture("5-offer");
    await button(mina, "Suggest it to Asha…").click(); await says(mina, "Suggest it"); await mina.picture("6-suggest");
    await mina.view.keyboard.press("Escape");
  });
});
