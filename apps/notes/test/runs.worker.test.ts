// Only the person's press in Notes' view runs a note: Notes' worker never names a run, stop or history action, and the
// manifest grants Notes exactly those engine actions by their exact ids (no wildcard).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RUN_ACTIONS } from "@mini/sdk/runs";

describe("Notes' worker", () => {
  it("never names a run, stop or history action: only the person's press in the view runs a note", () => {
    const src = readFileSync(new URL("../src/worker.ts", import.meta.url), "utf8");
    for (const a of Object.values(RUN_ACTIONS)) for (const id of [a.run, a.stop, a.runs]) expect(src).not.toContain(id);
    expect(src).not.toMatch(/sdk\/runs|\.note\.run|notebook\.run|runs\/client/);
  });

  it("the manifest lets Notes invoke exactly these engine actions, by their exact ids", () => {
    const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
    const invoke = m.capabilities.find((c: { id: string }) => c.id === "actions.invoke");
    const ids = Object.values(RUN_ACTIONS).flatMap((a) => [a.run, a.stop, a.runs]);
    expect(invoke.actions).toEqual(["*.kept.list.v1", "*.kept.about.v1", "*.kept.item.v1", ...ids]);
  });
});
