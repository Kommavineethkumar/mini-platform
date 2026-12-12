// Opt-in packaged Notes rehearsal: see notes_first_brief_packaged_in_browser in mini-host.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { SYSTEM_CHROME } from "../chrome-path.mjs";
const urls = process.argv.slice(2);
assert.equal(urls.length, 2);
assert(urls.every(url => /^http:\/\/127\.0\.0\.1:\d+$/.test(url)));
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? SYSTEM_CHROME[process.platform], chromiumSandbox: true, args: ["--no-proxy-server"] });
try {
  let arrivals = 0, releasedReply = 0, storedHeading, release;
  const statuses = [];
  const both = new Promise(resolve => { release = resolve; });
  const clients = await Promise.all(urls.map(async (url, i) => {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    await ctx.route("**/*", route => urls.includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    await ctx.route(/\/notes-brief-initialize-v1(?:\?|$)/, async route => {
      if (route.request().method() !== "POST") return route.continue();
      if (++arrivals === 2) release();
      await both;
      const response = await route.fetch({ maxRetries: 0 });
      statuses.push(response.status());
      if (response.ok()) {
        assert.equal(++releasedReply, 1);
        storedHeading = route.request().postDataJSON().sections[0].heading;
        await route.abort("connectionreset");
      } else {
        await route.fulfill({ response });
      }
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(url);
    const notes = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Notes", exact: true });
    await notes.click();
    const deadline = Date.now() + 8000;
    let frame;
    while (!frame && Date.now() < deadline) {
      frame = page.frames().find(f => f !== page.mainFrame() && f.url().includes("/apps/dev.mini.notes/"));
      if (!frame) await new Promise(r => setTimeout(r, 100));
    }
    assert(frame, "Notes package frame should open");
    console.log("Notes frame opened", i + 1);
    const button = name => frame.getByRole("button", { name, exact: true });
    await frame.locator(".collab-pill").click();
    await button("Switch to my personal copy").click();
    await frame.getByText(/My copy/).first().waitFor();
    const title = i === 0 ? "Alpha first brief" : "Beta first brief";
    await button("New note").click();
    await frame.getByRole("textbox", { name: "Note text" }).fill(`# ${title}\nPersonal original ${i + 1}.`);
    await frame.locator(".item .title").filter({ hasText: title }).waitFor();
    await button("Share as project brief…").click();
    const review = frame.getByRole("dialog", { name: "Share as brief" });
    await review.waitFor();
    console.log("Both scope and review ready on client", i + 1);
    return { frame, review, title, button, i };
  }));
  await Promise.all(clients.map(c => c.review.getByRole("button", { name: "Share with Launch" }).click()));
  const state = async c => {
    const won = c.frame.getByText("Shared as the project brief: 1 section.", { exact: true });
    const lost = c.review.getByText(/first brief could not be created|project already has a brief/i);
    await won.or(lost).first().waitFor({ state: "attached" });
    return (await won.count()) ? "won" : "lost";
  };
  const outcomes = await Promise.all(clients.map(state));
  assert.deepEqual([...outcomes].sort(), ["lost", "won"]);
  assert.deepEqual(statuses.sort(), [200, 409]);
  assert.equal(arrivals, 2, "A lost reply must not repeat a POST.");
  const winner = clients[outcomes.indexOf("won")];
  const loser = clients[outcomes.indexOf("lost")];
  assert.equal(storedHeading, winner.title);
  await loser.review.getByRole("button", { name: "Keep it personal" }).click();
  for (const c of clients) {
    await c.frame.locator(".brief-read").getByRole("heading", { name: winner.title, exact: true }).waitFor();
    assert.equal(await c.frame.locator(".brief-read").getByRole("heading", { name: loser.title, exact: true }).count(), 0);
    await c.button("Back to notes").click();
    assert.equal(await c.frame.getByRole("textbox", { name: "Note text" }).inputValue(), `# ${c.title}\nPersonal original ${c.i + 1}.`);
  }
  console.log("Packaged Notes, two Hosts, real Portal: one accepted POST; winner response dropped; exact readback confirmed; no resend; both originals still private.");
} finally {
  await browser.close();
}
