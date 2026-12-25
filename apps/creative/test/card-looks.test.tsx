// @vitest-environment happy-dom
// Ask for a look, on the board: asking (who is told before the press, a refused ask, a double press, one asked already), answering on
// the card and going to the next one, taking an ask back, two people at the same moment, a deleted card, and someone who may only look.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lookId, type AskLook } from "../src/askLook";
import type { Entry, Item, Person } from "../src/model";
import { landOn } from "../src/landing";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: undefined as unknown, people: (async () => ({ people: [] })) as () => Promise<unknown>, toast: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: {}, on: () => () => {}, onActive: () => () => {}, ui: { setTitle: () => {}, toast: fx.toast },
    call: async (id: string) => { if (id === "teamboard.project.people.v1") return fx.people(); throw new Error("not here"); },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "u_ben", name: "Ben", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: () => {},
  }),
}));
const { Session } = await import("../src/Session");

const ASHA = { id: "u_asha", name: "Asha" }, BEN = { id: "u_ben", name: "Ben" }, CY = { id: "u_cy", name: "Cy" };
const card = (id: string, o: object = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: ASHA, at: 10, ...o } });
const look = (on: string | null, at = 20, o: Partial<AskLook> = {}): Entry<Item> => ({ id: lookId(on, (o.to ?? BEN).id), value: { t: "asklook", ...(on ? { card: on } : {}), to: BEN, by: ASHA, at, ...o } });

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); fx.toast.mockClear(); fx.people = async () => ({ people: [ASHA, BEN, CY] }); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 3; i++) { await new Promise((r) => setTimeout(r, 0)); } });
async function open(shared: ReturnType<typeof sharedRoom>, me: Person, o: { readOnly?: boolean; status?: string; kind?: string } = {}) {
  const room = shared.as(me, o.readOnly);
  if (o.status) room.status = o.status;
  Object.assign(room.scope, { account: "team", workspaceId: "team/w", ...(o.kind ? { kind: o.kind } : {}) });
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Boxes", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await settle();
}
const must = <T,>(x: T | null | undefined, what: string): T => { if (x === null || x === undefined) throw new Error(`Missing ${what}: ${document.body.textContent}`); return x; };
const on = (id: string) => must(root.querySelector<HTMLElement>(`[data-card="${id}"]`), `card ${id}`);
const named = (at: ParentNode, name: string) => [...at.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name));
const press = async (b: HTMLElement | undefined | null) => { await act(async () => { must(b, "button to press").click(); }); await settle(); };
const row = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].find((b) => b.textContent?.startsWith(name));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
/** The dialog, which has to be open. */
const box = () => must(dialog(), "the dialog");
const lines = (at: ParentNode) => [...at.querySelectorAll(".look-line > span")].map((l) => l.textContent?.trim());
const type = (f: HTMLInputElement | HTMLTextAreaElement | null, text: string) => act(() => { const el = must(f, "field"); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const choose = async (id: string) => { await act(async () => { const s = must(dialog()?.querySelector("select"), "the list of people"); s.value = id; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
const askAbout = async (id: string) => { await press(named(on(id), "More for")); await press(row("Ask someone to look…")); };
const alerts = () => [...document.querySelectorAll('[role="alert"], [aria-live="assertive"]')].map((a) => a.textContent).join(" ");

describe("asking", () => {
  it("says who is told before the press, asks once on a double press, and the card says whom it waits for", async () => {
    const shared = sharedRoom([card("a")]);
    await open(shared, ASHA);
    expect(root.querySelector(".card-looks")).toBeNull();
    await askAbout("a");
    expect(dialog()?.textContent).toContain("At “Card a”");
    expect([...box().querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Choose a teammate", "Ben", "Cy"]);
    expect(must(named(box(), "Ask"), "Ask").disabled).toBe(true);
    await choose(BEN.id);
    expect(dialog()?.textContent).toContain("Ben is told in Creative");
    expect(dialog()?.textContent).toContain("Everyone who can open the session can see who is asked and what you write here.");
    await type(box().querySelector("input"), " Is the price right? ");
    const go = must(named(box(), "Ask Ben"), "Ask Ben");
    await act(async () => { go.click(); go.click(); });
    await settle();
    expect(dialog()).toBeNull();
    expect(shared.value(lookId("a", BEN.id))).toEqual({ t: "asklook", card: "a", to: BEN, note: "Is the price right?", by: ASHA, at: expect.any(Number) });
    expect(lines(on("a"))).toEqual(["Waiting for Ben: Is the price right?"]);
  });
  it("keeps the words and asks nobody when the ask fails, offline and refused", async () => {
    const shared = sharedRoom([card("a")]);
    await open(shared, ASHA, { status: "offline" });
    await askAbout("a"); await choose(BEN.id); await type(box().querySelector("input"), "The price");
    await press(named(box(), "Ask Ben"));
    expect(alerts()).toContain("Ben was not asked: you are offline. Try again when you are back online.");
    (fx.room as { status: string }).status = "live";
    shared.gate.fail = new Error("The team's Portal did not answer.");
    await press(named(box(), "Ask Ben"));
    expect(alerts()).toContain("Ben was not asked: The team's Portal did not answer.");
    expect(box().querySelector("input")?.value).toBe("The price");
    expect(shared.ids()).toEqual(["a"]);
    shared.gate.fail = undefined;
    await press(named(box(), "Ask Ben"));
    expect(lines(on("a"))).toEqual(["Waiting for Ben: The price"]);
  });
  it("asks before the words for them are lost, and closes at once while there are none", async () => {
    await open(sharedRoom([card("a")]), ASHA);
    const leave = async () => { await act(async () => { must(document.activeElement, "the keyboard").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };
    await askAbout("a"); await choose(BEN.id); await leave();
    expect(dialog()).toBeNull();
    await askAbout("a"); await type(box().querySelector("input"), "The price");
    await leave();
    expect(document.body.textContent).toContain("Leave without saving?");
    await press([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Keep editing"));
    expect(box().querySelector("input")?.value).toBe("The price");
  });
  it("does not ask twice, also when a teammate asked at the same moment", async () => {
    const shared = sharedRoom([card("a")]);
    await open(shared, ASHA);
    await askAbout("a"); await choose(BEN.id);
    await act(async () => { await shared.write([{ op: "set", ...look("a", 20, { by: CY }) }]); });
    expect(dialog()?.textContent).toContain("Cy already asked Ben to look at this.");
    expect(must(named(box(), "Ask Ben"), "Ask Ben").disabled).toBe(true);
    // Pressed just before theirs came in: theirs stands, and this one is told so.
    await act(async () => { await shared.write([{ op: "del", id: lookId("a", BEN.id) }]); });
    let let_go = () => {};
    shared.gate.wait = new Promise((r) => { let_go = r; });
    await act(async () => { must(named(box(), "Ask Ben"), "Ask Ben").click(); });
    const theirs = shared.write([{ op: "set", ...look("a", 21, { by: CY }) }]);
    shared.gate.wait = undefined;
    await shared.write([{ op: "set", ...look("a", 22, { by: CY }) }]);
    await act(async () => { let_go(); await theirs; });
    await settle();
    expect((shared.value(lookId("a", BEN.id)) as AskLook).by).toEqual(CY);
    expect(alerts()).toContain("Cy already asked Ben to look at this.");
  });
  it("offers to read the people again when that failed, and says so when nobody else is here", async () => {
    fx.people = async () => { throw new Error("no"); };
    await open(sharedRoom([card("a")]), ASHA);
    await askAbout("a");
    expect(dialog()?.textContent).toContain("could not be read, so nobody can be asked yet");
    fx.people = async () => ({ people: [ASHA] });
    await press(named(box(), "Try again"));
    expect(dialog()?.textContent).toContain("Nobody else here can answer yet.");
  });
  it("asks about the whole session from its More menu, and says so once above the board", async () => {
    fx.people = async () => ({ people: [ASHA, BEN] });
    const shared = sharedRoom([card("a")]);
    await open(shared, ASHA);
    await press(must([...root.querySelectorAll<HTMLButtonElement>("header button")].find((b) => b.getAttribute("aria-label") === "More"), "More"));
    await press(row("Ask someone to look…"));
    // One teammate: there is nothing to choose.
    await press(named(box(), "Ask Ben"));
    expect(shared.value(lookId(null, BEN.id))).toMatchObject({ to: BEN });
    expect(lines(must(root.querySelector(".session-looks"), "the session's line"))).toEqual(["Waiting for Ben to look at this session"]);
  });
  it("is not offered in a session on this device only", async () => {
    await open(sharedRoom([card("a")]), ASHA, { kind: "personal" });
    await press(named(on("a"), "More for"));
    expect(row("Ask someone to look…")).toBeUndefined();
    expect(row("Send to…")).toBeDefined();
  });
});

describe("answering", () => {
  it("lands on the first, says looks good with one press, and goes to the next", async () => {
    const shared = sharedRoom([card("a"), card("b", { lane: "decided" }), look("a", 20), look("b", 21, { note: "The date" })]);
    landOn("x1", { card: "a" });
    await open(shared, BEN);
    expect(document.activeElement).toBe(on("a"));
    expect(lines(on("a"))).toEqual(["Asha asked you to look"]);
    expect(lines(on("b"))).toEqual(["Asha asked you to look: The date"]);
    await press(named(on("a"), "Looks good"));
    expect(shared.value(lookId("a", BEN.id))).toMatchObject({ by: ASHA, answer: { at: expect.any(Number) } });
    expect(lines(on("a"))).toEqual(["You: looks good"]);
    await press(named(on("a"), "Next one"));
    expect(document.activeElement).toBe(on("b"));
    expect(named(on("b"), "Next one")).toBeUndefined();
    await press(named(on("b"), "I would change"));
    expect(document.activeElement).toBe(on("b").querySelector("textarea"));
    await type(on("b").querySelector("textarea"), " A week later ");
    await press(named(on("b"), "Send"));
    expect(shared.value(lookId("b", BEN.id))).toMatchObject({ note: "The date", answer: { change: "A week later" } });
    expect(lines(on("b"))).toEqual(["You: A week later"]);
    // Answered: the buttons are gone, and changing it is one press away with the words in the field.
    expect(on("b").querySelector(".look-mine")).toBeNull();
    await press(named(on("b"), "Change your answer")); await press(named(on("b"), "I would change"));
    expect(on("b").querySelector("textarea")?.value).toBe("A week later");
    await press(named(on("b"), "Cancel"));
    expect(on("b").querySelector(".look-mine")).toBeNull();
  });
  it("lets the one who answered change it, and nobody else", async () => {
    const shared = sharedRoom([card("a"), look("a", 20, { answer: { at: 30 } }), look("a", 20, { to: CY, answer: { at: 31, change: "Shorter" } })]);
    await open(shared, CY);
    expect(lines(on("a"))).toEqual(["Ben: looks good", "You: Shorter"]);
    expect(on("a").querySelectorAll('[aria-label^="Change your answer"]')).toHaveLength(1);
    await press(named(on("a"), "Change your answer"));
    await press(named(on("a"), "Looks good"));
    expect(lines(on("a"))).toEqual(["You and Ben: looks good"]);
  });
  it("puts the buttons away once it is sent, also when the room shows the answer before it says so", async () => {
    const shared = sharedRoom([card("a"), look("a")]);
    await open(shared, BEN);
    await press(named(on("a"), "I would change")); await type(on("a").querySelector("textarea"), "Shorter");
    let stored = () => {};
    const room = fx.room as { update: (...a: unknown[]) => Promise<unknown> }, update = room.update;
    room.update = async (...a) => { const e = await update(...a); await new Promise<void>((r) => { stored = r; }); return e; };
    await press(named(on("a"), "Send"));
    expect(lines(on("a"))).toContain("You: Shorter");
    await act(async () => { stored(); });
    await settle();
    expect(on("a").querySelector(".look-mine")).toBeNull();
    expect(lines(on("a"))).toEqual(["You: Shorter"]);
  });
  it("keeps the words when the send fails, and says why", async () => {
    const shared = sharedRoom([card("a"), look("a")]);
    await open(shared, BEN);
    await press(named(on("a"), "I would change")); await type(on("a").querySelector("textarea"), "Shorter");
    shared.gate.fail = new Error("The team's Portal did not answer.");
    await press(named(on("a"), "Send"));
    expect(alerts()).toContain("Your answer was not sent: The team's Portal did not answer.");
    expect(on("a").querySelector("textarea")?.value).toBe("Shorter");
    expect((shared.value(lookId("a", BEN.id)) as AskLook).answer).toBeUndefined();
  });
  it("two people who answer at the same moment both keep their words", async () => {
    const shared = sharedRoom([card("a"), look("a"), look("a", 21, { to: CY })]);
    await open(shared, BEN);
    await press(named(on("a"), "I would change")); await type(on("a").querySelector("textarea"), "Shorter");
    const cy = shared.write([{ op: "set", ...look("a", 21, { to: CY, answer: { at: 40, change: "Longer" } }) }]);
    await press(named(on("a"), "Send"));
    await act(() => cy);
    expect(lines(on("a"))).toEqual(["You: Shorter", "Cy: Longer"]);
  });
  it("gives the words back to copy when the ask is taken back while they are written", async () => {
    const shared = sharedRoom([card("a"), look("a")]);
    await open(shared, BEN);
    await press(named(on("a"), "I would change")); await type(on("a").querySelector("textarea"), "Shorter");
    await act(() => shared.write([{ op: "del", id: lookId("a", BEN.id) }]));
    await settle();
    expect(on("a").querySelector(".card-looks")).toBeNull();
    expect(alerts()).toContain("You are not asked to look at this any more");
    expect(root.querySelector<HTMLInputElement>('[aria-label="Card draft"]')?.value).toBe("Shorter");
  });
});

describe("what everyone sees", () => {
  it("tells the one who is asked while they are here, and the asker of the answer", async () => {
    const shared = sharedRoom([card("a")]);
    await open(shared, BEN);
    expect(fx.toast).not.toHaveBeenCalled();
    await act(() => shared.write([{ op: "set", ...look("a") }]));
    await settle();
    expect(fx.toast).toHaveBeenCalledExactlyOnceWith("Asha asked you to look at “Card a”");
    await act(() => render(null, root));
    await open(shared, ASHA);
    await act(() => shared.write([{ op: "set", ...look("a", 20, { answer: { at: 50, change: "Shorter" } }) }]));
    await settle();
    expect(lines(on("a"))).toEqual(["Ben: Shorter"]);
    expect(root.querySelector('main > span.sr-only[role="status"]')?.textContent).toBe("Ben: Shorter");
  });
  it("shows someone who may only look the same lines without a button, also when they were asked", async () => {
    const shared = sharedRoom([card("a"), look("a"), look("a", 21, { to: CY, answer: { at: 30 } }), look(null, 22, { to: CY })]);
    await open(shared, { id: "u_vic", name: "Vic" }, { readOnly: true });
    expect(lines(on("a"))).toEqual(["Waiting for Ben", "Cy: looks good"]);
    expect(on("a").querySelectorAll(".card-looks button")).toHaveLength(0);
    expect(root.querySelectorAll(".session-looks button")).toHaveLength(0);
    await act(() => render(null, root));
    await open(shared, BEN, { readOnly: true });
    expect(lines(on("a"))).toEqual(["Asha asked you to look", "Cy: looks good"]);
    expect(on("a").querySelectorAll(".card-looks button")).toHaveLength(0);
  });
  it("is taken back by the asker alone, with Undo, and not once it was answered at the same moment", async () => {
    const shared = sharedRoom([card("a"), look("a")]);
    await open(shared, CY);
    expect(named(on("a"), "Take back")).toBeUndefined();
    await act(() => render(null, root));
    await open(shared, ASHA);
    await press(named(on("a"), "Take back asking Ben"));
    expect(shared.ids()).toEqual(["a"]);
    await press([...root.querySelectorAll<HTMLButtonElement>(".creative-undo button")].find((b) => b.textContent === "Undo"));
    expect(lines(on("a"))).toEqual(["Waiting for Ben"]);
    let let_go = () => {};
    shared.gate.wait = new Promise((r) => { let_go = r; });
    await act(async () => { must(named(on("a"), "Take back asking Ben"), "Take back").click(); });
    shared.gate.wait = undefined;
    await act(() => shared.write([{ op: "set", ...look("a", 20, { answer: { at: 50, change: "Shorter" } }) }]));
    await act(async () => { let_go(); });
    await settle();
    expect(lines(on("a"))).toEqual(["Ben: Shorter"]);
    expect(alerts()).toContain("The ask was not taken back: they answered at the same moment.");
  });
  it("goes with a deleted card and comes back with its Undo", async () => {
    const shared = sharedRoom([card("a"), look("a")]);
    await open(shared, ASHA);
    await press(named(on("a"), "More for")); await press(row("Delete"));
    expect(shared.ids()).toEqual([]);
    await press([...root.querySelectorAll<HTMLButtonElement>(".creative-undo button")].find((b) => b.textContent === "Undo"));
    expect(lines(on("a"))).toEqual(["Waiting for Ben"]);
  });
});
