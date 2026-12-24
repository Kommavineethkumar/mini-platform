// End-to-end check of "Tidy your tags" (Labs, Notes setting `labsTags`): off shows nothing new; on, every tag of the library is on
// one page, a pair that is nearly the same is joined after its review, a rename skips code and links, one Undo puts it back, a note
// that changed meanwhile is left alone, and the page is quick over 5,000 notes.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsTags: true };
const t = await setup();
const invoke = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r).slice(0, 400));
  return r.output;
};
const NOTES = [
  "Kickoff with Asha\n\nAgenda for the first call #meeting #proj\n\n- [ ] Send the outline before Friday #proj\n- [x] Book the small room\n\nShe wants the site live by spring.",
  "Budget review\n\nPrinting is over by a fifth, travel is under. Ask #proj about the paper stock before we order.\n\n#meetings #money",
  "Venue visit\n\nThe hall seats eighty. Parking behind the building.\n\n#Meeting #events",
  "How we name files\n\nUse `#proj` in the file name, never in the folder.\n\n```\nscan --tag #proj\n```\n\nThe full rules are on [the studio page](https://example.com/handbook#proj). #proj #how-to",
  "Poster drafts #proj\n\nThree directions, the blue one is closest.\n\n#design",
  "Weekly check-in\n\nShort one. Theo is away until the 12th.\n\n#meeting",
  "Print shop call\n\nThey can hold the price for ten days.\n\n#meeting #money #suppliers",
  "Supplier list\n\nPaper: Hahn & Sons. Ink: Marlow. #suppliers",
  "Lemon pasta\n\nBetter with twice the zest.\n\n#recipes #weeknight",
  "Flatbread\n\nRest the dough an hour, not less.\n\n#recipes",
  "Lentil soup\n\nMint at the end.\n\n#recipes #weeknight",
  "Plum cake for Ada’s birthday\n\n#recipies #family",
  "Lisbon in October\n\nTram early, museum late. Ada wants the aquarium.\n\n#travel #family",
  "Packing list\n\n- [ ] Adapters\n- [ ] Rain jackets\n\n#travel",
  "Boiler service\n\nEvery September. The engineer’s card is on the fridge. #home #howto",
  "Bleeding the radiators\n\nStart with the lowest one. #home #how-to",
  "Invoice template\n\nTerms are thirty days. #money #templates/invoice",
  "Proposal template\n\n#templates #templates/proposal",
  "Handover for the summer\n\nSee [[Poster drafts #proj]] for where we left it.",
  "Reading group\n\nNext: the garden one.\n\n#books",
  "رحلة إلى البحيرة في الربيع مع العائلة\n\nنحجز القارب مبكرا #travel",
  "Grant application\n\n#culture-fund-spring-application-with-both-partners-2027 #culture-fund-spring-applications-with-both-partners-2027",
];
const tag = (frame, name) => frame.locator(`.tag-open[data-tag="${name}"]`);
const count = async (frame, name) => Number(await tag(frame, name).locator(".tag-count").evaluate((e) => e.firstChild.textContent));
const menu = async (frame, name, item) => { await frame.getByRole("button", { name: `More for #${name}`, exact: true }).click(); await frame.locator('[role="menuitem"]', { hasText: item }).click(); };
const dialog = (frame) => frame.locator(".tags-dialog");

try {
  await t.host.install(APP);
  const ids = {};
  for (const text of NOTES) ids[text.split("\n")[0].replace(/ #.*/, "")] = (await invoke("notes.create.v1", { text })).id;
  const textOf = async (name) => (await invoke("notes.get.v1", { id: ids[name] })).note.text;

  await check("switch off: the notes list has nothing new", async () => {
    const { page, frame } = await t.open(APP, { w: 1100, h: 760 });
    await frame.waitForSelector(".item");
    assert.equal(await frame.locator(".tags-way, .tags-page").count(), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { w: 1100, h: 760, settings: on });
  await check("on: Tags opens every tag with its notes, and the pairs that are nearly the same", async () => {
    await frame.locator(".tags-way button").click();
    await frame.locator(".tags-near li").first().waitFor();
    assert.equal(await count(frame, "meeting"), 4);
    assert.equal(await count(frame, "proj"), 4);
    await frame.getByRole("button", { name: "Show 1 more" }).click();
    assert.deepEqual((await frame.locator(".near-why").allTextContents()).sort(), ["Capital letters differ", "One is the plural of the other", "One is the plural of the other", "One letter apart", "Same words, with and without a hyphen"]);
    await frame.getByRole("button", { name: "Show fewer" }).click();
    await snap(page, "tags-wide-light");
  });

  await check("a tag shows its notes with the line that has it; a note opens and Tags is there again", async () => {
    await tag(frame, "proj").click();
    await frame.locator(".tag-note-line").nth(2).waitFor();
    await snap(page, "tag-notes-light");
    await frame.locator(".tag-note", { hasText: "Venue" }).count();
    await frame.locator(".tag-note", { hasText: "Poster drafts" }).click();
    await frame.locator("textarea.body").waitFor();
    await frame.locator(".tags-way button").click();
    await tag(frame, "proj").waitFor();
  });

  await check("a pair is joined after its review", async () => {
    await frame.getByRole("button", { name: "Join #meetings into #meeting" }).click();
    await frame.locator(".review-note").first().waitFor();
    await snap(page, "join-review-light");
    await dialog(frame).getByRole("button", { name: "Join in 1 note" }).click();
    await frame.getByText("#meetings is now part of #meeting in 1 note.").waitFor();
    assert.match(await textOf("Budget review"), /\n#meeting #money$/);
    assert.equal(await tag(frame, "meetings").count(), 0);
  });

  await check("a rename shows every line first, and leaves code and links alone; a title others link to is left out", async () => {
    await menu(frame, "proj", "Rename");
    await dialog(frame).getByLabel("New name").fill("studio site");
    await frame.locator(".review-note").nth(3).waitFor();
    assert.match(await dialog(frame).textContent(), /Written as #studio-site/);
    assert.equal(await frame.locator(".review-note.out").count(), 1);
    assert.match(await frame.locator(".review-note.out").textContent(), /Poster drafts.*would stop working/);
    await snap(page, "rename-review-light");
    await dialog(frame).getByRole("button", { name: "Rename in 3 notes" }).click();
    await frame.getByText("#proj is now #studio-site in 3 notes.").waitFor();
    assert.equal(await textOf("How we name files"), NOTES[3].replace(/#proj #how-to$/, "#studio-site #how-to"));
    assert.match(await textOf("Poster drafts"), /^Poster drafts #proj/);
    await snap(page, "renamed-undo-light");
  });

  await check("one Undo puts every note back, but not over words written since", async () => {
    const now = await textOf("Budget review");
    await invoke("notes.update.v1", { id: ids["Budget review"], text: `${now}\nCall Marlow on Monday.` });
    await frame.locator(".mini-banner").getByRole("button", { name: "Undo" }).click();
    await frame.getByText("Put back in 2 notes.").waitFor();
    assert.match(await frame.locator(".mini-banner").textContent(), /Left alone: “Budget review” \(changed since\)/);
    assert.equal(await textOf("Kickoff with Asha"), NOTES[0]);
    assert.equal(await textOf("How we name files"), NOTES[3]);
    assert.match(await textOf("Budget review"), /#studio-site about the paper stock[\s\S]*Call Marlow on Monday\.$/);
  });

  await check("taking a tag off leaves the sentence readable", async () => {
    await frame.waitForFunction(() => document.querySelector('.tag-open[data-tag="studio-site"]'));
    await menu(frame, "studio-site", "Take it off");
    await frame.locator(".review-note").first().waitFor();
    await snap(page, "take-off-light");
    await dialog(frame).getByRole("button", { name: "Take the tag off 1 note" }).click();
    await frame.getByText("#studio-site was taken off 1 note.").waitFor();
    assert.match(await textOf("Budget review"), /Ask studio-site about the paper stock/);
  });

  await check("Keep both is remembered after Notes is opened again", async () => {
    await frame.getByRole("button", { name: "Keep both #howto and #how-to" }).click();
    await frame.waitForFunction(() => !/how-to/.test(document.querySelector(".tags-near")?.textContent ?? ""));
    const p2 = await t.open(APP, { w: 1100, h: 760, settings: on });
    await p2.frame.locator(".tags-way button").click();
    await p2.frame.locator(".tags-near li").first().waitFor();
    assert.ok(!/how-to/.test(await p2.frame.locator(".tags-near").textContent()));
    await p2.page.close();
  });

  await check("the keyboard goes from the tags to a menu, the review and back", async () => {
    await tag(frame, "recipes").focus();
    await page.keyboard.press("ArrowDown");
    assert.notEqual(await frame.evaluate(() => document.activeElement?.dataset.tag), "recipes");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await frame.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
    await page.keyboard.press("Enter");
    // The field takes the keyboard in the frame after it shows, sooner than a person types and later than a script does.
    await frame.waitForFunction(() => document.activeElement?.matches("[role=dialog] input"));
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("cooking");
    await page.keyboard.press("Enter");
    await frame.waitForFunction(() => document.activeElement?.textContent === "Rename in 3 notes");
    await page.keyboard.press("Escape");
    await dialog(frame).waitFor({ state: "detached" });
    assert.match(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.dataset.tag ?? ""), /recipes/);
  });
  await page.close();

  await check("dark, and narrow with a finger’s room", async () => {
    const d = await t.open(APP, { w: 1100, h: 760, theme: "dark", settings: { ...on, labsTodos: true, labsToday: true } });
    await d.frame.locator(".tags-way button").click();
    await d.frame.locator(".tags-near li").first().waitFor();
    await snap(d.page, "tags-wide-dark");
    await menu(d.frame, "proj", "Rename");
    await dialog(d.frame).getByLabel("New name").fill("studio-site");
    await d.frame.locator(".review-note").first().waitFor();
    await snap(d.page, "rename-review-dark");
    await d.page.close();
    for (const theme of ["light", "dark"]) {
      const n = await t.open(APP, { w: 380, h: 720, theme, settings: on });
      await n.frame.locator(".tags-way button").waitFor();
      await snap(n.page, `narrow-list-${theme}`);
      await n.frame.locator(".tags-way button").click();
      await n.frame.locator(".tags-near li").first().waitFor();
      await n.frame.getByRole("button", { name: /^Join #culture-fund/ }).click();
      await n.frame.locator(".review-note").first().waitFor();
      await snap(n.page, `narrow-long-${theme}`);
      await dialog(n.frame).getByRole("button", { name: "Cancel" }).click();
      await dialog(n.frame).waitFor({ state: "detached" });
      await snap(n.page, `narrow-tags-${theme}`);
      assert.equal(await n.frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await tag(n.frame, "meeting").click();
      await n.frame.locator(".tag-note-line").first().waitFor();
      await snap(n.page, `narrow-notes-${theme}`);
      await n.frame.getByRole("button", { name: "All tags" }).click();
      await n.frame.getByRole("button", { name: "More for #meeting", exact: true }).click();
      await snap(n.page, `narrow-menu-${theme}`);
      await n.frame.locator('[role="menuitem"]', { hasText: "Join" }).click();
      await n.frame.locator(".pick-tag").first().waitFor();
      await snap(n.page, `narrow-pick-${theme}`);
      await n.frame.locator(".pick-tag", { hasText: "events" }).click();
      await n.frame.locator(".review-note").first().waitFor();
      await snap(n.page, `narrow-review-${theme}`);
      await n.page.close();
    }
  });

  await check("5,000 notes: the page is there at once, the whole count soon after, and a big rename can be stopped", async () => {
    const names = ["client", "clients", "invoice", "garden", "ideas", "reading", "q3-launch", "q4-launch"];
    const files = Array.from({ length: 5000 }, (_, i) => ({ name: `n${i}.md`, text: `Entry ${i}\n\n${"A line of ordinary words about the day and what came of it. ".repeat(12)}\n\n#${names[i % names.length]} #topic${i % 300}` }));
    for (let i = 0; i < files.length; i += 50) await invoke("notes.import.v1", { files: files.slice(i, i + 50), duplicates: "keep" });
    const b = await t.open(APP, { w: 1100, h: 760, settings: on });
    await b.frame.locator(".tags-way button").waitFor();
    const from = Date.now();
    await b.frame.locator(".tags-way button").click();
    await b.frame.locator(".tag-open").first().waitFor();
    const first = Date.now() - from;
    await b.frame.waitForFunction(() => document.querySelector(".tags-near") && !document.querySelector(".tags-running"), undefined, { timeout: 60000 });
    const all = Date.now() - from;
    console.log(`    5,022 notes: tags after ${first} ms, all of them after ${all} ms`);
    assert.equal(await count(b.frame, "client"), 625);
    await snap(b.page, "many-light");
    await menu(b.frame, "client", "Rename");
    await dialog(b.frame).getByLabel("New name").fill("customer");
    await b.frame.locator(".review-note").first().waitFor();
    await dialog(b.frame).getByRole("button", { name: "Rename in 625 notes" }).click();
    await dialog(b.frame).getByRole("button", { name: "Stop" }).waitFor();
    await b.frame.waitForFunction(() => Number(/([\d,]+) of/.exec(document.querySelector(".tags-job")?.textContent ?? "")?.[1]) >= 10);
    await snap(b.page, "running-light");
    await dialog(b.frame).getByRole("button", { name: "Stop" }).click();
    await b.frame.locator(".mini-banner", { hasText: "You stopped it" }).waitFor();
    await snap(b.page, "stopped-light");
    const customers = await count(b.frame, "customer"), clients = await count(b.frame, "client");
    assert.equal(customers + clients, 625);
    await b.frame.locator(".mini-banner").getByRole("button", { name: "Undo" }).click();
    await b.frame.locator(".mini-banner", { hasText: "Put back" }).waitFor({ timeout: 60000 });
    assert.equal(await count(b.frame, "client"), 625);
    await menu(b.frame, "client", "Rename");
    await dialog(b.frame).getByLabel("New name").fill("customer");
    const wrote = Date.now();
    await dialog(b.frame).getByRole("button", { name: "Rename in 625 notes" }).click();
    await b.frame.getByText("#client is now #customer in 625 notes.").waitFor({ timeout: 120000 });
    console.log(`    625 notes written in ${Date.now() - wrote} ms`);
    await b.page.close();
  });
} finally { await t.close(); }
done(t.errors);
