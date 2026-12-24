// The live board drawing a whole picture: goal, cards, cables, checks, steps and thoughts from one description, once; the cards a person
// moved or edited kept; each edit told by card and field; and what the agent wants on a held card said beside it, never written over it.
import { describe, expect, it } from "vitest";
import type { BoardDoc } from "@mini/boardkit";
import { cardOf, editCard } from "../src/cards";
import { ROOM_MAX } from "../src/collab";
import { detect, editBatches, outline, planApply, readFrames, validDoc, type LiveBoardDoc } from "../src/liveboard";
import { attached, isBox, isConnector, type BoxShape, type Connector, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { rect } from "./fixtures/boards";
import { ANA, Board, doc, need, overlap, step, three } from "./fixtures/liveBoard";

type Picture = NonNullable<LiveBoardDoc["board"]>;
const part = (id: string, title: string, more: Partial<BoardDoc["picture"]["parts"][number]> = {}) => ({ id, kind: "part", title, ...more });
const picture = (more: Partial<Picture> = {}): Picture => ({
  goal: "Orders are searchable in a second",
  decision: { title: "Copy first, then switch" },
  picture: {
    title: "How orders move",
    parts: [part("db", "Orders database", { kind: "store" }), part("reader", "Reader", { kind: "limit", value: "At most 8", object: { is: "ports", count: 8 } }), part("shape", "Shape each order"), part("search", "Search", { kind: "store" })],
    links: [["db", "reader"], ["reader", "shape"], ["shape", "search"], ["db", "search", "side"]],
  },
  checks: { items: [{ id: "count", title: "Counts match", state: "todo" }, { id: "load", title: "Load stays low", state: "pass" }] },
  thinking: [{ id: "why8", kind: "thought", title: "Why 8?" }],
  ...more,
});
const whole = (board: Partial<Picture> = {}, more: Partial<LiveBoardDoc> = {}): LiveBoardDoc => doc(three(), { board: picture(board), ...more });
const withPart = (id: string, change: Record<string, unknown>): Picture => { const p = picture(); return { ...p, picture: { ...p.picture, parts: p.picture.parts.map((x) => (x.id === id ? { ...x, ...change } : x)) } }; };
const card = (b: Board, id: string): BoxShape => b.shape(need(b.entry().extra?.[`k:${id}`], id)[0]) as BoxShape;
const cardId = (b: Board, id: string): ShapeId => need(b.entry().extra?.[`k:${id}`], id)[0];
const said = (b: Board, id: string) => need(cardOf(card(b, id)), id);
const marks = (b: Board): string[] => b.boxes().filter((s) => s.kind === "text").map((s) => s.text ?? "");
/** A person's change to a card, as the card editor writes it. */
const edits = (b: Board, id: string, change: Parameters<typeof editCard>[1]): void => { b.write([{ op: "update", id: cardId(b, id), patch: editCard(card(b, id), change) }], ANA); };

describe("a task that ends", () => {
  it("leaves a card with an unanswered change as the person has it, and says so beside it", () => {
    const b = new Board(); b.apply(whole());
    edits(b, "reader", { value: "At most 4" });
    b.look();
    b.apply(whole({}, { status: "complete" }));
    expect(said(b, "reader").value).toBe("At most 4");
    expect(marks(b)).toContain("Changed, not answered before the task ended");
    expect(b.apply(whole({}, { status: "complete" })).ops).toEqual([]);
  });
});

describe("drawing a description", () => {
  it("draws every card once, in one change, and nothing the second time", () => {
    const b = new Board(), plan = b.apply(whole());
    const faces = b.boxes().map(cardOf).filter((c) => !!c);
    expect(faces.map((c) => c?.as).sort()).toEqual(["check", "check", "decision", "goal", "part", "part", "part", "part", "step", "step", "step", "thought"]);
    expect(b.lines().filter((l) => l.cable && l.cable !== "step")).toHaveLength(4);
    expect(plan.ops.every((o) => o.op === "create")).toBe(true);
    expect(b.apply(whole()).ops).toEqual([]);
  });
  it("puts everything in the task's frame, with no card on another", () => {
    const b = new Board(), plan = b.apply(whole()), frame = b.shape(plan.frame) as BoxShape, all = b.boxes().filter((s) => s !== frame);
    for (const s of all) { expect(s.parent.id).toBe(plan.frame); expect(s.x).toBeGreaterThanOrEqual(0); expect(s.x + s.w, s.text).toBeLessThanOrEqual(frame.w); expect(s.y + s.h, s.text).toBeLessThanOrEqual(frame.h); }
    all.forEach((s, i) => { for (const t of all.slice(i + 1)) expect(overlap(s, t), `${s.text} on ${t.text}`).toBe(false); });
  });
  it("leaves the same words on each shape for a build that cannot draw cards", () => {
    const b = new Board(); b.apply(whole());
    expect(card(b, "reader").text).toBe("Reader\nAt most 8");
    expect(b.step("a").text).toContain("[Done]");
  });
  it("draws a doc without a picture as before", () => {
    const b = new Board(); b.apply(doc(three()));
    expect(b.boxes().some((s) => s.card !== undefined)).toBe(false);
    expect(b.lines().some((l) => l.cable !== undefined)).toBe(false);
  });
  it("changes only what changed, and keeps the cards a person knows in their places", () => {
    const b = new Board(); b.apply(whole());
    const at = (id: string) => { const s = card(b, id); return [s.x, s.y]; }, before = ["db", "reader", "shape", "search"].map(at);
    const next = picture(); next.picture.parts.push(part("queue", "Waiting line")); next.picture.links?.push(["reader", "queue"]);
    const plan = b.apply(whole(next));
    expect(["db", "reader", "shape", "search"].map(at)).toEqual(before);
    expect(plan.ops.filter((o) => o.op === "create")).toHaveLength(2);
    expect(plan.ops.some((o) => o.op === "delete")).toBe(false);
  });
  it("takes away what the description no longer has", () => {
    const b = new Board(); b.apply(whole());
    const p = picture(); b.apply(whole({ picture: { ...p.picture, parts: p.picture.parts.slice(0, 3), links: [["db", "reader"], ["reader", "shape"]] }, checks: undefined, thinking: [] }));
    expect(b.boxes().map(cardOf).filter((c) => c?.as === "part")).toHaveLength(3);
    expect(marks(b)).not.toContain("Checks");
    expect(b.lines().filter((l) => l.cable === "flow")).toHaveLength(2);
  });
  it("carries ideas, noticed items and notes as thoughts", () => {
    const b = new Board(); b.apply(whole({}, { ideas: [{ id: "i1", text: "Cache it", from: "Ana" }], noticed: [{ id: "n1", text: "Old rows" }] }));
    expect(b.boxes().map(cardOf).filter((c) => c?.as === "thought").map((c) => c?.note ?? c?.title)).toEqual(expect.arrayContaining(["Why 8?", "Cache it", "Old rows"]));
  });
  it("reads back as text, with each card's words under what leads to it", () => {
    const b = new Board(); b.apply(whole());
    const [frame] = readFrames(b.entries, b.doc, () => "Someone");
    expect(frame.outline).toMatch(/- Orders database \(Agent\)\n {2}- Reader \/ At most 8 \(Agent\)\n {4}- Shape each order/);
    expect(frame.outline).toContain("Counts match / [Not run yet]");
    expect(frame.outline).not.toContain("- Checks (");
  });
  it("refuses a picture it could not draw, and says why", () => {
    expect(validDoc(whole())).toBeNull();
    expect(validDoc(whole({ picture: { parts: [{ id: "a", kind: "part", title: 3 as never }] } }))).toMatch(/card/);
    expect(validDoc(whole({ picture: { parts: [part("a b", "A")] } }))).toMatch(/id/);
    expect(validDoc(whole({ picture: { parts: [part("a", "A"), part("a", "B")] } }))).toMatch(/share an id/);
    expect(validDoc(whole({ picture: { parts: Array.from({ length: 40 }, (_, i) => part(`p${i}`, "P")) } }))).toMatch(/too many/);
    expect(validDoc(whole({ picture: { parts: [part("a", "A")], links: [["a"] as never] } }))).toMatch(/link/);
  });
});

describe("a person's edits to cards", () => {
  it("says which card and field changed, and what it was", () => {
    const b = new Board(); b.apply(whole()); expect(b.look()).toEqual([]);
    edits(b, "reader", { value: "At most 4" });
    const [e, ...more] = b.look();
    expect(more).toEqual([]);
    expect(e).toMatchObject({ kind: "change", card: "reader", field: "value", before: "At most 8", after: "At most 4", by: { id: ANA } });
    expect(editBatches([e])[0][0]).toMatchObject({ card: "reader", field: "value" });
    expect(b.look()).toEqual([]);
  });
  it("tells each field on its own, and knows an edit it did not see being made", () => {
    const b = new Board(); b.apply(whole());
    edits(b, "reader", { value: "At most 4", note: "The shop is busy" });
    b.docs.clear();
    expect(b.look().map((e) => [e.field, e.before ?? "", e.after])).toEqual([["value", "At most 8", "At most 4"], ["note", "", "The shop is busy"]]);
  });
  it("tells an edit made in a build that has no cards by its words", () => {
    const b = new Board(); b.apply(whole());
    b.write([{ op: "update", id: cardId(b, "reader"), patch: { text: "Reader\nAt most 5" } }], ANA);
    expect(b.look()[0]).toMatchObject({ kind: "change", card: "reader", after: "Reader\nAt most 5" });
  });
  it("holds the card as the person left it until the agent answers, and then shows why it changed", () => {
    const b = new Board(); b.apply(whole());
    edits(b, "reader", { value: "At most 4" }); const [e] = b.look();
    b.apply(whole()); expect(said(b, "reader").value).toBe("At most 4");
    b.apply(whole(withPart("reader", { value: "At most 4", object: { is: "ports", count: 4 }, why: "You set it to 4" })), [{ edit: e.id, verdict: "follow" }]);
    expect(said(b, "reader")).toMatchObject({ value: "At most 4", why: "You set it to 4", object: { count: 4 } });
    expect(said(b, "reader").edited).toBeUndefined();
    expect(b.look()).toEqual([]);
  });
  it("pins the reason for a no to the card, with what the person had put", () => {
    const b = new Board(); b.apply(whole());
    edits(b, "reader", { value: "At most 20" }); const [e] = b.look();
    b.apply(whole(), [{ edit: e.id, verdict: "decline", note: "The database allows 10" }]);
    expect(said(b, "reader")).toMatchObject({ value: "At most 8", why: "Not taken (At most 20): The database allows 10" });
    b.apply(whole({}, { notes: [{ id: "o1", on: e.id, text: "The database allows 10", kind: "declined" }] })); expect(said(b, "reader").why).toBe("Not taken (At most 20): The database allows 10");
    b.now += 10;
    b.apply(whole(withPart("reader", { value: "At most 9", why: "One more is free", made: { run: "run_1", at: b.now } }))); expect(said(b, "reader").why).toBe("One more is free");
  });
  it("keeps a move and the agent's change to the same card", () => {
    const b = new Board(); b.apply(whole());
    b.write([{ op: "update", id: cardId(b, "reader"), patch: { x: 900, y: 700 } }], ANA); expect(b.look()).toEqual([]);
    b.apply(whole(withPart("reader", { value: "At most 6" })));
    expect(card(b, "reader")).toMatchObject({ x: 900, y: 700 }); expect(said(b, "reader").value).toBe("At most 6");
    const frame = b.shape(b.entry().frame[0]) as BoxShape; expect(frame.h).toBeGreaterThan(700 + card(b, "reader").h);
  });
  it("lets the person's field stand when both changed it at once, and says what the agent has", () => {
    const b = new Board(); b.apply(whole());
    edits(b, "reader", { value: "At most 4" }); b.look();
    b.apply(whole(withPart("reader", { value: "At most 6" })));
    expect(said(b, "reader").value).toBe("At most 4");
    expect(marks(b)).toContain("The agent suggests: At most 6");
    b.apply(whole(withPart("reader", { value: "At most 6" })));
    expect(marks(b).filter((m) => m.startsWith("The agent suggests"))).toHaveLength(1);
  });
  it.each(["moved", "edited"])("keeps a card that the person has %s when the agent takes it out, and says so", (how) => {
    const b = new Board(); b.apply(whole());
    if (how === "moved") b.write([{ op: "update", id: cardId(b, "shape"), patch: { x: 900 } }], ANA); else edits(b, "shape", { note: "Keep the currency" });
    b.look();
    const p = picture(), without = whole({ picture: { ...p.picture, parts: p.picture.parts.filter((x) => x.id !== "shape"), links: [["db", "reader"], ["reader", "search"]] } });
    b.apply(without);
    expect(said(b, "shape").title).toBe("Shape each order");
    expect(marks(b)).toContain("The agent wants to take this away");
    b.apply(without); expect(said(b, "shape").title).toBe("Shape each order");
    b.apply(whole()); expect(marks(b)).not.toContain("The agent wants to take this away");
  });
  it("tells a removed card, keeps it away until the agent answers, and brings it back on a no", () => {
    const b = new Board(); b.apply(whole());
    const id = cardId(b, "shape"); b.write([{ op: "delete", id }], ANA); const seen = b.look(), e = need(seen.find((x) => x.kind === "remove"));
    expect(e).toMatchObject({ card: "shape", before: "Shape each order" });
    b.apply(whole()); expect(b.doc.has(id)).toBe(false);
    b.apply(whole(), [...seen.map((x) => ({ edit: x.id, verdict: "decline" as const, note: "Search needs it" }))]);
    expect(said(b, "shape").why).toContain("Search needs it");
  });
  it("tells a new line and a new note by the cards they touch", () => {
    const b = new Board(); b.apply(whole());
    const line: Connector = { kind: "connector", parent: { id: b.entry().frame[0], pos: "z5" }, from: { shape: cardId(b, "search"), side: "auto" }, to: { shape: cardId(b, "reader"), side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" };
    b.write([{ op: "create", id: "p:1" as ShapeId, shape: line }], ANA);
    expect(b.look()[0]).toMatchObject({ kind: "connect", near: ["search", "reader"] });
  });
  it("tells a change to the goal, to a check and to a step", () => {
    const b = new Board(); b.apply(whole());
    edits(b, "goal", { title: "Orders are searchable in half a second" }); edits(b, "count", { value: "Within 1%" });
    const stepId = b.entry().steps.b[0], s = b.shape(stepId) as BoxShape;
    b.write([{ op: "update", id: stepId, patch: editCard(s, { title: "Draft it twice" }) }], ANA);
    expect(b.look().map((e) => [e.card ?? e.step, e.field, e.after])).toEqual(expect.arrayContaining([["goal", "title", "Orders are searchable in half a second"], ["count", "value", "Within 1%"], ["b", undefined, "Draft it twice"]]));
  });
});

describe("what does not change", () => {
  it("reads its own cards and headings as its own", () => { const b = new Board(); b.apply(whole()); b.apply(whole(withPart("db", { note: "84 million rows" }))); expect(b.look()).toEqual([]); });
  it("draws a picture that a person cleared, without asking", () => {
    const b = new Board(); b.apply(whole());
    const heading = need(b.entry().extra?.["h:checks"])[0]; b.write([{ op: "delete", id: heading }], ANA);
    expect(b.look()).toEqual([]); b.apply(whole()); expect(marks(b)).toContain("Checks");
  });
  it("finishes: the picture stays, and nothing is read from it any more", () => {
    const b = new Board(); b.apply(whole()); b.apply(whole({}, { status: "complete" }));
    edits(b, "reader", { value: "At most 1" });
    expect(detect(b.entry(), { board: b.doc, info: b.info, name: String, now: 1 }).fresh).toEqual([]);
    expect(b.lines().filter((l) => l.cable && l.cable !== "step")).toHaveLength(4);
  });
  it("joins every cable to the two cards it names", () => {
    const b = new Board(); b.apply(whole());
    const ends = b.lines().filter((l) => l.cable === "side").map((l) => [l.from, l.to].map((e) => attached(e) && cardOf(b.shape(e.shape))?.id));
    expect(ends).toEqual([["db", "search"]]);
  });
  it("draws nothing when the board has no room for all of it", () => {
    const b = new Board(), full = new Map(Array.from({ length: ROOM_MAX - 5 }, (_, i) => [`x:${i}` as ShapeId, rect()]));
    expect(planApply(whole(), [], { board: full, entry: undefined, others: new Map(), nextId: b.nextId, now: 1 })).toMatchObject({ ok: false });
  });
  it("has room for a full board", () => {
    const parts = Array.from({ length: 14 }, (_, i) => part(`p${i}`, `Part ${i}`)), links = parts.slice(1).map((p, i): [string, string] => [`p${i}`, p.id]);
    const full = doc(Array.from({ length: 8 }, (_, i) => step(`s${i}`, `Step ${i}`)), { board: picture({ picture: { parts, links } }) });
    const plan = planApply(full, [], { board: new Map(), entry: undefined, others: new Map(), nextId: new Board().nextId, now: 1 });
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.ops.filter((o) => o.op === "create" && isBox(o.shape)).length + plan.ops.filter((o) => o.op === "create" && isConnector(o.shape)).length).toBe(plan.ops.length);
  });
});

describe("words, groups and what a check holds up", () => {
  const said4 = (words?: string) => picture({ picture: { ...picture().picture, links: [["db", "reader"], ["reader", "shape", "flow", ...(words === undefined ? [] : [words])], ["shape", "search"]] as Picture["picture"]["links"] } });
  const between = (b: Board, from: string, to: string) => b.lines().find((l) => attached(l.from) && attached(l.to) && l.from.shape === cardId(b, from) && l.to.shape === (b.entry().steps[to]?.[0] ?? b.entry().extra?.[`k:${to}`]?.[0]));
  const holding = (blocks: string, state = "todo") => picture({ checks: { items: [{ id: "count", title: "Counts match", state, blocks }] } } as Partial<Picture>);

  it("puts a link's words on its connector, where an older Canvas shows them as its label", () => {
    const b = new Board(); b.apply(whole(said4("50 rows at a time")));
    expect(between(b, "reader", "shape")?.text).toBe("50 rows at a time");
    expect(between(b, "db", "reader")).not.toHaveProperty("text");
    expect(outline(b.entry(), b.doc, () => "?")).toContain("(50 rows at a time) ");
    expect(b.apply(whole(said4("50 rows at a time"))).ops).toEqual([]);
    b.apply(whole(said4("10 rows"))); expect(between(b, "reader", "shape")?.text).toBe("10 rows");
    b.apply(whole(said4())); expect(between(b, "reader", "shape")?.text).toBe("10 rows");
    b.apply(whole(said4(""))); expect(between(b, "reader", "shape")?.text).toBe("");
  });
  it("refuses words that are not text or too long", () => {
    for (const bad of [4, "x".repeat(25)]) expect(validDoc(whole({ picture: { ...picture().picture, links: [["db", "reader", "flow", bad]] as never } }))).toMatch(/link/);
  });
  it("keeps a group's cards together, below room for its name", () => {
    const p = picture(), of = new Set(["reader", "shape"]), b = new Board();
    b.apply(whole({ picture: { ...p.picture, parts: p.picture.parts.map((x) => (of.has(x.id) ? { ...x, group: "New service" } : x)) } }));
    const layout = new Layout(b.doc), frame = b.boxes().find((s) => s.kind === "frame");
    const [ring] = layout.rings(need([...b.doc].find(([, s]) => s === frame))[0]);
    expect(ring?.name ?? "").toBe("New service");
    for (const s of b.boxes()) if (s.kind === "text") expect(overlap(s, { ...s, ...ring } as BoxShape), s.text).toBe(false);
  });
  it("says on a check which step it holds up, and joins them only where the way is clear", () => {
    const b = new Board(); b.apply(whole(holding("b")));
    expect(said(b, "count").holds).toBe(2);
    expect(card(b, "count").text).toContain("Holds step 2");
    const line = between(b, "count", "b");
    if (line) expect(line.cable).toBe("stop");
    expect(b.apply(whole(holding("b"))).ops).toEqual([]);
    b.apply(whole(holding("b", "pass"))); expect(between(b, "count", "b")).toBeUndefined();
  });
  it("draws a check that names a step the plan does not have, without the words", () => {
    const b = new Board(); b.apply(whole(holding("gone")));
    expect(said(b, "count").holds).toBeUndefined();
    expect(card(b, "count").text).not.toContain("Holds");
  });

  /** What a person types on a cable, as the board's own text editor writes it. */
  const typed = (b: Board, from: string, to: string, text: string) => { const line = between(b, from, to); b.write([{ op: "update", id: need([...b.doc].find(([, s]) => s === line), "cable")[0], patch: { text } }], ANA); };
  it("tells the Agent the words a person types on a cable, and leaves them until it has answered", () => {
    const b = new Board(); b.apply(whole(said4("50 rows")));
    typed(b, "reader", "shape", "10 rows");
    expect(b.look()).toEqual([expect.objectContaining({ kind: "connect", near: ["reader", "shape"], before: "50 rows", after: "10 rows" })]);
    b.apply(whole(said4("50 rows")));
    expect(between(b, "reader", "shape")?.text).toBe("10 rows");
    typed(b, "reader", "shape", "5 rows");
    const again = b.look();
    expect(again.map((e) => e.after)).toEqual(["5 rows"]);
    expect(Object.values(b.entry().edits ?? {}).map((p) => p.edit.after)).toEqual(["5 rows"]);
    b.apply(whole(said4("50 rows")), [{ edit: again[0].id, verdict: "decline", note: "Too slow" }]);
    expect(between(b, "reader", "shape")?.text).toBe("50 rows");
  });
  it("takes a person's words off a cable that had none when the Agent declines them", () => {
    const b = new Board(); b.apply(whole());
    typed(b, "reader", "shape", "Nightly");
    const [e] = b.look();
    expect(e).toMatchObject({ kind: "connect", near: ["reader", "shape"], after: "Nightly" });
    b.apply(whole(), [{ edit: e.id, verdict: "decline", note: "It runs all day" }]);
    expect(between(b, "reader", "shape")?.text ?? "").toBe("");
  });
});
