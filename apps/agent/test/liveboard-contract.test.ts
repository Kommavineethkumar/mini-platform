// Live board: the Agent's half of the contract (spec 10.3) against BOTH manifests. Canvas's apply schema is what the host checks
// the Agent's payload against, and a refused call is swallowed by the writer, so anything the Agent can build must pass it.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import canvasManifest from "../../canvas/manifest.json";
import agentManifest from "../manifest.json";
import { addNote, applyDraw, newDoc, renderDoc } from "../src/core/liveboard/doc";
import { settle } from "../src/core/liveboard/edits";
import { parseEdit } from "../src/core/liveboard/inbox";
import { APPLY_ACTION, BOARD_ACTION, KEY_ID, MAX_EDIT_TEXT, MAX_EDITS, MAX_KEY, MAX_NOTES, MAX_SIDE_ITEMS, MAX_STEPS, MAX_TEXT, READ_ACTION, boardOnWire, chatTarget, type BoardEdit, type LiveBoardState, type TrackedEdit } from "../src/core/liveboard/types";
import { LiveBoard } from "../src/core/liveboard/board";
import { DRAWABLE } from "../src/core/liveboard/doc";

interface Schema {
  type?: string; enum?: unknown[]; items?: Schema; required?: string[]; properties?: Record<string, Schema>;
  minLength?: number; maxLength?: number; maxItems?: number; pattern?: string;
}
interface Declared { id: string; input: Schema; output: Schema }
const declared = (m: { actions: Declared[] }, id: string): Declared => {
  const found = m.actions.find((a) => a.id === id);
  if (!found) throw new Error(`${id} is not in the manifest`);
  return found;
};
const apply = declared(canvasManifest as unknown as { actions: Declared[] }, APPLY_ACTION);
const read = declared(canvasManifest as unknown as { actions: Declared[] }, READ_ACTION);
const board = declared(agentManifest as unknown as { actions: Declared[] }, BOARD_ACTION);
const at = (s: Schema | undefined, ...path: string[]): Schema => {
  let cur = s;
  for (const k of path) cur = k === "[]" ? cur?.items : cur?.properties?.[k];
  if (!cur) throw new Error(`no ${path.join(".")} in the schema`);
  return cur;
};

/** Where `value` breaks `schema` (type, enum, required, bounds, pattern: what these actions use). */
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

const longId = (n: number, tag: string) => `${tag}${"x".repeat(MAX_KEY)}`.slice(0, MAX_KEY - String(n).length) + n;
let counter = 0;
const newId = (prefix: string) => `${prefix}_${++counter}`;
const emptyState = (): LiveBoardState => ({ on: true, mode: "always", startedBy: "always", doc: newDoc(`run_${"0".repeat(36)}`, "T".repeat(500), "O".repeat(500)), origin: {}, edits: [], resolves: [], held: [] });

describe("live board contract: enums and bounds the two manifests and the Agent's code share", () => {
  it("agrees on the enums", () => {
    expect(at(apply.input, "doc", "status").enum).toEqual(["active", "complete"]);
    expect(at(apply.input, "doc", "notes", "[]", "kind").enum).toEqual(["declined", "late", "info"]);
    // the Agent's drawable statuses plus the two the board sets itself
    expect(new Set(at(apply.input, "doc", "steps", "[]", "status").enum)).toEqual(new Set([...DRAWABLE, "holding", "waiting_owner"]));
    // what Canvas is told: `later` is the model's own answer and is never sent
    expect(at(apply.input, "resolve", "[]", "verdict").enum).toEqual(["seen", "follow", "decline", "owner"]);
    expect(at(board.input, "edits", "[]", "kind").enum).toEqual(["add", "change", "remove", "connect", "disconnect"]);
  });

  it("takes every edit kind the Agent's manifest lists", () => {
    for (const kind of at(board.input, "edits", "[]", "kind").enum as string[]) {
      expect(parseEdit({ id: "e1", by: { id: "u", name: "Ravi" }, at: 1, kind })).toMatchObject({ kind });
    }
  });

  it("keeps the Agent's limits inside what Canvas's schema accepts", () => {
    const doc = at(apply.input, "doc");
    expect(at(doc, "steps").maxItems).toBeGreaterThanOrEqual(MAX_STEPS);
    for (const k of ["ideas", "noticed", "links"]) expect(at(doc, k).maxItems).toBeGreaterThanOrEqual(MAX_SIDE_ITEMS);
    expect(at(doc, "notes").maxItems).toBeGreaterThanOrEqual(MAX_NOTES);
    expect(at(apply.input, "resolve").maxItems).toBe(MAX_EDITS);
    expect(at(doc, "steps", "[]", "text").maxLength).toBeGreaterThanOrEqual(MAX_TEXT);
    expect(at(doc, "task").maxLength).toBe(MAX_KEY);
    expect(at(doc, "steps", "[]", "id").maxLength).toBe(MAX_KEY);
    expect(at(doc, "steps", "[]", "id").pattern).toBe(KEY_ID.source);
    expect(at(read.input, "task").pattern).toBe(KEY_ID.source);
  });

  it("keeps the edit limits the Agent's manifest declares equal to what its inbox takes", () => {
    expect(at(board.input, "edits").maxItems).toBe(MAX_EDITS);
    expect(at(board.input, "edits", "[]", "before").maxLength).toBe(MAX_EDIT_TEXT);
    expect(at(board.input, "edits", "[]", "after").maxLength).toBe(MAX_EDIT_TEXT);
    expect(at(board.input, "edits", "[]", "id").maxLength).toBe(200);
    expect(at(board.input, "task").maxLength).toBe(MAX_KEY);
    const long = parseEdit({ id: "e1", by: { id: "u", name: "R" }, at: 1, kind: "change", before: "b".repeat(5000), after: "a".repeat(5000), step: "s".repeat(500), shape: "p".repeat(500), near: Array.from({ length: 50 }, () => "n".repeat(500)) }) as BoardEdit;
    expect(violations(at(board.input, "edits", "[]"), long)).toEqual([]);
  });
});

describe("live board contract: the largest payload the Agent can build passes Canvas's schema", () => {
  it("a full doc, every list at its cap, every text at its longest, with the most verdicts", () => {
    const s = emptyState();
    const steps = Array.from({ length: MAX_STEPS }, (_, i) => ({ id: longId(i, "s"), text: "w ".repeat(1000), detail: Array.from({ length: 40 }, () => "d".repeat(1000)), expanded: true, changed: "c".repeat(1000), ...(i ? { after: [longId(i - 1, "s")] } : {}) }));
    const drawn = applyDraw(s, { steps, ideas: Array.from({ length: 40 }, (_, i) => ({ id: longId(i, "i"), text: "t".repeat(1000), from: "f".repeat(500) })), noticed: Array.from({ length: 40 }, (_, i) => ({ id: longId(i, "n"), text: "t".repeat(1000) })), links: Array.from({ length: 40 }, (_, i) => ({ from: longId(0, "s"), toTask: longId(i, "run"), toStep: longId(i, "st"), label: "l".repeat(500) })), focus: longId(3, "s") }, newId);
    expect(drawn).not.toHaveProperty("error");
    for (let i = 0; i < MAX_NOTES + 20; i++) addNote(s.doc, { id: longId(i, "note"), on: "e".repeat(200), text: "n".repeat(2000), kind: "declined" });
    s.resolves = Array.from({ length: MAX_EDITS }, (_, i) => ({ edit: `${"e".repeat(190)}${i}`, verdict: "decline" as const, note: "r".repeat(MAX_TEXT) }));
    const doc = renderDoc(s);
    expect(doc.steps).toHaveLength(MAX_STEPS);
    expect(violations(apply.input, { doc, resolve: s.resolves, board: { ws: "w".repeat(100), prj: "p".repeat(100) } })).toEqual([]);
  });

  it("leaves out an adopted shape id Canvas would refuse, and a link to a task id it would refuse", () => {
    const s = emptyState();
    applyDraw(s, { steps: [{ id: "a", text: "One" }] }, newId);
    const tracked: TrackedEdit = { edit: { id: "e1", by: { id: "u", name: "Ravi" }, at: 1, kind: "add", shape: `shape:${"9".repeat(150)}`, after: "Another" }, mark: "new", state: "new" } as unknown as TrackedEdit;
    expect(settle(s, tracked, "follow", undefined, newId, "a")).toBeUndefined();
    expect(s.doc.steps.some((x) => x.adopt)).toBe(false);
    tracked.edit.shape = "shape:12";
    expect(settle(s, tracked, "follow", undefined, newId, "a")).toBe("a");
    expect(s.doc.steps[0].adopt).toBe("shape:12");
    const linkBack = (continueFrom: string) => {
      const st = emptyState();
      applyDraw(st, { steps: [{ id: "a", text: "One" }] }, newId);
      const did = (LiveBoard.prototype as unknown as { linkBack(this: unknown, st: LiveBoardState): boolean }).linkBack.call({ options: { continueFrom } }, st);
      return { did, links: st.doc.links };
    };
    expect(linkBack("run_0").did).toBe(true);
    expect(linkBack("a".repeat(MAX_KEY + 1))).toEqual({ did: false, links: undefined });
    expect(linkBack("run 0>")).toEqual({ did: false, links: undefined });
  });
});

describe("live board contract: the whole picture, a chat's own board, and a change to a card", () => {
  const dir = new URL("../../../ui/boardkit/test/fixtures/", import.meta.url);
  const boards = readdirSync(dir).map((f) => (JSON.parse(readFileSync(new URL(f, dir), "utf8")) as { board: Record<string, unknown> }).board);
  it("sends every board that agents wrote for the kit in a shape both manifests take", () => {
    for (const board of boards) {
      const s = emptyState(), res = applyDraw(s, { board }, newId, { run: "run_1", now: 1 });
      expect("error" in res && res.error).toBe(false);
      expect(violations(apply.input, { doc: renderDoc(s), board: boardOnWire(chatTarget(`conv_${"a".repeat(400)}`)) })).toEqual([]);
    }
  });
  it("names a board that a Canvas from before chats had boards takes for another workspace's", () => {
    expect(boardOnWire({ session: "conv_1" })).toEqual({ session: "conv_1", ws: "-" });
    expect(boardOnWire({ ws: "ws_1", prj: "p" })).toEqual({ ws: "ws_1", prj: "p" });
  });
  it("takes a change to each field of a card, as Canvas sends it", () => {
    for (const field of at(board.input, "edits", "[]", "field").enum as string[]) {
      const sent = { id: `change-c:1-9-${field}`, by: { id: "me", name: "Pat" }, at: 1, kind: "change", shape: "c:1", card: "ü".repeat(40), field, before: "8", after: "4" };
      expect(violations(board.input, { task: "run_1", edits: [sent] })).toEqual([]);
      expect(parseEdit(sent)).toMatchObject({ card: sent.card, field });
    }
  });
});
