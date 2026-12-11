// Pins what the document model did before it learned to keep shapes it does not know, and the one thing that changed
// when it did: an unknown kind with a good envelope is accepted. A field this build does not know rides along through
// every path that copies a shape, then as now.
import { describe, expect, it } from "vitest";
import { roomOps } from "../src/collab";
import { duplicateOps } from "../src/connectorOps";
import { transact, validShape, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { allKindsDoc, rect } from "./fixtures/boards";
import { tolerantBaselineValidShape } from "./olderBuild.tolerant";

const A = "a:1" as ShapeId;
const extra = { nested: [1, { a: true }], s: "x" };
const withExtra = (): Map<ShapeId, Shape> => new Map([[A, { ...rect(), futureField: extra } as Shape]]);
const futureField = (s: unknown) => (s as { futureField?: unknown } | undefined)?.futureField;

/** Values `validShape` refuses, one per rule the frozen copy has to agree on. An unknown kind is no longer among them. */
const REFUSED: [string, unknown][] = [
  ["not an id", rect()],
  ["a:1", null],
  ["a:1", []],
  ["a:1", { ...rect(), parent: { id: "root", pos: "V0" } }],
  ["a:1", { ...rect(), w: -1 }],
  ["a:1", { ...rect(), fill: "plaid" }],
  ["a:1", { ...rect(), mind: { dir: "sideways" } }],
  ["a:1", { ...rect(), skip: "yes" }],
  ["a:1", { ...rect(), clip: 1 }],
  ["a:1", { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", x: 4 }],
  ["a:1", { kind: "connector", parent: { id: "root", pos: "V" }, from: { shape: "a:1", side: "auto" }, to: { x: 9, y: 9 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral" }],
  ["a:1", { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, route: "curvy", fromHead: "none", toHead: "arrow", stroke: "neutral" }],
  ["a:1", { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", line: "wavy" }],
];

describe("the document model today", () => {
  it("accepts an unknown kind with a good envelope", () => {
    expect(validShape("a:1", { kind: "sparkle", parent: { id: "root", pos: "V" } })).toBeNull();
    // The one place the two part: the build before this one refused it.
    expect(tolerantBaselineValidShape("a:1", { kind: "sparkle", parent: { id: "root", pos: "V" } })).toBe("unknown shape kind");
  });

  it("keeps an unknown extra field through transact, inverse and roomOps", () => {
    const doc = withExtra();
    const t = transact(doc, [{ op: "update", id: A, patch: { x: 5 } }]);
    expect(futureField(t.doc.get(A))).toEqual(extra);
    expect(futureField(transact(t.doc, t.inverse).doc.get(A))).toEqual(extra);
    const [op] = roomOps(doc, t.doc, [A]);
    expect(op).toMatchObject({ op: "set", id: "a:1", base: doc.get(A) });
    expect(futureField((op as { value?: unknown }).value)).toEqual(extra);
  });

  it("duplicateOps copies the unknown field", () => {
    const doc = withExtra();
    const { ops } = duplicateOps(new Layout(doc), [A], () => "a:2" as ShapeId);
    expect(ops).toHaveLength(1);
    const [op] = ops;
    if (op?.op !== "create") throw new Error("expected a create op");
    expect(futureField(op.shape)).toEqual(extra);
    expect((op.shape as { x: number }).x).toBe(rect().x + 24);
  });

  it("the frozen copy agrees with validShape on every fixture value", () => {
    const cases: [string, unknown][] = [...allKindsDoc(), ...REFUSED];
    for (const [id, value] of cases) expect([id, tolerantBaselineValidShape(id, value)]).toEqual([id, validShape(id, value)]);
    expect([...allKindsDoc()].map(([id, v]) => validShape(id, v))).toEqual(Array(11).fill(null));
    expect(REFUSED.map(([id, v]) => validShape(id, v)).filter((r) => r === null)).toEqual([]);
  });
});
