// @vitest-environment happy-dom
// Three people in one live session, each with Creative's real session screen open, joined through the SDK's real
// rooms and live layer and a pretend portal (live/crowd.ts). What one person does on their screen (start, add a card,
// vote, drop off and come back, end) must show on everyone else's screen, the same way, without anyone pressing
// anything. These are the checks that catch one Creative stream quietly breaking what another one built.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRoomOptions } from "@mini/sdk";
import { EDIT_GONE_OFFLINE, EDIT_OVERTAKEN, Session } from "../src/Session";
import { crowd, crowdScope, type Crowd, type Who } from "./live/crowd";

const fx = vi.hoisted(() => ({
  who: { id: "amy", name: "Amy" } as { id: string; name: string },
  open: undefined as undefined | ((name: string, options?: unknown) => Promise<unknown>),
  scope: undefined as undefined | (() => unknown),
  settings: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => fx.scope?.(),
        onScope: () => () => {},
        // The room opens as whoever's screen is being drawn: each screen below is drawn with its own person set.
        room: (name: string, options?: unknown) => {
          if (!fx.open) throw new Error("no crowd");
          return fx.open(name, options);
        },
      },
      settings: fx.settings, on: () => () => {}, ui: { setTitle: () => {} },
    },
  };
});

const amy: Who = { id: "amy", name: "Amy" };
const bea: Who = { id: "bea", name: "Bea" };
const cal: Who = { id: "cal", name: "Cal" };
const OPENING = { session: "offsite", title: "Offsite ideas", kind: "brainstorm" as const };

interface Screen { who: Who; root: HTMLElement }
let c: Crowd;
let screens: Screen[] = [];

beforeEach(() => {
  c = crowd();
  fx.scope = () => crowdScope(fx.who);
  fx.open = (name, options) => c.open(fx.who, name, options as CollabRoomOptions<unknown>);
  Element.prototype.scrollIntoView = () => {};
});
afterEach(async () => {
  for (const k of Object.keys(fx.settings)) delete fx.settings[k];
  for (const s of screens) { await act(() => render(null, s.root)); s.root.remove(); }
  screens = [];
  for (const n of document.body.querySelectorAll("[role=menu], [role=dialog]")) n.remove();
});

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

/** Open the session on `who`'s own screen. */
async function openAs(who: Who): Promise<Screen> {
  const root = document.body.appendChild(document.createElement("div"));
  root.dataset.who = who.id;
  fx.who = who;
  await act(async () => { render(<Session opening={OPENING} onBack={() => {}} />, root); });
  await flush();
  const s = { who, root };
  screens.push(s);
  await vi.waitFor(() => expect(lane(s, "Ideas")).toBeTruthy());
  return s;
}
async function closeScreen(s: Screen) {
  await act(() => render(null, s.root));
  s.root.remove();
  screens = screens.filter((x) => x !== s);
}

const lane = (s: Screen, title: string) => s.root.querySelector<HTMLElement>(`section.lane[aria-label="${title}"]`);
const cardsIn = (s: Screen, title = "Ideas") => [...(lane(s, title)?.querySelectorAll(".card .card-text") ?? [])].map((n) => n.textContent?.trim());
const cardOf = (s: Screen, text: string) => [...s.root.querySelectorAll<HTMLElement>(".card[data-card]")].find((n) => n.querySelector(".card-text")?.textContent?.trim() === text);
const voteOf = (s: Screen, text: string) => cardOf(s, text)?.querySelector<HTMLButtonElement>("button.vote");
const buttonNamed = (s: Screen, name: string) => [...s.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const click = async (el: Element | null | undefined) => {
  expect(el, "something to press").toBeTruthy();
  await act(() => { (el as HTMLElement).click(); });
  await flush();
};

/** Type a card into a lane's field on `s` and press Enter, as a person does. */
async function addCard(s: Screen, text: string, title = "Ideas") {
  const field = lane(s, title)?.querySelector<HTMLTextAreaElement>(".lane-add textarea");
  expect(field, `${s.who.name}'s ${title} field`).toBeTruthy();
  const f = field as HTMLTextAreaElement;
  f.focus();
  await act(() => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await flush();
}

/** Edit a card's words on `s` as a person does: focus the card, E, type, Enter. */
async function editCard(s: Screen, from: string, to: string) {
  const card = cardOf(s, from);
  expect(card, `${s.who.name}'s card ${from}`).toBeTruthy();
  const c = card as HTMLElement;
  await act(() => { c.focus(); });
  await act(() => { c.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true })); });
  const f = c.querySelector<HTMLTextAreaElement>(".card-edit textarea");
  expect(f, "the edit field").toBeTruthy();
  const field = f as HTMLTextAreaElement;
  await act(() => { field.value = to; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await flush();
}
const draftShown = (s: Screen) => s.root.querySelector<HTMLInputElement>('input[aria-label="Card draft"]');

describe("three people on their own screens", () => {
  it("each see the others arrive, and the person who joins last sees everyone at once", async () => {
    const a = await openAs(amy), b = await openAs(bea);
    await vi.waitFor(() => expect(a.root.querySelector(".people-here")?.getAttribute("aria-label")).toBe("1 person here"));
    const k = await openAs(cal);
    for (const s of [a, b, k]) await vi.waitFor(() => expect(s.root.querySelector(".people-here")?.getAttribute("aria-label"), s.who.name).toBe("2 people here"));
    const names = (s: Screen) => s.root.querySelector(".people-here")?.getAttribute("title") ?? "";
    expect(names(k)).toMatch(/Amy/);
    expect(names(k)).toMatch(/Bea/);
    expect(names(k)).not.toMatch(/Cal/);
  });

  it("sees the host start the session, and only the host is offered to start or end it", async () => {
    const a = await openAs(amy), b = await openAs(bea), k = await openAs(cal);
    await click(buttonNamed(a, "Start session"));
    for (const s of [a, b, k]) await vi.waitFor(() => expect(s.root.querySelector('section[aria-label="Start the session"]'), s.who.name).toBeNull());
    expect(buttonNamed(a, "End")).toBeTruthy();
    expect(buttonNamed(b, "End")).toBeUndefined();
    expect(buttonNamed(k, "End")).toBeUndefined();
  });

  it("shows every card everyone adds at the same moment, in the same order on every screen", async () => {
    const a = await openAs(amy), b = await openAs(bea), k = await openAs(cal);
    await Promise.all([addCard(a, "Hack week"), addCard(b, "Pairing day"), addCard(k, "Demo Friday")]);
    await vi.waitFor(() => {
      const order = cardsIn(a);
      expect(order).toHaveLength(3);
      expect(cardsIn(b)).toEqual(order);
      expect(cardsIn(k)).toEqual(order);
    });
    expect(c.log("s.offsite").filter((o) => o.op === "set" && (o.value as { t?: string }).t === "card")).toHaveLength(3);
  });

  it("counts two people's votes on someone else's card on all three screens", async () => {
    const a = await openAs(amy), b = await openAs(bea), k = await openAs(cal);
    await addCard(a, "Hack week");
    await vi.waitFor(() => { for (const s of [b, k]) expect(voteOf(s, "Hack week")).toBeTruthy(); });
    await Promise.all([click(voteOf(b, "Hack week")), click(voteOf(k, "Hack week"))]);
    for (const s of [a, b, k]) await vi.waitFor(() => expect(voteOf(s, "Hack week")?.getAttribute("aria-label"), s.who.name).toMatch(/, 2 votes$/));
    // Bea takes that vote back; Cal's stays.
    await click(voteOf(b, "Hack week"));
    for (const s of [a, b, k]) await vi.waitFor(() => expect(voteOf(s, "Hack week")?.getAttribute("aria-label"), s.who.name).toMatch(/, 1 vote$/));
  });

  it("keeps what someone adds while offline, shows it to the others once they are back, and never twice", async () => {
    const a = await openAs(amy), b = await openAs(bea), k = await openAs(cal);
    await addCard(a, "Hack week");
    await vi.waitFor(() => expect(cardsIn(k)).toEqual(["Hack week"]));
    c.drop(cal);
    await flush();
    await addCard(k, "Pairing day");
    // Cal sees the new card at once; Amy and Bea do not, and keep working.
    expect(cardsIn(k)).toEqual(["Hack week", "Pairing day"]);
    await addCard(b, "Demo Friday");
    await vi.waitFor(() => expect(cardsIn(a)).toEqual(["Hack week", "Demo Friday"]));
    expect(cardsIn(k)).not.toContain("Demo Friday");
    await act(() => c.restore(cal));
    await flush();
    for (const s of [a, b, k]) await vi.waitFor(() => expect([...cardsIn(s)].sort(), s.who.name).toEqual(["Demo Friday", "Hack week", "Pairing day"]));
    expect(c.log("s.offsite").filter((o) => o.op === "set" && (o.value as { text?: string }).text === "Pairing day")).toHaveLength(1);
  });

  it("keeps the words of an edit made offline that someone else's edit overtook, to copy", async () => {
    const a = await openAs(amy), b = await openAs(bea);
    await addCard(a, "Hack week");
    await vi.waitFor(() => expect(cardsIn(b)).toEqual(["Hack week"]));
    c.drop(bea);
    await flush();
    await editCard(b, "Hack week", "Hack week in March");
    expect(cardsIn(b)).toEqual(["Hack week in March"]);
    // Meanwhile Amy, online, rewrites the same words.
    await editCard(a, "Hack week", "Hack week in May");
    await act(() => c.restore(bea));
    await flush();
    // Both screens now show Amy's words: the portal kept the first change it got. Bea's words are not lost.
    for (const s of [a, b]) await vi.waitFor(() => expect(cardsIn(s), s.who.name).toEqual(["Hack week in May"]));
    await vi.waitFor(() => expect(draftShown(b)?.value).toBe("Hack week in March"));
    expect(draftShown(b)?.closest(".mini-banner")?.textContent).toContain(EDIT_OVERTAKEN);
    expect(draftShown(a)).toBeNull();
  });

  it("keeps the words of a card someone edited offline while another person deleted it", async () => {
    const a = await openAs(amy), b = await openAs(bea);
    await addCard(a, "Hack week");
    await vi.waitFor(() => expect(cardsIn(b)).toEqual(["Hack week"]));
    c.drop(bea);
    await flush();
    await editCard(b, "Hack week", "Hack week in March");
    await click(cardOf(a, "Hack week")?.querySelector('button[aria-label="More for Hack week"]'));
    await click([...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === "Delete"));
    await vi.waitFor(() => expect(cardsIn(a)).toEqual([]));
    await act(() => c.restore(bea));
    await flush();
    await vi.waitFor(() => expect(cardsIn(b)).toEqual([]));
    await vi.waitFor(() => expect(draftShown(b)?.value).toBe("Hack week in March"));
    expect(draftShown(b)?.closest(".mini-banner")?.textContent).toContain(EDIT_GONE_OFFLINE);
  });

  it("asks for nothing when an edit made offline goes through on its own", async () => {
    const a = await openAs(amy), b = await openAs(bea);
    await addCard(a, "Hack week");
    await vi.waitFor(() => expect(cardsIn(b)).toEqual(["Hack week"]));
    c.drop(bea);
    await flush();
    await editCard(b, "Hack week", "Hack week in March");
    await act(() => c.restore(bea));
    await flush();
    for (const s of [a, b]) await vi.waitFor(() => expect(cardsIn(s), s.who.name).toEqual(["Hack week in March"]));
    expect(draftShown(b)).toBeNull();
  });

  it("ends for everyone when the host ends it, and the cards stay", async () => {
    const a = await openAs(amy), b = await openAs(bea), k = await openAs(cal);
    await click(buttonNamed(a, "Start session"));
    await addCard(b, "Pairing day");
    await click(buttonNamed(a, "End"));
    await click(buttonNamed(a, "End session"));
    for (const s of [a, b, k]) {
      await vi.waitFor(() => expect(s.root.querySelector('section[aria-label="Start the session"]')?.textContent, s.who.name).toContain("This session has ended."));
      expect(cardsIn(s)).toEqual(["Pairing day"]);
    }
  });

  it("shows someone who closes their screen leaving everyone else's", async () => {
    const a = await openAs(amy), b = await openAs(bea), k = await openAs(cal);
    await vi.waitFor(() => expect(a.root.querySelector(".people-here")?.getAttribute("aria-label")).toBe("2 people here"));
    await closeScreen(k);
    for (const s of [a, b]) await vi.waitFor(() => expect(s.root.querySelector(".people-here")?.getAttribute("aria-label"), s.who.name).toBe("1 person here"));
  });
});

/** Every Creative Labs switch, as its manifest lists them. */
const LABS = ["labsDoorway", "labsLightUp", "labsCatchUp", "labsFanOut", "labsReactions", "labsPour", "labsStacks", "labsMarks", "labsRound", "labsPlay", "labsHelper", "labsTrail"];

describe("with every Creative Labs switch on at once", () => {
  it("still lets three people start, write, vote, drop off, come back and end, with nothing thrown", async () => {
    for (const k of LABS) fx.settings[k] = true;
    const errors = vi.spyOn(console, "error");
    const a = await openAs(amy), b = await openAs(bea), k = await openAs(cal);
    await click(buttonNamed(a, "Start session"));
    await Promise.all([addCard(a, "Hack week"), addCard(b, "Pairing day")]);
    await vi.waitFor(() => { for (const s of [a, b, k]) expect([...cardsIn(s)].sort(), s.who.name).toEqual(["Hack week", "Pairing day"]); });
    await click(voteOf(k, "Hack week"));
    c.drop(bea);
    await flush();
    await addCard(b, "Demo Friday");
    await act(() => c.restore(bea));
    await flush();
    for (const s of [a, b, k]) await vi.waitFor(() => expect([...cardsIn(s)].sort(), s.who.name).toEqual(["Demo Friday", "Hack week", "Pairing day"]));
    for (const s of [a, b, k]) await vi.waitFor(() => expect(voteOf(s, "Hack week")?.getAttribute("aria-label"), s.who.name).toMatch(/, 1 vote$/));
    await click(buttonNamed(a, "End"));
    await click(buttonNamed(a, "End session"));
    for (const s of [a, b, k]) await vi.waitFor(() => expect(s.root.textContent, s.who.name).toContain("This session has ended."));
    expect(errors.mock.calls.map((x) => String(x[0]))).toEqual([]);
    errors.mockRestore();
  });
});
