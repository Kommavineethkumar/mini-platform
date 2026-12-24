// @vitest-environment happy-dom
// A card about a part (Trail, Labs; docs/design/trail.md "A card about a part"). In a review session's sketch of the Builder app,
// pressing a part starts a card about it in "To change": a quiet chip in the add field says which part (it can be taken off),
// the focus goes to the field, and nothing is written until the person writes and posts the card. The card keeps the part
// (`about`, strictly read), shows the same chip, and comes home to Builder with `part`. A part that cards are about shows how
// many. View only, an ended session, or the lab off: nothing new.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { ScreenPeek } from "../src/ScreenPeek";
import { aboutCounts, aboutLane, aboutOf, aboutText, writeAboutLabel } from "../src/aboutPart";
import { sessionNotes } from "../src/feedbackLink";
import { isCardAbout, itemProblem, validItem } from "../src/model";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
  settings: {} as Record<string, unknown>,
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
        onScope: () => () => {},
        room: async () => fx.room,
      },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {},
      start: vi.fn(async () => ({ ok: true })),
      spotlight: vi.fn(async () => ({ ok: true })),
      lookAt: vi.fn(),
      end: vi.fn(async () => ({ ok: true })),
      takeOver: vi.fn(async () => ({ ok: true })),
      passHost: vi.fn(async () => ({ ok: true })),
      setTimer: vi.fn(async () => ({ ok: true })),
      clearTimer: vi.fn(async () => ({ ok: true })),
      raiseHand: vi.fn(() => true),
      react: vi.fn(() => true),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (phase = "idle"): Record<string, unknown> => ({
  state: null, phase, people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
type Row = { id: string; value: unknown; pending?: boolean };
const SCREEN = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Save" }];
const outline = { title: "Tally", groups: [{ title: "Buttons", items: ["Save"] }] };
const told = (): Row => ({ id: "o:builder", value: { t: "outline", app: "builder", outline, at: 1, screen: SCREEN } });
const cardRow = (id: string, text: string, lane = "good", o: Record<string, unknown> = {}): Row => ({ id, value: { t: "card", text, lane, by, at: 1, ...o } });

function fakeRoom(entries: Row[], readOnly = false) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries.push({ id, value }); }),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
  fx.settings = { labsTrail: true };
  localStorage.clear();
  // The sketch opens where it was left open: here, open.
  localStorage.setItem("creative.screenPeek.x1", "1");
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

async function open(entries: Row[], o: { readOnly?: boolean } = {}) {
  const room = fakeRoom(entries, o.readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Tally review", kind: "review" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const press = (label: string) => root.querySelector<HTMLButtonElement>(`.screen-peek button[aria-label="${label}"]`);
const lane = (title: string) => root.querySelector<HTMLElement>(`section.lane[aria-label="${title}"]`);
const field = (title: string) => lane(title)?.querySelector<HTMLTextAreaElement>(".lane-add textarea") ?? null;
async function type(el: HTMLTextAreaElement, text: string) {
  await act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
}

describe("a card about a part, in a review session", () => {
  it("press a part: the To change field takes the focus with a chip; posting saves the card with its part, shown with the same chip", async () => {
    const rows = [cardRow("a", "Looks calm"), told()];
    const room = await open(rows);
    const save = press(writeAboutLabel({ k: "button", t: "Save" }));
    expect(save?.tagName).toBe("BUTTON");
    expect(save?.textContent).toContain("Save");
    // Every part is pressable, each named by its kind and words.
    expect([...root.querySelectorAll(".screen-peek-press")].map((b) => b.getAttribute("aria-label"))).toEqual([
      "Write a card about the heading “Tally”", "Write a card about the field “Name”", "Write a card about the button “Save”",
    ]);
    await act(() => { save?.click(); });
    const change = lane("To change");
    const chip = change?.querySelector(".about-chip.draft");
    expect(chip?.textContent).toBe("About: Button “Save”");
    const input = field("To change");
    expect(document.activeElement).toBe(input);
    expect(input?.getAttribute("aria-label")).toBe("Add a change, about the button “Save”");
    // Nothing is written until the person writes the card and posts it.
    expect(room.update).not.toHaveBeenCalled();
    if (!input) throw new Error("no field");
    await type(input, "Call it Save draft");
    await act(() => { input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(room.update).toHaveBeenCalledTimes(1);
    const [, value] = room.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(value).toMatchObject({ t: "card", text: "Call it Save draft", lane: "change", about: { k: "button", t: "Save" } });
    expect(Object.keys(value.about as object).sort()).toEqual(["k", "t"]);
    // The draft chip goes with the card it was for.
    expect(change?.querySelector(".about-chip.draft")).toBeNull();
    await act(() => room.change());
    const card = [...root.querySelectorAll<HTMLElement>(".card")].find((c) => c.querySelector(".card-text")?.textContent === "Call it Save draft");
    expect(card?.querySelector(".about-chip")?.textContent).toBe("About: Button “Save”");
    expect(card?.querySelector(".about-chip button")).toBeNull();
    // The part now shows how many cards are about it.
    const savePart = [...root.querySelectorAll(".screen-peek-part")].find((p) => p.querySelector(".screen-peek-words")?.textContent === "Save");
    expect(savePart?.querySelector(".screen-peek-count .sr-only")?.textContent).toBe("1 card about this");
    expect(savePart?.querySelector(".screen-peek-count [aria-hidden]")?.textContent).toBe("1");
    // It comes home to Builder with that part, and nothing about the person.
    const note = sessionNotes("x1", rows).find((n) => n.text === "Call it Save draft");
    expect(note?.part).toBe("Save");
    expect(JSON.stringify(note)).not.toContain("Rico");
  });

  it("removes only the app part reference, preserving the typed draft and focus before posting", async () => {
    const rows = [told()];
    const room = await open(rows);
    await act(() => { press(writeAboutLabel({ k: "field", t: "Name" }))?.click(); });
    const input = field("To change");
    if (!input) throw new Error("no field");
    const draft = "Keep Name in the final form.";
    await type(input, draft);
    const remove = lane("To change")?.querySelector<HTMLButtonElement>(".about-chip.draft button");
    expect(remove?.getAttribute("aria-label")).toBe("Remove reference to the field “Name”");
    await act(() => { remove?.click(); });
    expect(root.querySelector(".about-chip")).toBeNull();
    expect(field("To change")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-label")).toBe("Add a change");
    expect(input.value).toBe(draft);
    expect(room.update).not.toHaveBeenCalled();
    await act(() => { input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(room.update).toHaveBeenCalledTimes(1);
    const [, value] = room.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(value).toMatchObject({ text: draft, lane: "change" });
    expect(value.about).toBeUndefined();
  });

  it("Escape on an empty field takes the part off first", async () => {
    await open([told()]);
    await act(() => { press(writeAboutLabel({ k: "heading", t: "Tally" }))?.click(); });
    const input = field("To change");
    await act(() => { input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".about-chip")).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it("view only, or once the session has ended: the parts are a picture, as before", async () => {
    await open([told(), cardRow("a", "Bigger", "change", { about: { k: "button", t: "Save" } })], { readOnly: true });
    expect(root.querySelector(".screen-peek-card")).not.toBeNull();
    expect(root.querySelector(".screen-peek-press")).toBeNull();
    expect(root.querySelectorAll(".screen-peek-card button")).toHaveLength(0);
    expect(root.querySelector<HTMLElement>(".screen-peek-card")?.tabIndex).toBe(0);
    // The count still says what is there.
    expect(root.querySelector(".screen-peek-count [aria-hidden]")?.textContent).toBe("1");
    await act(() => render(null, root));
    fx.snap = idle("ended");
    await open([told()]);
    expect(root.querySelector(".screen-peek-card")).not.toBeNull();
    expect(root.querySelector(".screen-peek-press")).toBeNull();
  });

  it("lab off: no sketch, no chip on a card that has a part, and nothing more is kept", async () => {
    fx.settings = {};
    const room = await open([told(), cardRow("a", "Bigger", "change", { about: { k: "button", t: "Save" } })]);
    expect(root.querySelector(".screen-peek")).toBeNull();
    expect(root.querySelector(".about-chip")).toBeNull();
    const input = field("To change");
    if (!input) throw new Error("no field");
    await type(input, "Plain card");
    await act(() => { input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const [, value] = room.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(value.about).toBeUndefined();
  });
});

describe("the badge", () => {
  it("explains grouped feedback before writing about matching parts, not for a differently typed part", async () => {
    const button = { k: "button", t: "Save" } as const;
    const field = { k: "field", t: "Save" } as const;
    const onPart = vi.fn();
    const show = (screen: typeof SCREEN) => act(() => {
      render(<ScreenPeek session="x1" kind="review" entries={[{ id: "o:builder", value: { t: "outline", app: "builder", outline, at: 1, screen } }]} onPart={onPart} />, root);
    });
    await show([button, field]);
    const figure = root.querySelector("figure");
    expect(figure?.getAttribute("aria-describedby")).toBeNull();
    await show([button, field, button]);
    const describedBy = figure?.getAttribute("aria-describedby");
    const cue = describedBy ? root.querySelector(`[id="${describedBy}"]`) : null;
    expect(cue?.textContent).toBe("Feedback is grouped when parts have the same type and label.");
    const controls = [...root.querySelectorAll<HTMLButtonElement>(".screen-peek-press")];
    expect(controls.map(control => control.getAttribute("aria-describedby"))).toEqual([describedBy, null, describedBy]);
    expect(onPart).not.toHaveBeenCalled();
  });

  it("counts the cards about each part, once per part, whatever the votes and whoever wrote them", async () => {
    const entries = [
      told(),
      cardRow("a", "Bigger", "change", { about: { k: "button", t: "Save" } }),
      { id: "b", value: { t: "card", text: "Greener", lane: "good", by: { id: "u2", name: "Asha" }, at: 2, about: { k: "button", t: "Save" } } },
      cardRow("c", "Longer", "change", { about: { k: "field", t: "Name" } }),
      cardRow("d", "No part", "change"),
      // A part with another kind is another part; a card that cannot be read counts for nothing.
      cardRow("e", "Heading", "change", { about: { k: "heading", t: "Save" } }),
      cardRow("f", "Broken", "change", { about: { k: "button", t: "Save", by: "Asha" } }),
      { id: "v:a:u2", value: { t: "vote", card: "a", by: { id: "u2", name: "Asha" }, at: 3 } },
    ];
    expect([...aboutCounts(entries)]).toEqual([["button:Save", 2], ["field:Name", 1], ["heading:Save", 1]]);
    const twice = [...SCREEN, { k: "button", t: "Save" }];
    await act(() => { render(<ScreenPeek session="x1" kind="review" entries={[{ id: "o:builder", value: { t: "outline", app: "builder", outline, at: 1, screen: twice } }, ...entries.slice(1)]} />, root); });
    // Shown once, on the first part with those words; read out in words.
    expect([...root.querySelectorAll(".screen-peek-part")].map((p) => p.querySelector(".screen-peek-count [aria-hidden]")?.textContent ?? "")).toEqual(["", "1", "2", ""]);
    expect(root.querySelector(".screen-peek-count .sr-only")?.textContent).toBe("1 card about this");
    // Without a way to write, it stays read only.
    expect(root.querySelectorAll(".screen-peek-card button")).toHaveLength(0);
  });
});

describe("what a card keeps", () => {
  const card = { t: "card", text: "Bigger", lane: "change", by, at: 1 };
  it("reads `about` strictly; older cards read as before", () => {
    expect(itemProblem(card)).toBeNull();
    expect(itemProblem({ ...card, about: { k: "button", t: "Save" } })).toBeNull();
    for (const about of [
      null, "Save", {}, { k: "button" }, { k: "link", t: "Save" }, { k: "button", t: "" }, { k: "button", t: "   " }, { k: "button", t: "x".repeat(61) },
      { k: "button", t: "Save\nnow" }, { k: "button", t: "Save", by: "Asha" }, { k: "button", t: "Save", at: 1 }, ["button", "Save"],
    ]) expect(itemProblem({ ...card, about })).toBe("The part of the app this card is about cannot be read.");
    expect(isCardAbout({ k: "field", t: "x".repeat(60) })).toBe(true);
    // An app's own card is about the whole app, never a part.
    expect(validItem("q", { t: "card", text: "What changed", lane: "good", at: 1, fromApp: { app: "builder", at: 1 }, about: { k: "button", t: "Save" } })).not.toBeNull();
  });

  it("goes to the review's To change lane (else a session's first lane), and reads as a chip", () => {
    expect(aboutLane("review")).toBe("change");
    expect(aboutLane("brainstorm")).toBe("ideas");
    expect(aboutOf({ k: "button", t: "Save" })).toEqual({ k: "button", t: "Save" });
    expect(aboutOf({ k: "image", t: "Logo" })).toBeNull();
    expect(aboutText({ k: "field", t: "Name" })).toBe("About: Field “Name”");
  });

  it("comes home as a note's `part`, cut to the note's limit by its own 60; a card about no part has none", () => {
    const long = "y".repeat(60);
    const notes = sessionNotes("s1", [
      { id: "a", value: { ...card, about: { k: "button", t: long } } },
      { id: "b", value: card },
    ]);
    expect(notes.map((n) => n.part)).toEqual([long, undefined]);
    expect(notes.every((n) => !("by" in n))).toBe(true);
  });
});
