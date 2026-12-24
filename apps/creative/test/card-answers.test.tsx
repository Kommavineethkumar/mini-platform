// @vitest-environment happy-dom
// Answering a question on its card, on the board: who can, what everyone sees, changing and taking back your own, two people at
// once, a send that fails, a second press, someone who can only look, and the words kept when something gets in the way.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerId } from "../src/answers";
import type { Card, Entry, Item, Kind, Person } from "../src/model";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "u_ben", name: "Ben", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: () => {},
  }),
}));
const { Session } = await import("../src/Session");

const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben" };
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "question", by: ANA, at: 10, ...o } });
const answer = (to: string, text: string, by: Person, at = 20): Entry<Item> => ({ id: answerId(to, by.id), value: { t: "answer", card: to, text, by, at } });

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
async function open(room: ReturnType<typeof sharedRoom>, me: Person, o: { readOnly?: boolean; kind?: Kind; unsent?: Map<string, string> } = {}) {
  fx.room = room.as(me, o.readOnly);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Boxes", kind: o.kind ?? "review" }} onBack={() => {}} unsent={o.unsent} />, root); });
  await settle();
}
const must = <T,>(x: T | null | undefined, what: string): T => { if (x === null || x === undefined) throw new Error(`Missing ${what}`); return x; };
const on = (id: string) => must(root.querySelector<HTMLElement>(`[data-card="${id}"]`), `card ${id}`);
const button = (id: string, name: string) => [...on(id).querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name));
const press = async (b: HTMLElement | undefined | null) => { await act(async () => { must(b, "button to press").click(); }); await settle(); };
const field = (id: string) => on(id).querySelector<HTMLTextAreaElement>(".card-answers textarea");
const type = (id: string, text: string) => act(() => { const f = must(field(id), "answer field"); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
const said = (id: string) => [...on(id).querySelectorAll(".answer-text")].map((p) => p.textContent);
const lane = (id: string) => must(root.querySelector<HTMLElement>(`[data-lane="${id}"]`), `lane ${id}`);
const undo = () => [...root.querySelectorAll<HTMLButtonElement>(".creative-undo button")].find((b) => b.textContent === "Undo");
const key = async (el: HTMLElement, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };

describe("answering", () => {
  it("offers Answer on questions only, sends with Enter, and says it is answered in words", async () => {
    const room = sharedRoom([card("q", { text: "Both sizes?" }), card("p"), card("w", { lane: "good" })]);
    await open(room, BEN);
    expect(button("w", "Answer")).toBeUndefined();
    expect(lane("question").querySelector(".lane-open")?.textContent).toBe("2 still open");
    expect(on("q").textContent).not.toContain("Answered");
    await press(button("q", "Answer"));
    expect(document.activeElement).toBe(field("q"));
    await type("q", "Yes, both sizes ");
    await key(must(field("q"), "field"), "Enter");
    expect(room.value(answerId("q", "u_ben"))).toEqual({ t: "answer", card: "q", text: "Yes, both sizes", by: BEN, at: expect.any(Number) });
    expect(said("q")).toEqual(["You: Yes, both sizes"]);
    expect(on("q").querySelector(".answered-mark")?.textContent).toBe("Answered");
    expect(lane("question").querySelector(".lane-open")?.textContent).toBe("1 still open");
    // One each: this person's Answer is now Change.
    expect(button("q", "Answer")).toBeUndefined();
    expect(document.activeElement).toBe(on("q"));
  });

  it("works on a card labelled Question in any session, and stays on the card after the label goes", async () => {
    const room = sharedRoom([card("q", { lane: "ideas", label: "question" }), card("i", { lane: "ideas" })]);
    await open(room, BEN, { kind: "brainstorm" });
    expect(lane("ideas").querySelector(".lane-open")?.textContent).toBe("1 question still open");
    expect(button("i", "Answer")).toBeUndefined();
    await act(() => room.write([{ op: "set", ...answer("q", "Friday", ANA) }, { op: "set", ...card("q", { lane: "ideas", label: null }) }]));
    expect(said("q")).toEqual(["Ana: Friday"]);
    expect(on("q").textContent).not.toContain("Answered");
  });

  it("says Answered beside the label at the card's top, and keeps no empty line under the answers", async () => {
    const room = sharedRoom([card("q", { label: "question" }), answer("q", "Yes", BEN)]);
    await open(room, BEN);
    expect(on("q").querySelector(".card-top")?.textContent).toBe("QuestionAnswered");
    expect(on("q").querySelector(".answer-row")).toBeNull();
    // Selected, the card says that alone in its foot.
    await key(on("q"), "x");
    expect(on("q").querySelector(".picked-mark")?.textContent).toBe("Selected");
    expect(on("q").querySelector(".top-mark, .new-mark, .landed-mark")).toBeNull();
  });

  it("shows another person's answer as it lands while this one is still being written, and keeps both", async () => {
    const room = sharedRoom([card("q", { by: BEN })]);
    await open(room, BEN);
    await press(button("q", "Answer"));
    await type("q", "I think so");
    await act(() => room.write([{ op: "set", ...answer("q", "Yes", ANA) }]));
    expect(field("q")?.value).toBe("I think so");
    // It is this person's question, so they hear who answered it.
    expect(root.querySelector('main > span.sr-only[role="status"]')?.textContent).toBe("Ana answered your question: Yes");
    await press(button("q", "Send answer"));
    expect(said("q")).toEqual(["Ana: Yes", "You: I think so"]);
  });

  it("shows three of many answers and one's own, then all of them", async () => {
    const people = ["A", "B", "C", "D", "E"].map((n) => ({ id: `u_${n}`, name: n }));
    await open(sharedRoom([card("q"), ...people.map((p, i) => answer("q", `From ${p.name}`, p, 20 + i)), answer("q", "Mine", BEN, 40)]), BEN);
    expect(said("q")).toEqual(["A: From A", "B: From B", "C: From C", "You: Mine"]);
    await press(button("q", "Show 2 more answers"));
    expect(said("q")).toHaveLength(6);
  });
});

describe("one's own answer", () => {
  it("can be changed, and says that it was; other people's have no such buttons", async () => {
    const room = sharedRoom([card("q"), answer("q", "Yes", BEN), answer("q", "No", ANA, 21)]);
    await open(room, BEN);
    expect(on("q").querySelectorAll('button[aria-label^="Change your answer"]')).toHaveLength(1);
    // A on the card opens it, as the button does.
    await key(on("q"), "a");
    expect(field("q")?.value).toBe("Yes");
    await type("q", "Yes, from Monday");
    await press(button("q", "Save answer"));
    expect(room.value(answerId("q", "u_ben"))).toMatchObject({ text: "Yes, from Monday", at: 20, edited: expect.any(Number) });
    expect(on("q").querySelector(".answer-foot")?.textContent).toContain("changed");
  });

  it("can be removed, which opens the question again, and Undo puts back that very answer", async () => {
    const room = sharedRoom([card("q"), answer("q", "Yes", BEN)]);
    const was = room.value(answerId("q", "u_ben"));
    await open(room, BEN);
    await press(button("q", "Remove your answer"));
    expect(room.ids()).toEqual(["q"]);
    expect(lane("question").textContent).toContain("1 still open");
    expect(root.querySelector(".creative-undo")?.textContent).toContain("Answer removed");
    await press(undo());
    expect(room.value(answerId("q", "u_ben"))).toEqual(was);
  });

  it("does not overwrite a change made in another window meanwhile: it says so and keeps the words", async () => {
    const room = sharedRoom([card("q"), answer("q", "Yes", BEN)]);
    await open(room, BEN);
    await press(button("q", "Change your answer"));
    await type("q", "No");
    room.gate.wait = (async () => { room.gate.wait = undefined; await room.write([{ op: "set", ...answer("q", "Maybe", BEN, 22) }]); throw new Error("Someone else changed this."); })();
    await press(button("q", "Save answer"));
    expect(room.value(answerId("q", "u_ben"))).toMatchObject({ text: "Maybe" });
    expect(on("q").querySelector('[role="alert"]')?.textContent).toMatch(/^Your answer was not sent/);
    expect(field("q")?.value).toBe("No");
  });

  it("Escape cancels and gives the keyboard back to the card", async () => {
    const room = sharedRoom([card("q")]);
    await open(room, BEN);
    await press(button("q", "Answer"));
    await type("q", "Hm");
    await key(must(field("q"), "field"), "Escape");
    expect(field("q")).toBeNull();
    expect(document.activeElement).toBe(on("q"));
    expect(room.ids()).toEqual(["q"]);
  });
});

describe("when something gets in the way", () => {
  it("a send from its button that fails gives the keyboard back to the words", async () => {
    const room = sharedRoom([card("q")]);
    await open(room, BEN);
    await press(button("q", "Answer"));
    await type("q", "Yes");
    let fail = () => {};
    room.gate.wait = new Promise<void>((_, no) => { fail = () => { room.gate.wait = undefined; no(new Error("The Portal did not answer.")); }; });
    const send = must(button("q", "Send answer"), "Send");
    act(() => send.focus());
    await press(send);
    expect(send.disabled).toBe(true);
    // As a browser does: a control that is turned off loses the keyboard (happy-dom leaves it there).
    send.removeAttribute("disabled"); send.blur(); send.setAttribute("disabled", "");
    await act(async () => { fail(); });
    await settle();
    expect(on("q").querySelector('[role="alert"]')).not.toBeNull();
    expect(document.activeElement).toBe(field("q"));
  });

  it("a send that fails says so, claims nothing and keeps the words for another try", async () => {
    const room = sharedRoom([card("q")]);
    await open(room, BEN);
    await press(button("q", "Answer"));
    await type("q", "Yes");
    room.gate.fail = new Error("The Portal did not answer.");
    await press(button("q", "Send answer"));
    expect(on("q").querySelector('[role="alert"]')?.textContent).toBe("Your answer was not sent: The Portal did not answer.");
    expect(field("q")?.value).toBe("Yes");
    expect(on("q").textContent).not.toContain("Answered");
    room.gate.fail = undefined;
    await press(button("q", "Send answer"));
    expect(said("q")).toEqual(["You: Yes"]);
  });

  it("two presses send once, and words written after the press are not lost", async () => {
    const room = sharedRoom([card("q")]), write = vi.fn(room.as(BEN).update);
    await open(room, BEN);
    (fx.room as { update: unknown }).update = write;
    await press(button("q", "Answer"));
    await type("q", "Yes");
    let go = () => {};
    room.gate.wait = new Promise((ok) => { go = ok; });
    await press(button("q", "Send answer"));
    expect(button("q", "Sending")?.disabled).toBe(true);
    await key(must(field("q"), "field"), "Enter");
    await type("q", "Yes, and in blue");
    await act(async () => { go(); });
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(field("q")?.value).toBe("Yes, and in blue");
    await press(button("q", "Save answer"));
    expect(room.value(answerId("q", "u_ben"))).toMatchObject({ text: "Yes, and in blue" });
  });

  it("someone deletes the card meanwhile: the words come back to copy", async () => {
    const room = sharedRoom([card("q"), card("p")]);
    await open(room, BEN);
    await press(button("q", "Answer"));
    await type("q", "Yes, because");
    await act(() => room.write([{ op: "del", id: "q" }]));
    await settle();
    expect(root.querySelector<HTMLInputElement>('input[aria-label="Card draft"]')?.value).toBe("Yes, because");
    expect(root.textContent).toContain("The card you were answering was deleted");
  });

  it("someone moves the card to another lane meanwhile: the answer goes on there", async () => {
    const room = sharedRoom([card("q", { label: "question" })]);
    await open(room, BEN);
    await press(button("q", "Answer"));
    await type("q", "Yes");
    await act(() => room.write([{ op: "set", ...card("q", { label: "question", lane: "change" }) }]));
    expect(lane("change").contains(field("q"))).toBe(true);
    expect(field("q")?.value).toBe("Yes");
  });

  it("leaving the session and coming back finds the words where they were, without taking the keyboard", async () => {
    const room = sharedRoom([card("q")]), unsent = new Map<string, string>();
    await open(room, BEN, { unsent });
    await press(button("q", "Answer"));
    await type("q", "Half an ans");
    await act(() => render(null, root));
    await open(room, BEN, { unsent });
    expect(field("q")?.value).toBe("Half an ans");
    expect(document.activeElement).not.toBe(field("q"));
  });
});

it("someone who can only look reads the answers and is offered nothing", async () => {
  await open(sharedRoom([card("q"), card("p"), answer("q", "Yes", ANA)]), { id: "u_vic", name: "Vic" }, { readOnly: true });
  expect(said("q")).toEqual(["Ana: Yes"]);
  expect(on("q").textContent).toContain("Answered");
  expect(lane("question").textContent).toContain("1 still open");
  expect(button("p", "Answer")).toBeUndefined();
  await key(on("p"), "a");
  expect(root.querySelector(".card-answers textarea, .card-answers button")).toBeNull();
});

it("a deleted question takes its answers along, and its Undo brings them back; the recap shows them", async () => {
  const room = sharedRoom([card("q", { text: "Both sizes?" }), card("p"), answer("q", "Yes", ANA)]);
  await open(room, BEN);
  await press(root.querySelector<HTMLElement>(".recap-toggle"));
  expect(root.querySelector(".recap-answers")?.textContent).toBe("Ana: Yes");
  await key(on("q"), "Delete");
  expect(room.ids()).toEqual(["p"]);
  await press(undo());
  expect(said("q")).toEqual(["Ana: Yes"]);
});
