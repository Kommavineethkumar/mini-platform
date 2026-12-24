// "Put on a board" for words and pages from any app (sentBoard.ts): what they become, that huge and hostile words stay inside the
// board's limits, and what Send to… gives another app about a selection.
import { describe, expect, it } from "vitest";
import { readSent, type SentIn } from "@mini/kit";
import { parseIntentBack } from "@mini/sdk";
import { boardWords } from "../src/boardWords";
import { isSourceLine } from "../src/fromLine";
import { ARRIVAL_SPACE } from "../src/handoff";
import { validShape, type BoxShape, type Doc, type ShapeId } from "../src/model";
import { readSentBoard, sentBoardOps, sentProblem, sentSentence, sentSize, sentSource, SENT_BOARD, shareOf } from "../src/sentBoard";
import { sourceOf } from "../src/shapeSource";
import { Layout } from "../src/spatial";

const AT = Date.UTC(2026, 11, 24, 10);
const sent = (data: Record<string, unknown>, intent = "share.text"): SentIn => { const r = readSent({ intent, data, from: "dev.mini.notes" }, parseIntentBack); if (!r?.ok) throw new Error("refused"); return r.value; };
const put = (data: Record<string, unknown>, intent?: string, beside: { x: number; y: number; w: number; h: number } | null = null) => {
  const b = readSentBoard(sent(data, intent), "Notes", sentSource({ intent, data, from: "dev.mini.notes" }, String(data.title)));
  let n = 0;
  const layout = new Layout(new Map() as Doc);
  const r = sentBoardOps(b, { doc: layout.doc, tree: layout.tree, beside, anchor: { x: 0, y: 0 }, nextId: () => `t:${++n}` as ShapeId }, "Notes", AT);
  const shapes = r.ops.flatMap((o) => (o.op === "create" ? [{ id: o.id, ...(o.shape as BoxShape) }] : []));
  for (const s of shapes) expect(validShape(s.id, r.ops.flatMap((o) => (o.op === "create" && o.id === s.id ? [o.shape] : []))[0])).toBeNull();
  return { b, r, shapes, doc: new Map(r.ops.flatMap((o) => (o.op === "create" ? [[o.id, o.shape] as const] : []))) as Doc };
};
const overlaps = (a: BoxShape, b: BoxShape) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("words on a board", () => {
  it("become a heading, where they came from, and a note per item, with nothing over anything", () => {
    const { b, r, shapes } = put({ title: "Launch plan", text: "- Pick a date\n- [x] Book the room\n- Ask Rico" });
    expect(shapes.filter((s) => s.kind === "text").map((s) => s.text)).toEqual(["Launch plan", expect.stringMatching(/^From Notes · .*2026/)]);
    expect(shapes.filter((s) => s.kind === "sticky").map((s) => s.text)).toEqual(["Pick a date", "Done: Book the room", "Ask Rico"]);
    expect(r.top).toHaveLength(5);
    expect(sentSentence(b, r)).toBe("3 sticky notes are on the board.");
    expect(shapes.length).toBe(sentSize(b));
    for (const a of shapes) for (const c of shapes) if (a !== c) expect(overlaps(a, c), `${a.text} over ${c.text}`).toBe(false);
  });

  it("put a long paragraph in a text box, in its place in the order", () => {
    const long = "This one goes on. ".repeat(20).trim();
    const { b, r, shapes } = put({ title: "T", text: `First thought.\n\n${long}\n\nLast thought.` });
    expect(shapes.slice(2).map((s) => [s.kind, s.text])).toEqual([["sticky", "First thought."], ["text", long], ["sticky", "Last thought."]]);
    const [first, box, last] = shapes.slice(2);
    expect(first && box && last && first.y + first.h < box.y && box.y + box.h < last.y).toBe(true);
    expect(sentSentence(b, r)).toBe("2 sticky notes and 1 text box are on the board.");
  });

  it("give each heading a frame that holds its notes", () => {
    const { shapes, r, b } = put({ title: "Offsite", text: "Hello.\n\n## Ideas\n- Hack week\n- Quiz\n\n## Decided\n- Lisbon" });
    const frames = shapes.filter((s) => s.kind === "frame");
    expect(frames.map((f) => f.text)).toEqual(["Ideas", "Decided"]);
    for (const f of frames) for (const n of shapes.filter((s) => s.parent.id === f.id)) expect(n.x >= 0 && n.y >= 0 && n.x + n.w <= f.w && n.y + n.h <= f.h).toBe(true);
    expect(shapes.filter((s) => s.parent.id === frames[0]?.id).map((s) => s.text)).toEqual(["Hack week", "Quiz"]);
    const tops = shapes.filter((s) => s.parent.id === "root");
    for (const a of tops) for (const c of tops) if (a !== c) expect(overlaps(a, c)).toBe(false);
    expect(sentSentence(b, r)).toBe("2 frames and 4 sticky notes are on the board.");
  });

  it("go to the right of what is there", () => {
    const { shapes } = put({ title: "T", text: "- a" }, "share.text", { x: 100, y: 50, w: 300, h: 200 });
    expect(Math.min(...shapes.map((s) => s.x))).toBe(400 + ARRIVAL_SPACE);
    expect(Math.min(...shapes.map((s) => s.y))).toBe(50);
  });

  it("stop at the limits and say what did not fit", () => {
    const { b, r, shapes } = put({ title: "Big", text: Array.from({ length: 5000 }, (_, i) => `- ${"x".repeat(900)} ${i}`).join("\n") });
    expect(shapes.filter((s) => s.kind === "sticky").length).toBe(SENT_BOARD.things);
    expect(b.left).toBeGreaterThan(0);
    expect(sentSentence(b, r)).toMatch(/^100 sticky notes are on the board\. \d+ more did not fit\.$/);
    expect(Math.max(...shapes.map((s) => s.text?.length ?? 0))).toBeLessThanOrEqual(SENT_BOARD.long);
    const many = readSentBoard(sent({ title: "M", text: Array.from({ length: 30 }, (_, i) => `# H${i}\n- a`).join("\n") }), "Notes");
    expect(many.groups.length).toBe(SENT_BOARD.sections);
    expect(many.left).toBe(22);
  });

  it("keep markup as words, and a title alone as a title", () => {
    const { shapes } = put({ title: "<img src=x onerror=alert(1)>", text: "<script>alert(1)</script> and more" });
    expect(shapes.map((s) => s.text)).toContain("<script>alert(1)</script> and more");
    const alone = put({ title: "Only this", text: "Only this" });
    expect(alone.shapes).toHaveLength(2);
    expect(sentSentence(alone.b, alone.r)).toBe("Its title is on the board. Nothing else was sent.");
  });
});

describe("a page on a board", () => {
  it("is the card a pasted link makes, with its excerpt, and keeps the cleaned address as its source", () => {
    const { b, r, shapes } = put({ url: "https://www.example.com/blog/a%20post?utm_source=x&id=1", title: "A good post", excerpt: "e".repeat(900) }, "share.url");
    expect(shapes).toHaveLength(1);
    const [card] = shapes;
    expect(card).toMatchObject({ kind: "sticky", fill: "neutral", source: { kind: "page", url: "https://www.example.com/blog/a%20post?id=1", title: "A good post" } });
    expect(card?.text).toMatch(/^A good post\nexample\.com\n\ne{100,300}…$/);
    expect(sentSentence(b, r)).toBe("1 link is on the board.");
    expect(put({ url: "https://example.com/" }, "share.url").shapes[0]?.text).toBe("example.com");
  });

  it("says why a send cannot be used", () => {
    expect(sentProblem("link", "Notes")).toBe("Canvas takes web pages only, so what Notes sent was not added.");
    expect(sentProblem("empty", "the other app")).toContain("the board is as it was");
  });
});

describe("where it came from", () => {
  const from = (app: string, data: Record<string, unknown>) => sentSource({ intent: "share.text", from: app, data }, "Trip");
  it("is the page or the PDF named beside the words, else the note or chat the way back opens in the app the host named", () => {
    expect(from("dev.mini.browser", { url: "https://a.example/x", sourceTitle: "A" })).toEqual({ kind: "page", url: "https://a.example/x", title: "A" });
    expect(from("dev.mini.reader", { path: "papers/a.pdf", page: 3 })).toEqual({ kind: "document", path: "papers/a.pdf", page: 3, title: "Trip" });
    const back = { view: "main", params: { noteId: "n1", conversationId: "c1" } };
    expect(from("dev.mini.notes", { back })).toEqual({ kind: "note", id: "n1", title: "Trip" });
    expect(from("dev.mini.agent", { back })).toEqual({ kind: "chat", id: "c1", title: "Trip" });
    expect(from("acme.crm", { back })).toBeNull();
  });
  it("is nothing for an address or a path that is not one", () => {
    for (const d of [{ url: "javascript:alert(1)" }, { url: "file:///etc/passwd" }, { path: "../../secret" }, { back: { view: "main", params: { noteId: {} } } }, {}]) expect(from("dev.mini.notes", d)).toBeNull();
    expect(sentSource(null, "x")).toBeNull();
  });
  it("goes on every note, in a frame or not, and not on the heading", () => {
    const { shapes } = put({ title: "T", text: "Hello.\n\n## Ideas\n- Quiz", back: { view: "main", params: { noteId: "n1" } } });
    expect(shapes.filter((s) => s.source).map((s) => s.text)).toEqual(["Hello.", "Quiz"]);
  });
});

describe("the line that says where it came from", () => {
  const box = (kind: string, text: string) => ({ kind, parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 1, h: 1, rot: 0, fill: "none", stroke: "none", text }) as unknown as BoxShape;
  it("is told from what a person writes, in any language's date and from any app", () => {
    for (const t of ["From Creative · 16 December 2026\nBrainstorm · 3 cards", "From Acme CRM · 24. Dezember 2026", "From Notes · ٢٤ ديسمبر ٢٠٢٦"]) expect(isSourceLine(box("text", t)), t).toBe(true);
    for (const t of ["From Monday we meet earlier", "From Lisbon · the long way", "Notes from Rico · 2026"]) expect(isSourceLine(box("text", t)), t).toBe(false);
    expect(isSourceLine(box("sticky", "From Creative · 16 December 2026"))).toBe(false);
    expect(isSourceLine(undefined)).toBe(false);
  });
});

describe("Send to… from a selection", () => {
  const words = (doc: Doc, ids: ShapeId[], plain = true) => {
    const l = new Layout(doc);
    return boardWords({ doc, tree: l.tree, bounds: (id) => l.bounds(id), sourceOf: (id) => sourceOf(doc.get(id), false), frameName: () => "Frame 1" }, ids.filter((id) => !isSourceLine(doc.get(id))), { max: 90_000, plain });
  };
  it("sends its words in reading order, named for their heading, and a way back to the shapes", () => {
    const { doc, r } = put({ title: "Launch plan", text: "- Pick a date\n- Ask Rico" });
    expect(shareOf(words(doc, r.top), { go: "t:1,t:2" })).toEqual({ intent: "share.text", data: { text: "- Pick a date\n- Ask Rico", title: "Launch plan", back: { view: "main", params: { go: "t:1,t:2" } } } });
  });
  it("has no source lines, and Save to Notes says one place once under the notes from it", () => {
    const { doc, r } = put({ title: "Launch plan", text: "- Pick a date\n- Ask Rico", back: { view: "main", params: { noteId: "n1" } } });
    expect(words(doc, r.top)?.markdown).toBe("- Pick a date\n- Ask Rico");
    expect(words(doc, r.top, false)?.markdown).toBe("- Pick a date\n- Ask Rico\n\n> — Source: Launch plan · via Notes");
  });
  it("keeps a frame's name over its notes", () => {
    const { doc, r } = put({ title: "Offsite", text: "Hello.\n\n## Ideas\n- Hack week\n- Quiz" });
    expect(shareOf(words(doc, r.top), null)?.data).toEqual({ title: "Offsite", text: "- Hello.\n\n## Ideas\n\n- Hack week\n- Quiz" });
  });
  it("sends one note as it is, a link's card as the page, a page's excerpt with its source, and nothing for nothing", () => {
    const one = put({ title: "T", text: "- Hack week" }), note = one.shapes.find((s) => s.kind === "sticky");
    expect(shareOf(words(one.doc, note ? [note.id] : []), null)).toEqual({ intent: "share.text", data: { text: "Hack week", title: "Ideas from the board" } });
    const page = put({ url: "https://a.example/", title: "A" }, "share.url");
    expect(shareOf(words(page.doc, page.r.top), null)).toEqual({ intent: "share.url", data: { url: "https://a.example/", title: "A" } });
    const said = put({ url: "https://a.example/", title: "A", excerpt: "What it says" }, "share.url");
    expect(shareOf(words(said.doc, said.r.top), null)).toEqual({ intent: "share.url", data: { url: "https://a.example/", title: "A", excerpt: "What it says" } });
    expect(words(said.doc, said.r.top, false)?.markdown).toBe("- What it says\n\n> — Source: [A](https://a.example/) · via Browser");
    expect(shareOf(null, null)).toBeNull();
  });
});
