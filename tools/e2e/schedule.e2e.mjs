// Schedule in the fake shell: plan a week through the event dialog, then edit, search, switch views and delete.
// The dev host has no portal, so this is the personal schedule (the room lives in storage.kv); sharing with a team is
// covered by the room itself (sdk/js/src/collab.ts, tools/e2e/collab.e2e.mjs).
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.schedule";
const two = (n) => String(n).padStart(2, "0");
/** A local calendar day `offset` days from today, as the date input writes it. */
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

const t = await setup();
try {
  const { page, frame } = await t.open(APP, { w: 1180, h: 760 });
  const dialog = frame.getByRole("dialog");
  const event = (title) => frame.locator(`.ev-body[aria-label^="${title},"]`);

  /** Open the dialog's "More options" fold (Repeat, People, Join link, Live in Mini, Notes) when it is closed. */
  async function openMore() {
    const head = dialog.getByRole("button", { name: /^More options/ });
    if (await head.getAttribute("aria-expanded") === "false") await head.click();
  }
  /** Fill the open dialog. Only the fields given are touched. */
  async function fill({ title, kind, date, starts, ends, people, link, notes }) {
    if (title !== undefined) await dialog.getByLabel("Title").fill(title);
    if (kind) await dialog.getByRole("radiogroup", { name: "Kind" }).getByRole("radio", { name: kind }).click();
    if (date) await dialog.getByLabel("Date").fill(date);
    if (starts) await dialog.getByLabel("Starts").fill(starts);
    if (ends) await dialog.getByLabel("Ends").fill(ends);
    if (people !== undefined || link !== undefined || notes !== undefined) await openMore();
    if (people !== undefined) await dialog.getByLabel("People", { exact: true }).fill(people);
    if (link !== undefined) await dialog.getByLabel("Join link").fill(link);
    if (notes !== undefined) await dialog.getByLabel("Notes").fill(notes);
  }
  async function add(fields) {
    await frame.getByRole("button", { name: "New event" }).click();
    await dialog.waitFor();
    await fill(fields);
    await dialog.getByRole("button", { name: "Create event" }).click();
    await dialog.waitFor({ state: "detached" });
  }

  await check("opens on an empty week", async () => {
    await frame.getByRole("group", { name: "Week" }).waitFor();
    assert.equal(await frame.locator(".ev-body").count(), 0);
  });

  await check("creates an event from the dialog", async () => {
    await add({ title: "Design review", kind: "Review", date: day(0), starts: "10:00", ends: "11:30", people: "Nova, Rico", link: "https://meet.example.com/review", notes: "Bring the mocks" });
    await event("Design review").waitFor();
    assert.match(await event("Design review").getAttribute("aria-label"), /^Design review, Review, /);
  });

  await check("lays overlapping events side by side", async () => {
    await add({ title: "Daily check-in", kind: "Meeting", date: day(0), starts: "09:00", ends: "10:00" });
    await add({ title: "Offsite ideas", kind: "Brainstorm", date: day(0), starts: "10:30", ends: "12:00", people: "Satya" });
    await event("Offsite ideas").waitFor();
    const a = await event("Design review").boundingBox();
    const b = await event("Offsite ideas").boundingBox();
    assert.ok(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1, `the two overlap on screen: ${JSON.stringify([a, b])}`);
    const alone = await event("Daily check-in").boundingBox();
    assert.ok(alone.width > a.width * 1.5, "an event with nothing beside it keeps the full column");
  });

  await check("refuses a join link that is not https and keeps the dialog open", async () => {
    await frame.getByRole("button", { name: "New event" }).click();
    await fill({ title: "Bad link", link: "meet.example.com/x" });
    await dialog.getByRole("button", { name: "Create event" }).click();
    await dialog.getByText("https://", { exact: false }).first().waitFor();
    assert.equal(await dialog.count(), 1);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await event("Bad link").count(), 0);
  });

  await check("repeats an event on every day of the week, and deletes the whole series", async () => {
    await frame.getByRole("button", { name: "New event" }).click();
    await dialog.waitFor();
    await fill({ title: "Morning standup", date: day(-7), starts: "07:00", ends: "08:00" });
    await openMore();
    await dialog.getByLabel("Repeat").selectOption({ label: "Every day" });
    await dialog.getByRole("button", { name: "Create event" }).click();
    await dialog.waitFor({ state: "detached" });
    await event("Morning standup").first().waitFor();
    assert.equal(await event("Morning standup").count(), 7);
    assert.match(await event("Morning standup").first().getAttribute("aria-label"), /repeats every day/i);
    await event("Morning standup").first().click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await dialog.getByRole("button", { name: "This one" }).waitFor();
    await dialog.getByRole("button", { name: "All of them" }).click();
    await dialog.waitFor({ state: "detached" });
    await frame.waitForFunction(() => !document.querySelector('.ev-body[aria-label^="Morning standup,"]'));
  });

  await check("offers Join in Mini on a live event, says when Creative is missing, and opens it when it is there", async () => {
    await frame.getByRole("button", { name: "New event" }).click();
    await dialog.waitFor();
    // All of today, so it is running whatever the time of the run.
    await fill({ title: "Live retro", kind: "Review", date: day(0), starts: "00:00", ends: "23:45" });
    await openMore();
    await dialog.getByRole("checkbox", { name: /Live in Mini/ }).check();
    await dialog.getByRole("button", { name: "Create event" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.match(await event("Live retro").getAttribute("aria-label"), /live in Mini/);
    const join = frame.getByRole("button", { name: "Join in Mini" }).first();
    await join.click();
    await frame.getByText("it is not installed here", { exact: false }).waitFor();
    if (t.host.install) {
      await t.host.install("dev.mini.creative");
      await join.click();
      await page.waitForFunction(() => window.__shell.messages.some((m) => m.type === "openView" && m.app === "dev.mini.creative" && m.params?.title === "Live retro"));
      const sent = await page.evaluate(() => window.__shell.messages.find((m) => m.type === "openView" && m.app === "dev.mini.creative").params);
      assert.match(sent.session, /^[a-z0-9][a-z0-9-_.]{0,60}$/);
      assert.equal(sent.kind, "review");
    }
    await event("Live retro").click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await dialog.getByRole("button", { name: "Delete" }).last().click();
    await dialog.waitFor({ state: "detached" });
    await frame.waitForFunction(() => !document.querySelector('.ev-body[aria-label^="Live retro,"]'));
  });

  // The rest of the week, for the picture: days outside the visible week simply do not show.
  for (const [offset, title, kind, starts, ends] of [[-1, "Daily check-in", "Meeting", "09:00", "10:00"], [-1, "Build the planner", "Build session", "13:00", "15:00"], [1, "Daily check-in", "Meeting", "09:00", "10:00"], [1, "Release notes review", "Review", "11:00", "12:00"], [2, "Team brainstorm", "Brainstorm", "14:00", "15:30"]]) {
    await add({ title, kind, date: day(offset), starts, ends, people: "Nova" });
  }
  await snap(page, "schedule-week-light");

  await check("edits an event and keeps the change for the next person to open it", async () => {
    await event("Design review").click();
    await dialog.waitFor();
    assert.equal(await dialog.getByLabel("People", { exact: true }).inputValue(), "Nova, Rico");
    await fill({ title: "Design review: planner" });
    await dialog.getByRole("button", { name: "Save" }).click();
    await dialog.waitFor({ state: "detached" });
    await event("Design review: planner").waitFor();
    const again = await t.open(APP, { w: 1180, h: 760 });
    await again.frame.locator('.ev-body[aria-label^="Design review: planner,"]').waitFor();
    await again.page.close();
  });

  await check("moves an event a quarter of an hour with the keyboard", async () => {
    const before = await event("Offsite ideas").getAttribute("aria-label");
    await event("Offsite ideas").focus();
    await page.keyboard.press("Alt+ArrowDown");
    await frame.waitForFunction((was) => document.querySelector('.ev-body[aria-label^="Offsite ideas,"]')?.getAttribute("aria-label") !== was, before);
    assert.match(await event("Offsite ideas").getAttribute("aria-label"), /10:45/);
  });

  await check("search narrows what is shown", async () => {
    await frame.getByLabel("Search events").fill("brainstorm");
    await frame.waitForFunction(() => !document.querySelector('.ev-body[aria-label^="Daily check-in,"]'));
    assert.ok(await event("Offsite ideas").count() >= 1);
    await frame.getByLabel("Search events").fill("");
    await event("Daily check-in").first().waitFor();
  });

  await check("lists the same events in the agenda and in a single day", async () => {
    await frame.getByRole("tab", { name: "Agenda" }).click();
    const agenda = frame.getByRole("region", { name: "Agenda" });
    await agenda.getByText("Design review: planner").waitFor();
    await snap(page, "schedule-agenda-light");
    await frame.getByRole("tab", { name: "Day" }).click();
    await event("Design review: planner").waitFor();
    assert.equal(await frame.locator(".grid-head .day-head").count(), 1);
    await frame.getByRole("tab", { name: "Week" }).click();
  });

  await check("deletes an event only after confirming", async () => {
    await event("Offsite ideas").click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await dialog.getByText("Delete this event from this device?").waitFor();
    await dialog.getByRole("button", { name: "Keep it" }).click();
    assert.equal(await event("Offsite ideas").count(), 1);
    await dialog.getByRole("button", { name: "Delete" }).click();
    await dialog.getByRole("button", { name: "Delete" }).last().click();
    await dialog.waitFor({ state: "detached" });
    await frame.waitForFunction(() => !document.querySelector('.ev-body[aria-label^="Offsite ideas,"]'));
  });

  /** Send the Add action the way Chat does and wait for its answer. */
  let askN = 0;
  async function ask(args) {
    const id = `ask${++askN}`;
    await page.evaluate(([i, a]) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: i, args: a }), [id, args]);
    const reply = await page.waitForFunction((i) => window.__shell.messages.find((m) => m.type === "commandResult" && m.re === i), id);
    return (await reply.jsonValue()).output;
  }

  await check("an Add action from Chat puts an Only me event on the week", async () => {
    const out = await ask({ title: "Chat lunch", date: day(1), time: "12:00", minutes: 5 });
    assert.equal(out?.created, true);
    assert.equal(out?.where, "Only me");
    await event("Chat lunch").first().waitFor();
  });

  await check("the same Add twice shows one event", async () => {
    const out = await ask({ title: "Chat lunch", date: day(1), time: "12:00", minutes: 5 });
    assert.equal(out?.created, false);
    assert.equal(await event("Chat lunch").count(), 1);
  });

  await check("a bad time is refused and nothing appears", async () => {
    const out = await ask({ title: "Chat never", date: day(1), time: "25:99" });
    assert.equal(out?.created, false);
    assert.ok(typeof out?.message === "string" && out.message.length > 0);
    assert.equal(await event("Chat never").count(), 0);
  });

  await page.close();
  const dark = await t.open(APP, { theme: "dark", w: 1180, h: 760 });
  await dark.frame.locator('.ev-body[aria-label^="Design review: planner,"]').waitFor();
  await snap(dark.page, "schedule-week-dark");
  const narrow = await t.open(APP, { w: 340, h: 640 });
  await narrow.frame.getByRole("button", { name: "New event" }).waitFor();
  await snap(narrow.page, "schedule-narrow-light");
} finally { await t.close(); }
done(t.errors);
