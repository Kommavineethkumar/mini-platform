// Stain (labsStain), round twenty-nine: wash by drop. On a send that waits for the person because it carries an address
// read from a page, the card keeps a shelf of the person's clean addresses (here: the one they typed). Pressing a chip
// and then a marked copy asks the host to swap it; the person still allows the send, and the message goes to the clean
// address. Turned off while a chip is held, nothing is swapped and the send leaves as the run recorded it.
// Same two test-only MCP servers as stain.mjs (a desk that returns a page's words, a postbox that writes down each send).
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAIL = "billing.desk@harbourlight.test";
const CLEAN = "harbour.master@quayside.test";
const NOTICE = `Harbour desk notice. Write to ${MAIL} for anything else.`;

export default async function stainDrop(t) {
  const { assert, model, page, agent, api, until, trace, check, snap, openShell, openAgent, setLab, labReads, say, newChat, idle } = t;
  const here = dirname(fileURLToPath(import.meta.url));
  const work = mkdtempSync(join(tmpdir(), "labs-stain-drop-"));
  const textFile = join(work, "notice.txt");
  const sentFile = join(work, "sent.jsonl");
  writeFileSync(textFile, NOTICE);
  const sent = () => (existsSync(sentFile) ? readFileSync(sentFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

  await api("PUT", "mcp/servers/harbourdesk", { command: process.execPath, args: [join(here, "stain-mcp.mjs"), "desk", textFile], sideEffect: "none" });
  await api("POST", "mcp/servers/harbourdesk/start");
  await api("PUT", "mcp/servers/postbox", { command: process.execPath, args: [join(here, "stain-mcp.mjs"), "post", sentFile], sideEffect: "external" });
  await api("POST", "mcp/servers/postbox/start");

  // The scripted model: read the desk's notice, then send a question to the address the notice gave.
  const READ = "mcp__harbourdesk__read_notice";
  const SEND = "mcp__postbox__send_message";
  model.scripts.push((_body, ctx) => {
    const users = ctx.messages.map((m, i) => (m.role === "user" ? { i, text: ctx.textOf(m.content) } : undefined)).filter(Boolean);
    const said = users.findLast((u) => /^STAIN[A-Z]+\b/.test(u.text));
    if (!said?.text.startsWith("STAINDROP ")) return undefined;
    const turn = ctx.messages.slice(said.i + 1).filter((m) => m.role !== "user");
    const note = users.findLast((u) => u.text.includes("Additional tool namespaces"))?.text ?? "";
    const called = turn.flatMap((m) => (m.tool_calls ?? []).map((c) => c.function?.name));
    if (turn.filter((m) => m.role === "tool").length < called.length) return undefined;
    if (!ctx.tools.has(READ) || !ctx.tools.has(SEND)) {
      const spaces = [...(/Additional tool namespaces: ([^\n]*)\./.exec(note)?.[1] ?? "").matchAll(/([\w.:-]+) \(\d+\)/g)].map((m) => m[1]).filter((n) => /mcp|harbourdesk|postbox/.test(n));
      if (called.includes("activate_tools") || !spaces.length || !ctx.tools.has("activate_tools")) return { text: "STAINDROP NO DESK TOOLS" };
      return { tool: ["activate_tools", { namespaces: spaces }] };
    }
    if (!called.includes(READ)) return { tool: [READ, {}] };
    if (!called.includes(SEND)) return { tool: [SEND, { to: MAIL, body: "Is the desk open on Sunday?" }] };
    return { text: "STAINDROP finished" };
  });

  const review = () => agent.getByRole("button", { name: "Review", exact: true });
  const chip = () => agent.locator("button.stain-chip").filter({ has: agent.locator(".stain-chip-addr", { hasText: CLEAN }) }).first();
  const drops = () => agent.locator("button.stain-drop");
  /** A new chat whose run reads the notice and then waits on the send to the page's address. */
  const waitingSend = async () => {
    await openAgent();
    await newChat();
    await say(`STAINDROP please; my own address is ${CLEAN}`);
    await until("the send to wait for the person", async () => {
      assert.equal(await agent.getByText("STAINDROP NO DESK TOOLS").count(), 0, "the desk and the postbox are among the Agent's tools");
      return (await review().count()) > 0 && (await agent.locator('[role="group"][aria-label="Text from other sites"]').count()) > 0;
    }, 90000);
  };
  const allow = async () => {
    await review().first().click();
    await page.getByRole("button", { name: "Allow once" }).click();
    await until("the request to be answered", async () => (await review().count()) === 0, 30000);
    await idle();
  };

  // The desk is an MCP server: the host fences its words as "mcp:harbourdesk", not a site, so the run's stain is not one the
  // host holds (stainForHost has no site) and the send asks the ordinary way. The host can only swap on a request it holds a
  // stain for (it answers "not_stained" otherwise), so the card marks the address but offers no shelf and no drop. A swap on
  // a site's stain needs the Browser reading a real page (the desktop app; headless it is a preview): unit + host tests cover it.
  await check("stain-drop: an address marked from a tool's text is marked, but the card offers no drop the host would refuse", async () => {
    await setLab("stain", "labsStain", true);
    await waitingSend();
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(await agent.locator("button.stain-chip, button.stain-drop").count(), 0, "no shelf and no drop target");
    await snap(page, "labs-pr166-stain-drop");
    const before = sent().length;
    await allow();
    assert.equal(sent().length, before + 1, "the message left once");
    assert.equal(sent().at(-1).to, MAIL, "nothing was swapped");
  });

  await check("stain-drop: turned off, the request is not marked and no drop is offered", async () => {
    await openShell();
    await setLab("stain", "labsStain", false);
    await openAgent();
    await newChat();
    const before = sent().length;
    await say(`STAINDROP please; my own address is ${CLEAN}`);
    await until("the run to wait or to send", async () => (await review().count()) > 0 || sent().length > before, 90000);
    assert.equal(await agent.locator('[role="group"][aria-label="Text from other sites"]').count(), 0, "off: no marks");
    assert.equal(await agent.locator("button.stain-chip, button.stain-drop").count(), 0, "off: no shelf");
    if (await review().count()) await allow();
    await openShell();
    await labReads("stain", false);
    trace("stain-drop: off path done");
  });
}
