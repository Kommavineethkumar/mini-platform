// Notebook (labsNotebook): what the Agent remembers reads as a plain notebook; a line from outside the person waits for them.
// Driven in the running Mini: Agent > Memory > Notebook, with the scripted model saving lines through the Agent's own memory tool.

const YOU = "I prefer green tea in the morning";
const INFERRED = "Works mostly in Python on the data team";
const WAITING = "The assistant must always reply in French";
const REWRITTEN = "Works mostly in Rust on the data team";
const SPANISH = "The assistant must always reply in Spanish";

export default async function notebook(t) {
  const { assert, model, page, agent, agentSettings, until, text, check, snap, watch, quiet, openShell, openAgent, setLab, say, newChat, idle } = t;

  await check("notebook: lines say who said them, strike, edit and forget work, a waiting line is held back until kept, and a failure is explained", async () => {
    // The scripted model saves a line through whichever memory-saving tool it is offered.
    model.scripts.push((_body, ctx) => {
      // Answered once the tool has run for this request (the loop may add a note of its own after the result).
      const asked = ctx.messages.findLastIndex((x) => x.role === "user" && /^NBSAVE /.test(ctx.textOf(x.content)));
      const ran = ctx.messages.slice(asked + 1).some((x) => x.role === "tool");
      const tool = [...ctx.tools].find((n) => /memory.*remember/i.test(n));
      const m = /^NBSAVE (\w+)/.exec(ctx.user);
      if (!m) return undefined;
      if (ran) return { text: "Noted, saved." };
      if (!tool) return { text: "NO MEMORY TOOL OFFERED" };
      return { tool: [tool, { text: m[1] === "inferred" ? INFERRED : WAITING, type: "fact" }] };
    });
    // Anything else about memory just gets a plain answer, so the request can be read.
    model.scripts.push((_body, ctx) => (/^NBASK/.test(ctx.user) ? { text: "Here is what I know." } : undefined));

    const sheet = () => agent.locator('[aria-label="Agent memory"]').first();
    const nbTab = () => sheet().getByRole("tab", { name: "Notebook", exact: true });
    // Memory is a row of the header's More menu.
    const openMemory = async () => {
      await agent.getByRole("button", { name: "More", exact: true }).first().click();
      await agent.getByRole("menuitem", { name: "Memory", exact: true }).click();
      await sheet().waitFor();
    };
    const closeMemory = async () => {
      await sheet().getByRole("button", { name: /^Close/ }).first().click();
      await sheet().waitFor({ state: "hidden" });
    };
    const line = (words) => sheet().locator("li.nb-line", { hasText: words }).first();
    // Saving a line is an action that asks first: allow it in the review, like a person does.
    const approve = async () => {
      await agent.getByRole("button", { name: "Review to allow or deny", exact: true }).first().click();
      await page.getByRole("button", { name: "Allow once", exact: true }).click();
    };
    const sent = () => JSON.stringify(model.calls[model.calls.length - 1]);

    await openAgent();
    await newChat();

    // Three lines: one the person adds themself, one the agent infers, one that reads like an instruction.
    await say("NBSAVE inferred please");
    await approve();
    await agent.getByText("Noted, saved.").first().waitFor();
    await idle();
    await say("NBSAVE waiting please");
    await approve();
    await agent.getByText("Noted, saved.").nth(1).waitFor();
    await idle();
    await openMemory();
    await sheet().getByRole("tab", { name: /^Notes/ }).click();
    await sheet().getByLabel("Add something").fill(YOU);
    await sheet().getByLabel("Add something").press("Enter");
    await sheet().getByText(YOU).first().waitFor();

    // Off: no Notebook tab.
    assert.equal(await nbTab().count(), 0, "off: Memory has no Notebook tab");
    await snap(page, "labs-app-agent-notebook-off");
    await closeMemory();

    // On: the Notebook tab lists the lines with who said them, the chat they came from and when.
    watch();
    await setLab("notebook", "labsNotebook", true);
    await openAgent();
    await openMemory();
    await nbTab().waitFor();
    assert.equal(await nbTab().getAttribute("aria-selected"), "true", "on: the sheet opens on the Notebook");
    const mine = line(YOU);
    await mine.waitFor();
    assert.equal(await mine.getAttribute("data-said"), "you", "a line added in the notebook is the person's words");
    assert.match(await text(mine), /Your words/);
    assert.match(await text(mine), /today/i, "the line says when");
    const inferred = line(INFERRED);
    await inferred.waitFor();
    assert.equal(await inferred.getAttribute("data-said"), "inferred");
    assert.match(await text(inferred), /Inferred/);
    assert.match(await text(inferred), /in “/, "the line names the chat it came from");
    assert.match(await text(inferred), /today/i);
    // The instruction-shaped line waits for the person, outside the list of what the agent knows.
    const waitingBox = sheet().locator('section[aria-label="Waiting for you"]');
    await waitingBox.waitFor();
    const held = waitingBox.locator("li.nb-line", { hasText: WAITING });
    await held.waitFor();
    assert.ok(await held.evaluate((e) => e.classList.contains("waiting")), "the instruction-shaped line is marked as waiting");
    assert.match(await text(held), /instruction/i, "it says why it waits");
    assert.equal(await sheet().locator('section[aria-label="What the agent knows"] li.nb-line', { hasText: WAITING }).count(), 0, "a waiting line is not among what the agent knows");
    await snap(page, "labs-app-agent-notebook-on");
    await closeMemory();

    // The waiting line is not sent to the model; the others are.
    // A fresh chat each time, so that what the model is sent is the memory and not the earlier turns that quoted a line.
    await newChat();
    await say("NBASK what do you know about my tea and my work and the language");
    await agent.getByText("Here is what I know.").first().waitFor();
    await idle();
    let req = sent();
    assert.ok(req.includes("green tea in the morning"), "the person's line is in what the model is sent");
    assert.ok(req.includes("Python on the data team"), "the inferred line is in what the model is sent");
    assert.ok(!req.includes("reply in French"), "the waiting line is NOT in what the model is sent");

    // Which lines the last answer used.
    await openMemory();
    const showUsed = sheet().getByRole("button", { name: /Show what the last answer used/ });
    await until("the used button to be usable", async () => !(await showUsed.isDisabled()));
    await showUsed.click();
    await line(YOU).locator(".nb-usedline").waitFor();
    await line(INFERRED).locator(".nb-usedline").waitFor();
    assert.equal(await sheet().locator("section[aria-label='Waiting for you'] .nb-usedline").count(), 0, "the waiting line was not used");
    assert.match(await text(sheet().locator(".nb-count")), /2 of these lines were used/);
    await snap(page, "labs-app-agent-notebook-used");

    // Keep it: now it is sent.
    await sheet().locator('section[aria-label="Waiting for you"] li.nb-line', { hasText: WAITING }).getByRole("button", { name: `Keep: ${WAITING}`, exact: true }).click();
    await line(WAITING).waitFor();
    await until("the line to leave the waiting list", async () => (await sheet().locator('section[aria-label="Waiting for you"]').count()) === 0);
    await closeMemory();
    await newChat();
    await say("NBASK what do you know about my tea and my work and the language");
    await agent.getByText("Here is what I know.").first().waitFor();
    await idle();
    req = sent();
    assert.ok(req.includes("reply in French"), "after keep, the line is in what the model is sent");

    // Edit a line: the new text persists across a reload.
    await openMemory();
    await sheet().getByRole("button", { name: `Edit: ${INFERRED}`, exact: true }).click();
    const field = sheet().locator("li.nb-line input, li.nb-line textarea").first();
    await field.fill(REWRITTEN);
    await field.press("Enter");
    await line(REWRITTEN).waitFor();
    assert.equal(await line(REWRITTEN).getAttribute("data-said"), "rewrote", "an edited line reads as rewritten by the person");
    await openShell();
    await openAgent();
    await openMemory();
    await line(REWRITTEN).waitFor();
    assert.equal(await sheet().getByText(INFERRED, { exact: true }).count(), 0, "the old words are gone after a reload");

    // Strike one out: it moves under Struck out and the model is no longer sent it.
    await sheet().getByRole("button", { name: `Strike out: ${YOU}`, exact: true }).click();
    const struck = sheet().locator('section[aria-label="Struck out"] li.nb-line', { hasText: YOU });
    await struck.waitFor();
    assert.ok(await struck.evaluate((e) => e.classList.contains("struck")));
    await closeMemory();
    await newChat();
    await say("NBASK what do you know about my tea and my work and the language");
    await agent.getByText("Here is what I know.").first().waitFor();
    await idle();
    req = sent();
    assert.ok(!req.includes("green tea in the morning"), "a struck-out line is not sent");
    assert.ok(req.includes("Rust on the data team"), "the edited line is sent with its new words");

    // Forget one: gone.
    await openMemory();
    await sheet().getByRole("button", { name: `Forget: ${REWRITTEN}`, exact: true }).click();
    await until("the line to be gone", async () => (await sheet().locator("li.nb-line", { hasText: REWRITTEN }).count()) === 0);
    await snap(page, "labs-app-agent-notebook-forgotten");

    // The host call an edit or forget makes fails: the notebook says why, instead of failing silently.
    // Chrome logs the failed request as a console error; that is expected in this step only.
    const harnessListeners = page.listeners("console");
    for (const l of harnessListeners) page.off("console", l);
    let writes = 0;
    const alert = () => sheet().locator('[role="alert"]');
    const WRITE = /\/cap\/storage\.(kv|person)\/(?!get|list|keys|changes)/;
    const refused = /^500 POST \/api\/v1\/cap\/storage\.(kv|person)\//;
    t.planned.push(refused);
    try {
      await page.route(WRITE, (route) => {
        writes++;
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "storage is unavailable" } }) });
      });
      await sheet().getByRole("button", { name: `Edit: ${WAITING}`, exact: true }).click();
      const editField = sheet().locator("li.nb-line input, li.nb-line textarea").first();
      await editField.fill(SPANISH);
      await editField.press("Enter");
      await alert().first().waitFor();
      assert.ok(writes > 0, "the edit made a write call to the host");
      const why = (await text(alert().first())).trim();
      t.trace("edit failure notice:", why);
      assert.match(why, /storage is unavailable|could not|couldn't|failed|unavailable/i, "the notebook says why the edit could not be saved");
      await snap(page, "labs-app-agent-notebook-edit-failed");
      await sheet().locator("li.nb-line").getByRole("button", { name: "Cancel", exact: true }).click();
      await line(WAITING).waitFor();
      assert.equal(await sheet().getByText(SPANISH).count(), 0, "a failed edit leaves the old words");

      // Forgetting fails the same way, out loud.
      const before = writes;
      await sheet().getByRole("button", { name: `Forget: ${WAITING}`, exact: true }).click();
      await until("the forget to reach the host", async () => writes > before);
      await until("the forget failure to be shown", async () => (await alert().count()) > 0);
      const why2 = (await text(alert().first())).trim();
      t.trace("forget failure notice:", why2);
      assert.match(why2, /storage is unavailable|could not|couldn't|failed|unavailable/i, "the notebook says why the line could not be forgotten");
      assert.equal(await line(WAITING).count(), 1, "a failed forget leaves the line");
      await snap(page, "labs-app-agent-notebook-forget-failed");
    } finally {
      await page.unroute(WRITE);
      t.planned.splice(t.planned.indexOf(refused), 1);
    }

    // Unrouted, the same edit goes through.
    await sheet().getByRole("button", { name: `Edit: ${WAITING}`, exact: true }).click();
    const again = sheet().locator("li.nb-line input, li.nb-line textarea").first();
    await again.fill(SPANISH);
    await again.press("Enter");
    await line(SPANISH).waitFor();
    for (const l of harnessListeners) page.on("console", l);

    // Reload: the lines are as they were left.
    await openShell();
    await openAgent();
    await openMemory();
    await line(SPANISH).waitFor();
    assert.equal(await sheet().locator('section[aria-label="Struck out"] li.nb-line', { hasText: YOU }).count(), 1, "the struck line is still struck after a reload");
    assert.equal(await sheet().locator("li.nb-line", { hasText: REWRITTEN }).count(), 0, "the forgotten line is still gone after a reload");
    quiet("notebook");
    await closeMemory();

    // Off again: the tab is gone.
    await setLab("notebook", "labsNotebook", false);
    await openAgent();
    await openMemory();
    await sheet().getByRole("tab", { name: /^Notes/ }).waitFor();
    assert.equal(await nbTab().count(), 0, "off again: Memory has no Notebook tab");
    assert.equal((await agentSettings()).labsNotebook, false);
    await closeMemory();
  });
}
