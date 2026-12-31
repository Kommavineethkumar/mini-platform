// Undo and redo in a note, in a real browser: the text box's own history, and Notes' steps once something else wrote in the box.
// Unit tests cannot see this: only a browser has the history that goes wrong. MINI_SHOTS keeps the looks.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", settings = { labsFindInNote: true, labsQuickInsert: true, labsFormat: true };
const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const make = async (text) => (await act("notes.create.v1", { text })).id;
const stored = async (id) => (await act("notes.get.v1", { id })).note.text;
const NOTE = "# Trip\n\n- milk\n- [ ] eggs\n\ncost a$ and a$ word\n";

/** The note open, with what a person does in it. */
async function open(id, more = {}) {
  const { page, frame } = await t.open(APP, { w: 1100, h: 800, settings, ...more, params: { noteId: id, ...more.params } });
  const box = frame.locator("textarea.body");
  await box.waitFor();
  const o = {
    page, frame, box, text: () => box.inputValue(),
    choose: (words, end = false) => box.evaluate((ta, [w, end]) => { ta.focus(); const at = ta.value.indexOf(w); ta.setSelectionRange(end ? at + w.length : at, at + w.length); }, [words, end]),
    key: async (...keys) => { for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(80); } },
    type: (words) => page.keyboard.type(words, { delay: 10 }),
    paste: (kinds) => box.evaluate((ta, kinds) => { ta.focus(); const data = new DataTransfer(); for (const [k, v] of Object.entries(kinds)) data.setData(k, v); if (ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))) document.execCommand("insertText", false, kinds["text/plain"]); }, kinds),
    is: async (want) => { for (let i = 0; i < 50 && (await o.text()) !== want; i++) await page.waitForTimeout(40); assert.equal(await o.text(), want); },
    saved: async (want, note = id) => { for (let i = 0; i < 80 && (await stored(note)) !== want; i++) await page.waitForTimeout(50); assert.equal(await stored(note), want); },
  };
  return o;
}

/** Every kind of edit is taken back in as many steps as it says, and comes again. */
async function edits(o, where) {
  const kinds = [
    ["typing", 1, async () => { await o.choose("milk", true); await o.type(" fresh"); }],
    ["a new item and its words", 2, async () => { await o.choose("milk", true); await o.key("Enter"); await o.type("tea"); }],
    ["an item moved in", 1, async () => { await o.choose("eggs", true); await o.key("Tab"); }],
    ["bold", 1, async () => { await o.choose("milk"); await o.key("Control+b"); }],
    ["a page pasted", 2, async () => { await o.choose("milk", true); await o.paste({ "text/plain": "\nHi there", "text/html": "<h2>Hi</h2><p><b>there</b> you</p>" }); }],
    ["words cut", 1, async () => { await o.choose("milk"); await o.key("Control+x"); }],
    ["a to-do ticked in the preview", 1, async () => { await o.frame.locator(".preview input[type=checkbox]").first().click(); }],
    ["every match replaced", 1, async () => {
      await o.box.focus(); await o.key("Control+f");
      const find = o.frame.locator(".find-bar");
      await find.getByLabel("Find in this note", { exact: true }).last().fill("a$");
      if (!await find.getByLabel("Replace with").count()) await find.getByRole("button", { name: "Replace", exact: true }).first().click();
      await find.getByLabel("Replace with").fill("$& \\1 $$");
      await find.getByRole("button", { name: "Replace all" }).click();
      assert.ok((await o.text()).includes("cost $& \\1 $$ and $& \\1 $$ word"));
    }],
  ];
  for (const [name, steps, edit] of kinds) await check(`${where}: ${name}`, async () => {
    const was = await o.text();
    await edit();
    await o.page.waitForTimeout(150);
    const now = await o.text();
    assert.notEqual(now, was);
    await o.box.focus();
    for (let i = 0; i < steps; i++) await o.key("Control+z");
    await o.is(was);
    for (let i = 0; i < steps; i++) await o.key("Control+Shift+z");
    await o.is(now);
    for (let i = 0; i < steps; i++) await o.key("Control+z");
    await o.is(was);
  });
}

try {
  await t.host.install?.(APP);
  const trip = await make(NOTE), o = await open(trip, { params: { mode: "split" } });
  await edits(o, "on its own");
  await act("notes.append.v1", { id: trip, text: "The agent's line" });
  await o.is(`${NOTE}\nThe agent's line`);
  await edits(o, "after the agent wrote");
  await check("what the agent wrote stays when typing before it is taken back", async () => {
    await o.choose("milk", true); await o.type(" today");
    await o.page.waitForTimeout(1200);
    await act("notes.append.v1", { id: trip, text: "Another line" });
    await o.is(`${NOTE.replace("milk", "milk today")}\nThe agent's line\n\nAnother line`);
    await o.key("Control+z");
    await o.is(`${NOTE}\nThe agent's line\n\nAnother line`);
    await o.saved(`${NOTE}\nThe agent's line\n\nAnother line`);
    await snap(o.page, "undo-after-agent");
  });
  await o.page.close();

  await check("words of one note never go into the next, and each keeps its own steps", async () => {
    const a = await make("# First\n\none\n"), b = await make("# Second\n\ntwo\n"), p = await open(a);
    await p.choose("one", true); await p.type(" secret");
    await p.saved("# First\n\none secret\n");
    await p.frame.getByText("Second", { exact: true }).first().click();
    await p.is("# Second\n\ntwo\n");
    await p.box.focus();
    await p.key("Control+z", "Control+Shift+z", "Control+Shift+z");
    await p.is("# Second\n\ntwo\n");
    await p.choose("two", true); await p.type(" more");
    await p.saved("# Second\n\ntwo more\n", b);
    await p.frame.getByText("First", { exact: true }).first().click();
    await p.is("# First\n\none secret\n");
    await p.box.focus(); await p.key("Control+z");
    await p.saved("# First\n\none\n");
    assert.equal(await stored(b), "# Second\n\ntwo more\n");
    await p.page.close();
  });

  await check("the steps are there after a look at the preview", async () => {
    const id = await make("# Look\n\n- [ ] one\n"), p = await open(id);
    await p.choose("one", true); await p.type(" two");
    await p.key("Control+e"); await p.frame.locator(".preview").waitFor();
    for (let i = 0; i < 3 && !await p.box.count(); i++) await p.key("Control+e");
    await p.box.waitFor(); await p.box.focus(); await p.key("Control+z");
    await p.is("# Look\n\n- [ ] one\n");
    await p.page.close();
  });

  await check("every match of a very long note is replaced at once", async () => {
    const line = "Some words about foo and more of them, so that it wraps.", text = `# Long\n\n${Array.from({ length: 2500 }, () => line).join("\n")}\n`;
    const id = await make(text), p = await open(id);
    await p.box.focus(); await p.key("Control+f");
    const find = p.frame.locator(".find-bar");
    await find.getByLabel("Find in this note", { exact: true }).last().fill("foo");
    await find.getByRole("button", { name: "Replace", exact: true }).first().click();
    await find.getByLabel("Replace with").fill("bar");
    const from = Date.now();
    await find.getByRole("button", { name: "Replace all" }).click({ timeout: 60_000 });
    await p.is(text.replaceAll("foo", "bar"));
    const took = Date.now() - from;
    console.log(`       ${took} ms`);
    // The browser's own way took 11 s.
    assert.ok(took < 5_000, `${took} ms`);
    await p.box.focus(); await p.key("Control+z");
    await p.is(text);
    await p.page.close();
  });
} finally { await t.close(); }
// The dev host does not have the list of waiting actions, and a save that finds the agent's line is refused once and made again.
done(t.errors.filter((e) => !/404 \(Not Found\)|409 \(Conflict\)/.test(e)));
