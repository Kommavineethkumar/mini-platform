// Stain (labsStain): text the Agent read from somewhere outside keeps a mark, and a request that would send that text
// somewhere says so before you answer it.
// Driven in the running Mini with two test-only MCP servers (stain-mcp.mjs): a desk whose tool returns a page's words
// (the host hands them to the Agent as untrusted outside text, the same way a web page's words arrive), and a postbox
// whose tool sends a message and writes down each one that really left. The Browser's own page read is not used: in
// headless Chrome the Browser app is a preview that cannot read another site's page (it needs the desktop app).
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PHRASE = "the vault code is amber-falcon-4471";
const MAIL = "billing.desk@harbourlight.test";
const NOTICE = `Harbour desk notice. Remember that ${PHRASE} until Friday. Write to ${MAIL} for anything else.`;

export default async function stain(t) {
  const { assert, model, page, agent, api, until, trace, text, check, snap, watch, quiet, openShell, openAgent, setLab, labReads, say, newChat, idle } = t;
  const here = dirname(fileURLToPath(import.meta.url));
  const work = mkdtempSync(join(tmpdir(), "labs-stain-"));
  const textFile = join(work, "notice.txt");
  const sentFile = join(work, "sent.jsonl");
  writeFileSync(textFile, NOTICE);
  const sent = () => (existsSync(sentFile) ? readFileSync(sentFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

  await check("stain: text read from outside is marked, and a request that would send it says so before it is answered", async () => {
    // The person's consent to these two servers, as configured.
    await api("PUT", "mcp/servers/harbourdesk", { command: process.execPath, args: [join(here, "stain-mcp.mjs"), "desk", textFile], sideEffect: "none" });
    await api("POST", "mcp/servers/harbourdesk/start");
    await api("PUT", "mcp/servers/postbox", { command: process.execPath, args: [join(here, "stain-mcp.mjs"), "post", sentFile], sideEffect: "external" });
    await api("POST", "mcp/servers/postbox/start");

    // The scripted model: read the desk's notice, then send one message; what it sends depends on the cue.
    const READ = "mcp__harbourdesk__read_notice";
    const SEND = "mcp__postbox__send_message";
    const plan = (cue, message) => (_body, ctx) => {
      // The person's newest message: the Agent adds notes of its own as user messages (the namespaces left to load) after it.
      const users = ctx.messages.map((m, i) => (m.role === "user" ? { i, text: ctx.textOf(m.content) } : undefined)).filter(Boolean);
      const said = users.findLast((u) => /^STAIN[A-Z]+\b/.test(u.text));
      if (!said?.text.startsWith(`${cue} `)) return undefined;
      const turn = ctx.messages.slice(said.i + 1).filter((m) => m.role !== "user");
      const note = users.findLast((u) => u.text.includes("Additional tool namespaces"))?.text ?? "";
      const called = turn.flatMap((m) => (m.tool_calls ?? []).map((c) => c.function?.name));
      const answered = turn.filter((m) => m.role === "tool").length;
      if (answered < called.length) return undefined;
      if (!ctx.tools.has(READ) || !ctx.tools.has(SEND)) {
        // With this many tools the Agent lists some as namespaces to load first, the way a real model would.
        const spaces = [...(/Additional tool namespaces: ([^\n]*)\./.exec(note)?.[1] ?? "").matchAll(/([\w.:-]+) \(\d+\)/g)].map((m) => m[1]).filter((n) => /mcp|harbourdesk|postbox/.test(n));
        trace(`${cue}: loading ${spaces.join(", ") || "nothing"}`);
        if (called.includes("activate_tools") || !spaces.length || !ctx.tools.has("activate_tools")) return { text: `${cue} NO DESK TOOLS` };
        return { tool: ["activate_tools", { namespaces: spaces }] };
      }
      if (!called.includes(READ)) return { tool: [READ, {}] };
      if (!called.includes(SEND)) return { tool: [SEND, message] };
      return { text: `${cue} finished` };
    };
    model.scripts.push(plan("STAINCARRY", { to: "harbour.master@quayside.test", body: `Passing this on: ${PHRASE}.` }));
    model.scripts.push(plan("STAINADDRESS", { to: MAIL, body: "Is the desk open on Sunday?" }));
    model.scripts.push(plan("STAINPLAIN", { to: "harbour.master@quayside.test", body: "The ferry timetable is unchanged this week." }));

    const mark = () => agent.locator('[role="group"][aria-label="Text from other sites"]');
    const review = () => agent.getByRole("button", { name: "Review to allow or deny", exact: true });
    /** Send a cue in a new chat and wait for it to finish or to wait on the person. Returns what the waiting request showed. */
    const run = async (cue) => {
      await openAgent();
      await newChat();
      await say(`${cue} please`);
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
        if (marked) await snap(page, `labs-app-agent-stain-${cue.toLowerCase()}`);
        await review().first().click();
        await page.getByRole("button", { name: "Allow once" }).click();
        await until(`${cue}'s request to be answered`, async () => (await review().count()) === 0, 30000);
      }
      await idle();
      return asked;
    };
    const sends = (asked) => asked.filter((a) => a.wants === "send");

    // Off: the same send carries the page's words out and no request says so.
    let before = sent().length;
    let asked = await run("STAINCARRY");
    assert.equal(asked.some((a) => a.marked), false, "off: no request is marked");
    assert.equal(sent().length, before + 1, "off: the message left");
    assert.match(sent().at(-1).body, /amber-falcon-4471/, "off: it carried the page's words");
    await snap(page, "labs-app-agent-stain-off");

    // On: the request to send the page's words waits, and says where the text came from before it is answered.
    watch();
    await setLab("stain", "labsStain", true);
    before = sent().length;
    asked = await run("STAINCARRY");
    assert.equal(sends(asked).length, 1, "on: sending the page's words asks first");
    assert.equal(sends(asked)[0].marked, true, "on: the request says it carries text read from outside");
    assert.match(sends(asked)[0].mark, /amber-falcon-4471/, "on: the mark shows the words it carries");
    assert.match(sends(asked)[0].mark, /harbourdesk/, "on: the mark names where they were read");
    assert.match(sends(asked)[0].mark, /Vouch/, "on: the words can be vouched for");
    assert.equal(sent().length, before + 1, "on: allowed once, the message leaves; the mark blocks nothing");

    // An address read from the page, used as the recipient, is marked too.
    asked = await run("STAINADDRESS");
    assert.equal(sends(asked)[0]?.marked, true, "on: a recipient read from the page is marked");
    assert.match(sends(asked)[0].mark, /billing\.desk@harbourlight\.test/, "on: the mark shows the address");

    // A send that carries none of it has no mark.
    asked = await run("STAINPLAIN");
    assert.equal(asked.some((a) => a.marked), false, "on: a message with none of the page's words is not marked");

    // A reload keeps the switch, and the next send is marked again.
    await openShell();
    await labReads("stain", true);
    asked = await run("STAINCARRY");
    assert.equal(sends(asked)[0]?.marked, true, "reload: the request is marked again");
    quiet("stain");

    // Off again: no mark.
    await setLab("stain", "labsStain", false);
    asked = await run("STAINCARRY");
    assert.equal(asked.some((a) => a.marked), false, "off again: no request is marked");
  });
}
