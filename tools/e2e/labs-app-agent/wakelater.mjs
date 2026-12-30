// Wake me later (labsWakeLater): a bot can set its own next run, with a note to itself; it runs under the same rules as its schedules.
// Driven in the running Mini: a bot made in the Agent, the scripted model calling the bot's own wake tools, Bot Studio's
// Automation tab, and the host's schedule list (read and fired through the `schedule` capability, as the Agent itself).

const NOTE = "WAKENOTE look at the harbour build again";
const SECOND = "WAKENOTE ring the south quay";

export default async function wakelater(t) {
  const { assert, AGENT, model, page, agent, api, until, trace, check, snap, watch, quiet, openAgent, setLab, labReads, say, idle } = t;

  await check("wakelater: a bot sets its own next run with a note, it shows in Bot Studio and on the host, fires once, and can be cancelled", async () => {
    // The scripted bot: sets, lists or cancels a wake-up when asked, if it was offered the tool at all.
    const wake = (cue, name, input, done) => (_body, ctx) => {
      // The person's newest message: the Agent adds notes of its own as user messages (the namespaces left to load) after it.
      const at = ctx.messages.findLastIndex((m) => m.role === "user" && /^WAKE[A-Z]+\b/.test(ctx.textOf(m.content)));
      if (at < 0 || !ctx.textOf(ctx.messages[at].content).startsWith(`${cue} `)) return undefined;
      const last = ctx.messages.slice(at + 1).findLast((m) => m.role === "tool");
      if (last) return { text: `${done} ${String(ctx.textOf(last.content)).slice(0, 300)}` };
      if (!ctx.tools.has(name)) return { text: "NO WAKE TOOL OFFERED" };
      return { tool: [name, input] };
    };
    model.scripts.push(wake("WAKEME", "bot_wake_set", { inMinutes: 5, note: NOTE }, "Wake set."));  // 5 minutes is the soonest a bot may ask for
    model.scripts.push(wake("WAKETWO", "bot_wake_set", { inMinutes: 45, note: SECOND }, "Second set."));
    model.scripts.push(wake("WAKELIST", "bot_wake_list", {}, "Listed:"));

    const token = (await api("POST", `apps/${AGENT}/token`, { instance: "labs-wakelater" })).token;
    const hostWakes = async () => {
      const out = await api("POST", "cap/schedule/list", {}, token);
      return (out.schedules ?? []).filter((s) => /Wake-up it set/.test(s.label ?? ""));
    };
    const offered = () => (model.calls[model.calls.length - 1].tools ?? []).map((x) => x.function?.name).filter((n) => /^bot_wake_/.test(n));

    // What a check before this one left open (the Memory sheet of a failed notebook check) would cover the bot's menu.
    await t.openShell();
    const openBot = async () => {
      await openAgent();
      const show = agent.getByRole("button", { name: "Show chats", exact: true });
      if (await show.isVisible().catch(() => false)) await show.click();
      await agent.locator(".row button").filter({ hasText: "Waker" }).first().click();
      await agent.getByRole("button", { name: "More for Waker" }).first().waitFor();
    };
    const studio = () => agent.locator('[aria-label="Bot Studio"], [aria-label="Bot settings"]').first();
    const card = () => agent.locator('section[aria-label="Wake-ups it set"]');
    const openAutomation = async () => {
      await agent.getByRole("button", { name: "More for Waker" }).first().click();
      await agent.getByRole("menuitem", { name: "Open bot settings" }).click();
      await agent.getByRole("tab", { name: "Automation", exact: true }).click();
      await agent.locator(".bot-studio:visible .bs-grid").first().waitFor();
    };
    const closeStudio = async () => {
      await studio().getByRole("button", { name: "Close", exact: true }).first().click();
      await studio().waitFor({ state: "hidden" });
    };

    // Recipes is where a bot's routines live; Bot Studio's Automation tab asks it for them.
    await t.host.install("dev.mini.recipes");
    // A bot, made the way a person makes one.
    await openAgent();
    const show = agent.getByRole("button", { name: "Show chats", exact: true });
    if (await show.isVisible().catch(() => false)) await show.click();
    await agent.getByRole("button", { name: "More ways to start" }).click();
    await agent.getByRole("menuitem", { name: "New bot" }).click();
    const next = agent.getByRole("button", { name: "Next", exact: true });
    await next.click();
    await agent.getByLabel("Bot name").fill("Waker");
    await next.click();
    await agent.getByLabel("Role", { exact: true }).fill("Harbour watch");
    await agent.getByRole("button", { name: "Create bot" }).click();
    await agent.getByRole("button", { name: "More for Waker" }).first().waitFor();

    // Off: the bot is not offered the tools, Bot Studio has no wake-ups card, the host holds nothing.
    await say("WAKEME please");
    await agent.getByText("NO WAKE TOOL OFFERED").first().waitFor();
    await idle();
    assert.deepEqual(offered(), [], "off: no wake tools are offered to the bot");
    await openAutomation();
    assert.equal(await card().count(), 0, "off: Bot Studio has no wake-ups card");
    assert.equal((await hostWakes()).length, 0, "off: the host holds no wake-up");
    await snap(page, "labs-app-agent-wakelater-off");
    await closeStudio();

    // On: the bot sets one, with its note.
    watch();
    await setLab("wakelater", "labsWakeLater", true);
    await openBot();
    await say("WAKEME please");
    await agent.getByText(/Wake set\./).first().waitFor();
    await idle();
    assert.deepEqual(offered().sort(), ["bot_wake_cancel", "bot_wake_list", "bot_wake_set"], "on: the bot is offered its three wake tools");
    await until("the host to hold the wake-up", async () => (await hostWakes()).length === 1);
    const [entry] = await hostWakes();
    trace(`host entry: ${JSON.stringify(entry).slice(0, 500)}`);
    assert.equal(entry.action, "agent.bot.trigger.v1", "on: the host entry runs the bot the way its schedules do");
    assert.equal(entry.enabled, true, "on: the host entry is enabled");
    assert.ok(entry.nextAt > Date.now() + 3 * 60_000 && entry.nextAt < Date.now() + 7 * 60_000, `on: the host will fire it in about 5 minutes (next ${new Date(entry.nextAt).toISOString()})`);

    // It can read back what it set.
    await say("WAKELIST please");
    await agent.getByText(/Listed:/).first().waitFor();
    await idle();
    assert.match(JSON.stringify(model.calls[model.calls.length - 1].messages), /look at the harbour build again/, "on: the bot's list names its note");

    // Bot Studio shows it, with the note and the time.
    await openAutomation();
    await card().waitFor();
    assert.match(await t.text(card()), /look at the harbour build again/, "on: the card shows the note");
    assert.equal(await card().getByRole("button", { name: /^Cancel the wake-up at / }).count(), 1, "on: one wake-up, with a way to cancel it");
    await snap(page, "labs-app-agent-wakelater-on");
    await closeStudio();

    // A reload keeps it.
    await openBot();
    await openAutomation();
    await card().waitFor();
    assert.match(await t.text(card()), /look at the harbour build again/, "reload: the wake-up is still listed");
    await closeStudio();

    // Run now, by hand (what the shell's Schedule page does): the bot runs with its own note, and the wake-up stays to fire at its time.
    const before = model.calls.length;
    const noted = (from) => model.calls.slice(from).some((c) => /look at the harbour build again/.test(JSON.stringify(c.messages.filter((m) => m.role === "user").slice(-1))));
    const ran = await api("POST", "cap/schedule/run", { id: entry.id }, token);
    assert.equal(ran.started, true, "the host starts the wake-up's run");
    await until("the bot to run on its wake-up, by hand", async () => noted(before), 60000);
    await idle();
    assert.equal((await hostWakes()).length, 1, "a run by hand does not spend the wake-up");

    // The host fires it at its own time: the bot runs with its note, once, and the wake-up is spent.
    const mid = model.calls.length;
    trace(`waiting for the host to fire the wake-up at ${new Date(entry.nextAt).toISOString()}`);
    await until("the host to fire the wake-up at its time", async () => noted(mid), 8 * 60_000);
    await until("the fired wake-up to leave the host", async () => (await hostWakes()).length === 0, 30000);
    await idle();
    const spent = model.calls.length;
    await t.delay(5000);
    assert.equal(model.calls.length, spent, "the wake-up runs the bot once");
    await openBot();
    await openAutomation();
    await card().waitFor();
    await until("the card to say none are waiting", async () => /No wake-ups waiting\./.test(await t.text(card())));
    await snap(page, "labs-app-agent-wakelater-fired");
    await closeStudio();

    // Another, cancelled from the card: gone from the list and from the host.
    await say("WAKETWO please");
    await agent.getByText(/Second set\./).first().waitFor();
    await idle();
    await until("the host to hold the second wake-up", async () => (await hostWakes()).length === 1);
    await openAutomation();
    await card().getByText(/ring the south quay/).first().waitFor();
    await card().getByRole("button", { name: /^Cancel the wake-up at / }).click();
    await until("the card to empty after Cancel", async () => /No wake-ups waiting\./.test(await t.text(card())));
    await until("the cancelled wake-up to leave the host", async () => (await hostWakes()).length === 0);
    await closeStudio();

    // A third is left waiting, to see what turning the lab off does to it.
    await say("WAKEME please");
    await agent.getByText(/Wake set\./).nth(1).waitFor();
    await idle();
    await until("the host to hold the third wake-up", async () => (await hostWakes()).length === 1);
    quiet("wakelater");

    // Off again: the wake-up leaves the host at once, and the bot gets no tools and no card.
    await setLab("wakelater", "labsWakeLater", false);
    await labReads("wakelater", false);
    await until("the host to drop the wake-up of a lab that is off", async () => (await hostWakes()).length === 0, 30000);
    await openBot();
    await say("WAKEME please");
    await agent.getByText("NO WAKE TOOL OFFERED").nth(1).waitFor();
    await idle();
    assert.deepEqual(offered(), [], "off again: no wake tools are offered");
    await openAutomation();
    assert.equal(await card().count(), 0, "off again: the card is gone");
    await closeStudio();
  });
}
