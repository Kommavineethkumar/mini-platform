// Lab "replay" (labsReplay): "Rewind to here" on an earlier message takes the chat back to before it and the file changes
// made after it, with an undo. The file change is made the natural way: the scripted model calls the Editor's write tool
// (`editor__write__v1`), so the Agent keeps a snapshot of the file; the Editor is installed for it (its package is packed
// into the shared packages folder).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function (t) {
  const { assert, agent, page, until, delay, text, host, trace } = t;
  const FILE = "replay-notes.md";
  const ORIGINAL = "The original line, before any run changed it.\n";
  const CHANGED = "The changed line, written by the second run.\n";
  const REPLY_ONE = "REPLAYONE-REPLY: the first answer, which changes no file.";
  const REPLY_TWO = "REPLAYTWO-REPLY: the second answer, after the file was written.";
  const onDisk = () => readFileSync(join(host.workspace, FILE), "utf8");

  t.model.scripts.push((_body, { textOf, tools, messages }) => {
    let at = -1, which = "";
    for (let i = messages.length - 1; i >= 0 && at < 0; i--) {
      if (messages[i].role !== "user") continue;
      const m = /\bREPLAY(ONE|TWO)\b/.exec(textOf(messages[i].content));
      if (m) { at = i; which = m[1]; }
    }
    if (at < 0) return undefined;
    if (which === "ONE") return { text: REPLY_ONE };
    const called = (name) => messages.slice(at + 1).some((m) => m.role === "assistant" && (m.tool_calls ?? []).some((c) => c.function?.name === name));
    // The Editor's tools are a namespace the model loads first (`activate_tools`), then calls.
    if (!called("editor__write__v1")) {
      if (tools.has("editor__write__v1")) return { tool: ["editor__write__v1", { path: FILE, content: CHANGED }] };
      if (!called("activate_tools")) return { tool: ["activate_tools", { namespaces: ["editor"] }] };
    }
    return { text: REPLY_TWO };
  });

  const rewindButtons = () => agent.getByRole("button", { name: /^Rewind to here/ });
  const mine = (what) => agent.getByText(what, { exact: false });
  const approve = () => page.getByRole("button", { name: "Approve", exact: true }).first().click({ timeout: 30000 });
  const toastGone =() => page.locator(".mini-toast").first().waitFor({ state: "detached" }).catch(() => undefined);

  await t.check("replay: Rewind to here takes the chat and the later file changes back, and Undo brings both back", async () => {
    await host.install("dev.mini.editor");
    await t.api("PUT", `apps/${t.AGENT}/settings`, { defaultMode: "full" });
    writeFileSync(join(host.workspace, FILE), ORIGINAL);
    await t.openShell();
    await t.openAgent();
    await t.newChat();
    await t.say("REPLAYONE first message");
    await t.idle();
    await mine(REPLY_ONE).first().waitFor();
    await t.say("REPLAYTWO change the file");
    // The Editor's write waits for the person (the request card); allow it once.
    await approve();
    await t.idle();
    await mine(REPLY_TWO).first().waitFor();
    assert.equal(onDisk(), CHANGED, "the second run wrote the file through the Editor's tool");

    // 1. off: no rewind on any message.
    assert.equal(await rewindButtons().count(), 0, "off: no Rewind to here on messages");

    // 2. on
    t.watch();
    await t.setLab("replay", "labsReplay", true);
    await t.openAgent();
    await mine(REPLY_TWO).first().waitFor();
    await toastGone();
    await rewindButtons().first().waitFor({ state: "attached" });
    assert.equal(await rewindButtons().count(), 2, "on: Rewind to here on each of the person's two messages");
    const second = agent.locator("[data-item]").filter({ hasText: "REPLAYTWO change the file" }).filter({ has: rewindButtons() }).last();
    await second.hover();
    await second.getByRole("button", { name: /^Rewind to here/ }).click();
    const panel = agent.getByRole("group", { name: "Rewind to here" });
    await panel.waitFor();
    const files = panel.getByRole("list", { name: "Files this takes back" });
    await files.waitFor();
    assert.match(await text(files), new RegExp(`Restore.*${FILE}`), "the confirmation lists the file it takes back");
    assert.equal(await files.getByRole("listitem").count(), 1, "exactly the one file");
    assert.match(await text(panel), /This message and its reply are set aside/, "it says the messages are set aside, not destroyed");
    await t.snap(page, "labs-app-agent-replay-confirm");
    assert.equal(onDisk(), CHANGED, "asking does not touch the file");
    // Putting the file back is a write, which the host asks about; the person has said "always allow" for it,
    // so the rewind itself carries it out (an approval after the fact would not redo it).
    await t.api("POST", "rules", { actorKind: "any", actionPattern: "editor.write.v1", decision: "allow" });
    await panel.getByRole("button", { name: "Rewind and restore 1 file" }).click();

    // Confirming: the later messages go, the file is back as it was.
    // (The toast quotes the message, so look for the message's own text exactly.)
    const bubble = (what) => agent.getByText(what, { exact: true });
    await until("the second message to be gone", async () => (await bubble("REPLAYTWO change the file").count()) === 0);
    assert.equal(await mine(REPLY_TWO).count(), 0, "the later reply is gone from the chat");
    assert.ok(await bubble("REPLAYONE first message").count() >= 1, "the earlier message stays");
    assert.equal(await mine(REPLY_ONE).count(), 1, "the earlier reply stays");
    await until("the file to be restored on disk", async () => onDisk() === ORIGINAL);
    const undo = page.getByRole("button", { name: "Undo rewind", exact: true });
    const undoIn = agent.getByRole("button", { name: "Undo rewind", exact: true });
    // The toast belongs to the Agent (inside its frame) or the shell; either offers Undo.
    const offered = async () => (await undo.count()) + (await undoIn.count());
    await until("Undo to be offered", async () => (await offered()) > 0);
    await t.snap(page, "labs-app-agent-replay-rewound");

    // 3. a reload keeps all of it, Undo included.
    await t.openShell();
    await t.labReads("replay", true);
    await t.openAgent();
    await mine(REPLY_ONE).first().waitFor();
    assert.equal(await mine(REPLY_TWO).count(), 0, "after a reload: the later reply is still set aside");
    assert.equal(onDisk(), ORIGINAL, "after a reload: the file is still as it was");
    await until("Undo to be offered after a reload", async () => (await offered()) > 0);

    // Undo: the messages and the file change come back.
    await (await undoIn.count() ? undoIn : undo).first().click();
    await mine(REPLY_TWO).first().waitFor();
    assert.ok(await bubble("REPLAYTWO change the file").count() >= 1, "Undo: the later message is back");
    await until("the file to be written again", async () => onDisk() === CHANGED);
    await delay(300);
    assert.equal(await mine(REPLY_ONE).count(), 1, "Undo: the earlier reply is still there once");
    t.quiet("replay");

    // 4. off again.
    await t.setLab("replay", "labsReplay", false);
    await t.openAgent();
    await mine(REPLY_TWO).first().waitFor();
    assert.equal(await rewindButtons().count(), 0, "off again: Rewind to here is gone");
  });
}
