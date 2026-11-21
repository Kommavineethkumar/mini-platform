import { expect, it } from "vitest";
import { joinProjectInstructions, loadProjectInstructions, projectInstructionBodies } from "../src/core/project-context";
import type { Conversation } from "../src/core/types";
import { FakePlatform } from "./fake";

const chat = (): Conversation => ({ id: "a", title: "a", createdAt: 1, updatedAt: 1, items: [], history: [] });

it("records refused instruction files as denied and treats not_found as absent", async () => {
  const p = new FakePlatform({
    script: [],
    invoke: (_a, input) => {
      const path = (input as { path: string }).path;
      if (path.endsWith("AGENTS.md")) return { status: "ok" as const, output: { content: "agents rules" } };
      if (path.endsWith(".mini/AGENT.md")) return { status: "denied" as const, error: { code: "forbidden" as const, message: "no" }, invocation: "i1" };
      return { status: "denied" as const, error: { code: "not_found" as const, message: "missing" }, invocation: "i2" };
    },
  });
  const info = await loadProjectInstructions(p, { conversation: chat(), task: "t", actions: [{ id: "editor.read.v1" }] });
  expect(info?.files.map((f) => f.path)).toEqual(["AGENTS.md"]);
  expect(info?.denied).toEqual([".mini/AGENT.md"]);
});

it("splits loaded instructions back into per-file bodies and rejoins them unchanged", async () => {
  const p = new FakePlatform({ script: [], invoke: (_a, input) => ({ status: "ok", output: { content: `body of ${(input as { path: string }).path}\n## AGENTS.md fake heading` } }) });
  const info = await loadProjectInstructions(p, { conversation: chat(), task: "t", actions: [{ id: "editor.read.v1" }] });
  const bodies = projectInstructionBodies(info);
  expect(bodies.map((b) => b.path)).toEqual(info!.files.map((f) => f.path));
  expect(bodies[1].body).toContain("body of .mini/AGENT.md");
  expect(joinProjectInstructions(bodies)).toBe(info!.text);
});
