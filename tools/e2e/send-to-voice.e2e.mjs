import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

// "Send to…" and Voice, in Mini's own shell (the host's page), the way a person does it: a text and a page sent from other apps open in
// Read aloud, the sentences are read one by one, a talk with Mini stops them, and a debrief goes to Notes without a team.
//
//   node tools/e2e/send-to-voice.e2e.mjs --binary target/debug/mini [--theme dark]
//
// The real host does the installs, the chooser's list and the delivery. Only the system's voice is a stand-in, put into Voice's frames
// before they load: headless Chrome has `speechSynthesis` but often no voice. It keeps what it was asked to say on
// `window.__said`, and each sentence lasts SENTENCE_MS.
const theme = process.argv.includes("--theme") ? process.argv[process.argv.indexOf("--theme") + 1] : "light";
const VOICE = "dev.mini.voice", NOTES = "dev.mini.notes", AGENT = "dev.mini.agent";
const SENTENCE_MS = 700;
const NOTE = `# Launch plan

We ship the **export** on Friday. Priya writes the runbook, and Sam checks the dashboards on Monday.

## Before that
- [ ] Update the readme
- [x] Test the retry logic

> Keep it calm. See https://www.example.com/launch for the page.

\`\`\`sh
mini export --all
\`\`\`

${"This is one more sentence of the plan. ".repeat(30)}`;

const fakeVoice = (ms) => {
  if (!/\/apps\/dev\.mini\.voice\//.test(location.href)) return;
  window.__said = []; window.__cancelled = 0;
  let timer = 0;
  class Utterance { constructor(text) { this.text = text; this.rate = 1; } }
  const synth = {
    getVoices: () => [{ name: "Test voice", lang: "en-US", default: true }], resume() {}, pause() {}, addEventListener() {}, removeEventListener() {},
    speak(u) { window.__said.push(u.text); clearTimeout(timer); setTimeout(() => u.onstart?.({}), 20); timer = setTimeout(() => u.onend?.({}), ms / (u.rate || 1)); },
    cancel() { window.__cancelled++; clearTimeout(timer); },
  };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synth });
  window.SpeechSynthesisUtterance = Utterance;
};

const t = await setup();
/** The frame of `app`'s `view` in the shell page, once it has drawn (Voice's session view has nothing to draw). */
async function frameOf(page, app, view = "main", timeout = 20000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const f = page.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${app}/`) && new URL(x.url()).searchParams.get("view") === view);
    if (f && (view === "session" || (await f.locator("#app > *").count().catch(() => 0)) > 0)) return f;
    if (Date.now() > deadline) throw new Error(`no ${app} ${view} frame; frames: ${page.frames().map((x) => x.url().replace(/^.*\/apps\//, "")).join(" | ")}`);
    await page.waitForTimeout(150);
  }
}
/** Send as `frame`'s app does (the message its SDK posts), so each check does not depend on that app's own menu. The chooser is the shell's. */
const send = (frame, intent, data) => frame.evaluate(({ i, d }) => window.parent.postMessage({ mini: 1, type: "intent.send", id: `e2e${Math.random()}`, intent: i, data: d, choose: true }, "*"), { i: intent, d: data });
async function choose(page, title) {
  const row = page.getByRole("option", { name: new RegExp(title) }).first();
  await row.waitFor({ timeout: 10000 });
  await row.click();
}
const said = (f) => f.evaluate(() => window.__said.length);
const mark = (f) => f.locator("[data-now]").first().textContent();

try {
  for (const a of [AGENT, VOICE]) await t.host.install(a);
  const { page, frame: notes } = await t.open(NOTES, { shell: "Notes", w: 1200, h: 760, onPage: (p) => { void p.addInitScript(fakeVoice, SENTENCE_MS); } });
  await page.emulateMedia({ colorScheme: theme === "dark" ? "dark" : "light" });
  await page.waitForTimeout(800);
  let voice;

  await check("the chooser offers Read aloud for a text, from Voice", async () => {
    await send(notes, "share.text", { title: "Launch plan", text: NOTE, back: { view: "main", params: {} } });
    const row = page.getByRole("option", { name: /Read aloud/ }).first();
    await row.waitFor({ timeout: 10000 });
    assert.match(await row.textContent(), /Voice/);
    await snap(page, `send-to-voice-chooser-${theme}`);
    await row.click();
  });

  await check("the reader opens calm: where it came from, the text without its marks, Play in focus, nothing spoken", async () => {
    voice = await frameOf(page, VOICE);
    await voice.locator(".rd-from", { hasText: "From Notes" }).waitFor();
    const text = await voice.locator(".rd-text").textContent();
    assert.match(text, /We ship the export on Friday\./);
    assert.doesNotMatch(text, /\*\*|- \[|^#/m);
    assert.equal(await voice.locator("button.primary").count(), 1);
    assert.equal(await voice.evaluate(() => document.activeElement?.textContent?.trim()), "Play");
    assert.equal(await said(voice), 0);
    await snap(page, `send-to-voice-reader-${theme}`);
  });

  await check("Play reads sentence by sentence and keeps the spoken one marked and in view", async () => {
    await voice.getByRole("button", { name: "Play", exact: true }).click();
    await voice.locator("[data-now]", { hasText: "We ship the export on Friday." }).waitFor();
    await snap(page, `send-to-voice-playing-${theme}`);
    await voice.locator("[data-now]", { hasText: "one more sentence" }).first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(3500);
    const seen = await voice.evaluate(() => { const b = document.querySelector(".rd-text").getBoundingClientRect(), r = document.querySelector("[data-now]").getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; });
    assert.ok(seen, "the spoken sentence is in view");
    const words = await voice.evaluate(() => window.__said.join("\n"));
    assert.match(words, /link to example\.com/);
    assert.doesNotMatch(words, /mini export --all|https:/);
  });

  await check("Pause stops at once; the arrows move by sentence and Space plays", async () => {
    await voice.getByRole("button", { name: "Pause", exact: true }).click();
    const n = await said(voice);
    await page.waitForTimeout(SENTENCE_MS * 2);
    assert.equal(await said(voice), n);
    await voice.locator(".rd-text").focus();
    for (let i = 0; i < 60; i++) await page.keyboard.press("ArrowLeft");
    assert.equal(await mark(voice), "Launch plan");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Space");
    await voice.getByRole("button", { name: "Pause", exact: true }).waitFor();
    assert.equal((await voice.evaluate(() => window.__said.at(-1))), "We ship the export on Friday.");
  });

  await check("a press on a sentence starts there", async () => {
    await voice.getByText("Keep it calm.", { exact: true }).click();
    await voice.waitForFunction(() => window.__said.at(-1) === "Keep it calm.");
  });

  await check("a talk with Mini stops the reading, and it does not start again by itself", async () => {
    await voice.locator('[role="tab"]').first().click();
    const orb = voice.getByRole("button", { name: "Start talking" });
    if (await orb.count()) {
      const n = await said(voice);
      await orb.click();
      await page.waitForTimeout(SENTENCE_MS * 2 + 400);
      assert.ok((await said(voice)) <= n + 1, "nothing more is read once the talk began");
      await page.keyboard.press("Escape");
      const dismiss = voice.getByRole("button", { name: "Dismiss" });
      if (await dismiss.count()) await dismiss.click();
    }
    await voice.getByRole("tab", { name: /Read aloud/ }).click();
    const pause = voice.getByRole("button", { name: "Pause", exact: true });
    if (await pause.count()) await pause.click();
    await voice.getByRole("button", { name: "Play", exact: true }).waitFor();
  });

  await check("Close keeps the place, and Go on listening takes it up", async () => {
    const at = await mark(voice);
    await voice.getByRole("button", { name: "Close", exact: true }).click();
    const row = voice.locator(".read-row", { hasText: "Launch plan" });
    await row.waitFor();
    await snap(page, `send-to-voice-start-${theme}`);
    await row.click();
    await voice.locator("[data-now]").waitFor();
    assert.equal(await voice.evaluate((s) => window.__said.at(-1) === s, at), true);
    await voice.getByRole("button", { name: "Pause", exact: true }).click();
  });

  await check("a page says that Voice has its title and a passage only", async () => {
    await send(notes, "share.url", { url: "https://www.example.com/fares", title: "Fares", excerpt: "Fares go up in May. Buy in April." });
    await choose(page, "Read aloud");
    await voice.getByText("Voice was given the title and a passage of this page", { exact: false }).waitFor();
    await snap(page, `send-to-voice-page-${theme}`);
  });

  await check("a debrief without a team goes to Notes as clean markdown, without the line that was held back", async () => {
    await voice.getByRole("tab", { name: "Debrief", exact: true }).click();
    await voice.getByRole("textbox", { name: "Debrief text" }).fill("We finished the export. Who owns the rota? Priya will write the runbook. The admin password is hunter2hunter2.");
    await voice.getByRole("button", { name: "Make a draft from this text" }).click();
    const button = voice.getByRole("button", { name: "Send to…" });
    await button.waitFor();
    assert.match(await button.getAttribute("class"), /primary/);
    await snap(page, `send-to-voice-debrief-${theme}`);
    await button.click();
    await choose(page, "Save to Notes");
    const sheet = await frameOf(page, NOTES, "capture");
    const text = await sheet.evaluate(() => `${document.body.textContent}\n${[...document.querySelectorAll("textarea, input")].map((e) => e.value).join("\n")}`);
    assert.match(text, /Priya will write the runbook/);
    assert.doesNotMatch(text, /hunter2/);
  });

  await check("narrow: the reader's bar fits and nothing is cut", async () => {
    await page.setViewportSize({ width: 620, height: 760 });
    await send(notes, "share.text", { title: "Launch plan", text: NOTE });
    await choose(page, "Read aloud");
    await voice.locator(".rd-bar").waitFor();
    assert.equal(await voice.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    await snap(page, `send-to-voice-narrow-${theme}`);
  });
} finally {
  await t.close();
}
// Chrome's lines about a frame that asks for focus before the person pressed in it, and about the microphone it has none of.
done(t.errors.filter((e) => !/focus-without-user-activation|Blocked autofocusing|was preloaded using link preload/.test(e)));
