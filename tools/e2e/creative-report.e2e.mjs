// "Make a report…" in Creative against the built app: the way in, what is chosen and kept, the three files it saves through the frame's own
// downloads, and that only the report is on the paper. The saved web page is opened by itself, light and dark, wide and narrow, and printed
// to a PDF. Headless Chrome has no print window, so the script answers for it, as in labs-print.e2e.mjs.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, shots, snap } from "./lib.mjs";

const APP = "dev.mini.creative", KIND = "brainstorm";
const T = Date.parse("2026-12-16T14:00:00Z"), MIN = 60_000;
const [ana, ben, chi, dev, eli] = [["u1", "Ana Lindqvist"], ["u2", "Ben Okafor"], ["u3", "Chiyo Tanaka"], ["u4", "Dev Raman"], ["u5", "Eli Moreau"]].map(([id, name]) => ({ id, name }));
const EVIL = "<img src=x onerror=alert(1)><script>alert(2)</script>";

const t = await setup();
const post = async (path, body, token) => (await fetch(`${t.host.url}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json();

/** A few small pictures, drawn here so that nothing is fetched. */
const drawer = await t.browser.newPage();
const pictures = await drawer.evaluate(() => [[["#f7c59f", "#e4572e"], ["#2e86ab", "#a7d3e0"]], [["#cde7be", "#3b7a57"], ["#f4d35e", "#ee964b"]]].map(([sky, hill]) => {
  const c = document.createElement("canvas"); c.width = 640; c.height = 400;
  const g = c.getContext("2d"), a = g.createLinearGradient(0, 0, 0, 400), b = g.createLinearGradient(0, 200, 640, 400);
  a.addColorStop(0, sky[0]); a.addColorStop(1, sky[1]); b.addColorStop(0, hill[0]); b.addColorStop(1, hill[1]);
  g.fillStyle = a; g.fillRect(0, 0, 640, 400); g.fillStyle = "#fff8"; g.beginPath(); g.arc(470, 110, 46, 0, 7); g.fill();
  g.fillStyle = b; g.beginPath(); g.moveTo(0, 300); g.bezierCurveTo(160, 180, 320, 380, 640, 230); g.lineTo(640, 400); g.lineTo(0, 400); g.fill();
  return c.toDataURL("image/webp", 0.8);
}));
await drawer.close();

const entries = [];
const put = (id, value) => entries.push({ id, value });
const card = (id, lane, by, text, more = {}) => put(id, { t: "card", text, lane, by, at: T + entries.length * MIN, ...more });
const vote = (c, ...by) => { for (const p of by) put(`v:${c}:${p.id}`, { t: "vote", card: c, by: p, at: T + 40 * MIN }); };
card("d1", "decided", ana, "Open the studio to neighbours on the first weekend of March", { media: { k: "picture", src: pictures[0], w: 640, h: 400 } });
card("d2", "decided", ben, "Run it with the bakery next door, bread and coffee included");
card("a1", "shortlist", chi, "Ask the bakery about bread for Saturday, before the doors open at ten", { label: "action" });
card("a2", "shortlist", dev, "Borrow twelve chairs from the library", { label: "action" });
card("s1", "shortlist", eli, "Lantern walk through the lanes when it gets dark");
card("s2", "shortlist", ana, "Short talks at noon, five minutes each");
card("q1", "ideas", ben, "Do we need a permit for lights in the lane?", { label: "question" });
card("q2", "ideas", chi, "How many people fit in the back room?", { label: "question" });
card("i1", "ideas", dev, "A wall where everyone pins one drawing");
card("i2", "ideas", eli, "Print the map of the studio on the back of the invitation. It saves a sheet for each guest, and people keep the invitation on the fridge anyway, so they have the way here when they need it.");
card("i3", "ideas", ana, "Look at how Harbour House did theirs: https://example.com/open-studio/harbour-house");
card("i4", "ideas", ben, "Soft lamps instead of the ceiling lights", { media: { k: "picture", src: pictures[1], w: 640, h: 400 } });
card("i5", "ideas", chi, "A risk: the lane floods when it rains for two days", { label: "risk" });
card("i6", "ideas", dev, "=HYPERLINK(\"https://example.com\",\"press\")");
card("i7", "ideas", eli, EVIL);
card("i8", "ideas", ana, "Música en vivo en el patio, 夜の音楽");
vote("d1", ana, ben, chi, dev, eli); vote("d2", ana, chi, dev); vote("s1", ben, eli); vote("i4", dev); vote("i1", ana);
put("a:q2:u1", { t: "answer", card: "q2", text: "Forty, with the tables out", by: ana, at: T + 50 * MIN });

put("ai:a1", { t: "todo", card: "a1", owner: chi, due: "2026-12-19", by: ana, at: T + 51 * MIN });
put("ai:a2", { t: "todo", card: "a2", owner: null, due: null, by: ana, at: T + 52 * MIN });

const SESSION = "studio-weekend";
/** Puts the session in this device's own storage, as a personal room keeps it. */
async function seed(more = []) {
  const { token } = await post(`/api/v1/apps/${APP}/token`, {}, t.host.shellToken);
  const rows = (room, list) => Promise.all(list.map((e, i) => post("/api/v1/cap/storage.kv/set", { key: `collab/v1/p/${room}/e/${e.id}`, value: { value: e.value, seq: i + 1, by: "me", at: e.value.at ?? T } }, token)));
  await rows("sessions", [{ id: SESSION, value: { title: "Spring open studio", kind: KIND, by: ana, at: T, starts: T, ends: T + 60 * MIN } }]);
  await rows(`s.${SESSION}`, [...entries, ...more]);
}
/** Answers for the print window: says it read the page, and keeps what was on it. */
const answer = (frame) => frame.evaluate(() => {
  window.prints = [];
  window.print = () => {
    window.dispatchEvent(new Event("beforeprint"));
    const p = document.querySelector(".report-print");
    window.prints.push({ title: document.title, css: [...document.head.querySelectorAll("style")].at(-1).textContent, html: p.shadowRoot.innerHTML });
    window.dispatchEvent(new Event("afterprint"));
  };
});
async function openReport(frame) {
  await frame.locator(".recap-toggle").waitFor();
  if (await frame.locator(".recap-toggle[aria-expanded=false]").count()) await frame.locator(".recap-toggle").click();
  await frame.getByRole("button", { name: "Send or save" }).click();
  await frame.getByRole("menuitem", { name: "Make a report…" }).click();
  await frame.getByRole("dialog", { name: "Make a report" }).waitFor();
}
const inPaper = (frame, fn) => frame.locator(".report-paper").evaluate((el, f) => new Function("root", `return (${f})(root)`)(el.shadowRoot), fn.toString());
/** Presses a save button and gives the file that came down. */
async function saved(page, frame, name) {
  const [d] = await Promise.all([page.waitForEvent("download"), frame.getByRole("button", { name, exact: true }).click()]);
  const path = join(shots, d.suggestedFilename());
  await d.saveAs(path);
  return { name: d.suggestedFilename(), path, text: readFileSync(path, "utf8") };
}

const open = (o = {}) => t.open(APP, { w: 1280, h: 860, params: { session: SESSION, title: "Spring open studio", kind: KIND, starts: T, ends: T + 60 * MIN }, settings: { labsActionItems: true }, ...o });
try {
  await t.host.install?.(APP);
  await seed();
  const { page, frame } = await open();
  await answer(frame);

  await check("the recap leads to a report of the real session", async () => {
    await openReport(frame);
    const said = await inPaper(frame, (r) => r.textContent);
    for (const words of ["Spring open studio", "Decided", "Open the studio to neighbours", "Actions", "Borrow twelve chairs", "Open questions", "Do we need a permit", "Chiyo Tanaka · by", "Most votes", "5 votes", "Ana Lindqvist"]) assert.ok(said.includes(words), words);
    assert.equal(await inPaper(frame, (r) => r.querySelectorAll("script, [onerror], .card img[src=x]").length), 0);
    assert.ok(said.includes("<script>alert(2)</script>"), "typed words are shown as words");
    assert.equal(await inPaper(frame, (r) => r.querySelectorAll(".card img").length >= 2), true);
    await snap(page, "report-bright-light");
  });

  await check("each look, and a colour", async () => {
    for (const look of ["Classic", "Bold", "Compact"]) {
      await frame.getByRole("radio", { name: look }).click();
      await snap(page, `report-${look.toLowerCase()}-light`);
    }
    await frame.getByRole("radio", { name: "Bright" }).click();
    await frame.getByRole("radio", { name: "Plum" }).click();
    assert.equal(await inPaper(frame, (r) => r.querySelector(".report").dataset.colour), "plum");
  });

  await check("parts and pictures can be left out, and names put in", async () => {
    await frame.getByRole("checkbox", { name: "Most votes" }).click();
    assert.equal(await inPaper(frame, (r) => r.querySelectorAll(".sec.top").length), 0);
    await frame.getByRole("checkbox", { name: "Most votes" }).click();
    await frame.getByRole("checkbox", { name: "Pictures" }).click();
    assert.equal(await inPaper(frame, (r) => r.querySelectorAll("img").length), 0);
    await frame.getByRole("checkbox", { name: "Pictures" }).click();
    await frame.getByRole("checkbox", { name: "Who wrote it" }).click();
    assert.ok((await inPaper(frame, (r) => r.querySelector(".sec.decisions").textContent)).includes("Ana Lindqvist"));
    await frame.getByRole("checkbox", { name: "Who wrote it" }).click();
  });

  await check("the opening is theirs, and is kept", async () => {
    const box = frame.getByRole("textbox", { name: "Opening" });
    assert.match(await box.inputValue(), /^Five people put 16 cards on the board/);
    await box.fill("Five of us met to plan the spring weekend. <b>Thank you</b> all.\n\nWhat we settled is first.");
    assert.equal(await inPaper(frame, (r) => r.querySelectorAll(".opening p").length), 2);
    assert.equal(await inPaper(frame, (r) => r.querySelectorAll(".opening b").length), 0);
    await frame.getByRole("button", { name: "Close" }).click();
    await openReport(frame);
    assert.match(await frame.getByRole("textbox", { name: "Opening" }).inputValue(), /^Five of us met/);
    assert.equal(await inPaper(frame, (r) => r.querySelector(".report").dataset.colour), "plum");
    await frame.getByRole("button", { name: "Use the suggested opening" }).click();
    assert.match(await frame.getByRole("textbox", { name: "Opening" }).inputValue(), /^Five people/);
    await frame.getByRole("radio", { name: "Blue" }).click();
  });

  await check("a table a spreadsheet can open, with no formula in it", async () => {
    const f = await saved(page, frame, "Save table");
    assert.equal(f.name, "Spring open studio.csv");
    assert.ok(f.text.startsWith('\uFEFF"Lane","Card","Label","Votes","Written on"'));
    assert.ok(f.text.includes(`"'=HYPERLINK(""https://example.com"",""press"")"`));
    assert.ok(!f.text.includes("Ana Lindqvist\""), "nobody is named as a writer unless asked for");
  });

  let web;
  await check("a web page of its own, light and dark, wide and narrow", async () => {
    web = await saved(page, frame, "Save web page");
    assert.equal(web.name, "Spring open studio.html");
    assert.ok(!/<script/i.test(web.text));
    for (const colorScheme of ["light", "dark"]) for (const [size, width] of [["wide", 1200], ["narrow", 380]]) {
      const p = await t.browser.newPage({ viewport: { width, height: 900 }, colorScheme });
      const asked = [], said = [];
      p.on("request", (r) => { if (!r.url().startsWith("file:") && !r.url().startsWith("data:")) asked.push(r.url()); });
      p.on("console", (m) => said.push(m.text())); p.on("dialog", (d) => { said.push(`dialog ${d.message()}`); void d.dismiss(); });
      await p.goto(`file://${web.path}`);
      assert.deepEqual([asked, said], [[], []]);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${size}: no sideways scroll`);
      await p.screenshot({ path: join(shots, `report-page-${size}-${colorScheme}.png`), fullPage: true });
      if (size === "wide" && colorScheme === "light") writeFileSync(join(shots, "report-page.pdf"), await p.pdf({ format: "A4", printBackground: true, preferCSSPageSize: false }));
      await p.close();
    }
  });

  await check("printing puts the report alone on the paper, in every look", async () => {
    for (const look of ["Bright", "Classic", "Bold", "Compact"]) {
      await frame.getByRole("radio", { name: look }).click();
      await frame.getByRole("button", { name: "Print or save as PDF" }).click();
      await frame.waitForFunction(() => window.prints.length > 0 && !document.querySelector(".report-print"));
      const [got] = await frame.evaluate(() => window.prints.splice(0));
      assert.equal(got.title, "Spring open studio");
      const p = await t.browser.newPage();
      await p.setContent(`<style>${got.css}</style><p>the app</p><div class="report-print"></div>`);
      await p.evaluate((h) => { document.querySelector(".report-print").attachShadow({ mode: "open" }).innerHTML = h; }, got.html);
      writeFileSync(join(shots, `report-${look.toLowerCase()}.pdf`), await p.pdf({ format: "A4", printBackground: true }));
      await p.close();
    }
    await frame.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true })));
    await frame.waitForFunction(() => window.prints.length === 1);
    await frame.getByRole("radio", { name: "Bright" }).click();
  });

  await check("a window that cannot print gives the web page instead", async () => {
    await frame.evaluate(() => { window.print = () => {}; });
    const [d] = await Promise.all([page.waitForEvent("download"), frame.getByRole("button", { name: "Print or save as PDF" }).click()]);
    assert.equal(d.suggestedFilename(), "Spring open studio.html");
    await frame.getByText("The print window can't open here").waitFor();
  });
  await page.close();

  await check("dark, and a narrow pane with its two sides", async () => {
    const dark = await open({ theme: "dark" });
    await openReport(dark.frame);
    await snap(dark.page, "report-dark");
    await dark.page.close();
    for (const theme of ["light", "dark"]) {
      const slim = await open({ w: 420, h: 760, theme });
      await openReport(slim.frame);
      await snap(slim.page, `report-narrow-${theme}`);
      await slim.frame.getByRole("radio", { name: "Choices" }).click();
      await slim.frame.getByRole("textbox", { name: "Opening" }).waitFor();
      await snap(slim.page, `report-narrow-choices-${theme}`);
      assert.ok(await slim.frame.evaluate(() => { const d = document.querySelector(".report-dialog"); return d.scrollWidth <= d.clientWidth + 1; }));
      await slim.page.close();
    }
  });

  await check("once the session has ended, What next leads there, and the report says how long it ran", async () => {
    const { page: p, frame: f } = await open({ settings: { labsActionItems: true, labsWrapUp: true } });
    await f.getByRole("button", { name: "Start session" }).click();
    await f.getByRole("button", { name: "End", exact: true }).click();
    await f.getByRole("button", { name: "End session" }).click();
    await f.getByRole("dialog", { name: "The session has ended" }).getByRole("button", { name: "Make a report…" }).click();
    await f.getByRole("dialog", { name: "Make a report" }).waitFor();
    assert.ok((await inPaper(f, (r) => r.querySelector(".numbers").textContent)).includes("long"));
    await f.getByRole("button", { name: "Close" }).click();
    await f.getByRole("button", { name: "What next" }).first().click();
    await snap(p, "report-what-next");
    await f.getByRole("menuitem", { name: "Make a report…" }).click();
    await f.getByRole("dialog", { name: "Make a report" }).waitFor();
    await p.close();
  });

  await check("hidden votes and cards without a name stay private in all of it", async () => {
    await seed([
      { id: "rules", value: { t: "rules", votes: 0, hidden: true, by: ana, at: T } }, { id: "names", value: { t: "names", off: true, by: ana, at: T } },
      { id: "x1", value: { t: "card", text: "We never finish on time", lane: "ideas", anon: true, at: T + 55 * MIN } },
    ]);
    const { page: p, frame: f } = await open();
    await openReport(f);
    await f.getByText("Votes are hidden, so the report says nothing of them.").waitFor();
    await f.getByRole("checkbox", { name: "Who wrote it" }).click();
    const said = await inPaper(f, (r) => r.textContent);
    assert.ok(!/\d+ votes?\b/.test(said) && !said.includes("Most votes"), "no votes");
    assert.ok(said.includes("Anonymous") && said.includes("1 card was written without a name."));
    assert.ok(!/\d+ cards? · /.test(said) && !/[a-z]\d+ cards/.test(await inPaper(f, (r) => r.querySelector(".faces").textContent)), "nobody is told apart by how much they wrote");
    const table = await saved(p, f, "Save table");
    assert.ok(!table.text.includes('"Votes"') && table.text.includes('"Anonymous"'));
    await snap(p, "report-private");
    await p.close();
  });
} finally { await t.close(); }
// The dev host has no list of actions, which Creative asks for and goes on without.
done(t.errors.filter((e) => !e.endsWith("the server responded with a status of 404 (Not Found)")));
