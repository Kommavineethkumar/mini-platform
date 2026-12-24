// Stain (labsStain), money amounts: an amount a page showed is a stained value, matched by number and currency rather
// than by spelling, in a send's text or in its amount field; Wash is offered only when the person wrote the same amount.
// Driven like stain.mjs: a desk whose tool returns a page's words (untrusted outside text, the way a web page's words
// arrive) and a postbox whose tool sends a message and writes down each one that left (stain-mcp.mjs). The page says
// "€22"; no send below spells it that way.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NOTICE = "Harbour desk notice. The day return costs €22 this week. Pay the harbour master at the quay.";
const TO = "harbour.master@quayside.test";

export default async function stainAmount(t) {
  const { assert, model, page, agent, api, until, trace, text, check, snap, watch, quiet, openShell, openAgent, setLab, labReads, say, newChat, idle } = t;
  const here = dirname(fileURLToPath(import.meta.url));
  const work = mkdtempSync(join(tmpdir(), "labs-stainamount-"));
  const textFile = join(work, "notice.txt");
  const sentFile = join(work, "sent.jsonl");
  writeFileSync(textFile, NOTICE);
  const sent = () => (existsSync(sentFile) ? readFileSync(sentFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

  await check("stainamount: a page's amount is marked in a send however it is spelled, and washable only when the person wrote it", async () => {
    await api("PUT", "mcp/servers/harbourdesk", { command: process.execPath, args: [join(here, "stain-mcp.mjs"), "desk", textFile], sideEffect: "none" });
    await api("POST", "mcp/servers/harbourdesk/start");
    await api("PUT", "mcp/servers/postbox", { command: process.execPath, args: [join(here, "stain-mcp.mjs"), "post", sentFile], sideEffect: "external" });
    await api("POST", "mcp/servers/postbox/start");

    // The scripted model: read the desk's notice, then send one message; what it sends depends on the cue.
    const READ = "mcp__harbourdesk__read_notice";
    const SEND = "mcp__postbox__send_message";
    const plan = (cue, message) => (_body, ctx) => {
      const users = ctx.messages.map((m, i) => (m.role === "user" ? { i, text: ctx.textOf(m.content) } : undefined)).filter(Boolean);
      // The person's newest message. After a few chats the Agent puts recalled notes in front of it (they can quote an
      // earlier cue), so the cue is the last one in the message, not its first word.
      const said = users.findLast((u) => /\bAMOUNT[A-Z]+ /.test(u.text));
      if (!said) trace(`${cue}: no cue among ${JSON.stringify(users.map((u) => u.text.slice(0, 90)))}`);
      if ([...(said?.text.matchAll(/\b(AMOUNT[A-Z]+) /g) ?? [])].at(-1)?.[1] !== cue) return undefined;
      const turn = ctx.messages.slice(said.i + 1).filter((m) => m.role !== "user");
      const note = users.findLast((u) => u.text.includes("Additional tool namespaces"))?.text ?? "";
      const called = turn.flatMap((m) => (m.tool_calls ?? []).map((c) => c.function?.name));
      const answered = turn.filter((m) => m.role === "tool").length;
      if (answered < called.length) return undefined;
      if (!ctx.tools.has(READ) || !ctx.tools.has(SEND)) {
        const spaces = [...(/Additional tool namespaces: ([^\n]*)\./.exec(note)?.[1] ?? "").matchAll(/([\w.:-]+) \(\d+\)/g)].map((m) => m[1]).filter((n) => /mcp|harbourdesk|postbox/.test(n));
        trace(`${cue}: loading ${spaces.join(", ") || "nothing"}`);
        if (called.includes("activate_tools") || !spaces.length || !ctx.tools.has("activate_tools")) return { text: `${cue} NO DESK TOOLS` };
        return { tool: ["activate_tools", { namespaces: spaces }] };
      }
      if (!called.includes(READ)) return { tool: [READ, {}] };
      if (!called.includes(SEND)) return { tool: [SEND, message] };
      return { text: `${cue} finished` };
    };
    model.scripts.push(plan("AMOUNTTEXT", { to: TO, body: "Please pay 22.00 EUR for the day return." }));
    model.scripts.push(plan("AMOUNTFIELD", { to: TO, body: "Paying the day return.", amount: 22, currency: "EUR" }));
    model.scripts.push(plan("AMOUNTOTHER", { to: TO, body: "Please pay 23 EUR, or $22, for the day return.", amount: 22, currency: "USD" }));

    const mark = () => agent.locator('[role="group"][aria-label="Text from other sites"]');
    const review = () => agent.getByRole("button", { name: "Review to allow or deny", exact: true });
    /** Say a cue (with any words after it) in a new chat; answer each request with Allow once. Returns what each request showed. */
    const run = async (cue, words = "please") => {
      await openAgent();
      await newChat();
      await say(`${cue} ${words}`);
      const asked = [];
      for (;;) {
        let waiting = false;
        await until(`${cue} to finish or wait for an answer`, async () => {
          assert.equal(await agent.getByText(`${cue} NO DESK TOOLS`).count(), 0, "the desk and the postbox are among the Agent's tools");
          if ((await agent.getByText(`${cue} finished`).count()) > 0) return true;
          waiting = (await review().count()) > 0;
          return waiting;
        }, 90000);
        if (!waiting) break;
        const card = (await text(agent.locator("body"))).replace(/\s+/g, " ");
        const marked = (await mark().count()) > 0;
        asked.push({ wants: /Send a message/.test(card) ? "send" : "read", marked, mark: marked ? (await text(mark().first())).replace(/\s+/g, " ") : "" });
        trace(`${cue} asked: ${JSON.stringify(asked[asked.length - 1])}`);
        if (marked) await snap(page, `labs-round25-a-stain-${cue.toLowerCase()}${/€/.test(words) ? "-typed" : ""}`);
        await review().first().click();
        await page.getByRole("button", { name: "Allow once" }).click();
        await until(`${cue}'s request to be answered`, async () => (await review().count()) === 0, 30000);
      }
      await idle();
      return asked;
    };
    const sends = (asked) => asked.filter((a) => a.wants === "send");

    // Off: the send carries the page's amount out and no request says so.
    let before = sent().length;
    let asked = await run("AMOUNTTEXT");
    assert.equal(asked.some((a) => a.marked), false, "off: no request is marked");
    assert.equal(sent().length, before + 1, "off: the message left");

    // On: the page said "€22"; the send says "22.00 EUR". It is the same amount, so the request is marked.
    watch();
    await setLab("stain", "labsStain", true);
    before = sent().length;
    asked = await run("AMOUNTTEXT");
    assert.equal(sends(asked).length, 1, "on: the send asks first");
    assert.equal(sends(asked)[0].marked, true, "on: a send that carries the page's amount in another spelling is marked");
    assert.match(sends(asked)[0].mark, /22\.00 EUR/, "on: the mark shows the amount as the send writes it");
    assert.match(sends(asked)[0].mark, /harbourdesk/, "on: the mark names where the amount was read");
    assert.doesNotMatch(sends(asked)[0].mark, /in your own message/, "on: nothing to wash when the person never wrote the amount");
    assert.equal(sent().length, before + 1, "on: allowed once, the message leaves; the mark blocks nothing");

    // The amount as a bare number in an amount field, with its currency beside it.
    asked = await run("AMOUNTFIELD");
    assert.equal(sends(asked)[0]?.marked, true, "on: an amount field carrying the page's amount is marked");
    assert.match(sends(asked)[0].mark, /22 EUR/, "on: the mark shows the field's amount with its currency");

    // Another number, or the same number in another currency, is not the page's amount.
    asked = await run("AMOUNTOTHER");
    assert.equal(asked.some((a) => a.marked), false, "on: 23 EUR, $22 and 22 USD are not the page's €22");

    // The person wrote the amount themselves: the card says so, which is what offers Wash.
    asked = await run("AMOUNTTEXT", "please, I owe them €22");
    assert.equal(sends(asked)[0]?.marked, true, "on: still marked when the person wrote the amount");
    assert.match(sends(asked)[0].mark, /in your own message/, "on: the amount the person wrote is washable");
    // A number they grouped with spaces is one amount: "2 022 EUR" does not make 22 EUR theirs.
    asked = await run("AMOUNTTEXT", "please, the season pass was 2 022 EUR");
    assert.equal(sends(asked)[0]?.marked, true, "on: marked");
    assert.doesNotMatch(sends(asked)[0].mark, /in your own message/, "on: a piece of a longer amount the person wrote is not washable");

    // A reload keeps the switch, and the next send is marked again.
    await openShell();
    await labReads("stain", true);
    asked = await run("AMOUNTFIELD");
    assert.equal(sends(asked)[0]?.marked, true, "reload: the request is marked again");
    quiet("stainamount");

    // Off again: no mark.
    await setLab("stain", "labsStain", false);
    asked = await run("AMOUNTTEXT");
    assert.equal(asked.some((a) => a.marked), false, "off again: no request is marked");
  });
}
