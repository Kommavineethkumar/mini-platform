import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { FakePlatform, action, done, opts } from "./fake";

function hooked() {
  const ran: string[] = [];
  const spec = { id: "h", handler: { kind: "command", command: "node" } };
  const p = new FakePlatform({
    actions: [action("files.read.v1")],
    script: [[done()]],
    invoke: () => ({ status: "ok", output: { content: "" } }),
  });
  Object.assign(p, {
    hookSettings: async () => ({ version: 1, events: { UserPromptSubmit: [spec] } }),
    runHookCommand: async (input: { stdin: string }) => { ran.push(JSON.parse(input.stdin).event); return { code: 0, stdout: "{}" }; },
  });
  return { p, ran };
}

describe("configured hook commands and sandbox runs", () => {
  it("control: a normal run still runs configured hooks", async () => {
    const { p, ran } = hooked();
    await runTurn(p, { text: "go", options: opts({ context: { workspace: "w" } }) });
    expect(ran.length).toBeGreaterThan(0);
  });
  it.each([{ dryRun: true }, { ephemeral: true }, { dryRun: true, ephemeral: true }])("never runs hook commands for %j", async (flags) => {
    const { p, ran } = hooked();
    await runTurn(p, { text: "go", options: opts({ context: { workspace: "w" }, ...flags }) });
    expect(ran).toEqual([]);
  });
});
