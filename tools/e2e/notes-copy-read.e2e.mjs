// Copying from a note as it is read, in a real browser, and pasting it into another note: the words of links and tags are there, and
// lists, to-dos, boxes, tables, code and formulas are what they were. A browser copies nothing of a button, which links and tags are.
import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";

const APP = "dev.mini.notes", settings = { labsQuickInsert: true, labsNoteParts: true };
const t = await setup();
const make = async (text) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action: "notes.create.v1", input: { text } }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output.id;
};
const NOTE = `# Trip

See [[Costs]] and [the site](https://example.com/a) #plan.

- one
  - two
- [ ] open
  - [x] done

1. first
2. second
  - inner

> quote

| A | B |
| --- | --- |
| 1 | [[Costs]] |

\`\`\`js
const a = 1;
\`\`\`

> [!tip] Idea
> Take the tram.

## Sub

$$
x^2
$$

last **bold** words with $a^2$`;

try {
  await t.host.install?.(APP);
  await make("# Costs\n\nx");
  const from = await make(NOTE);
  for (const [how, choose] of [
    ["chosen with the pointer", (frame) => frame.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector(".preview")); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })],
    ["chosen with Ctrl+A", (_, page) => page.keyboard.press("Control+a")],
  ]) await check(`a note ${how} is pasted as it was written`, async () => {
    const { page, frame } = await t.open(APP, { w: 1100, h: 800, settings, params: { noteId: from, mode: "preview" } });
    await frame.locator(".preview .md-wiki").first().waitFor();
    await frame.locator(".preview").focus();
    await choose(frame, page);
    await page.keyboard.press("Control+c");
    await page.waitForTimeout(200);
    await page.close();
    const into = await t.open(APP, { w: 1100, h: 800, settings, params: { noteId: await make("Into\n\n") } }), box = into.frame.locator("textarea.body");
    await box.focus();
    await into.page.keyboard.press("Control+End");
    await into.page.keyboard.press("Control+v");
    await into.page.waitForTimeout(300);
    assert.equal(await box.inputValue(), `Into\n\n${NOTE}`);
    // One Undo: the plain words, which another program may take.
    await into.page.keyboard.press("Control+z");
    await into.page.waitForTimeout(200);
    const plain = await box.inputValue();
    assert.ok(plain.includes("See Costs and the site (https://example.com/a) #plan."), plain);
    assert.ok(plain.includes("• one\n  • two\n☐ open\n  ☑ done"), plain);
    await into.page.close();
  });
} finally { await t.close(); }
done(t.errors.filter((e) => !/404 \(Not Found\)/.test(e)));
