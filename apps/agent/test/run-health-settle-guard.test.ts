import { describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/core/loop";
import type { AgentEvent } from "../src/core/types";
import { FakePlatform, done, opts, text } from "./fake";

vi.mock("../src/core/run-health-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/core/run-health-store")>();
  return { ...actual, stampRun: vi.fn(async () => { throw new Error("stamp blew up"); }) };
});

describe("run health: loop.ts's own guard around the stamp", () => {
  it("a stampRun that rejects does not change the run outcome, the settled event or the hook", async () => {
    const { stampRun } = await import("../src/core/run-health-store");
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const hooked: string[] = [];
    const r = await runTurn(p, { text: "x", options: opts({ hooks: { onSettled: ({ run }) => void hooked.push(run.status) } }) });
    expect(vi.mocked(stampRun)).toHaveBeenCalledTimes(1);
    expect(r.run.status).toBe("done");
    expect(p.events.filter((e): e is Extract<AgentEvent, { type: "settled" }> => e.type === "settled")).toHaveLength(1);
    expect(hooked).toEqual(["done"]);
  });
});
