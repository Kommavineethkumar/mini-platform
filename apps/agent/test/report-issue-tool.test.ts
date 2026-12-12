// The report_issue tool: its schema is bound to the spec, it is registered like the other loop tools, and nothing offers it yet.
import { describe, expect, it } from "vitest";
import { estimateTokens } from "../src/core/compact";
import { systemPrompt } from "../src/core/prompt";
import { THRESHOLDS } from "../src/core/run-health";
import { BG_NAMES } from "../src/core/bg-tasks";
import { MAIL_RUN_FREE_TOOLS, READ_ONLY_VIRTUAL, REPORT_ISSUE, VIRTUAL_TOOLS, virtualSpecs } from "../src/core/virtual";
import type { VirtualSpecOptions } from "../src/core/virtual";
import { opts } from "./fake";

const baseOpts: VirtualSpecOptions = { ask: false, delegate: false };
const reportSpecs = (o: VirtualSpecOptions) => virtualSpecs(o).filter((s) => s.name === "report_issue");
const NOW = 1_700_000_000_000;
const REPORT_LINE = "- report_issue:";

describe("the report_issue tool", () => {
  it("is offered exactly once when asked for, and never otherwise", () => {
    expect(reportSpecs({ ...baseOpts, report: true })).toHaveLength(1);
    expect(reportSpecs(baseOpts)).toHaveLength(0);
    expect(reportSpecs({ ...baseOpts, report: false })).toHaveLength(0);
  });

  it("has the schema the spec gives, and no property that could carry a target", () => {
    const spec = reportSpecs({ ...baseOpts, report: true })[0];
    const schema = spec.inputSchema as { type: string; properties: Record<string, Record<string, unknown>>; required: string[] };
    expect(schema.type).toBe("object");
    expect(Object.keys(schema.properties)).toEqual(["kind", "note"]);
    expect(schema.properties.kind.enum).toEqual(["missing_context", "tool_broken", "instruction_unclear", "blocked", "other"]);
    expect(schema.properties.note.minLength).toBe(1);
    expect(schema.properties.note.maxLength).toBe(280);
    expect(schema.properties.note.maxLength).toBe(THRESHOLDS.reportNoteChars);
    expect(schema.required).toEqual(["kind", "note"]);
  });

  it("is registered as a loop tool a mail-started run may use, and in no set that grants more", () => {
    expect(REPORT_ISSUE).toBe("report_issue");
    expect(VIRTUAL_TOOLS.has("report_issue")).toBe(true);
    expect(MAIL_RUN_FREE_TOOLS.has("report_issue")).toBe(true);
    // The sets that gate reads of other things, background commands and Mini actions never list it.
    expect(READ_ONLY_VIRTUAL.has("report_issue")).toBe(false);
    expect(BG_NAMES.has("report_issue")).toBe(false);
  });

  it("is taught in the system prompt only when it is offered", () => {
    const on = systemPrompt(opts(), [], NOW, { tools: { ask: false, delegate: false, report: true } });
    const off = systemPrompt(opts(), [], NOW, { tools: { ask: false, delegate: false } });
    expect(on.split("\n").filter((l) => l.startsWith(REPORT_LINE))).toHaveLength(1);
    expect(off).not.toContain("report_issue");
  });

  it("costs a few tokens (builder measures)", () => {
    const withSpec = virtualSpecs({ ...baseOpts, report: true });
    const without = virtualSpecs(baseOpts);
    const specTokens = estimateTokens([], "", withSpec) - estimateTokens([], "", without);
    const on = systemPrompt(opts(), [], NOW, { tools: { ask: false, delegate: false, report: true } });
    const off = systemPrompt(opts(), [], NOW, { tools: { ask: false, delegate: false } });
    const lineTokens = estimateTokens([], on) - estimateTokens([], off);
    expect(specTokens).toBeGreaterThan(0);
    expect(specTokens).toBeLessThanOrEqual(200);
    expect(lineTokens).toBeGreaterThan(0);
    expect(lineTokens).toBeLessThanOrEqual(80);
  });
});
