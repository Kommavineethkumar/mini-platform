import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { readFile, writeFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import type { CompleteRequest, ModelChunk } from "../../src/core/types";
vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
import { spawn } from "node:child_process";
import { codexComplete, parseLastObject, toCodexPrompt } from "./codex-model";

const req: CompleteRequest = { stream: true, system: "Harness system", messages: [
  { role: "user", content: "Read notes" },
  { role: "assistant", content: [{ type: "tool_use", id: "a", name: "read_file", input: { path: "notes.txt" } }] },
  { role: "user", content: [{ type: "tool_result", toolUseId: "a", content: "file contents ```" }] },
], tools: [{ name: "read_file", description: "Reads a file", inputSchema: { type: "object" } }] };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

function stub(output: string, hang = false, stderr = "tokens used\n1,234") {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stderr: new PassThrough(),
    kill: vi.fn(() => { queueMicrotask(() => child.emit("close", null)); return true; }),
  });
  let prompt = "", outputPath = "", schemaPath = "";
  child.stdin.on("data", chunk => { prompt += chunk.toString(); });
  vi.mocked(spawn).mockImplementation(((_cmd: string, args: string[]) => {
    outputPath = args[args.indexOf("-o") + 1];
    schemaPath = args[args.indexOf("--output-schema") + 1];
    child.stdin.on("finish", () => {
      if (hang) return;
      void writeFile(outputPath, output).then(() => { child.stderr.write(stderr); child.emit("close", 0); });
    });
    return child;
  }) as unknown as typeof spawn);
  return { child, prompt: () => prompt, outputPath: () => outputPath, schemaPath: () => schemaPath };
}
async function collect(signal?: AbortSignal) {
  const chunks: ModelChunk[] = [];
  for await (const chunk of codexComplete(req, signal)) chunks.push(chunk);
  return chunks;
}
it("fences system, conversation, tool calls/results and tool specifications as data", () => {
  const prompt = toCodexPrompt(req);
  expect(prompt).toContain("must NOT run commands");
  const payload = prompt.split("````json\n")[1].split("\n````")[0];
  expect(JSON.parse(payload)).toEqual({ system: req.system, conversation: req.messages, tools: req.tools });
});
it("parses the last complete object, including escaped braces and trailing partial data", () => {
  expect(parseLastObject('{"text":"first"}{"text":"brace } and \\\"", "nested":{}}{"partial":')).toEqual({ text: 'brace } and "', nested: {} });
  expect(() => parseLastObject("nothing")).toThrow("no complete JSON");
});
it("maps duplicated output to tool chunks, estimates usage, and cleans up", async () => {
  const reply = JSON.stringify({ text: "Reading", tool_calls: [{ name: "read_file", input_json: '{"path":"notes.txt"}' }] });
  const fake = stub(reply + reply);
  expect(await collect()).toEqual([
    { type: "text", text: "Reading" },
    { type: "tool_use", index: 0, id: expect.stringMatching(/^codex_/), name: "read_file", input: { path: "notes.txt" } },
    { type: "usage", inputTokens: 0, outputTokens: 1234 }, { type: "done", stopReason: "tool_use" },
  ]);
  expect(fake.prompt()).toBe(toCodexPrompt(req));
  await expect(readFile(fake.outputPath())).rejects.toMatchObject({ code: "ENOENT" });
});
it("preserves invalid input JSON for harness validation", async () => {
  stub(JSON.stringify({ text: "", tool_calls: [{ name: "read_file", input_json: "bad json" }] }));
  expect((await collect())[0]).toMatchObject({ type: "tool_use", input: "bad json" });
});
it("returns a final answer with zero usage when unavailable and honors configuration", async () => {
  vi.stubEnv("HARNESS_EVAL_CODEX_MODEL", "custom-model"); vi.stubEnv("HARNESS_EVAL_CODEX_EFFORT", "medium");
  stub('{"text":"Done", "tool_calls":[]}', false, "");
  expect(await collect()).toEqual([{ type: "text", text: "Done" }, { type: "usage", inputTokens: 0, outputTokens: 0 }, { type: "done", stopReason: "end_turn" }]);
  expect(vi.mocked(spawn).mock.lastCall?.[1]).toEqual(expect.arrayContaining(["custom-model", "model_reasoning_effort=medium"]));
});
it("kills the process on abort and removes temporary files", async () => {
  const fake = stub("", true), controller = new AbortController();
  const running = collect(controller.signal);
  const assertion = expect(running).rejects.toThrow("aborted");
  await vi.waitFor(() => expect(fake.prompt()).not.toBe(""));
  controller.abort();
  await assertion;
  expect(fake.child.kill).toHaveBeenCalledWith("SIGKILL");
  await expect(readFile(fake.schemaPath())).rejects.toMatchObject({ code: "ENOENT" });
});
it("does not spawn for an already aborted request", async () => {
  vi.mocked(spawn).mockClear();
  await expect(collect(AbortSignal.abort())).rejects.toThrow();
  expect(spawn).not.toHaveBeenCalled();
});
