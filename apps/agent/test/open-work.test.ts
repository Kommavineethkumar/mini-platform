// A reply that ends while the run's own checklist shows work under way gets one nudge to carry on or say why not.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { CompleteRequest } from "../src/core/types";
import { OPEN_WORK } from "../src/core/unresolved";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const checklist = (status: string) => tool("t", "todo", { items: [{ id: "watch", text: "Watch the release", status }] });
const nudges = (p: FakePlatform) => p.requests.filter((r: CompleteRequest) => JSON.stringify(r.messages).includes(OPEN_WORK)).length;
const platform = (script: Script[]) => new FakePlatform({ actions: [action("files.read.v1", "none")], script });

describe("a reply that ends with checklist work under way", () => {
  it("is nudged once, and the run carries on", async () => {
    const p = platform([
      [checklist("in_progress"), done("tool_use")],
      [text("Still pending. I'll keep checking."), done()],
      [checklist("blocked"), done("tool_use")],
      [text("The release is still pending, so this is blocked."), done()],
    ]);
    const r = await runTurn(p, { text: "Watch the release", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(4);
    expect(nudges(p)).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(p.requests[2].messages)).toContain("Watch the release");
  });

  it("is not nudged a second time", async () => {
    const p = platform([
      [checklist("in_progress"), done("tool_use")],
      [text("I'll keep checking."), done()],
      [text("I am waiting on you to tell me when to look again."), done()],
    ]);
    const r = await runTurn(p, { text: "Watch the release", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(3);
  });

  it("is left alone when nothing is under way", async () => {
    const p = platform([
      [checklist("done"), done("tool_use")],
      [text("The release is ready."), done()],
    ]);
    await runTurn(p, { text: "Watch the release", options: opts() });
    expect(p.requests).toHaveLength(2);
    expect(nudges(p)).toBe(0);
  });
});
