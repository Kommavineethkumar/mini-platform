// End-to-end check of "A note for today" (Labs, Notes setting `labsToday`): off shows nothing new; on, Today makes one real note a
// day and finds it again, the last day's open to-dos come over in one press and go back with Undo, and arrows walk the days.
// Days pass by setting the page's clock; the host and the store are real.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const invoke = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const list = async () => (await invoke("notes.list.v1")).notes;
const titled = async (start) => { const n = (await list()).filter((x) => x.title.startsWith(start)); assert.equal(n.length, 1, `one note titled ${start}`); return n[0]; };
/** Open Notes as if it were noon on `day`. */
const on = async (day, { settings = { labsToday: true }, ...opts } = {}) => {
  const pages = [];
  const v = await t.open("dev.mini.notes", { w: 1100, h: 700, settings, ...opts, onPage: (p) => { pages.push(p.clock.setFixedTime(new Date(`${day}T12:00:00`))); } });
  await Promise.all(pages);
  return v;
};
const press = async (frame) => { await frame.locator(".day-way button").click(); await frame.waitForSelector("textarea.body"); };
const TUE = "Tuesday, March 10", WED = "Wednesday, March 11";
const wrote = (frame, text) => frame.waitForFunction((s) => document.querySelector("textarea.body")?.value.includes(s), text);

try {
  await t.host.install("dev.mini.notes");
  await invoke("notes.create.v1", { text: "Team offsite\n\nTwo days by the lake, twelve people." });
  await invoke("notes.create.v1", { text: "Supplier call\n\nThey can hold the price for ten days." });

  await check("switch off: the notes list has nothing new", async () => {
    const { page, frame } = await on("2026-03-09", { settings: {} });
    await frame.waitForSelector(".item");
    assert.equal(await frame.locator(".day-way, .day-strip").count(), 0);
    await page.close();
  });

  await check("the first press makes a note titled with the date, ready to write; the next ones open the same note", async () => {
    const { page, frame } = await on("2026-03-09");
    await press(frame);
    await wrote(frame, "Monday, March 9, 2026");
    await frame.waitForFunction(() => document.activeElement === document.querySelector("textarea.body"));
    await page.keyboard.type("Quiet day. Cleared the inbox.");
    await frame.waitForSelector("text=Saved");
    await frame.click('.item:has-text("Supplier call")');
    await wrote(frame, "Supplier call");
    await press(frame);
    await wrote(frame, "Cleared the inbox");
    await titled("Monday, March 9");
    await page.close();
  });

  await check("renamed, it is still that day's note", async () => {
    const mon = await titled("Monday, March 9");
    await invoke("notes.update.v1", { id: mon.id, text: mon.text.replace("Monday, March 9, 2026", "Monday, first day back") });
    const { page, frame } = await on("2026-03-09");
    await press(frame);
    await wrote(frame, "first day back");
    assert.equal((await list()).length, 3);
    await page.close();
  });

  await check("a day with to-dos", async () => {
    const { page, frame } = await on("2026-03-10");
    await press(frame);
    await wrote(frame, TUE);
    await page.keyboard.insertText("Stand-up moved to ten.\n\n- [x] Send the agenda\n- [ ] Reply to the caterer\n- [ ] Order the name badges\n  - [ ] Check the spelling with Ravi\n");
    await frame.waitForSelector("text=Saved");
    await page.close();
  });

  const wed = await on("2026-03-11");
  let was;
  await check("the next day says what is left, and brings it over: unticked here, words with where they went there", async () => {
    await press(wed.frame);
    await wed.frame.waitForSelector("text=3 to-dos left from yesterday");
    await snap(wed.page, "today-left-light");
    was = (await titled(TUE)).text;
    await wed.frame.getByRole("button", { name: "Bring them here" }).click();
    await wed.frame.waitForSelector("text=Brought 3 to-dos here from yesterday.");
    assert.match((await titled(WED)).text, /\n- \[ \] Reply to the caterer\n- \[ \] Order the name badges\n {2}- \[ \] Check the spelling with Ravi\n$/);
    const old = (await titled(TUE)).text;
    assert.doesNotMatch(old, /\[ \]/);
    assert.match(old, /- Reply to the caterer \(moved to \[\[Wednesday, March 11, 2026\]\]\)/);
    await snap(wed.page, "today-brought-light");
  });

  await check("Undo puts both notes back", async () => {
    await wed.frame.getByRole("button", { name: "Undo" }).click();
    await wed.frame.waitForSelector("text=3 to-dos left from yesterday");
    assert.equal((await titled(TUE)).text, was);
    assert.doesNotMatch((await titled(WED)).text, /\[ \]/);
  });

  await check("arrows walk the days that exist, from the keyboard too", async () => {
    await wed.frame.getByRole("button", { name: "Previous day" }).focus();
    await wed.page.keyboard.press("Enter");
    await wrote(wed.frame, TUE);
    await wed.frame.getByRole("button", { name: "Previous day" }).click();
    await wrote(wed.frame, "first day back");
    assert.equal(await wed.frame.getByRole("button", { name: "Previous day" }).isDisabled(), true);
    await wed.frame.getByRole("button", { name: "Next day" }).click();
    await wrote(wed.frame, TUE);
    await snap(wed.page, "today-earlier-light");
    await wed.page.close();
  });

  await check("Not now is kept for the day", async () => {
    const a = await on("2026-03-11");
    await press(a.frame);
    await a.frame.getByRole("button", { name: "Not now" }).click();
    await a.frame.waitForSelector("text=left from yesterday", { state: "detached" });
    await a.page.waitForTimeout(300);
    await a.page.close();
    const b = await on("2026-03-11");
    await press(b.frame);
    await b.frame.waitForSelector(".day-strip");
    assert.equal(await b.frame.getByRole("button", { name: "Bring them here" }).count(), 0);
    await b.page.close();
  });

  await check("a weekend later the last day is named, narrow and dark too", async () => {
    const wedNote = await titled(WED);
    await invoke("notes.update.v1", { id: wedNote.id, text: `${wedNote.text}\n- [ ] Book the coach\n- [ ] Print the map\n` });
    const d = await on("2026-03-14", { theme: "dark" });
    await press(d.frame);
    await d.frame.waitForSelector("text=2 to-dos left from Wednesday");
    await d.page.keyboard.type("Packing day.");
    await snap(d.page, "today-left-dark");
    await d.page.close();
    for (const theme of ["light", "dark"]) {
      const n = await on("2026-03-14", { w: 420, theme });
      await n.frame.waitForSelector(".day-way");
      await snap(n.page, `today-list-narrow-${theme}`);
      await press(n.frame);
      await n.frame.waitForSelector("text=2 to-dos left from Wednesday");
      await snap(n.page, `today-narrow-${theme}`);
      await n.page.close();
    }
  });
  await check("the Journal starts a day long past, keeps its mood in the note, and the same days are there after a reload", async () => {
    const j = await on("2026-03-14");
    await j.frame.locator(".journal-way button").click();
    await j.frame.locator('[data-day="2026-03-04"]').click();
    await j.frame.getByRole("button", { name: "Good", exact: true }).click();
    await j.frame.waitForSelector('[data-day="2026-03-04"][aria-label*="mood Good"]');
    assert.match((await titled("Wednesday, March 4")).text, /^Wednesday, March 4, 2026\n\nMood: Good\n/);
    await j.frame.getByRole("button", { name: "Go on writing" }).click();
    await wrote(j.frame, "Mood: Good");
    await j.page.keyboard.type("Snow in the morning.");
    await j.frame.waitForSelector("text=Saved");
    await j.page.close();
    const k = await on("2026-03-14");
    await k.frame.locator(".journal-way button").click();
    await k.frame.waitForSelector('[data-day="2026-03-04"][data-level="1"]');
    await snap(k.page, "journal-light");
    // The renamed day is still that day, by the book.
    await k.frame.locator('[data-day="2026-03-09"]').click();
    await k.frame.waitForSelector("text=first day back");
    await k.page.close();
  });
} finally { await t.close(); }
done(t.errors);
