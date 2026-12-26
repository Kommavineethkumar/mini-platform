// @vitest-environment happy-dom
// What Stain kept, round one hundred and forty-nine (round one hundred and forty's gap, "asking the Agent's places again as the
// view comes back"): when the view comes back while the sheet stays open (shown again after hidden, or the window focused
// again), the sheet reads the Stain switch again, asks the Agent's read-only `agent.stain.places.v1` again, as the person, with
// the same values as its first read (one call, never a card number), and then Notes' Trash once on that answer, at most once
// every 5 seconds (the first read counting). A place already shown keeps its place and a new one comes after; a value with no
// places yet shows them once the run wrote one. The keyboard stays where it was (or, where its Open goes, on the first Open
// left in its line, else the list), the status line is untouched and nothing opens. A hidden view, the lab off, a refusal, an
// odd answer or Notes away leaves the rows as they are; a value forgotten or read again since the ask began stays as it is
// now, and an answer older than the latest ask is dropped, the first read's too. A stained card's sheet asks nothing.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { AGENT_APP } from "../../state/labs";
import { STAIN_FORGET_ACTION, STAIN_RESTORE_ACTION, askStainKept, closeStainKept } from "../../state/stainKeptAsk";
import { NOTES_TRASH_ACTION, PLACES_AGAIN_MS, STAIN_PLACES_ACTION, placesKey, type PlacesAsk, type StainPlace } from "../../state/stainPlaces";
import { StainKeptAskSheet, StainKeptCardOpener, StainKeptOpener, StainKeptSheet } from "./StainKept";

const SITE = "harbourferries.example";
const VALUE = "Pay@HarbourFerries.example";
const OTHER = "ops@harbourferries.example";
const NOW = Date.now();
const NOTE: StainPlace = { app: "notes", note: "n_ferry1", title: "Ferry refund" };
const NOTE2: StainPlace = { app: "notes", note: "n_ops1", title: "Ops" };
const FILE: StainPlace = { app: "editor", path: "docs/refund.md" };
const FILE2: StainPlace = { app: "editor", path: "docs/ops.md" };
const ENTRIES: StainKept[] = [
  { id: "b2", kind: "address", display: VALUE, site: SITE, seenAt: NOW - 60_000, overflowed: false },
  { id: "c1", kind: "address", display: OTHER, site: SITE, seenAt: NOW - 60_000, overflowed: false },
  { id: "d3", kind: "card", display: "•••• 4242", site: SITE, seenAt: NOW - 60_000, overflowed: false },
];

let root: HTMLElement;
let seen: DocumentVisibilityState = "visible";
let shift = 0;
let trash: string[] = [];
// What the Agent answers now, by value: the places its run wrote.
let spots: Record<string, StainPlace[]> = {};
const lab = { on: true };
let invoke: MockInstance<typeof api.invoke>;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  seen = "visible";
  shift = 0;
  trash = [];
  spots = { [VALUE]: [NOTE, FILE] };
  lab.on = true;
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { labsStain: lab.on } : {}) as never);
  invoke = vi.spyOn(api, "invoke").mockImplementation(async (r) => (r.action === NOTES_TRASH_ACTION
    ? { status: "ok", output: { notes: trash.map((id) => ({ id })) }, invocation: "t" }
    : r.action === STAIN_PLACES_ACTION
      ? { status: "ok", output: { places: (r.input as { values: PlacesAsk[] }).values.map((v) => ({ ...v, spots: spots[v.value] ?? [] })) }, invocation: "p" }
      : { status: "ok", output: {}, invocation: "x" }) as never);
});
afterEach(() => {
  act(() => { closeStainKept(); render(null, root); });
  root.remove();
  Reflect.deleteProperty(document, "visibilityState");
  vi.restoreAllMocks();
});
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const opens = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-open-place")];
const words = () => opens().map((b) => b.textContent);
const said = () => document.querySelector("[data-stain-kept-said]")?.textContent;
const asked = (action: string) => invoke.mock.calls.filter(([r]) => r.action === action).map(([r]) => r.input);
const back = async (ev: "visibilitychange" | "focus") => {
  act(() => { (ev === "focus" ? window : document).dispatchEvent(new Event(ev)); });
  await flush();
};
const later = (ms = PLACES_AGAIN_MS + 1_000) => { shift += ms; };
const openFromLabs = async () => {
  act(() => render(h(StainKeptOpener, {}), root));
  act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "See what Mini kept from web pages")?.click());
  await flush();
};

describe("What Mini kept from web pages asks the Agent's places again as the view comes back (Labs Stain)", () => {
  it("shown again, a place the run wrote comes after the others, with the same values asked once, the keyboard kept and nothing said", async () => {
    await openFromLabs();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    const first = asked(STAIN_PLACES_ACTION);
    expect(first).toEqual([{ values: [{ value: VALUE, origin: SITE }, { value: OTHER, origin: SITE }] }]);
    const file = opens()[1];
    file?.focus();
    spots = { [VALUE]: [FILE2, FILE, NOTE] };
    trash = ["n_ferry1"];
    seen = "hidden";
    await back("visibilitychange");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(1);
    later();
    seen = "visible";
    await back("visibilitychange");
    expect(asked(STAIN_PLACES_ACTION)).toEqual([first[0], first[0]]);
    expect(asked(NOTES_TRASH_ACTION)).toEqual([{ limit: 500 }, { limit: 500 }]);
    expect(words()).toEqual(["Note “Ferry refund” is in Trash", "Open refund.md", "Open ops.md"]);
    expect(document.activeElement).toBe(file);
    expect(said()).toBe("");
    expect(document.querySelector("[data-stain-kept]")).not.toBeNull();
    // Never a card number, and never one call per value.
    expect(JSON.stringify(asked(STAIN_PLACES_ACTION))).not.toContain("4242");
  });

  it("a value with no places yet shows them once the run wrote one", async () => {
    await openFromLabs();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    spots = { [VALUE]: [NOTE, FILE], [OTHER]: [NOTE2] };
    later();
    await back("focus");
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Ops”"]);
    expect(said()).toBe("");
  });

  it("asks at most once every 5 seconds, the first read counting, and the same answer draws nothing again", async () => {
    await openFromLabs();
    later(PLACES_AGAIN_MS - 1_000);
    await back("focus");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(1);
    later(2_000);
    await back("focus");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(2);
    const before = opens();
    later(3_000);
    await back("visibilitychange");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(2);
    later(3_000);
    await back("visibilitychange");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(3);
    expect(opens()).toEqual(before);
  });

  it("with the lab off the switch is read again and nothing is asked", async () => {
    await openFromLabs();
    lab.on = false;
    spots = { [VALUE]: [FILE2] };
    later();
    await back("focus");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(1);
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
  });

  it("a refusal, a failure, an odd answer or Notes away leaves the rows as they are", async () => {
    await openFromLabs();
    spots = { [VALUE]: [FILE2] };
    const rows = ["Open note “Ferry refund”", "Open refund.md"];
    invoke.mockImplementationOnce(async () => ({ status: "denied", error: { message: "No" }, invocation: "d" }) as never);
    later();
    await back("focus");
    expect(words()).toEqual(rows);
    invoke.mockImplementationOnce(async () => { throw new Error("The Agent is away"); });
    later();
    await back("focus");
    expect(words()).toEqual(rows);
    invoke.mockImplementationOnce(async () => ({ status: "ok", output: {}, invocation: "o" }) as never);
    later();
    await back("focus");
    expect(words()).toEqual(rows);
    // The Agent answers a note, but Notes' Trash cannot be asked: its mark would be unknown.
    spots = { [VALUE]: [NOTE2] };
    const real = invoke.getMockImplementation();
    invoke.mockImplementation(async (r) => {
      if (r.action === NOTES_TRASH_ACTION) throw new Error("Notes is away");
      return (real ? real(r) : undefined) as never;
    });
    later();
    await back("focus");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(5);
    expect(words()).toEqual(rows);
  });

  it("where the place the keyboard was on goes, the keyboard goes to the first Open left in its line, then to the list", async () => {
    await openFromLabs();
    opens()[1]?.focus();
    spots = { [VALUE]: [NOTE] };
    later();
    await back("focus");
    expect(words()).toEqual(["Open note “Ferry refund”"]);
    expect(document.activeElement).toBe(opens()[0]);
    // Its value's places all gone (another value still answered): the keyboard goes to the list, not out of the sheet.
    spots = { [OTHER]: [NOTE2] };
    later();
    await back("focus");
    expect(words()).toEqual(["Open note “Ops”"]);
    expect(document.activeElement).toBe(document.querySelector("[data-stain-kept]"));
  });

  it("the sheet a press on a mark opened asks again too, with the pressed value", async () => {
    act(() => askStainKept("gone@harbourferries.example", SITE));
    act(() => render(h(StainKeptAskSheet, {}), root));
    await flush();
    const first = asked(STAIN_PLACES_ACTION)[0];
    expect(JSON.stringify(first)).toContain("gone@harbourferries.example");
    spots = { [VALUE]: [NOTE, FILE], "gone@harbourferries.example": [FILE2] };
    later();
    await back("focus");
    expect(asked(STAIN_PLACES_ACTION)).toEqual([first, first]);
    expect(words()).toContain("Open ops.md");
  });

  it("a stained card's sheet shows no places and asks nothing as the view comes back", async () => {
    act(() => render(h(StainKeptCardOpener, { onClose: () => {} }), root));
    act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "See what Mini kept from web pages")?.click());
    await flush();
    later();
    await back("focus");
    await back("visibilitychange");
    expect(invoke).not.toHaveBeenCalled();
    expect(opens()).toEqual([]);
  });
});

describe("an ask of the Agent's places again that answers late", () => {
  type Answer = (m: Map<string, StainPlace[]> | undefined) => void;
  const deferred = () => {
    const calls: { asks: readonly PlacesAsk[]; answer: Answer }[] = [];
    const placesAgain = vi.fn((asks: readonly PlacesAsk[]) => new Promise<Map<string, StainPlace[]> | undefined>((answer) => { calls.push({ asks, answer }); }));
    return { calls, placesAgain };
  };
  const both = (a: StainPlace[], b: StainPlace[]) => new Map([[placesKey(VALUE, SITE), a], [placesKey(OTHER, SITE), b]]);

  it("a value forgotten while the ask was out stays forgotten and is not asked again; the other's places follow", async () => {
    vi.spyOn(api, "forgetStainKept").mockResolvedValue(undefined as never);
    const { calls, placesAgain } = deferred();
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, places: async () => both([NOTE], [NOTE2]), placesAgain }), root));
    await flush();
    later();
    await back("focus");
    expect(calls[0]?.asks).toEqual([{ value: VALUE, origin: SITE }, { value: OTHER, origin: SITE }]);
    act(() => document.querySelector<HTMLButtonElement>("button.stain-forget")?.click());
    await flush();
    expect(words()).toEqual(["Open note “Ops”"]);
    await act(async () => calls[0]?.answer(both([NOTE, FILE], [NOTE2, FILE2])));
    await flush();
    expect(words()).toEqual(["Open note “Ops”", "Open ops.md"]);
    later();
    await back("focus");
    expect(calls[1]?.asks).toEqual([{ value: OTHER, origin: SITE }]);
  });

  it("a value read again by an Undo since the ask began keeps what the Undo's read gave", async () => {
    vi.spyOn(api, "invoke").mockImplementation(async (r) => (r.action === STAIN_FORGET_ACTION
      ? { status: "ok", output: { forgot: 1, undo: "stu_0123456789abcdef0123" }, invocation: "f" }
      : r.action === STAIN_RESTORE_ACTION ? { status: "ok", output: { restored: 1 }, invocation: "r" } : { status: "ok", output: {}, invocation: "x" }) as never);
    const { calls, placesAgain } = deferred();
    const places = vi.fn(async () => new Map<string, StainPlace[]>([[placesKey(VALUE, SITE), [NOTE]]]));
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: VALUE, origin: SITE }, places, placesAgain }), root));
    await flush();
    expect(words()).toEqual(["Open note “Ferry refund”"]);
    later();
    await back("focus");
    expect(calls).toHaveLength(1);
    act(() => document.querySelector<HTMLButtonElement>("button.stain-forget-mark")?.click());
    await flush();
    expect(words()).toEqual([]);
    places.mockResolvedValueOnce(new Map([[placesKey(VALUE, SITE), [FILE2]]]));
    act(() => document.querySelector<HTMLButtonElement>("button.stain-undo-mark")?.click());
    await flush();
    expect(words()).toEqual(["Open ops.md"]);
    await act(async () => calls[0]?.answer(new Map([[placesKey(VALUE, SITE), [NOTE, FILE]]])));
    await flush();
    expect(words()).toEqual(["Open ops.md"]);
  });

  it("an answer older than the latest ask is dropped", async () => {
    const { calls, placesAgain } = deferred();
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, places: async () => both([NOTE], [NOTE2]), placesAgain }), root));
    await flush();
    later();
    await back("focus");
    later();
    await back("visibilitychange");
    expect(calls).toHaveLength(2);
    await act(async () => calls[1]?.answer(both([NOTE, FILE], [NOTE2])));
    await flush();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Ops”"]);
    await act(async () => calls[0]?.answer(both([NOTE, FILE2], [NOTE2, FILE2])));
    await flush();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Ops”"]);
  });

  it("the first read's answer, come after an answer of the ask again, is dropped", async () => {
    let first: ((m: Map<string, StainPlace[]>) => void) | undefined;
    const places = () => new Promise<Map<string, StainPlace[]>>((answer) => { first = answer; });
    const placesAgain = vi.fn(async () => both([NOTE, FILE], [NOTE2]));
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, places, placesAgain }), root));
    await flush();
    later();
    await back("focus");
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Ops”"]);
    await act(async () => first?.(both([FILE2], [FILE2])));
    await flush();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Ops”"]);
  });

  it("nothing is asked again while the sheet lists no value", async () => {
    const { calls, placesAgain } = deferred();
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [], more: 0 });
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, places: async () => new Map(), placesAgain }), root));
    await flush();
    later();
    await back("focus");
    expect(calls).toHaveLength(0);
  });
});

// Round one hundred and sixty-four (rounds one hundred and forty-nine's and fifty-two's gap, "a place forgotten elsewhere taking
// a value's last places away while the sheet stays open"): an answer asked again that is current and went through, saying a
// value that showed places now has none, takes its Opens away as a fresh open with none would show it; a place gone from a
// value's list goes while the others keep their order. A refusal, a failure, an odd answer or an older answer leaves them.
describe("a place forgotten elsewhere leaves What Mini kept from web pages while it stays open (Labs Stain)", () => {
  it("an answer with no places takes a value's last places away, as a fresh open with none shows it, and nothing is said", async () => {
    await openFromLabs();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    spots = {};
    later();
    await back("focus");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(2);
    expect(words()).toEqual([]);
    expect(document.querySelector("[data-stain-places]")).toBeNull();
    // The rows themselves stay, each with its Forget, and the status line is untouched.
    expect(document.querySelectorAll("button.stain-forget")).toHaveLength(3);
    expect(said()).toBe("");
    // A later answer with places shows them again.
    spots = { [VALUE]: [FILE] };
    later();
    await back("focus");
    expect(words()).toEqual(["Open refund.md"]);
  });

  it("a refusal, a failure or an odd answer leaves the places as they are", async () => {
    await openFromLabs();
    const rows = ["Open note “Ferry refund”", "Open refund.md"];
    spots = {};
    invoke.mockImplementationOnce(async () => ({ status: "denied", error: { message: "No" }, invocation: "d" }) as never);
    later();
    await back("focus");
    expect(words()).toEqual(rows);
    invoke.mockImplementationOnce(async () => { throw new Error("The Agent is away"); });
    later();
    await back("focus");
    expect(words()).toEqual(rows);
    invoke.mockImplementationOnce(async () => ({ status: "ok", output: { places: "none" }, invocation: "o" }) as never);
    later();
    await back("focus");
    expect(words()).toEqual(rows);
    invoke.mockImplementationOnce(async () => ({ status: "ok", output: {}, invocation: "o" }) as never);
    later();
    await back("focus");
    expect(words()).toEqual(rows);
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(5);
  });

  it("one of two places goes and the other keeps its place; the other value's places stay", async () => {
    spots = { [VALUE]: [NOTE, FILE, FILE2], [OTHER]: [NOTE2] };
    await openFromLabs();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open ops.md", "Open note “Ops”"]);
    spots = { [VALUE]: [FILE2, NOTE], [OTHER]: [NOTE2] };
    later();
    await back("focus");
    expect(words()).toEqual(["Open note “Ferry refund”", "Open ops.md", "Open note “Ops”"]);
    // The other value's last place goes; this value's stay.
    spots = { [VALUE]: [FILE2, NOTE] };
    later();
    await back("focus");
    expect(words()).toEqual(["Open note “Ferry refund”", "Open ops.md"]);
  });

  it("where the Open the keyboard was on goes, it goes to the next Open in its line, else to the list", async () => {
    await openFromLabs();
    opens()[0]?.focus();
    spots = { [VALUE]: [FILE] };
    later();
    await back("focus");
    expect(words()).toEqual(["Open refund.md"]);
    expect(document.activeElement).toBe(opens()[0]);
    spots = {};
    later();
    await back("focus");
    expect(words()).toEqual([]);
    expect(document.activeElement).toBe(document.querySelector("[data-stain-kept]"));
  });

  it("the pressed value's places under the status line go too", async () => {
    act(() => askStainKept("gone@harbourferries.example", SITE));
    spots = { "gone@harbourferries.example": [FILE2] };
    act(() => render(h(StainKeptAskSheet, {}), root));
    await flush();
    expect(words()).toEqual(["Open ops.md"]);
    spots = {};
    later();
    await back("focus");
    expect(words()).toEqual([]);
    expect(document.querySelector("[data-stain-places]")).toBeNull();
  });

  it("an older empty answer, come after a newer one, takes nothing away", async () => {
    const calls: ((m: Map<string, StainPlace[]> | undefined) => void)[] = [];
    const placesAgain = vi.fn(() => new Promise<Map<string, StainPlace[]> | undefined>((answer) => { calls.push(answer); }));
    const both = (a: StainPlace[], b: StainPlace[]) => new Map([[placesKey(VALUE, SITE), a], [placesKey(OTHER, SITE), b]]);
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, places: async () => both([NOTE], [NOTE2]), placesAgain }), root));
    await flush();
    later();
    await back("focus");
    later();
    await back("visibilitychange");
    expect(calls).toHaveLength(2);
    await act(async () => calls[1]?.(both([NOTE], [NOTE2])));
    await flush();
    await act(async () => calls[0]?.(new Map()));
    await flush();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open note “Ops”"]);
    // undefined (could not be told) leaves them too.
    later();
    await back("focus");
    await act(async () => calls[2]?.(undefined));
    await flush();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open note “Ops”"]);
  });
});
