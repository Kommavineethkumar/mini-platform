// Going back in a chat (on for everyone): "Go back to before this…" on an earlier message takes the chat and the file changes
// made after it back, with an undo, and without asking again per file. The Replay lab (labsReplay) only adds its scrubber.
// The file change is made the natural way: the scripted model calls the Editor's write tool
// (`editor__write__v1`), so the Agent keeps a snapshot of the file; the Editor is installed for it (its package is packed
// into the shared packages folder).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function (t) {
  const { assert, agent, page, until, delay, text, host } = t;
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

  const goBack = async (what) => {
    const row = agent.locator("[data-item]").filter({ hasText: what }).last();
    // By keyboard: the row of buttons shows for the focus as it does for the pointer.
    await row.getByRole("button", { name: "More actions for this message" }).focus();
    await page.keyboard.press("Enter");
    await agent.getByRole("menuitem", { name: /^Go back to before this/ }).click();
  };
  const mine = (what) => agent.getByText(what, { exact: false });
  const approve = async () => {
    await agent.getByRole("button", { name: "Review to allow or deny", exact: true }).first().click({ timeout: 30000 });
    await page.getByRole("button", { name: "Allow once", exact: true }).click();
  };
  const toastGone = () => page.locator(".mini-toast").first().waitFor({ state: "detached" }).catch(() => undefined);

  await t.check("replay: Go back takes the chat and the later file changes back, and Undo brings both back", async () => {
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

    // 1. with the lab off: the window says what changes, and nothing happens until the press.
    t.watch();
    await toastGone();
    await goBack("REPLAYTWO change the file");
    const box = agent.getByRole("dialog", { name: "Go back to before this message" });
    await box.waitFor();
    const files = box.getByRole("list", { name: "What changes" });
    await files.waitFor();
    assert.match(await text(files), new RegExp(`${FILE}.*Goes back to how it was`, "s"), "the window lists the file that goes back");
    assert.equal(await files.getByRole("listitem").count(), 1, "exactly the one file");
    assert.match(await text(box), /This message and its reply leave the chat/, "it says what leaves the chat");
    await t.snap(page, "labs-app-agent-replay-confirm");
    assert.equal(onDisk(), CHANGED, "asking does not touch the file");
    // The person's own press: no request per file, in the normal setting that asks before the agent writes.
    await box.getByRole("button", { name: "Go back", exact: true }).click();

    // Confirming: the later messages go, the file is back as it was.
    // (The toast quotes the message, so look for the message's own text exactly.)
    const bubble = (what) => agent.locator(".msg-user-row").getByText(what, { exact: true }); // not the line of directions over the chat
    await until("the second message to be gone", async () => (await bubble("REPLAYTWO change the file").count()) === 0);
    assert.equal(await mine(REPLY_TWO).count(), 0, "the later reply is gone from the chat");
    assert.ok(await bubble("REPLAYONE first message").count() >= 1, "the earlier message stays");
    assert.equal(await mine(REPLY_ONE).count(), 1, "the earlier reply stays");
    await until("the file to be restored on disk", async () => onDisk() === ORIGINAL);
    const undo = agent.locator(".mini-toast").filter({ hasText: "Went back to before" }).getByRole("button", { name: "Undo", exact: true });
    const offered = () => undo.count();
    await until("Undo to be offered", async () => (await offered()) > 0);
    await t.snap(page, "labs-app-agent-replay-rewound");

    assert.equal((await t.api("GET", "requests?status=pending")).length, 0, "nothing waits for an OK");

    // 2. a reload keeps all of it, Undo included; so does turning the lab on.
    await t.setLab("replay", "labsReplay", true);
    await t.openShell();
    await t.labReads("replay", true);
    await t.openAgent();
    await mine(REPLY_ONE).first().waitFor();
    assert.equal(await mine(REPLY_TWO).count(), 0, "after a reload: the later reply is still set aside");
    assert.equal(onDisk(), ORIGINAL, "after a reload: the file is still as it was");
    await until("Undo to be offered after a reload", async () => (await offered()) > 0);

    // Undo: the messages and the file change come back.
    await undo.first().click();
    await mine(REPLY_TWO).first().waitFor();
    assert.ok(await bubble("REPLAYTWO change the file").count() >= 1, "Undo: the later message is back");
    await until("the file to be written again", async () => onDisk() === CHANGED);
    await delay(300);
    assert.equal(await mine(REPLY_ONE).count(), 1, "Undo: the earlier reply is still there once");
    t.quiet("replay");

    // 3. off again: going back is still there.
    await t.setLab("replay", "labsReplay", false);
    await t.openAgent();
    await mine(REPLY_TWO).first().waitFor();
    await goBack("REPLAYTWO change the file");
    await box.waitFor();
    await box.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(onDisk(), CHANGED, "Cancel changes nothing");
  });
}
