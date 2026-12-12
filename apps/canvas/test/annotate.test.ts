// Comments to the Agent (Labs): which key does what, what a shape is called, the words and hand-off params the Agent gets
// for each action, the private queue's rules, and reading a stored queue that may be malformed.
import { describe, expect, it } from "vitest";
import {
  MAX_ANNOTATION, MAX_PICTURE_B64, MAX_QUEUE, annotateLab, enqueue, keyAction, launchChat, launchNow, launchQueued, pictureAttachment, queueKey,
  readQueue, removeIds, shapeLabel, storedQueue, target, targetPhrase, toggle, type Annotation, type Target,
} from "../src/annotate";
import type { ShapeId } from "../src/model";
import { MAX_ATTACHMENT_TEXT, MAX_PREFILL, parseLaunch } from "../../agent/src/core/launch";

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

  it("keeps every full queued comment after crossing the Agent's prompt limit", () => {
    let queue: Annotation[] = [];
    const comments = Array.from({ length: MAX_QUEUE }, (_, i) => {
      const end = ` comment ${i + 1} ends here`;
      return `${"x".repeat(MAX_ANNOTATION - end.length)}${end}`;
    });
    comments.forEach((comment, i) => { queue = add(queue, heading, comment, `q${i + 1}`, i + 1); });
    const launch = parseLaunch(launchQueued(queue).params);
    expect(launch.send).toBe(true);
    expect(launch.prefill.length).toBeLessThanOrEqual(MAX_PREFILL);
    const rest = must(launch.attachments.find(a => a.label === "Canvas · remaining comments" && a.kind === "text"));
    expect("text" in rest && rest.text.length).toBeLessThanOrEqual(MAX_ATTACHMENT_TEXT);
    const delivered = [launch.prefill, "text" in rest ? rest.text : ""].join("\n");
    comments.forEach((comment, i) => { expect(delivered).toContain(`${i + 1}. About the "Event heading" text: ${comment}`); });
  });
});

describe("where the shape is, and a picture of it", () => {
  const button = target(C, { kind: "rect", text: "Book now" }, { x: 10, y: 20, w: 120, h: 40 }, undefined, "Frame 2");
  const png = { mediaType: "image/png" as const, data: "iVBORw0KGgo=" };

  it("names the frame a shape sits in, for the Agent", () => {
    expect(button.frame).toBe("Frame 2");
    expect(launchNow(button, "Bigger").params.attachments[0].text).toBe('Rectangle "Book now" at x 10, y 20, 120 × 40 (canvas units)\nIn Frame 2\nText: Book now');
    expect(heading.frame).toBeUndefined();
  });

  it("sends a picture after the details, and says in the details what it marks", () => {
    const now = launchNow(button, "Bigger", png);
    expect(now.params.attachments).toHaveLength(2);
    expect(now.params.attachments[1]).toEqual({ kind: "image", title: "Canvas picture · Book now", mediaType: "image/png", data: png.data });
    expect(now.params.attachments[0].text).toContain("The picture shows this part of the board, with the shape outlined.");
    const chat = launchChat(button, "Too tight", png);
    expect(chat.params.attachments[1]?.title).toBe("Canvas picture · Book now: Too tight");
    expect("prompt" in chat.params).toBe(false);
    const q = add(add([], heading, "Bigger", "q1", 1), button, "Round it", "q2", 2);
    const many = launchQueued(q, png);
    expect(many.params.attachments[0].text).toContain("each shape outlined and marked with its number");
    expect(many.params.attachments[0].text).toContain("2. Rectangle \"Book now\" at x 10, y 20, 120 × 40 (canvas units)\n   In Frame 2");
    expect(many.params.attachments[1]?.kind).toBe("image");
  });

  it("goes without a picture it cannot vouch for", () => {
    expect(pictureAttachment("x", null)).toBeNull();
    expect(pictureAttachment("x", { mediaType: "image/png", data: "" })).toBeNull();
    expect(pictureAttachment("x", { mediaType: "image/png", data: "not base64!" })).toBeNull();
    expect(pictureAttachment("x", { mediaType: "image/jpeg" as "image/png", data: "AAAA" })).toBeNull();
    expect(pictureAttachment("x", { mediaType: "image/png", data: "A".repeat(MAX_PICTURE_B64 + 4) })).toBeNull();
    const l = launchNow(button, "Bigger", { mediaType: "image/png", data: "%%%" });
    expect(l.params.attachments).toHaveLength(1);
    expect(l.params.attachments[0].text).not.toContain("picture");
  });

  it("keeps the frame with a queued comment", () => {
    const q = add([], button, "Round it", "q1", 1);
    expect(q[0]?.frame).toBe("Frame 2");
    expect(readQueue(JSON.parse(JSON.stringify(storedQueue(q))))).toEqual(q);
    expect(readQueue({ v: 1, items: [{ ...q[0], frame: 7 }] })[0]).not.toHaveProperty("frame");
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
