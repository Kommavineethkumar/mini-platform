// Lab "zoom" (labsZoom): pinch the Agent's chat and its long replies shorten in place, the steps fold away, code stays.
// The shortening is the host's `condense/text`, which asks the user's model (the scripted one here) with a system prompt
// that starts "You shorten text"; this file answers that call, and the replies it asks about, with its own cue words.
export default async function (t) {
  const { assert, agent, page, model, until, delay, text, trace } = t;

  // The replies the script gives: one long one with a short code block (shortened, the code kept), one whose code block is
  // longer than the 600 characters a shortening can keep word for word (never shortened).
  const SHORT_CODE = 'const tide = (hour) => (hour < 12 ? "in" : "out");';
  const LONG_PARAS = [
    "ZOOMLONG: here is the harbour report you asked for, in three parts, so that there is plenty of text worth shortening here.",
    "First, the harbour: boats come in on the morning tide, unload at the north quay, and leave again before the wind turns in the afternoon, which is why the market opens early and closes by two.",
    "Second, the code that must stay word for word:",
    "Third, the hill road: it is closed in winter after the first snow, reopens when the council has cleared the two hairpins, and is the only way to the upper village when the ferry is not running.",
  ];
  const BIG_CODE = Array.from({ length: 24 }, (_, i) => `const line${i} = compute(${i}, "a fairly long literal so the block is big");`).join("\n");
  assert.ok(BIG_CODE.length > 700, "the big code block is over the 600 characters a shortening can keep");
  const BIG_PARAS = [
    "ZOOMBIG: this reply carries a long block of code, and a good deal of text around it that a shortening would otherwise cut down to size.",
    "The listing below is the whole routine, shown here so that you can paste it as it is into your own file without changing anything at all in it.",
  ];
  const longReply = `${LONG_PARAS[0]}\n\n${LONG_PARAS[1]}\n\n${LONG_PARAS[2]}\n\n\`\`\`js\n${SHORT_CODE}\n\`\`\`\n\n${LONG_PARAS[3]}`;
  const bigReply = `${BIG_PARAS[0]}\n\n\`\`\`js\n${BIG_CODE}\n\`\`\`\n\n${BIG_PARAS[1]}`;
  const SHORT_ANSWER = `ZSHORTENED harbour boats land at the north quay on the morning tide. ${SHORT_CODE} The hill road shuts in winter.`;
  const LINE_ANSWER = "ZONELINE The harbour report: boats, a tide rule, and a winter road closure.";

  let tools = [];
  const cue = (messages, textOf, re) => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user" && re.test(textOf(messages[i].content))) return i;
    return -1;
  };
  t.model.scripts.push((body, { textOf, tools: has, messages }) => {
    // The host asking the model to shorten a reply (condense/text -> model/complete).
    if (JSON.stringify(body.messages ?? []).includes("You shorten text so it takes less room")) {
      return { text: /one plain sentence/.test(JSON.stringify(body.messages)) ? LINE_ANSWER : SHORT_ANSWER };
    }
    if (tools.length === 0) tools = [...has];
    const big = cue(messages, textOf, /\bZOOMBIG\b/);
    const long = cue(messages, textOf, /\bZOOMLONG\b/);
    if (big < 0 && long < 0) return undefined;
    if (big > long) return { text: bigReply };
    // A step before the long reply, so that there is something for the shortened chat to fold away.
    const called = (name) => messages.slice(long + 1).some((m) => m.tool_calls?.some((c) => c.function?.name === name));
    if (!called("notes__list__v1")) {
      if (has.has("notes__list__v1")) return { tool: ["notes__list__v1", {}] };
      if (!called("activate_tools") && has.has("activate_tools")) return { tool: ["activate_tools", { namespaces: ["notes"] }] };
    }
    return { text: longReply };
  });

  const condenseCalls = () => model.calls.filter((b) => JSON.stringify(b.messages ?? []).includes("You shorten text so it takes less room")).length;
  const tablist = () => agent.getByRole("tablist", { name: "Reply length" });
  const tab = (name) => tablist().getByRole("tab", { name, exact: true });
  const stepsToggle = () => agent.locator("button.steps-toggle");

  /** A pinch the way Chromium delivers a trackpad pinch: wheel events with Control held, over the chat. deltaY > 0 pinches in. */
  async function pinch(deltaY) {
    const box = await page.locator(`${t.frameSel}:visible`).first().boundingBox();
    assert.ok(box, "the Agent frame has a box");
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.45);
    await page.keyboard.down("Control");
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, deltaY / 4); await delay(20); }
    await page.keyboard.up("Control");
    await delay(450); // a pinch ends after 320 ms without movement; the next one is a new gesture
  }
  const reply = (p) => agent.getByText(p, { exact: true });
  const expectFull = async (why) => {
    for (const p of [LONG_PARAS[0], LONG_PARAS[1], LONG_PARAS[2], LONG_PARAS[3], BIG_PARAS[0], BIG_PARAS[1]]) {
      assert.equal(await reply(p).count(), 1, `${why}: the original paragraph shows exactly as written: ${p.slice(0, 30)}`);
    }
    assert.equal(await agent.locator(".zoom-shrunk").count(), 0, `${why}: nothing is shortened`);
  };
  const bigCodeIntact = async (why) => {
    const code = await agent.locator("pre", { hasText: "const line0 = compute(0," }).first().textContent();
    assert.equal((code ?? "").trim(), BIG_CODE, `${why}: the long code block is exactly as written`);
    assert.equal(await reply(BIG_PARAS[0]).count(), 1, `${why}: the text around the long code block is as written`);
  };

  // The conversation as stored: the Agent's own storage through its token (its chats and runs).
  async function stored() {
    const { token } = await t.api("POST", `apps/${t.AGENT}/token`, {});
    const listed = await t.api("POST", "cap/storage.kv/list", { prefix: "" }, token);
    trace("storage.kv/list ->", JSON.stringify(listed).slice(0, 300));
    const keys = (Array.isArray(listed) ? listed : listed.keys ?? listed.items ?? []).map((k) => (typeof k === "string" ? k : k.key)).filter((k) => /^(conv|run):|^conversations$/.test(k)).sort();
    const out = {};
    for (const key of keys) out[key] = await t.api("POST", "cap/storage.kv/get", { key }, token);
    assert.ok(keys.some((k) => k.startsWith("conv:")) && keys.some((k) => k.startsWith("run:")), `the chat and its runs are stored: ${keys.join(",")}`);
    return JSON.stringify(out);
  }

  await t.check("zoom: a pinch shortens the long replies in place with your model, folds the steps, keeps code word for word, and changes nothing stored", async () => {
    await t.openAgent();
    await t.newChat();
    await t.say("ZOOMLONG tell me about the harbour");
    await t.idle();
    await t.say("ZOOMBIG show me the code");
    await t.idle();
    
    await reply(BIG_PARAS[1]).waitFor();
    await expectFull("off");

    // 1. off: no length switch, a pinch changes nothing.
    assert.equal(await tablist().count(), 0, "off: no length switch");
    const asked = condenseCalls();
    await pinch(160);
    assert.equal(await tablist().count(), 0, "off: still no length switch after a pinch");
    await expectFull("off, after a pinch");
    assert.equal(condenseCalls(), asked, "off: the model was not asked to shorten anything");
    const before = await stored();

    // 2. on
    t.watch();
    await t.setLab("zoom", "labsZoom", true);
    await t.openAgent();
    await reply(BIG_PARAS[1]).waitFor();
    await tablist().waitFor();
    assert.equal(await tab("Full").getAttribute("aria-selected"), "true", "on: the chat starts at Full");
    await expectFull("on, at Full");
    if (await stepsToggle().first().getAttribute("aria-expanded") === "false") await stepsToggle().first().click();
    assert.equal(await stepsToggle().first().getAttribute("aria-expanded"), "true", "on, Full: the steps can be opened");

    await pinch(160);
    await until("the chat reads Short", async () => (await tab("Short").getAttribute("aria-selected")) === "true");
    const shrunk = agent.locator('.zoom-shrunk[data-level="short"]');
    await shrunk.first().waitFor();
    assert.equal(await shrunk.count(), 1, "on, Short: the long reply (only it) is shortened in place");
    assert.equal((await text(shrunk.first().locator(".zoom-sr"))).trim(), SHORT_ANSWER, "on, Short: the text shown is what your model answered");
    assert.ok((await text(shrunk.first().locator(".zoom-sr"))).includes(SHORT_CODE), "on, Short: the short code stays word for word");
    assert.equal(await reply(LONG_PARAS[1]).count(), 0, "on, Short: the long paragraphs are replaced by the short text");
    await bigCodeIntact("on, Short");
    assert.equal(await stepsToggle().first().getAttribute("aria-expanded"), "false", "on, Short: the steps fold away");
    await t.snap(page, "labs-app-agent-zoom-short");

    await pinch(160);
    await until("the chat reads One line", async () => (await tab("One line").getAttribute("aria-selected")) === "true");
    const line = agent.locator('.zoom-shrunk[data-level="line"]');
    await line.first().waitFor();
    assert.equal((await text(line.first().locator(".zoom-sr"))).trim(), LINE_ANSWER, "on, One line: one line for the long reply");
    await bigCodeIntact("on, One line");
    await t.snap(page, "labs-app-agent-zoom-line");

    // Pinching further does nothing; spreading goes back, step by step, to the original text.
    await pinch(160);
    assert.equal(await tab("One line").getAttribute("aria-selected"), "true", "on: no level past One line");
    await pinch(-160);
    await until("the chat reads Short again", async () => (await tab("Short").getAttribute("aria-selected")) === "true");
    await pinch(-160);
    await until("the chat reads Full again", async () => (await tab("Full").getAttribute("aria-selected")) === "true");
    await expectFull("on, spread back");
    await bigCodeIntact("on, spread back");
    assert.equal(await stepsToggle().first().getAttribute("aria-expanded"), "false", "on, Full: steps of completed runs return to their folded default");

    // The length switch: buttons and arrow keys.
    await tab("Short").click();
    await agent.locator('.zoom-shrunk[data-level="short"]').first().waitFor();
    await tab("Short").focus();
    await page.keyboard.press("ArrowRight");
    await until("the arrow key moves to One line", async () => (await tab("One line").getAttribute("aria-selected")) === "true");
    await agent.locator('.zoom-shrunk[data-level="line"]').first().waitFor();
    await tab("One line").focus();
    await page.keyboard.press("ArrowLeft");
    await until("the arrow key moves back to Short", async () => (await tab("Short").getAttribute("aria-selected")) === "true");
    await tab("Full").click();
    await expectFull("on, switch at Full");

    assert.equal(await stored(), before, "the stored conversation is the same after shortening and spreading");
    assert.ok(condenseCalls() >= 2, "the model was asked to shorten (short and line)");

    // 3. a reload: the level starts at Full again, the switch and the pinch still work.
    await tab("Short").click();
    await agent.locator('.zoom-shrunk[data-level="short"]').first().waitFor();
    await t.openShell();
    await t.labReads("zoom", true);
    await t.openAgent();
    await reply(BIG_PARAS[1]).waitFor();
    await tablist().waitFor();
    assert.equal(await tab("Full").getAttribute("aria-selected"), "true", "after a reload: every chat opens at Full");
    await expectFull("after a reload");
    await pinch(160);
    await agent.locator('.zoom-shrunk[data-level="short"]').first().waitFor();
    assert.equal((await text(agent.locator('.zoom-shrunk[data-level="short"] .zoom-sr').first())).trim(), SHORT_ANSWER, "after a reload: a pinch shortens again");
    assert.equal(await stored(), before, "the stored conversation is still the same after a reload");
    t.quiet("zoom");

    // 4. off again.
    await t.setLab("zoom", "labsZoom", false);
    await t.openAgent();
    await reply(BIG_PARAS[1]).waitFor();
    assert.equal(await tablist().count(), 0, "off again: the length switch is gone");
    await expectFull("off again");
    const asked2 = condenseCalls();
    await pinch(160);
    await expectFull("off again, after a pinch");
    assert.equal(condenseCalls(), asked2, "off again: a pinch asks the model for nothing");
  });
}
