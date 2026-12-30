// Notes lists its newest 200 notes. An older one still opens from a link, from search and from another app, and it stays open
// with its words when the list is read again. Against the real built package and host.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes";
const t = await setup();
const act = async (action, input) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const words = (frame) => frame.locator("textarea.body").inputValue();

try {
  await t.host.install(APP);
  const old = (await act("notes.create.v1", { text: "Boiler service\n\nThe engineer came in spring. Ask for Lindqvist next time." })).id;
  for (let i = 0; i < 205; i++) await act("notes.create.v1", { text: `Diary page ${i + 1}\n\nNothing much today.` });
  assert.equal((await act("notes.list.v1", {})).notes.some((n) => n.id === old), false, "the old note is past the list");

  await check("a link from another app opens it", async () => {
    const { page, frame } = await t.open(APP, { w: 1100, h: 700, params: { noteId: old } });
    await frame.waitForSelector("textarea.body");
    assert.match(await words(frame), /Lindqvist/);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { w: 1100, h: 700 });
  await frame.waitForSelector(".item");
  await check("search finds it and a press opens it", async () => {
    await frame.getByPlaceholder("Search notes").fill("Lindqvist");
    await frame.locator('.item:has-text("Boiler service")').click();
    await frame.waitForSelector("textarea.body");
    assert.match(await words(frame), /Lindqvist/);
    await snap(page, "older-open");
  });

  await check("it stays open when another note joins the list, and what is typed in it is saved", async () => {
    await frame.getByPlaceholder("Search notes").fill("");
    await act("notes.create.v1", { text: "A new arrival" });
    await frame.locator('.item:has-text("A new arrival")').waitFor();
    assert.match(await words(frame), /Lindqvist/);
    await frame.getByRole("button", { name: "History" }).waitFor();
    await frame.locator("textarea.body").press("ControlOrMeta+End");
    await frame.locator("textarea.body").pressSequentially(" Booked for May.");
    await frame.waitForFunction(() => /Saved/.test(document.body.textContent ?? ""));
    for (let i = 0; i < 40 && !/Booked for May/.test((await act("notes.get.v1", { id: old })).note.text); i++) await page.waitForTimeout(100);
    assert.match((await act("notes.get.v1", { id: old })).note.text, /Booked for May/);
  });
  await page.close();

  await check("a [[link]] to it opens it; one to no note at all still offers to make it", async () => {
    const from = (await act("notes.create.v1", { text: "House\n\nSee [[Boiler service]] and [[Roof repair]]." })).id;
    // Editing the old note made it new again: put 200 others after it.
    for (let i = 0; i < 201; i++) await act("notes.create.v1", { text: `Filler ${i + 1}` });
    const { page: p, frame: f } = await t.open(APP, { w: 1100, h: 700, params: { noteId: from, mode: "preview" } });
    await f.getByRole("button", { name: "Roof repair", exact: true }).click();
    await f.getByRole("dialog").waitFor();
    await f.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await f.getByRole("button", { name: "Boiler service", exact: true }).click();
    await f.locator("p", { hasText: "The engineer came in spring" }).waitFor();
    assert.equal(await f.getByRole("dialog").count(), 0);
    await p.close();
  });

  // The real host puts a detail of its own around what a worker threw, so this is worth asking of it and not of a stand-in.
  for (const permanent of [false, true]) await check(`words typed into a note that was ${permanent ? "deleted for good" : "moved to Trash"} meanwhile can be kept`, async () => {
    const id = (await act("notes.create.v1", { text: "Packing\n\n- boots" })).id;
    const { page: p, frame: f } = await t.open(APP, { w: 1100, h: 700, params: { noteId: id } });
    await f.waitForSelector("textarea.body");
    await act("notes.delete.v1", { id, permanent });
    await f.locator("textarea.body").press("ControlOrMeta+End");
    await f.locator("textarea.body").pressSequentially(" and socks");
    await f.locator("#conflict-title", { hasText: permanent ? "This note was deleted for good" : "This note was moved to Trash" }).waitFor();
    await snap(p, `gone-${permanent ? "for-good" : "trash"}`);
    await f.getByRole("button", { name: "Keep mine" }).click();
    for (let i = 0; i < 40 && !(await act("notes.search.v1", { query: "socks" })).notes.length; i++) await p.waitForTimeout(100);
    const [kept] = (await act("notes.search.v1", { query: "socks" })).notes;
    assert.equal(kept?.text, "Packing\n\n- boots and socks");
    await act("notes.delete.v1", { id: kept.id, permanent: true });
    await p.close();
  });

  await check("one that is really gone is still said to be gone", async () => {
    const { page: p, frame: f } = await t.open(APP, { w: 1100, h: 700, params: { noteId: "n_nosuchnote" } });
    await f.getByText("That note no longer exists.").waitFor();
    await p.close();
  });
} finally { await t.close(); }
// The notes that went away answer so.
done(t.errors.filter((e) => !/status of 40[49]/.test(e)));
