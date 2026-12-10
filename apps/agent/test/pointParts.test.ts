// @vitest-environment node
// "Change it by pointing" inside the Agent: the part map names only regions the UI really marks, each tied to a row of the
// Agent's own settings that shapes it, and `watchPointParts` hands it to the SDK (and does nothing where the SDK has no pointing).
// Each row is real: the Agent reads it, and a value other than the default changes what it does.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { isPointPartId, parsePointPartDef, POINT_PART_ROWS_MAX } from "@mini/types/pointParts";
import { AGENT_POINT_PARTS, watchPointParts } from "../src/pointParts";
import { readSettings } from "../src/core/settings";

/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const src = join(__dirname, "..", "src");
const ui = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => readFileSync(join(src, f), "utf8")).join("\n");
const manifest = JSON.parse(readFileSync(join(__dirname, "..", "manifest.json"), "utf8")) as { settings?: { key: string }[] };

describe("the Agent's part map", () => {
  it("names regions the UI marks, with valid entries tied to a row of the Agent's own settings", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(AGENT_POINT_PARTS)).toEqual(["composer", "composer/toolbar", "thread", "run", "tasks", "agent/porthole", "stream"]);
    for (const [id, def] of Object.entries(AGENT_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(ui).toContain(`data-mini-region="${id}"`);
      expect(parsePointPartDef(def)).toEqual(def);
      expect(def.row && keys.has(def.row)).toBe(true);
      // A part may name a few more rows; each is a real setting too, and the shared check keeps them all.
      for (const r of def.rows ?? []) expect(keys.has(r), r).toBe(true);
      expect(1 + (def.rows?.length ?? 0)).toBeLessThanOrEqual(POINT_PART_ROWS_MAX);
    }
  });

  it("maps each part to a row the Agent reads, whose value changes what it does", () => {
    const changes: Record<string, [unknown, (s: ReturnType<typeof readSettings>) => unknown]> = {
      followUp: ["steer", (s) => s.followUp],
      defaultMode: ["read", (s) => s.mode],
      autoCompact: [false, (s) => s.autoCompact],
      maxSteps: [7, (s) => s.maxSteps],
      maxConcurrentRuns: [1, (s) => s.maxRuns],
      labsPorthole: [true, (s) => s.labsPorthole],
      labsStream: [true, (s) => s.labsStream],
      defaultInteractionMode: ["plan", (s) => s.interactionMode],
      research: [true, (s) => s.research],
      labsShades: [true, (s) => s.labsShades],
      defaultModel: ["some-model", (s) => s.model],
      defaultThinking: ["hard", (s) => s.thinking],
      labsZoom: [true, (s) => s.labsZoom],
      labsReplay: [true, (s) => s.labsReplay],
      tokenBudget: [1234, (s) => s.tokenBudget],
      costBudgetUsd: ["2", (s) => s.costBudgetUsd],
    };
    const base = readSettings({});
    for (const row of Object.values(AGENT_POINT_PARTS).flatMap((def) => [must(def.row, "part row"), ...(def.rows ?? [])])) {
      const change = changes[row];
      expect(change, row).toBeDefined();
      const [value, field] = must(change, `change for ${row}`);
      expect(field(readSettings({ [row]: value })), row).not.toEqual(field(base));
    }
  });

  it("hands the map to the SDK, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(AGENT_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
  });
});
