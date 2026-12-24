// "Put on a board" from the Browser, the Reader, Notes and the Agent (handoff.ts): notes that say where each came from, read as strictly
// as the hand-offs from Creative and Builder, which stay exactly as they were.
import { BOARD_PUT_LIMITS, boardHandoff } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { arrivalOps, arrivalSize, BOARD_LIMITS, readBoardArrival, selectionOutline, sourceLine, type BoardArrival } from "../src/handoff";
import { buildTree, transact, validShape, type BoxShape, type Doc, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { readStudyArrival } from "../src/studyArrival";

const NOW = 1_800_000_000_000;
const PAGE = { kind: "page", url: "https://tideline.example/beans", title: "Beans", quote: "roasted" };
const PDF = { kind: "document", path: "papers/cells.pdf", page: 3 };
const send = (o: Record<string, unknown> = {}) => ({ handoff: { v: 1, id: "abcdefgh12", at: NOW, from: "browser", title: "Coffee", groups: [{ title: "Pages", items: ["plain", { text: "roasted", from: PAGE }] }], ...o } });
const value = (p: unknown): BoardArrival => { const r = readBoardArrival(p, NOW); if (!r?.ok) throw new Error(r ? r.reason : "nothing"); return r.value; };
const reason = (p: unknown, now = NOW) => { const r = readBoardArrival(p, now); return r && !r.ok ? r.reason : null; };

describe("reading one", () => {
  it("takes the four research apps, strings or words with their place", () => {
    for (const from of ["browser", "reader", "notes", "agent"]) expect(value(send({ from }))).toMatchObject({ from, title: "Coffee" });
    expect(value(send()).groups).toEqual([{ title: "Pages", items: ["plain", "roasted"], sources: [null, PAGE] }]);
    expect(value(send({ groups: [{ title: "Pages", items: ["plain"] }] })).groups).toEqual([{ title: "Pages", items: ["plain"] }]);
  });

  it("keeps each place beside its own words when an empty item is left out", () => {
    expect(value(send({ groups: [{ title: "P", items: [{ text: " " , from: PDF }, { text: "a", from: PAGE }, "", { text: "b", from: PDF }] }] })).groups).toEqual([{ title: "P", items: ["a", "b"], sources: [PAGE, PDF] }]);
  });

  it("cleans a place, and takes one it cannot read as none", () => {
    const got = value(send({ groups: [{ title: "P", items: [{ text: "a", from: { ...PAGE, url: "https://me:pw@tideline.example/beans?token=s#x", secret: 1 } }, { text: "b", from: { kind: "document", path: "../../x" } }, { text: "c", from: "x" }, { text: "d" }] }] }));
    expect(got.groups[0]?.sources).toEqual([PAGE, null, null, null]);
  });

  it("refuses what it cannot read, what is old and what is too much, in words", () => {
    expect(reason(send({ groups: [{ title: "P", items: [{ from: PAGE }] }] }))).toBe("Canvas could not read what was sent. Try again from Browser.");
    expect(reason(send({ groups: [{ title: "P", items: [4] }] }))).toContain("could not read");
    expect(reason(send({ from: "mail" }))).toBe("Canvas could not read what was sent. Try again from the other app.");
    expect(reason(send(), NOW + 11 * 60_000)).toContain("sent a while ago");
    expect(reason(send({ groups: Array.from({ length: 5 }, () => ({ title: "P", items: Array(BOARD_LIMITS.items).fill("x") })) }))).toContain("at most 150 notes");
  });

  it("leaves Creative and Builder as they were: strings only, no places", () => {
    expect(reason(send({ from: "creative" }))).toContain("could not read");
    expect(value(send({ from: "builder", groups: [{ title: "P", items: ["a"] }], back: { project: "p1" } }))).toEqual({ id: "abcdefgh12", from: "builder", title: "Coffee", groups: [{ title: "P", items: ["a"] }], back: { app: "builder", params: { project: "p1" } } });
  });

  it("leaves Reader's map to Study, and Reader's notes to the board", () => {
    expect(readStudyArrival(send({ from: "reader" }), NOW)).toBeNull();
    expect(readStudyArrival({ handoff: { v: 1, id: "abcdefgh12", at: NOW, from: "reader", title: "x", back: { path: "/a.pdf" } } }, NOW)).toMatchObject({ ok: false });
  });
});

it("puts each place on its own sticky, and the heading is not one of the ideas", () => {
  const doc: Doc = new Map();
  let n = 0;
  const h = value(send()), made = arrivalOps(h, { doc, tree: buildTree(doc), beside: null, anchor: { x: 0, y: 0 }, nextId: () => `a:${++n}` as ShapeId, source: sourceLine("browser", NOW, "en-GB") });
  expect(made.ops).toHaveLength(arrivalSize(h));
  const after = transact(doc, made.ops).doc, notes = [...after.values()].filter((s) => s.kind === "sticky") as BoxShape[];
  expect(notes.map((s) => s.source)).toEqual([undefined, PAGE]);
  for (const [id, s] of after) expect(validShape(id, s)).toBeNull();
  const l = new Layout(after);
  expect(selectionOutline({ doc: l.doc, tree: l.tree, bounds: (id) => l.bounds(id) }, made.top, () => "Frame 1")).toEqual({ title: "Coffee", items: ["plain", "roasted"] });
});

describe("what the SDK builds for the research apps", () => {
  it("is inside Canvas's limits, and even the most it sends is read whole", () => {
    expect(BOARD_PUT_LIMITS).toEqual(BOARD_LIMITS);
    const words = "word ".repeat(400);
    const put = boardHandoff({ from: "reader", title: words, about: words, groups: Array.from({ length: 12 }, () => ({ title: words, items: Array.from({ length: 60 }, () => ({ text: words, from: { kind: "document" as const, path: "papers/cells.pdf", page: 3 } })) })) }, { at: NOW });
    const got = value(put?.params);
    expect([got.groups.length, got.groups.reduce((n, g) => n + g.items.length, 0)]).toEqual([BOARD_LIMITS.groups, put?.count]);
    expect(got.groups.map((g) => g.items)).toEqual(put?.params.handoff.groups.map((g) => g.items.map((i) => i.text)));
    expect(got.groups.every((g) => g.sources?.every((s) => s?.kind === "document"))).toBe(true);
    expect(got.about).toBe(put?.params.handoff.about);
  });
});
