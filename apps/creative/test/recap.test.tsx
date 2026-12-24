// @vitest-environment happy-dom
// The recap: what a session came to, folded under the board, with one action that copies it as text.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardOf, recapDay, recapOf, RULES_ID, voteId, type Card, type Entry, type Item } from "../src/model";
import { partText, recapGroups, recapParts, recapText } from "../src/recapOrder";
import { pastedCards } from "../src/CardField";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => null, subscribe: () => () => {}, close() {}, lookAt: vi.fn(), spotlight: vi.fn(async () => ({ ok: true })), start: vi.fn(async () => ({ ok: true })),
    }),
  };
});
const { Session } = await import("../src/Session");

const rico = { id: "u1", name: "Rico" };
const nova = { id: "u2", name: "Nova" };
const amy = { id: "u3", name: "Amy" };
const T0 = 1_700_000_000_000;
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: rico, at: T0, ...o } });
const vote = (c: string, by = rico): Entry<Item> => ({ id: voteId(c, by.id), value: { t: "vote", card: c, by, at: T0 } });

const sample = (): Entry<Item>[] => [
  card("a", { text: "Team offsite\nin Lisbon" }),
  card("b", { text: "Hack week", by: nova, at: T0 + 1 }),
  card("c", { text: "Customer day", lane: "shortlist", at: T0 + 2 }),
  card("d", { text: "Quiet Fridays", at: T0 + 3 }),
  vote("b", rico), vote("b", nova), vote("b", amy), vote("a", rico), vote("c", nova), vote("c", amy),
];

describe("recapOf", () => {
  it("names the cards with the most votes, most first", () => {
    const r = recapOf(boardOf(sample(), "brainstorm", "u1"));
    expect(r.top).toEqual([
      { id: "b", text: "Hack week", lane: "Ideas", votes: 3 },
      { id: "c", text: "Customer day", lane: "Shortlist", votes: 2 },
      { id: "a", text: "Team offsite in Lisbon", lane: "Ideas", votes: 1 },
    ]);
    expect(r.cards).toBe(4);
    expect(r.votes).toBe(6);
  });

  it("leaves out cards without a vote, and breaks a tie by the card written first", () => {
    const r = recapOf(boardOf([card("x", { at: T0 + 5 }), card("y", { at: T0 + 1 }), card("z"), vote("x"), vote("y")], "brainstorm", "u1"), 5);
    expect(r.top.map((c) => c.id)).toEqual(["y", "x"]);
    expect(recapOf(boardOf([card("x")], "brainstorm", "u1")).top).toEqual([]);
  });

  it("is the same whatever order the board is drawn in", () => {
    expect(recapOf(boardOf(sample(), "brainstorm", "u1", true))).toEqual(recapOf(boardOf(sample(), "brainstorm", "u1")));
  });
});

describe("recapText", () => {
  it("writes a clean Markdown outline: title, kind, day, then each lane with its cards and votes", () => {
    const text = recapText("Offsite ideas", "brainstorm", boardOf(sample(), "brainstorm", "u1"), "16 December 2026");
    expect(text).toBe([
      "# Offsite ideas", "", "Brainstorm · 16 December 2026 · 4 cards · 6 votes", "",
      "## Shortlist", "", "- Customer day (2 votes)", "",
      "## Ideas", "", "- Hack week (3 votes)", "- Team offsite in Lisbon (1 vote)", "- Quiet Fridays", "",
    ].join("\n"));
    expect(text).not.toContain("!");
    expect(text).not.toContain("Rico");
  });

  it("writes one part as it reads in the outline, and has none for an empty lane", () => {
    const board = boardOf(sample(), "brainstorm", "u1"), parts = recapParts("brainstorm", board);
    expect(parts.map((p) => p.id)).toEqual(["shortlist", "ideas"]);
    const lane = parts[0] ? partText(parts[0]) : "";
    expect(lane).toBe("## Shortlist\n\n- Customer day (2 votes)\n");
    expect(recapText("Offsite ideas", "brainstorm", board, "16 December 2026")).toContain(lane);
  });

  it("writes actions as tasks that Notes can tick, a meeting's whole Actions lane and cards labelled Action", () => {
    const of = (rows: Entry<Item>[], kind: "meeting" | "brainstorm") => recapParts(kind, boardOf(rows, kind, "u1")).map((p) => partText(p));
    const meeting = of([card("a", { text: "Book the\nvenue", lane: "actions" }), card("b", { text: "Costs?", lane: "actions", label: "question", at: T0 + 1 }), card("n", { text: "Went well", lane: "notes" }), vote("b")], "meeting");
    expect(meeting).toEqual(["## Actions\n\n- [ ] Question: Costs? (1 vote)\n- [ ] Book the venue\n", "## Notes\n\n- Went well\n"]);
    expect(of([card("a", { text: "Ship it", label: "action" })], "brainstorm")).toEqual(["## Actions\n\n- [ ] Ship it (Ideas)\n"]);
    // Pasted into a lane, the list is the cards' words again.
    expect(pastedCards(meeting[0]?.split("\n").slice(2).join("\n") ?? "")).toEqual(["Question: Costs? (1 vote)", "Book the venue"]);
  });

  it("still reads well for an empty board", () => {
    const text = recapText("Standup", "meeting", boardOf([], "meeting", "u1"), "");
    expect(text).toBe("# Standup\n\nMeeting · No cards\n");
  });

  it("says the day in words", () => {
    expect(recapDay(Date.UTC(2026, 11, 16, 12), "en-GB")).toBe("16 December 2026");
  });
});

describe("the one order", () => {
  const kinds = [
    card("i1", { text: "Slow idea" }), card("i2", { text: "Popular idea", at: T0 + 1 }), card("i3", { text: "Which budget?", label: "question", at: T0 + 2 }),
    card("s1", { text: "Kept idea", lane: "shortlist", at: T0 + 3 }), card("d1", { text: "Go in May", lane: "decided", at: T0 + 4 }),
    card("a1", { text: "Book the venue", label: "action", at: T0 + 5 }), vote("i2"), vote("i2", nova),
  ];
  const open = (id: string) => id === "i3";

  it("goes from what was decided, to actions, open questions and the rest, with every card once", () => {
    const parts = recapParts("brainstorm", boardOf(kinds, "brainstorm", "u1"), { open });
    expect(parts.map((p) => [p.title, ...p.cards.map((x) => x.c.id)])).toEqual([["Decided", "d1"], ["Actions", "a1"], ["Open questions", "i3"], ["Shortlist", "s1"], ["Ideas", "i2", "i1"]]);
    expect(recapParts("brainstorm", boardOf(kinds, "brainstorm", "u1"), { open, told: new Set(["a1"]) }).map((p) => p.id)).not.toContain("actions");
  });

  it("puts what was agreed on beside it, and what the labs add last, in the words too", () => {
    const text = recapText("Offsite", "brainstorm", boardOf(kinds, "brainstorm", "u1"), "today", { open, more: { agreed: "\n## Decisions\n\n- Where\n", rest: "\n## Themes\n\n- Food\n" } });
    expect(text.match(/^## .*/gm)).toEqual(["## Decided", "## Actions", "## Decisions", "## Open questions", "## Shortlist", "## Ideas", "## Themes"]);
    expect(text).not.toContain("\n\n\n");
  });

  it("has Most votes only on a board too big to take in, when they are in more than one lane, and never both there and below", () => {
    const many = Array.from({ length: 6 }, (_, i) => card(`m${i}`, { text: `Idea ${i}`, at: T0 + 10 + i }));
    const titles = (rows: Entry<Item>[]) => recapParts("brainstorm", boardOf(rows, "brainstorm", "u1")).map((p) => p.title);
    expect(titles([...many, vote("m5")])).toEqual(["Ideas"]);
    expect(titles([...many, card("s", { lane: "shortlist" }), vote("m5"), vote("m4")])).toEqual(["Shortlist", "Ideas"]);
    const rows = [...many, card("s", { lane: "shortlist" }), vote("m5"), vote("m5", nova), vote("s")];
    const parts = recapParts("brainstorm", boardOf(rows, "brainstorm", "u1"));
    expect(parts.map((p) => [p.title, ...p.cards.map((x) => x.c.id)])).toEqual([["Most votes", "m5", "s"], ["Ideas", "m0", "m1", "m2", "m3", "m4"]]);
    expect(parts[0] && partText(parts[0])).toBe("## Most votes\n\n- Idea 5 (Ideas, 2 votes)\n- Card s (Shortlist, 1 vote)\n");
    expect(recapGroups(parts)[0]?.cards.map((c) => c.lane)).toEqual(["Ideas", "Shortlist"]);
  });
});

// ---------------------------------------------------------------- on screen

function fakeRoom(entries: Entry<Item>[], readOnly = false) {
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico },
    status: "live", readOnly,
    capabilities: { canArrange: !readOnly, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
let nav: PropertyDescriptor | undefined;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); nav = Object.getOwnPropertyDescriptor(navigator, "clipboard"); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (nav) Object.defineProperty(navigator, "clipboard", nav); else Reflect.deleteProperty(navigator, "clipboard");
  vi.useRealTimers();
});

async function open(entries: Entry<Item>[], readOnly = false) {
  const room = fakeRoom(entries, readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm", starts: Date.UTC(2026, 11, 16, 9), ends: Date.UTC(2026, 11, 16, 10) }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const recap = () => root.querySelector<HTMLElement>('section.recap[aria-label="Recap"]');
const toggle = () => recap()?.querySelector<HTMLButtonElement>(".recap-toggle") ?? null;
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const click = (el: Element | null | undefined) => act(() => { expect(el).toBeTruthy(); (el as HTMLElement).click(); });

describe("the recap under the board", () => {

  it("keeps shared app origin with app cards without naming people in the recap", async () => {
    const text = "Can we launch Monday?";
    const question: Entry<Item> = { id: "q", value: { t: "card", text, lane: "ideas", at: T0, fromApp: { app: "builder", at: T0, ask: true } } };
    const update: Entry<Item> = { id: "u", value: { t: "card", text: "Added a checkout step", lane: "ideas", at: T0 + 2, fromApp: { app: "builder", at: T0 + 2 } } };
    const entries = [question, card("p", { text, at: T0 + 1 }), update, vote("q", rico), vote("q", amy), vote("p", rico)];
    const room = await open(entries, true);
    await click(toggle());
    const origins = (selector: string) => Array.from(recap()?.querySelectorAll(selector) ?? [])
      .map(row => row.querySelector(".recap-origin")?.textContent ?? null);
    expect(origins(".recap-item")).toEqual(["Question from Builder", null, "From Builder"]);
    expect(recap()?.textContent).not.toContain("Rico");
    expect(recap()?.textContent).not.toContain("Amy");
    expect(room.update).not.toHaveBeenCalled();
    expect(recapText("Offsite ideas", "brainstorm", boardOf(entries, "brainstorm", "u1"), "")).not.toContain("Question from Builder");
  });

  it("is folded by default, adds nothing to the header, and opens to what is in each lane, most votes first", async () => {
    await open(sample());
    expect(root.querySelector("header.bar")?.textContent).not.toContain("Recap");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle()?.textContent).toBe("Recap4 cards · 6 votes");
    expect(recap()?.querySelector(".recap-body")).toBeNull();
    expect(button("Copy summary")).toBeUndefined();

    await click(toggle());
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    const body = recap()?.querySelector(".recap-body") as HTMLElement;
    // Each part's name and count, then its cards with the most votes first, each with its count. An empty lane says nothing.
    expect([...body.querySelectorAll(".recap-group h3")].map((l) => l.textContent)).toEqual(["Shortlist1 card", "Ideas3 cards"]);
    expect([...body.querySelectorAll('.recap-group[aria-label="Ideas"] li')].map((l) => l.textContent)).toEqual(["Hack week3 votes", "Team offsite in Lisbon1 vote", "Quiet Fridays"]);
    // The total is in the recap's own row, and not said again below.
    expect(body.textContent).not.toContain("in all");
    expect(body.textContent).not.toContain("!");

    await click(toggle());
    expect(recap()?.querySelector(".recap-body")).toBeNull();
  });

  it("opens the rest of a long lane in place, and folds it again", async () => {
    // Eight cards in Ideas, one in Shortlist: the last ones written, without votes, are past the first five.
    await open([...Array.from({ length: 8 }, (_, i) => card(`i${i}`, { text: `Idea ${i}`, at: T0 + i })), card("s", { lane: "shortlist" }), vote("i7")]);
    await click(toggle());
    const ideas = () => [...root.querySelectorAll('.recap-group[aria-label="Ideas"] .recap-item .recap-text')].map((t) => t.textContent);
    const more = () => root.querySelector<HTMLButtonElement>('.recap-group[aria-label="Ideas"] .recap-more');
    expect(ideas()).toEqual(["Idea 7", "Idea 0", "Idea 1", "Idea 2", "Idea 3"]);
    expect(more()?.textContent).toBe("Show 3 more");
    expect(more()?.getAttribute("aria-label")).toBe("Show 3 more in Ideas");
    // A lane that fits has nothing to open.
    expect(root.querySelector('.recap-group[aria-label="Shortlist"] .recap-more')).toBeNull();
    const pressed = more();
    pressed?.focus();
    await click(pressed);
    expect(ideas()).toHaveLength(8);
    expect(ideas().at(-1)).toBe("Idea 6");
    expect(more()?.textContent).toBe("Show fewer");
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(pressed);
    await click(more());
    expect(ideas()).toHaveLength(5);
  });

  it("copies one lane alone, and says which; a lane with no cards has nothing to copy", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await open(sample(), true);
    await click(toggle());
    const copyOf = (lane: string) => root.querySelector<HTMLButtonElement>(`.recap-group button[aria-label="Copy ${lane}"]`);
    expect(copyOf("Decided")).toBeNull();
    await act(async () => { copyOf("Ideas")?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith("## Ideas\n\n- Hack week (3 votes)\n- Team offsite in Lisbon (1 vote)\n- Quiet Fridays\n");
    const said = recap()?.querySelector('[role="status"]');
    expect(said?.textContent).toBe("Copied Ideas");
    expect(said?.classList.contains("sr-only")).toBe(false);
    // The whole summary has its own button, which did not say anything.
    expect(button("Copy summary")).toBeTruthy();
  });

  it("leaves the counts out of a copied lane while the votes are hidden", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await open([...sample(), { id: RULES_ID, value: { t: "rules", votes: 0, hidden: true, by: rico, at: T0 } }]);
    await click(toggle());
    await act(async () => { root.querySelector<HTMLButtonElement>('.recap-group button[aria-label="Copy Ideas"]')?.click(); await Promise.resolve(); await Promise.resolve(); });
    // In the order they were written, since an order by votes would give the counts away.
    expect(writeText).toHaveBeenCalledExactlyOnceWith("## Ideas\n\n- Team offsite in Lisbon\n- Hack week\n- Quiet Fridays\n");
  });

  it("goes from a row to its card on the board, lit for a moment, by a press or from the keyboard", async () => {
    await open(sample());
    await click(toggle());
    const onBoard = (id: string) => root.querySelector<HTMLElement>(`.lanes [data-card="${id}"]`);
    const rowOf = (words: string) => [...(recap()?.querySelectorAll<HTMLElement>(".recap-item") ?? [])].find((r) => r.textContent?.includes(words));
    await click(rowOf("Customer day"));
    await vi.waitFor(() => expect(document.activeElement).toBe(onBoard("c")));
    expect(onBoard("c")?.querySelector(".catch-pulse")).toBeTruthy();
    // Every row has a named button for the keyboard and for a screen reader.
    const go = rowOf("Quiet Fridays")?.querySelector<HTMLButtonElement>("button");
    expect(go?.getAttribute("aria-label")).toBe("Show on the board: Quiet Fridays");
    await click(go);
    await vi.waitFor(() => expect(document.activeElement).toBe(onBoard("d")));
    expect(onBoard("d")?.querySelector(".catch-pulse")).toBeTruthy();
    expect(onBoard("c")?.querySelector(".catch-pulse")).toBeNull();
  });

  it("goes back to the very row it came from, by one press or with Escape, and the way back then goes", async () => {
    let seen: (inSight: boolean) => void = () => {};
    vi.stubGlobal("IntersectionObserver", class {
      constructor(fn: (e: { isIntersecting: boolean }[]) => void) { seen = (isIntersecting) => fn([{ isIntersecting }]); }
      observe() {} disconnect() {}
    });
    const outOfSight = () => act(() => seen(false));
    await open(sample());
    await click(toggle());
    const onBoard = (id: string) => root.querySelector<HTMLElement>(`.lanes [data-card="${id}"]`);
    const row = () => [...(recap()?.querySelectorAll<HTMLElement>(".recap-item") ?? [])].find((r) => r.textContent?.includes("Customer day"));
    const back = () => root.querySelector<HTMLButtonElement>(".recap-back button");
    expect(back()).toBeNull();
    await click(row());
    await vi.waitFor(() => expect(document.activeElement).toBe(onBoard("c")));
    expect(back()).toBeNull();
    await outOfSight();
    expect(back()?.textContent).toBe("Back to the recap");
    await click(back());
    expect(document.activeElement).toBe(row()?.querySelector("button"));
    expect(back()).toBeNull();
    await click(row());
    await vi.waitFor(() => expect(document.activeElement).toBe(onBoard("c")));
    await act(() => { onBoard("c")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(row()?.querySelector("button"));
    expect(back()).toBeNull();
    // Scrolled back to by hand, the row is there already.
    await click(row());
    await outOfSight();
    expect(back()).toBeTruthy();
    await act(() => seen(true));
    expect(back()).toBeNull();
    // Writing a card is going on with the board: the way back does not stand over the field.
    await click(row());
    await outOfSight();
    expect(back()).toBeTruthy();
    await act(() => { root.querySelector<HTMLElement>(".lane-add textarea")?.focus(); });
    expect(back()).toBeNull();
    vi.unstubAllGlobals();
  });

  it("stays put when the press only ended a selection of the words", async () => {
    await open(sample());
    await click(toggle());
    const row = recap()?.querySelector<HTMLElement>(".recap-item"), words = row?.querySelector(".recap-text");
    if (!row || !words) throw new Error("Missing a row");
    window.getSelection()?.selectAllChildren(words);
    await click(row);
    expect(root.querySelector(".catch-pulse")).toBeNull();
    window.getSelection()?.removeAllRanges();
  });

  it("is not there on an empty board", async () => {
    await open([]);
    expect(recap()).toBeNull();
  });

  it("says when nothing has a vote yet", async () => {
    await open([card("a")]);
    await click(toggle());
    expect(recap()?.textContent).toContain("No votes yet.");
  });

  it("copies the outline as text, says Copied on the button for a moment, then goes quiet", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const room = await open(sample());
    await click(toggle());
    vi.useFakeTimers();
    await act(async () => { button("Copy summary")?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledOnce();
    const [written] = writeText.mock.calls;
    if (!written) throw new Error("Missing recap clipboard write");
    const [text] = written;
    expect(text.startsWith("# Offsite ideas\n\nBrainstorm · ")).toBe(true);
    expect(text).toContain("2026");
    expect(text).toContain("## Ideas\n\n- Hack week (3 votes)\n- Team offsite in Lisbon (1 vote)\n- Quiet Fridays");
    // The button itself says it, and one polite status line tells a screen reader once.
    expect(button("Copied")).toBeTruthy();
    expect(button("Copy summary")).toBeUndefined();
    const said = recap()?.querySelector('[role="status"]');
    expect(said?.textContent).toBe("Copied");
    expect(said?.classList.contains("sr-only")).toBe(true);
    expect(root.querySelectorAll('.recap [role="status"]')).toHaveLength(1);
    // The confirmation stays by the button: no banner at the top.
    expect(root.querySelector(".creative-notice")).toBeNull();
    await act(() => { vi.advanceTimersByTime(1500); });
    expect(said?.textContent).toBe("");
    expect(button("Copy summary")).toBeTruthy();
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  });

  it("says plainly when the clipboard is refused, and selects the recap for the person", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => { throw new Error("no"); }) } });
    const exec = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
    try {
      await open(sample());
      await click(toggle());
      await act(async () => { button("Copy summary")?.click(); await Promise.resolve(); await Promise.resolve(); });
      const said = recap()?.querySelector('[role="status"]');
      expect(said?.textContent).toBe("Could not copy. Select the text instead.");
      expect(said?.classList.contains("sr-only")).toBe(false);
      expect(button("Copy summary")).toBeTruthy();
      expect(window.getSelection()?.toString()).toContain("Hack week");
    } finally {
      if (exec) Object.defineProperty(document, "execCommand", exec); else Reflect.deleteProperty(document, "execCommand");
      window.getSelection()?.removeAllRanges();
    }
  });

  it("works for someone who can only look", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const room = await open(sample(), true);
    expect(root.querySelector(".lane-add")).toBeNull();
    await click(toggle());
    expect(recap()?.querySelectorAll(".recap-item")).toHaveLength(4);
    await act(async () => { button("Copy summary")?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledOnce();
    expect(recap()?.querySelector('[role="status"]')?.textContent).toBe("Copied");
    expect(room.update).not.toHaveBeenCalled();
  });
});

it.each(["a card draft", "selected board text", "a parked frame", "a reopened recap"] as const)("does not select recap text over %s after a delayed copy refusal", async target => {
  let refuse!: (e: Error) => void;
  const held = new Promise<void>((_, reject) => { refuse = reject; });
  const writeText = vi.fn(() => held);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const exec = Object.getOwnPropertyDescriptor(document, "execCommand");
  const fallback = vi.fn(() => false);
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  try {
    const room = await open(sample());
    await click(toggle());
    const copy = button("Copy summary");
    if (!copy) throw new Error("Missing recap copy control");
    await act(() => { copy.focus(); });
    await click(copy);
    expect(writeText).toHaveBeenCalledOnce();
    const field = root.querySelector<HTMLTextAreaElement>('section.lane[aria-label="Ideas"] .lane-add textarea');
    if (!field) throw new Error("Missing card draft field");
    let selected = "";
    if (target === "a card draft") {
      await act(() => {
        field.focus();
        field.value = "Choose dates before Friday";
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.setSelectionRange(7, 12);
      });
      expect(document.activeElement).toBe(field);
    } else if (target === "selected board text") {
      const cardText = root.querySelector('[data-card="d"] .card-text');
      if (!cardText) throw new Error("Missing existing board card");
      window.getSelection()?.selectAllChildren(cardText);
      selected = "Quiet Fridays";
    } else if (target === "a parked frame") {
      document.documentElement.setAttribute("data-frame-hidden", "");
    } else {
      await click(toggle());
      await click(toggle());
      expect(button("Copy summary")).not.toBe(copy);
    }
    expect(window.getSelection()?.toString()).toBe(selected);
    await act(async () => { refuse(new Error("fixture clipboard refused")); await Promise.resolve(); await Promise.resolve(); });
    expect(recap()?.querySelector('[role="status"]')?.textContent).toBe(target === "a reopened recap" ? "" : "Could not copy. Select the text instead.");
    if (target === "a card draft") {
      expect(document.activeElement).toBe(field);
      expect(field.value).toBe("Choose dates before Friday");
      expect([field.selectionStart, field.selectionEnd]).toEqual([7, 12]);
    }
    expect(window.getSelection()?.toString()).toBe(selected);
    expect(fallback).toHaveBeenCalledOnce();
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  } finally {
    if (exec) Object.defineProperty(document, "execCommand", exec); else Reflect.deleteProperty(document, "execCommand");
    document.documentElement.removeAttribute("data-frame-hidden");
    window.getSelection()?.removeAllRanges();
  }
});
