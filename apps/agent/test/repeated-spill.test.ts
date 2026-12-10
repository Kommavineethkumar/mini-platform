// A result too long to show in full is shown shortened once: an identical repeat of the call gets a pointer to read_output.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { CompleteRequest, ContentBlock, ModelMessage } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const SAME = "Same output as the last time you made this call";
const LONG = Array.from({ length: 1500 }, (_, i) => `Entry ${i}: paid ${i}.00 to Vendor ${i}.`).join("\n");

const reads = (inputs: unknown[]): Script[] => [
  ...inputs.map((input, i): Script => [tool(`t${i}`, "files__read__v1", input), done("tool_use")]),
  [text("Done."), done()],
];

/** Every tool result the model had been sent by its last request, oldest first. */
function results(p: FakePlatform): string[] {
  const last = p.requests[p.requests.length - 1].messages as ModelMessage[];
  const blocks = last.flatMap((m) => (typeof m.content === "string" ? [] : m.content));
  return blocks
    .filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result")
    .map((b) => (typeof b.content === "string" ? b.content : JSON.stringify(b.content)));
}

const platform = (script: Script[], invoke: (input: unknown, n: number) => string) => {
  let n = 0;
  return new FakePlatform({
    actions: [action("files.read.v1", "none")],
    invoke: (_a, input) => ({ status: "ok", output: invoke(input, n++) }),
    script,
  });
};

describe("an identical repeat of a call whose result was shortened", () => {
  it("is answered with a pointer to read_output instead of the same text", async () => {
    const p = platform(reads([{ path: "ledger" }, { path: "ledger" }]), () => LONG);
    await runTurn(p, { text: "Read it", options: opts() });
    const [first, second] = results(p);
    expect(first).toContain("Entry 0:");
    expect(first.startsWith("[Shortened:")).toBe(true);
    expect(first.trimEnd().endsWith("to inspect]")).toBe(true);
    expect(second.startsWith(SAME)).toBe(true);
    expect(second).not.toContain("Entry 0:");
    expect(second.length).toBeLessThan(600);
    const ref = /ref: "(out:[^"]+)"/.exec(second)?.[1];
    expect(ref).toBeDefined();
    expect(p.invocations).toHaveLength(2);
  });

  it("shows the text again when the output changed", async () => {
    const p = platform(reads([{ path: "ledger" }, { path: "ledger" }]), (_input, n) => `${LONG}\nRead ${n}`);
    await runTurn(p, { text: "Read it", options: opts() });
    expect(results(p).some((r) => r.startsWith(SAME))).toBe(false);
  });

  it("shows the text for a different call that returns the same output", async () => {
    const p = platform(reads([{ path: "a" }, { path: "b" }]), () => LONG);
    await runTurn(p, { text: "Read them", options: opts() });
    expect(results(p).some((r) => r.startsWith(SAME))).toBe(false);
  });

  it("leaves a short result alone however often it is read", async () => {
    const p = platform(reads([{ path: "a" }, { path: "a" }]), () => "short");
    await runTurn(p, { text: "Read it", options: opts() });
    expect(results(p)).toEqual(["short", "short"]);
  });
});

describe("a sub-agent handed a shortened output", () => {
  const delegating = (taskOf: (ref: string) => string) => {
    let ref = "";
    const p = new FakePlatform({
      actions: [action("files.read.v1", "none")],
      invoke: () => ({ status: "ok", output: LONG }),
      script: [
        [tool("r1", "files__read__v1", { path: "ledger" }), done("tool_use")],
        (req: CompleteRequest) => {
          ref = /ref: "(out:[^"]+)"/.exec(JSON.stringify(req.messages).replace(/\\"/g, '"'))?.[1] ?? "";
          return [tool("d1", "delegate", { task: taskOf(ref) }), done("tool_use")];
        },
        () => [tool("c1", "read_output", { ref, grep: "Entry 700:" }), done("tool_use")],
        [text("Child done"), done()],
        [text("Done"), done()],
      ],
    });
    return p;
  };
  const childRead = (p: FakePlatform) => {
    const blocks = p.requests[3].messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content));
    return blocks.filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result").map((b) => String(b.content)).at(-1) ?? "";
  };

  it("reads the output its task names, without making the call again", async () => {
    const p = delegating((ref) => `Search ${ref} for entry 700 and report it.`);
    await runTurn(p, { text: "Read it", options: opts() });
    expect(childRead(p)).toContain("Entry 700:");
    expect(p.invocations).toHaveLength(1);
  });

  it("cannot read an output its task does not name", async () => {
    const p = delegating(() => "Find entry 700 in the ledger and report it.");
    await runTurn(p, { text: "Read it", options: opts() });
    expect(childRead(p)).toMatch(/Unknown/);
  });

  it("is pointed to read_output when it makes the call its parent already made", async () => {
    const p = new FakePlatform({
      actions: [action("files.read.v1", "none")],
      invoke: () => ({ status: "ok", output: LONG }),
      script: [
        [tool("r1", "files__read__v1", { path: "ledger" }), done("tool_use")],
        [tool("d1", "delegate", { task: "Find entry 700 in the ledger and report it." }), done("tool_use")],
        [tool("c1", "files__read__v1", { path: "ledger" }), done("tool_use")],
        [text("Child done"), done()],
        [text("Done"), done()],
      ],
    });
    await runTurn(p, { text: "Read it", options: opts() });
    const seen = childRead(p);
    expect(seen.startsWith("The run that gave you this task already made this call")).toBe(true);
    expect(seen).not.toContain("Entry 0:");
    expect(seen).toMatch(/read_output\(\{ ref: "out:/);
  });
});
