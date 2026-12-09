// Comments to the Agent (Labs): which key does what, what a shape is called, the words and hand-off params the Agent gets
// for each action, the private queue's rules, and reading a stored queue that may be malformed.
import { describe, expect, it } from "vitest";
import {
  MAX_ANNOTATION, MAX_QUEUE, annotateLab, enqueue, keyAction, launchChat, launchNow, launchQueued, queueKey, readQueue, removeIds,
  shapeLabel, storedQueue, target, targetPhrase, toggle, type Annotation, type Target,
} from "../src/annotate";
import type { ShapeId } from "../src/model";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
/** Queue with a test's own id and time; a refusal fails the test. */
const add = (q: Annotation[], t: Target, text: string, id: string, at: number) => must(enqueue(q, t, text, id, at), "queued");

const A = "abc:1" as ShapeId, B = "abc:2" as ShapeId, C = "abc:3" as ShapeId;
const heading: Target = target(A, { kind: "text", text: "Event   heading\n" }, { x: 120.4, y: 39.6, w: 320, h: 48.2 });
const box: Target = target(B, { kind: "rect" }, { x: 0, y: 0, w: 100, h: 50 });

describe("the Labs switch", () => {
  it("is on only for an explicit true", () => {
    expect(annotateLab(undefined)).toBe(false);
    expect(annotateLab({})).toBe(false);
    expect(annotateLab({ labsAnnotate: "true" })).toBe(false);
    expect(annotateLab({ labsAnnotate: 1 })).toBe(false);
    expect(annotateLab({ labsAnnotate: false })).toBe(false);
    expect(annotateLab({ labsAnnotate: true })).toBe(true);
  });
});

describe("keyAction", () => {
  it("Enter sends now, ⌘/Ctrl+Enter queues, ⇧⌘/⇧Ctrl+Enter adds to the chat", () => {
    expect(keyAction({ key: "Enter" })).toBe("now");
    expect(keyAction({ key: "Enter", metaKey: true })).toBe("queue");
    expect(keyAction({ key: "Enter", ctrlKey: true })).toBe("queue");
    expect(keyAction({ key: "Enter", metaKey: true, shiftKey: true })).toBe("chat");
    expect(keyAction({ key: "Enter", ctrlKey: true, shiftKey: true })).toBe("chat");
  });
  it("Shift+Enter is a new line, and other keys, Alt and an input method's Enter do nothing", () => {
    expect(keyAction({ key: "Enter", shiftKey: true })).toBeNull();
    expect(keyAction({ key: "a" })).toBeNull();
    expect(keyAction({ key: "Enter", altKey: true })).toBeNull();
    expect(keyAction({ key: "Enter", isComposing: true })).toBeNull();
  });
});

describe("labels", () => {
  it("a shape's own text, single-spaced and clipped, else a frame's name, else its kind", () => {
    expect(shapeLabel({ kind: "text", text: "  Event\n heading " })).toBe("Event heading");
    const long = shapeLabel({ kind: "text", text: "word ".repeat(30) });
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith("…")).toBe(true);
    expect(shapeLabel({ kind: "frame" }, "Frame 2")).toBe("Frame 2");
    expect(shapeLabel({ kind: "frame" })).toBe("Frame");
    expect(shapeLabel({ kind: "rect", text: "   " })).toBe("Rectangle");
    expect(shapeLabel({ kind: "ellipse" })).toBe("Ellipse");
    expect(shapeLabel({ kind: "text", text: "" })).toBe("Text");
  });
  it("a target rounds its geometry and keeps the shape's text", () => {
    expect(heading).toEqual({ shape: A, label: "Event heading", kind: "text", rect: { x: 120, y: 40, w: 320, h: 48 }, text: "Event   heading" });
    expect(box.text).toBeUndefined();
  });
  it("names the shape in a sentence", () => {
    expect(targetPhrase(heading)).toBe('the "Event heading" text');
    expect(targetPhrase(box)).toBe("a rectangle");
    expect(targetPhrase({ label: "Ellipse", kind: "ellipse" })).toBe("an ellipse");
    expect(targetPhrase({ label: "Frame 3", kind: "frame" })).toBe("Frame 3");
  });
});

describe("hand-offs to the Agent", () => {
  it("send now: the Agent's sidebar panel, sent at once, the comment phrased with its shape and the shape attached", () => {
    const l = launchNow(heading, "  Make this heading easier to scan. ");
    expect(l).toMatchObject({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel" });
    expect(l.params.send).toBe(true);
    expect(l.params.source).toBe("canvas");
    expect(l.params.prompt).toBe('On my canvas, about the "Event heading" text: Make this heading easier to scan.');
    expect(l.params.attachments).toHaveLength(1);
    expect(l.params.attachments[0]).toMatchObject({ kind: "text", title: "Canvas · Event heading" });
    expect(l.params.attachments[0]?.text).toContain('Text "Event heading" at x 120, y 40, 320 × 48');
    expect(l.params.attachments[0]?.text).toContain("Text: Event   heading");
    expect("mode" in l.params).toBe(false);
  });

  it("add to chat: no prompt and no send, so the person's own draft stays; the comment and shape ride as one chip", () => {
    const l = launchChat(box, "Too much padding");
    expect(l.slot).toBe("sidebar-panel");
    expect("prompt" in l.params).toBe(false);
    expect("send" in l.params).toBe(false);
    expect(l.params.source).toBe("canvas");
    expect(l.params.attachments).toHaveLength(1);
    const a = must(l.params.attachments[0]);
    expect(a.title).toBe("Canvas · Rectangle: Too much padding");
    expect(a.title.length).toBeLessThanOrEqual(60);
    expect(a.text).toContain("Comment on my canvas, about a rectangle: Too much padding");
    expect(a.text).toContain('Rectangle "Rectangle" at x 0, y 0, 100 × 50');
    expect(must(launchChat(box, "x".repeat(200)).params.attachments[0]).title.length).toBeLessThanOrEqual(60);
  });

  it("queued: one message, sent at once, a numbered list and every shape in one attachment", () => {
    let q: Annotation[] = [];
    q = add(q, heading, "Bigger", "q1", 1);
    q = add(q, box, "Round the corners", "q2", 2);
    const l = launchQueued(q);
    expect(l.params.send).toBe(true);
    expect(l.params.prompt).toBe('Comments on my canvas:\n1. About the "Event heading" text: Bigger\n2. About a rectangle: Round the corners');
    expect(l.params.attachments).toHaveLength(1);
    expect(l.params.attachments[0]?.title).toBe("Canvas · 2 shapes");
    expect(l.params.attachments[0]?.text).toContain('1. Text "Event heading"');
    expect(l.params.attachments[0]?.text).toContain('2. Rectangle "Rectangle"');
    expect(launchQueued(q.slice(0, 1)).params.attachments[0]?.title).toBe("Canvas · 1 shape");
  });
});

describe("the queue", () => {
  it("adds checked and numbered, toggles, removes and renumbers", () => {
    let q = add([], heading, " First ", "q1", 1);
    q = add(q, box, "Second", "q2", 2);
    q = add(q, heading, "Third", "q3", 3);
    expect(q.map((a) => [a.id, a.n, a.checked, a.text])).toEqual([["q1", 1, true, "First"], ["q2", 2, true, "Second"], ["q3", 3, true, "Third"]]);
    expect(q[0]).toMatchObject({ shape: A, label: "Event heading", kind: "text", rect: { x: 120, y: 40, w: 320, h: 48 }, shapeText: "Event   heading", created: 1 });
    q = toggle(q, "q2");
    expect(q.map((a) => a.checked)).toEqual([true, false, true]);
    q = removeIds(q, ["q1"]);
    expect(q.map((a) => [a.id, a.n])).toEqual([["q2", 1], ["q3", 2]]);
  });
  it("refuses an empty comment and a full queue", () => {
    expect(enqueue([], heading, "   ", "q", 1)).toBeNull();
    let q: Annotation[] = [];
    for (let i = 0; i < MAX_QUEUE; i++) q = add(q, box, `c${i}`, `q${i}`, i);
    expect(q).toHaveLength(MAX_QUEUE);
    expect(enqueue(q, box, "one more", "qx", 99)).toBeNull();
    expect(must(add([], box, "y".repeat(MAX_ANNOTATION + 50), "q", 1)[0]).text).toHaveLength(MAX_ANNOTATION);
  });
  it("is kept per board and person", () => {
    expect(queueKey("ws:1", "usr_a")).not.toBe(queueKey("ws:2", "usr_a"));
    expect(queueKey("ws:1", "usr_a")).not.toBe(queueKey("ws:1", "usr_b"));
    expect(queueKey("ws:1", "usr_a").startsWith("canvas-annotate:v1:")).toBe(true);
  });
});

describe("reading a stored queue", () => {
  const good = (o: Partial<Annotation> = {}) => ({ id: "q1", n: 7, shape: A, label: "Event heading", kind: "text", rect: { x: 1, y: 2, w: 3, h: 4 }, text: "Bigger", created: 5, checked: false, ...o });

  it("round-trips what it wrote", () => {
    const q = add(add([], heading, "Bigger", "q1", 1), box, "Round", "q2", 2);
    expect(readQueue(JSON.parse(JSON.stringify(storedQueue(q))))).toEqual(q);
  });
  it("reads nothing from a missing, foreign or malformed value", () => {
    for (const raw of [undefined, null, "x", [], { items: [good()] }, { v: 2, items: [good()] }, { v: 1 }, { v: 1, items: "x" }]) expect(readQueue(raw)).toEqual([]);
  });
  it("drops malformed entries and repeats, keeps the rest numbered again, and caps the queue", () => {
    const bad = [
      null, "x", good({ id: "" }), good({ shape: "nope" as ShapeId }), good({ kind: "star" as never }), good({ label: "" }),
      good({ rect: { x: 1, y: 2, w: Number.NaN, h: 4 } }), good({ rect: undefined as never }), good({ text: "  " }), good({ text: "z".repeat(MAX_ANNOTATION + 1) }),
      good({ created: "now" as never }), good({ shapeText: 4 as never }),
    ];
    const q = readQueue({ v: 1, items: [...bad, good(), good({ text: "again" }), good({ id: "q2", shape: C, kind: "ellipse", checked: undefined as never })] });
    expect(q.map((a) => [a.id, a.n, a.checked])).toEqual([["q1", 1, false], ["q2", 2, true]]);
    const many = readQueue({ v: 1, items: Array.from({ length: MAX_QUEUE + 5 }, (_, i) => good({ id: `q${i}` })) });
    expect(many).toHaveLength(MAX_QUEUE);
    expect(many.at(-1)?.n).toBe(MAX_QUEUE);
  });
});
