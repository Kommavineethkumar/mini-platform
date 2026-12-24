import { describe, expect, it } from "vitest";
import { loadFileCommands, parseFileCommand } from "../src/core/file-commands";
import { expandSlashTemplate, slashSuggestions } from "../src/core/skills";
import { FakePlatform, action } from "./fake";
const md = (body = "$1 | $2 | $ARGUMENTS", fields = "") => `---\nname: greet\ndescription: Say hello\nargument-hint: <name>\n${fields}---\n${body}`;

describe("file commands", () => {
  it("expands quoted arguments and appears with its description", () => {
    const command = parseFileCommand(md());
    expect(expandSlashTemplate('/greet "Ada Lovelace" hi', [command])?.text).toBe('Ada Lovelace | hi | "Ada Lovelace" hi');
    expect(slashSuggestions("/greet", [], [command])).toMatchObject([{ name: "greet", description: "Say hello", argumentHint: "<name>" }]);
  });
  it("warns on unknown fields and rejects oversize Unicode and builtin collisions", () => {
    const warnings: string[] = [];
    expect(parseFileCommand(md("ok", "unknown: value\n"), warnings).body).toBe("ok");
    expect(warnings).toHaveLength(1);
    expect(() => parseFileCommand(md("界".repeat(11000)))).toThrow("32 KiB");
    for (const name of ["goal", "compact", "schedule", "review-changes", "fill"]) expect(() => parseFileCommand(md().replace("greet", name))).toThrow("cannot be overridden");
  });
  it("loads project over user with scoped bounded reads", async () => {
    const p = Object.assign(new FakePlatform({ actions: [action("files.list.v1"), action("files.read.v1")], invoke: id => ({ status: "ok", output: id === "files.list.v1" ? { entries: [{ name: "greet.md", kind: "file" }] } : { content: md("project") } }) }), { fileCommandSettings: async () => [{ filename: "greet.md", content: md("user") }] });
    const out = await loadFileCommands(p, { mode: "read", task: "load", scope: { project: "p" } });
    expect(out.commands).toHaveLength(1);
    expect(out.commands[0].body).toBe("project");
    expect(out.warnings).toEqual([]);
  });
  it("says nothing when the workspace has no folder to read commands from", async () => {
    const p = new FakePlatform({ actions: [action("files.list.v1"), action("files.read.v1")], invoke: () => { throw new Error("no folder is available for this app (the workspace has no folder, or the granted folders do not exist)"); } });
    expect((await loadFileCommands(p, { mode: "read", task: "load" })).warnings).toEqual([]);
  });
  it("bounds loading and skips invalid files with a warning", async () => {
    const p = Object.assign(new FakePlatform(), { fileCommandSettings: async () => [{ filename: "greet.md", content: md("x".repeat(32768)) }, { filename: "goal.md", content: md().replace("greet", "goal") }] });
    const out = await loadFileCommands(p, { mode: "read", task: "load" });
    expect(out.commands).toEqual([]);
    expect(out.warnings).toHaveLength(2);
  });
  it("says nothing when the workspace has no folder, and still says why a read was refused", async () => {
    const load = (message: string) => loadFileCommands(new FakePlatform({ actions: [action("files.list.v1"), action("files.read.v1")],
      invoke: () => ({ status: "denied", invocation: "inv_1", error: { code: "forbidden", message } }) }), { mode: "read", task: "load", scope: { workspace: "local:ws_1" } });
    expect((await load("no folder is available for this app (the workspace has no folder, or the granted folders do not exist)")).warnings).toEqual([]);
    expect((await load("That path is protected.")).warnings).toEqual(["Project commands: Error: That path is protected."]);
  });
});
