// Stream (labsStream): everything jotted down in Notes as one timeline with #tags as lists, an entry that can come back
// later, and read-only companions. Driven in the running Mini: Agent > command palette > Open Stream, with real notes
// written through the Notes app's own action and through the Stream's box.

const FIRST = "STREAMONE harbour lights were out again #harbour";
const SECOND = "STREAMTWO ask the council about the ferry #ferry #harbour";
const POSTED = "STREAMTHREE written from the stream itself #ferry";
const OFF = "Stream is off. You can turn it on in Settings";

export default async function stream(t) {
  const { assert, AGENT, page, agent, api, until, trace, text, check, snap, watch, quiet, openShell, openAgent, setLab, labReads } = t;

  await check("stream: notes show as one timeline with #tags as lists, the box saves to Notes, an entry comes back later, and off closes it", async () => {
    const note = async (text) => api("POST", "actions/invoke", { action: "notes.create.v1", input: { text } });
    const notes = async () => {
      const r = await api("POST", "actions/invoke", { action: "notes.list.v1", input: { limit: 200 } });
      return JSON.stringify(r);
    };
    for (const text of [FIRST, SECOND]) {
      const r = await note(text);
      trace("notes.create ->", JSON.stringify(r).slice(0, 200));
    }

    // The way in is the Agent's command palette, and only while the lab is on.
    const palette = async () => {
      await openAgent();
      await agent.getByRole("button", { name: "Search", exact: true }).first().click();
      const box = agent.locator('[role="dialog"] input, [role="combobox"]').first();
      await box.waitFor();
      await box.fill("Open Stream");
      await t.delay(300);
      return box;
    };
    // Not the last row, which offers to look for the typed words in every chat.
    const entryInPalette = () => agent.getByRole("option", { name: /^Open Stream/ });
    const frameSel = 'iframe[src*="view=stream"]';
    const view = page.frameLocator(`${frameSel} >> visible=true`).first();

    // Off: no way in.
    const offBox = await palette();
    assert.equal(await entryInPalette().count(), 0, "off: the command palette has no Open Stream");
    await offBox.press("Escape");

    // On: the palette opens it.
    watch();
    await setLab("stream", "labsStream", true);
    const box = await palette();
    await entryInPalette().first().waitFor();
    await box.press("Enter");
    await page.locator(frameSel).first().waitFor({ state: "attached", timeout: 20000 });
    trace("frames:", JSON.stringify(page.frames().map((f) => f.url().slice(0, 140))));

    // The Agent reads Notes: if Mini asks first, allow it the way a person does.
    const root = view.locator(".st-root");
    await root.waitFor({ timeout: 20000 });
    const entries = view.locator(".st-entry");
    const settle = async () => {
      for (let i = 0; i < 40; i++) {
        if ((await entries.count()) >= 2) return;
        const allow = page.getByRole("button", { name: /^Allow( once)?$/ }).first();
        if (await allow.isVisible().catch(() => false)) await allow.click().catch(() => undefined);
        await t.delay(500);
      }
      trace("stream body:", (await text(root)).replace(/\s+/g, " ").slice(0, 600));
      throw new Error("the stream never showed the notes");
    };
    await settle();

    // One timeline: both notes, newest day grouping, the words as written.
    const body = async () => (await text(root)).replace(/\s+/g, " ");
    assert.match(await body(), /STREAMONE harbour lights were out again/, "on: the first note is in the timeline");
    assert.match(await body(), /STREAMTWO ask the council about the ferry/, "on: the second note is in the timeline");
    assert.ok((await view.locator(".st-day").count()) >= 1, "on: entries are grouped by day");

    // #tags as lists, with counts; picking one filters the timeline.
    const rail = view.getByRole("navigation", { name: "Lists" });
    await rail.getByRole("button", { name: "#harbour, 2 entries" }).waitFor();
    await rail.getByRole("button", { name: "#ferry, 1 entry" }).waitFor();
    assert.equal(await rail.getByRole("button", { name: /^All, / }).getAttribute("aria-pressed"), "true", "on: All is the list shown first");
    await rail.getByRole("button", { name: "#ferry, 1 entry" }).click();
    await until("the #ferry list to show one entry", async () => (await entries.count()) === 1);
    assert.match(await body(), /STREAMTWO/, "on: the #ferry list shows the entry tagged #ferry");
    assert.equal(await rail.getByRole("button", { name: "#ferry, 1 entry" }).getAttribute("aria-pressed"), "true", "on: the picked list is marked as shown");
    await snap(page, "labs-app-agent-stream-list");

    // Arrow keys move along the lists.
    await rail.getByRole("button", { name: "#ferry, 1 entry" }).focus();
    await page.keyboard.press("Home");
    assert.match((await view.locator(":focus").getAttribute("aria-label")) ?? "", /^All, /, "on: Home moves to the first list by keyboard");
    await page.keyboard.press("Enter");
    await until("All to show every entry again", async () => (await entries.count()) >= 2);

    // The box posts to Notes itself. The notice of the switch lies over its button until it goes.
    await page.locator(".mini-toast").getByRole("button", { name: /^(Dismiss|Close)/ }).first().click({ timeout: 2000 }).catch(() => undefined);
    await page.locator(".mini-toast").first().waitFor({ state: "detached" }).catch(() => undefined);
    const input = view.getByPlaceholder("What are you thinking?");
    await input.fill(POSTED);
    await view.getByRole("button", { name: "Post", exact: true }).click();
    await until("the posted entry to show", async () => /STREAMTHREE/.test(await body()), 20000);
    assert.equal(await input.inputValue(), "", "on: the box clears after posting");
    await until("the posted entry to be a note in Notes", async () => (await notes()).includes("STREAMTHREE"), 15000);
    await rail.getByRole("button", { name: "#ferry, 2 entries" }).waitFor();

    // Companions: the rail says what one is and offers to add one (it only reads).
    const companions = view.locator(".st-companions");
    await companions.waitFor();
    assert.match(await text(companions), /companions/i, "on: the companions rail is there");
    await companions.getByRole("button", { name: "Add a companion" }).click();
    assert.match(await text(companions), /It only reads your notes/, "on: adding a companion says it only reads");
    await companions.getByRole("button", { name: "Cancel" }).click();

    // Any entry can come back later: pick a time, the clock stays pressed and says when.
    const mine = entries.filter({ hasText: "STREAMONE" }).first();
    await mine.hover();
    await mine.getByRole("button", { name: "Come back to this" }).click();
    await view.getByRole("menuitem", { name: /Tomorrow morning/ }).click();
    const set = mine.getByRole("button", { name: /^Change when this comes back/ });
    await set.waitFor();
    assert.equal(await set.getAttribute("aria-pressed"), "true", "on: the entry's clock is pressed while it waits");
    await snap(page, "labs-app-agent-stream-on");

    // When its time has come it is back by the box: move the stored time into the past, as the clock would.
    const { token } = await api("POST", `apps/${AGENT}/token`, { instance: "labs-stream" });
    const kept = await api("POST", "cap/storage.kv/get", { key: "stream:later" }, token);
    trace("stream:later ->", JSON.stringify(kept).slice(0, 300));
    const value = kept?.value ?? kept;
    const list = Array.isArray(value) ? value : value?.items ?? [];
    assert.equal(list.length, 1, "on: one entry is kept to come back");
    const past = JSON.parse(JSON.stringify(value));
    (Array.isArray(past) ? past : past.items)[0].at = Date.now() - 60_000;
    await api("POST", "cap/storage.kv/set", { key: "stream:later", value: past }, token);

    // A reload keeps the stream, the lists and what was posted, and brings the due entry back.
    await openShell();
    await labReads("stream", true);
    await palette();
    await entryInPalette().first().waitFor();
    await snap(page, "labs-app-agent-stream-palette-reload");
    await entryInPalette().first().click();
    await root.waitFor({ timeout: 20000 });
    await settle();
    const back = view.locator(".st-back");
    await back.waitFor({ timeout: 20000 });
    assert.match(await text(back), /back for you/i, "reload: the due entry is back by the box");
    assert.match(await text(back), /STREAMONE harbour lights/, "reload: with the words that were written");
    assert.match(await body(), /STREAMTHREE/, "reload: what was posted is still in the timeline");
    await snap(page, "labs-app-agent-stream-back");
    await back.getByRole("button", { name: "Mark done" }).click();
    await until("the returned entry to leave once done", async () => (await back.count()) === 0);
    quiet("stream");

    // Off while it is open: the open view says so at once, and the notes are untouched.
    await setLab("stream", "labsStream", false);
    await labReads("stream", false);
    const off = page.frameLocator(`${frameSel}`).first().locator(".st-off");
    await until("the open stream to say it is off", async () => (await off.count()) > 0 && (await text(off.first())).includes(OFF), 20000);
    assert.equal(await page.frameLocator(frameSel).first().locator(".st-root").count(), 0, "off again: the timeline is gone from the open view");
    await snap(page, "labs-app-agent-stream-off");
    const gone = await palette();
    assert.equal(await entryInPalette().count(), 0, "off again: the command palette has no Open Stream");
    await gone.press("Escape");
    const all = await notes();
    for (const word of ["STREAMONE", "STREAMTWO", "STREAMTHREE"]) assert.ok(all.includes(word), `off again: the note ${word} is still in Notes`);
  });
}
