// Live board: Canvas's half of the contract (spec 10.3) against BOTH manifests. The schemas must say what Canvas's validation
// does, and the largest `agent.run.board.v1` call Canvas can make must pass the Agent's schema (the Agent refuses a whole call).
import { describe, expect, it } from "vitest";
import agentManifest from "../../agent/manifest.json";
import canvasManifest from "../manifest.json";
import { EDIT_TEXT, EDITS_PER_CALL, MAX_ASIDES, MAX_KEY, MAX_STEPS, MAX_TITLE, editBatches, readResolves, validDoc, type BoardEdit } from "../src/liveboard";
import { MAX_TEXT } from "../src/model";

interface Schema {
  type?: string; enum?: unknown[]; items?: Schema; required?: string[]; properties?: Record<string, Schema>;
  minLength?: number; maxLength?: number; maxItems?: number; pattern?: string;
}
interface Declared { id: string; input: Schema }
const find = (m: unknown, id: string): Declared => {
  const found = (m as { actions: Declared[] }).actions.find((a) => a.id === id);
  if (!found) throw new Error(`${id} is not in the manifest`);
  return found;
};
const apply = find(canvasManifest, "canvas.liveboard.apply.v1");
const read = find(canvasManifest, "canvas.liveboard.read.v1");
const board = find(agentManifest, "agent.run.board.v1");
const at = (s: Schema | undefined, ...path: string[]): Schema => {
  let cur = s;
  for (const k of path) cur = k === "[]" ? cur?.items : cur?.properties?.[k];
  if (!cur) throw new Error(`no ${path.join(".")} in the schema`);
  return cur;
};

function violations(schema: Schema, value: unknown, where = "$"): string[] {
  const out: string[] = [];
  const kind = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if (schema.type && kind !== schema.type) return [`${where}: is ${kind}, not ${schema.type}`];
  if (schema.enum && !schema.enum.includes(value)) out.push(`${where}: ${JSON.stringify(value)} is not allowed`);
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) out.push(`${where}: too short`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) out.push(`${where}: ${value.length} > ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) out.push(`${where}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${where}: ${value.length} items > ${schema.maxItems}`);
    if (schema.items) for (const [i, v] of value.entries()) out.push(...violations(schema.items, v, `${where}[${i}]`));
  }
  if (kind === "object") {
    const obj = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (obj[k] === undefined) out.push(`${where}.${k}: is required`);
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (obj[k] !== undefined) out.push(...violations(s, obj[k], `${where}.${k}`));
  }
  return out;
}

const key = (n: number) => `${"k".repeat(MAX_KEY)}${n}`.slice(0, MAX_KEY - 4) + String(n).padStart(4, "0");
const maxDoc = () => ({
  v: 1, task: key(0), title: "t".repeat(MAX_TITLE), owner: "o".repeat(MAX_TITLE), status: "complete", focus: key(1),
  steps: Array.from({ length: MAX_STEPS }, (_, i) => ({ id: key(i), text: "x".repeat(MAX_TEXT), status: "waiting_owner", after: Array.from({ length: MAX_STEPS }, (_, j) => key(j)), detail: Array.from({ length: MAX_ASIDES }, () => "d".repeat(MAX_TEXT)), expanded: true, changed: "c".repeat(MAX_TEXT), adopt: "a".repeat(MAX_KEY) })),
  ideas: Array.from({ length: MAX_ASIDES }, (_, i) => ({ id: key(i), text: "i".repeat(MAX_TEXT), from: "f".repeat(MAX_TITLE) })),
  noticed: Array.from({ length: MAX_ASIDES }, (_, i) => ({ id: key(i), text: "n".repeat(MAX_TEXT) })),
  notes: Array.from({ length: MAX_ASIDES }, (_, i) => ({ id: key(i), on: "e".repeat(256), text: "t".repeat(MAX_TEXT), kind: "late" })),
  links: Array.from({ length: MAX_ASIDES }, (_, i) => ({ from: key(i), toTask: key(i), toStep: key(i), label: "l".repeat(MAX_TITLE) })),
});

describe("live board contract (Canvas): its schema says what its validation does", () => {
  it("has the enums and bounds of the constants the code checks with", () => {
    const doc = at(apply.input, "doc");
    expect(at(doc, "steps").maxItems).toBe(MAX_STEPS);
    expect(at(doc, "steps", "[]", "after").maxItems).toBe(MAX_STEPS);
    expect(at(doc, "steps", "[]", "detail").maxItems).toBe(MAX_ASIDES);
    for (const k of ["ideas", "noticed", "notes", "links"]) expect(at(doc, k).maxItems).toBe(MAX_ASIDES);
    expect(at(doc, "title").maxLength).toBe(MAX_TITLE);
    expect(at(doc, "steps", "[]", "text").maxLength).toBe(MAX_TEXT);
    for (const p of [at(doc, "task"), at(doc, "steps", "[]", "id"), at(doc, "focus"), at(read.input, "task")]) {
      expect(p.maxLength).toBe(MAX_KEY);
      expect(p.pattern).toBe("^[A-Za-z0-9._:-]{1,64}$");
    }
    expect(at(apply.input, "resolve").maxItems).toBe(EDITS_PER_CALL);
    expect(at(board.input, "edits").maxItems).toBe(EDITS_PER_CALL);
    expect(at(board.input, "edits", "[]", "before").maxLength).toBe(EDIT_TEXT);
    expect(at(board.input, "edits", "[]", "after").maxLength).toBe(EDIT_TEXT);
    expect(EDIT_TEXT).toBe(2000);
  });

  it("takes the doc the schema allows at its largest, and refuses one past each bound", () => {
    const full = maxDoc();
    expect(violations(at(apply.input, "doc"), full)).toEqual([]);
    expect(validDoc(full)).toBeNull();
    expect(validDoc({ ...full, steps: [...full.steps, { id: key(999), text: "x", status: "todo" }] })).not.toBeNull();
    expect(violations(at(apply.input, "doc"), { ...full, steps: [...full.steps, { id: key(999), text: "x", status: "todo" }] })).not.toEqual([]);
    expect(validDoc({ ...full, task: "r".repeat(MAX_KEY + 1) })).not.toBeNull();
    expect(violations(at(apply.input, "doc"), { ...full, task: "r".repeat(MAX_KEY + 1) })).not.toEqual([]);
  });

  it("keeps the verdicts it reads to the ones the schema lists", () => {
    const verdicts = at(apply.input, "resolve", "[]", "verdict").enum as string[];
    expect(readResolves(verdicts.map((verdict, i) => ({ edit: `e${i}`, verdict }))).map((r) => r.verdict)).toEqual(verdicts);
    expect(readResolves([{ edit: "e", verdict: "later" }])).toEqual([]);
  });
});

describe("live board contract (Canvas): the largest call it makes passes the Agent's schema", () => {
  const edit = (i: number, patch: Partial<BoardEdit> = {}): BoardEdit => ({ id: `edit-${i}`, by: { id: "u1", name: "Ravi" }, at: i, kind: "change", ...patch });

  it("splits more than 200 edits into calls of at most 200, each valid, with long text cut", () => {
    const edits = Array.from({ length: 2 * EDITS_PER_CALL + 37 }, (_, i) => edit(i, { step: "s".repeat(500), shape: "p".repeat(500), before: "b".repeat(9000), after: "a".repeat(9000), near: Array.from({ length: 60 }, () => "n".repeat(500)) }));
    const calls = editBatches(edits);
    expect(calls.map((c) => c.length)).toEqual([EDITS_PER_CALL, EDITS_PER_CALL, 37]);
    for (const call of calls) expect(violations(at(board.input, "edits"), call)).toEqual([]);
  });

  it("leaves out an edit whose id the Agent would refuse, and sends nobody as an empty id", () => {
    const calls = editBatches([edit(1), edit(2, { id: "has space" }), edit(3, { id: "x".repeat(201) }), edit(4, { by: { id: "", name: "" } })]);
    expect(calls.flat().map((e) => e.id)).toEqual(["edit-1", "edit-4"]);
    expect(violations(at(board.input, "edits"), calls[0])).toEqual([]);
  });
});
