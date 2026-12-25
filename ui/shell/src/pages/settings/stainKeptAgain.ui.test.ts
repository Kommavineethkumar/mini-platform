// @vitest-environment happy-dom
// What Stain kept, round one hundred and forty (round one hundred and thirty-seven's gap, "the What Stain kept sheet in
// Settings"): when the view comes back while the sheet stays open (shown again after hidden, or the window focused again),
// Notes' Trash is asked again for the notes shown, one call for them all, at most once every 5 seconds (the sheet's own read
// counts), after reading the Stain switch again, and the marks follow. The Agent is not asked again, the keyboard stays where
// it was, and nothing opens. A hidden view, the lab off or a failed answer leaves the rows as they are; a value forgotten
// since the ask began stays forgotten, and an answer older than the latest ask is dropped. A stained card's sheet asks nothing.
// Round one hundred and forty-nine: the Agent's places are asked again too, before Notes' Trash (stainKeptPlacesAgain.ui.test.ts),
// so these now count the Agent's asks, and a failed ask of the Agent asks Notes nothing.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { AGENT_APP } from "../../state/labs";
import { askStainKept, closeStainKept } from "../../state/stainKeptAsk";
import { NOTES_TRASH_ACTION, PLACES_AGAIN_MS, STAIN_PLACES_ACTION, placesKey, type PlacesAsk, type StainPlace } from "../../state/stainPlaces";
import { StainKeptAskSheet, StainKeptCardOpener, StainKeptOpener, StainKeptSheet } from "./StainKept";

const SITE = "harbourferries.example";
const VALUE = "Pay@HarbourFerries.example";
const OTHER = "ops@harbourferries.example";
const NOW = Date.now();
const NOTE: StainPlace = { app: "notes", note: "n_ferry1", title: "Ferry refund" };
const NOTE2: StainPlace = { app: "notes", note: "n_ops1", title: "Ops" };
const FILE: StainPlace = { app: "editor", path: "docs/refund.md" };
const ENTRIES: StainKept[] = [
  { id: "b2", kind: "address", display: VALUE, site: SITE, seenAt: NOW - 60_000, overflowed: false },
  { id: "c1", kind: "address", display: OTHER, site: SITE, seenAt: NOW - 60_000, overflowed: false },
];

let root: HTMLElement;
let seen: DocumentVisibilityState = "visible";
let shift = 0;
let trash: string[] = [];
const lab = { on: true };
let invoke: MockInstance<typeof api.invoke>;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  seen = "visible";
  shift = 0;
  trash = [];
  lab.on = true;
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { labsStain: lab.on } : {}) as never);
  invoke = vi.spyOn(api, "invoke").mockImplementation(async (r) => (r.action === NOTES_TRASH_ACTION
    ? { status: "ok", output: { notes: trash.map((id) => ({ id })) }, invocation: "t" }
    : r.action === STAIN_PLACES_ACTION
      ? { status: "ok", output: { places: [{ value: VALUE, origin: SITE, spots: [NOTE, FILE] }] }, invocation: "p" }
      : { status: "ok", output: {}, invocation: "x" }) as never);
});
afterEach(() => {
  act(() => { closeStainKept(); render(null, root); });
  root.remove();
  Reflect.deleteProperty(document, "visibilityState");
  vi.restoreAllMocks();
});
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const opens = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-open-place")];
const words = () => opens().map((b) => b.textContent);
const said = () => document.querySelector("[data-stain-kept-said]")?.textContent;
const asked = (action: string) => invoke.mock.calls.filter(([r]) => r.action === action).map(([r]) => r.input);
const back = async (ev: "visibilitychange" | "focus") => {
  act(() => { (ev === "focus" ? window : document).dispatchEvent(new Event(ev)); });
  await flush();
};
const openFromLabs = async () => {
  act(() => render(h(StainKeptOpener, {}), root));
  act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "See what Mini kept from web pages")?.click());
  await flush();
};

describe("What Mini kept from web pages from Settings › Advanced › Labs, as the view comes back (Labs Stain)", () => {
  it("shown again, it marks a note moved to Trash and then restored, keeping the keyboard and opening nothing", async () => {
    await openFromLabs();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    const file = opens()[1];
    file?.focus();
    trash = ["n_ferry1"];
    seen = "hidden";
    await back("visibilitychange");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    shift = PLACES_AGAIN_MS + 1_000;
    seen = "visible";
    await back("visibilitychange");
    expect(asked(NOTES_TRASH_ACTION)).toEqual([{ limit: 500 }, { limit: 500 }]);
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(2);
    expect(words()).toEqual(["Note “Ferry refund” is in Trash", "Open refund.md"]);
    expect(document.activeElement).toBe(file);
    expect(said()).toBe("");
    // Within 5 seconds of the last ask, nothing more is asked.
    trash = [];
    shift += 3_000;
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
    shift += 3_000;
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(3);
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    expect(document.activeElement).toBe(file);
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(3);
    expect(document.querySelector("[data-stain-kept]")).not.toBeNull();
  });

  it("the sheet's own first read counts: coming back within 5 seconds asks nothing", async () => {
    await openFromLabs();
    shift = PLACES_AGAIN_MS - 1_000;
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
  });

  it("a hidden view, the lab off or a failed answer leaves the marks as they are", async () => {
    trash = ["n_ferry1"];
    await openFromLabs();
    expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
    trash = [];
    shift = 6_000;
    seen = "hidden";
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    seen = "visible";
    invoke.mockImplementationOnce(async () => { throw new Error("The Agent is away"); });
    await back("focus");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(2);
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
    lab.on = false;
    shift = 12_000;
    await back("visibilitychange");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(2);
  });

  it("the sheet a press on a mark opened asks again too", async () => {
    act(() => askStainKept(VALUE, SITE));
    act(() => render(h(StainKeptAskSheet, {}), root));
    await flush();
    expect(words()[0]).toBe("Open note “Ferry refund”");
    trash = ["n_ferry1"];
    shift = 6_000;
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
  });

  it("a stained card's sheet shows no places and asks nothing as the view comes back", async () => {
    act(() => render(h(StainKeptCardOpener, { onClose: () => {} }), root));
    act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "See what Mini kept from web pages")?.click());
    await flush();
    shift = 6_000;
    await back("focus");
    await back("visibilitychange");
    expect(invoke).not.toHaveBeenCalled();
    expect(opens()).toEqual([]);
  });
});

describe("an ask again that answers late", () => {
  const deferred = () => {
    const calls: { asks: readonly PlacesAsk[]; answer: (m: Map<string, StainPlace[]> | undefined) => void }[] = [];
    const placesAgain = vi.fn((asks: readonly PlacesAsk[]) =>
      new Promise<Map<string, StainPlace[]> | undefined>((answer) => { calls.push({ asks, answer }); }));
    return { calls, placesAgain };
  };
  const mount = (placesAgain: ReturnType<typeof deferred>["placesAgain"]) => {
    vi.spyOn(api, "forgetStainKept").mockResolvedValue(undefined as never);
    const places = async () => new Map([[placesKey(VALUE, SITE), [NOTE]], [placesKey(OTHER, SITE), [NOTE2]]]);
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, places, placesAgain }), root));
  };
  const trashed = (p: StainPlace): StainPlace => ({ ...p, trashed: true }) as StainPlace;

  it("a value forgotten while the ask was out stays forgotten; the other's marks follow", async () => {
    const { calls, placesAgain } = deferred();
    mount(placesAgain);
    await flush();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open note “Ops”"]);
    shift = 6_000;
    await back("focus");
    expect(calls).toHaveLength(1);
    act(() => document.querySelector<HTMLButtonElement>("button.stain-forget")?.click());
    await flush();
    expect(words()).toEqual(["Open note “Ops”"]);
    await act(async () => calls[0]?.answer(new Map([[placesKey(VALUE, SITE), [trashed(NOTE)]], [placesKey(OTHER, SITE), [trashed(NOTE2)]]])));
    await flush();
    expect(words()).toEqual(["Note “Ops” is in Trash"]);
  });

  it("an answer older than the latest ask is dropped", async () => {
    const { calls, placesAgain } = deferred();
    mount(placesAgain);
    await flush();
    shift = 6_000;
    await back("focus");
    shift = 12_000;
    await back("visibilitychange");
    expect(calls).toHaveLength(2);
    await act(async () => calls[1]?.answer(new Map([[placesKey(VALUE, SITE), [NOTE]], [placesKey(OTHER, SITE), [trashed(NOTE2)]]])));
    await flush();
    expect(words()).toEqual(["Open note “Ferry refund”", "Note “Ops” is in Trash"]);
    await act(async () => calls[0]?.answer(new Map([[placesKey(VALUE, SITE), [trashed(NOTE)]], [placesKey(OTHER, SITE), [NOTE2]]])));
    await flush();
    expect(words()).toEqual(["Open note “Ferry refund”", "Note “Ops” is in Trash"]);
  });

  it("nothing is asked again while no places show", async () => {
    const { calls, placesAgain } = deferred();
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [], more: 0 });
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, places: async () => new Map(), placesAgain }), root));
    await flush();
    shift = 6_000;
    await back("focus");
    expect(calls).toHaveLength(0);
  });
});
