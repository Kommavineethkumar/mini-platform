import { describe, expect, it } from "vitest";
import type { WorkBlueprint } from "@mini/sdk";
import { createAgentSetup, getBuilderApp } from "../src/core/builderActions";
import { readPromptArrival } from "../src/core/handoff";
import type { KvLike } from "../src/core/persist";

function memKv(): KvLike {
  const m = new Map<string, unknown>();
  return {
    async get<T>(k: string) {
      return (m.has(k) ? m.get(k) : null) as T | null;
    },
    async set(k: string, v: unknown) {
      m.set(k, v);
    },
  };
}

describe("Builder WorkBlueprint integration", () => {
  it("reads a valid Canvas flowchart blueprint on PromptArrival and ignores malformed blueprints", () => {
    const bp: WorkBlueprint = {
      v: 1,
      source: "canvas",
      title: "Release flow",
      stages: [{ label: "Plan" }, { label: "Verify", stop: true }, { label: "Ship" }],
      controls: [{ label: "Channel", kind: "choice", options: ["Beta", "Stable"], start: "Beta" }],
    };

    const ok = readPromptArrival(
      { handoff: { v: 1, id: "abcd1234", at: 1000, from: "canvas", title: "Release flow", prefill: "Make an app", blueprint: bp } },
      1500,
    );
    expect(ok && ok.ok && ok.value.blueprint).toEqual(bp);

    const malformed = readPromptArrival(
      { handoff: { v: 1, id: "abcd1234", at: 1000, from: "canvas", title: "Release flow", prefill: "Make an app", blueprint: { v: 99, bad: true } } },
      1500,
    );
    // Malformed blueprint never refuses the plain-text prompt hand-off.
    expect(malformed && malformed.ok).toBe(true);
    expect(malformed && malformed.ok && malformed.value.blueprint).toBeUndefined();
  });

  it("creates an Agent setup deterministically from a WorkBlueprint via builder.setup.create.v1", async () => {
    const kv = memKv();
    const bp: WorkBlueprint = {
      v: 1,
      source: "creative",
      title: "Campus coffee rollout",
      summary: "Build · 3 cards",
      stages: [
        { label: "To build", about: "Order ahead menu" },
        { label: "Building", about: "Pickup timer", stop: true },
        { label: "Done", about: "Confirm receipts" },
      ],
      controls: [{ label: "Queue alert", kind: "toggle", start: true }],
      decisions: ["Order ahead from a menu", "Show pickup wait time"],
    };

    const created = await createAgentSetup(kv, { blueprint: bp, palette: "Harbor" }, "p-bp-1", 1000);
    expect(created.name).toBe("Campus coffee rollout");
    expect(created.stages).toEqual(["To build", "Building", "Done"]);
    expect(created.controls).toEqual(["Queue alert"]);
    expect(created.kit).toBe("Campus coffee rollout look");

    const inspected = await getBuilderApp(kv, { app: created.draftId });
    expect(inspected.kind).toBe("agentsetup");
    expect(inspected.agentSetup?.stages).toEqual(["To build", "Building", "Done"]);
    expect(inspected.agentSetup?.controls).toEqual(["Queue alert"]);
  });

  it("lets explicit fields override blueprint defaults and rejects invalid blueprints", async () => {
    const kv = memKv();
    const bp: WorkBlueprint = {
      v: 1,
      source: "canvas",
      title: "Original flow",
      stages: [{ label: "Draft" }, { label: "Review" }],
    };

    const overridden = await createAgentSetup(kv, { blueprint: bp, name: "Custom Name" }, "p-bp-2", 2000);
    expect(overridden.name).toBe("Custom Name");
    expect(overridden.stages).toEqual(["Draft", "Review"]);

    await expect(createAgentSetup(kv, { blueprint: { v: 2, source: "bogus" } }, "p-bp-3", 3000)).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});
