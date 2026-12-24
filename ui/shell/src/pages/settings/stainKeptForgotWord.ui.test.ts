// @vitest-environment happy-dom
// What Stain kept, round one hundred and eighty-two (round one hundred and seventy-nine's gap, "the same on the What Stain kept
// sheet when the Agent's memory sheet forgets"): a Forget that went through elsewhere (the Agent's memory sheet's
// `stain.forgot`, heard by Mini's window) asks the Agent's places again at once while the sheet stays open, with no focus and
// within the 5 seconds, with the same read-only `agent.stain.places.v1` ask and the same values (never a card number); a burst
// asks once, a hidden view asks once it comes back (even within the 5 seconds), the lab off asks nothing, and a refusal, a
// failure or an odd answer leaves the places. The keyboard stays in its line (else the list), the status line and rows stay,
// and a stained card's sheet or a closed sheet asks nothing.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { AGENT_APP } from "../../state/labs";
import { closeStainKept, stainForgot } from "../../state/stainKeptAsk";
import { NOTES_TRASH_ACTION, STAIN_PLACES_ACTION, type PlacesAsk, type StainPlace } from "../../state/stainPlaces";
import { FORGOT_HEARD_MS, createStainForgotHeard } from "../../frame/stainNotes";
import { PLACES_FORGOT_MS } from "../../frame/useStainPlaces";
import { StainKeptCardOpener, StainKeptOpener } from "./StainKept";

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
  { id: "d3", kind: "card", display: "•••• 4242", site: SITE, seenAt: NOW - 60_000, overflowed: false },
];

let root: HTMLElement;
let seen: DocumentVisibilityState = "visible";
let spots: Record<string, StainPlace[]> = {};
const lab = { on: true };
let invoke: MockInstance<typeof api.invoke>;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  seen = "visible";
  spots = { [VALUE]: [NOTE, FILE], [OTHER]: [NOTE2] };
  lab.on = true;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { labsStain: lab.on } : {}) as never);
  invoke = vi.spyOn(api, "invoke").mockImplementation(async (r) => (r.action === NOTES_TRASH_ACTION
    ? { status: "ok", output: { notes: [] }, invocation: "t" }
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
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await flush(); };
const word = async () => { act(() => { stainForgot(); }); await wait(PLACES_FORGOT_MS + 20); };
const opens = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-open-place")];
const words = () => opens().map((b) => b.textContent);
const said = () => document.querySelector("[data-stain-kept-said]")?.textContent;
const asked = (action: string) => invoke.mock.calls.filter(([r]) => r.action === action).map(([r]) => r.input);
const openFromLabs = async () => {
  act(() => render(h(StainKeptOpener, {}), root));
  act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "See what Mini kept from web pages")?.click());
  await flush();
};

describe("What Mini kept from web pages hears a Forget at once while it stays open (Labs Stain)", () => {
  it("the Agent's word through Mini's window asks again at once, with no focus and within the 5 seconds; places go in order", async () => {
    await openFromLabs();
    expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Ops”"]);
    const first = asked(STAIN_PLACES_ACTION);
    expect(first).toEqual([{ values: [{ value: VALUE, origin: SITE }, { value: OTHER, origin: SITE }] }]);
    opens()[1]?.focus();
    const heard = createStainForgotHeard({ tell: stainForgot });
    spots = { [VALUE]: [FILE], [OTHER]: [NOTE2] };
    expect(heard.heard({ appId: AGENT_APP })).toBe(true);
    await wait(FORGOT_HEARD_MS + PLACES_FORGOT_MS + 30);
    expect(asked(STAIN_PLACES_ACTION)).toEqual([first[0], first[0]]);
    expect(words()).toEqual(["Open refund.md", "Open note “Ops”"]);
    // The Open the keyboard was on stays, and so do the status line and every row with its Forget.
    expect(document.activeElement).toBe(opens()[0]);
    expect(said()).toBe("");
    expect(document.querySelectorAll("button.stain-forget")).toHaveLength(3);
    // The last places of a value go; its line goes and the keyboard moves to the list, not out of the sheet.
    spots = { [OTHER]: [NOTE2] };
    expect(heard.heard({ appId: AGENT_APP })).toBe(true);
    await wait(FORGOT_HEARD_MS + PLACES_FORGOT_MS + 30);
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(3);
    expect(words()).toEqual(["Open note “Ops”"]);
    expect(document.activeElement).toBe(document.querySelector("[data-stain-kept]"));
    expect(said()).toBe("");
    expect(document.querySelector("[data-stain-kept]")).not.toBeNull();
    // Never a card number, and never one call per value.
    expect(JSON.stringify(asked(STAIN_PLACES_ACTION))).not.toContain("4242");
    heard.stop();
  });

  it("a word from another app's frame asks nothing", async () => {
    await openFromLabs();
    const heard = createStainForgotHeard({ tell: stainForgot });
    spots = {};
    expect(heard.heard({ appId: "dev.mini.notes" })).toBe(false);
    expect(heard.heard({ appId: "dev.mini.editor" })).toBe(false);
    await wait(FORGOT_HEARD_MS + PLACES_FORGOT_MS + 30);
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(1);
    expect(opens()).toHaveLength(3);
    heard.stop();
  });

  it("a burst of words asks once, and an Undo's word brings the places back", async () => {
    await openFromLabs();
    spots = {};
    act(() => { stainForgot(); stainForgot(); stainForgot(); });
    await wait(PLACES_FORGOT_MS + 20);
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(2);
    expect(opens()).toHaveLength(0);
    expect(document.querySelector("[data-stain-places]")).toBeNull();
    spots = { [VALUE]: [NOTE] };
    await word();
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(3);
    expect(words()).toEqual(["Open note “Ferry refund”"]);
  });

  it("a word while hidden asks nothing; shown again it asks once, even within the 5 seconds", async () => {
    await openFromLabs();
    spots = {};
    seen = "hidden";
    await word();
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(1);
    expect(opens()).toHaveLength(3);
    seen = "visible";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await flush();
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(2);
    expect(opens()).toHaveLength(0);
    // Owed only once: a focus right after asks nothing more within the 5 seconds.
    act(() => { window.dispatchEvent(new Event("focus")); });
    await flush();
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(2);
  });

  it("with the lab off the switch is read again and nothing is asked; a refusal, a failure or an odd answer leaves the places", async () => {
    await openFromLabs();
    const rows = words();
    lab.on = false;
    spots = {};
    const reads = vi.mocked(api.settings).mock.calls.length;
    await word();
    // The switch was read again for the word, and with it off the Agent was not asked.
    expect(vi.mocked(api.settings).mock.calls.length).toBeGreaterThan(reads);
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(1);
    expect(words()).toEqual(rows);
    lab.on = true;
    for (const answer of [
      async () => ({ status: "denied", error: { message: "No" }, invocation: "d" }),
      async () => { throw new Error("The Agent is away"); },
      async () => ({ status: "ok", output: { places: "none" }, invocation: "o" }),
    ]) {
      invoke.mockImplementationOnce(answer as never);
      await word();
      expect(words()).toEqual(rows);
    }
    expect(said()).toBe("");
  });

  it("a Forget in the sheet asks again only for the values it still lists, never the forgotten one", async () => {
    vi.spyOn(api, "forgetStainKept").mockResolvedValue(undefined as never);
    await openFromLabs();
    act(() => document.querySelector<HTMLButtonElement>("button.stain-forget")?.click());
    await wait(PLACES_FORGOT_MS + 20);
    const again = asked(STAIN_PLACES_ACTION);
    expect(again).toHaveLength(2);
    expect(again[1]).toEqual({ values: [{ value: OTHER, origin: SITE }] });
    expect(words()).toEqual(["Open note “Ops”"]);
  });

  it("a stained card's sheet asks nothing on a word, and a closed sheet asks nothing", async () => {
    act(() => render(h(StainKeptCardOpener, { onClose: () => {} }), root));
    act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "See what Mini kept from web pages")?.click());
    await flush();
    await word();
    expect(invoke).not.toHaveBeenCalled();
    expect(opens()).toEqual([]);
    act(() => render(null, root));
    await openFromLabs();
    act(() => document.querySelector<HTMLButtonElement>("button.stain-kept-close")?.click());
    await flush();
    expect(document.querySelector("[data-stain-kept]")).toBeNull();
    const n = asked(STAIN_PLACES_ACTION).length;
    await word();
    expect(asked(STAIN_PLACES_ACTION)).toHaveLength(n);
  });
});
