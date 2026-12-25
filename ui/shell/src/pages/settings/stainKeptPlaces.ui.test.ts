// @vitest-environment happy-dom
// What Stain kept, round one hundred and seven: the notes and files the Agent put a value into. The sheet asks the Agent, as
// the person and with the lab on, once the list is here, and shows quiet Opens under a value's row (or, for a pressed value
// the list lacks, under the status line). A press opens the note or file with the routes Notes, the Editor and Files already
// take, and closes the sheet; where it could not open, the status line says so and the keyboard stays. A Forget takes a
// value's Opens away, an Undo that brought it back asks again, and a stained card's sheet asks nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { AGENT_APP } from "../../state/labs";
import { closeStainKept } from "../../state/stainKeptAsk";
import {
  STAIN_PLACES_ACTION, cleanPlaces, openStainPlace, placeButton, placeFailedSaid, placeLabel, placeView, placesAsks, readStainPlaces, type StainPlace,
} from "../../state/stainPlaces";
import { PLACES_LEAD, StainKeptCardOpener, StainKeptOpener, StainKeptSheet } from "./StainKept";

const SITE = "harbourferries.example";
const now = Date.now();
const entry = (over: Partial<StainKept>): StainKept => ({ id: "id", kind: "address", display: "tips@news.example", site: SITE, seenAt: now - 60_000, overflowed: false, ...over });
const ENTRIES: StainKept[] = [
  entry({ id: "a1", kind: "card", display: "••••" }),
  entry({ id: "b1", kind: "amount", display: "EUR 22.00" }),
  entry({ id: "b2", kind: "address", display: "Pay@HarbourFerries.example" }),
  entry({ id: "b3", kind: "address", display: null, overflowed: true }),
  entry({ id: "c1", kind: "address", display: "ops@harbourferries.example" }),
];
const NOTE: StainPlace = { app: "notes", note: "n_ferry1", title: "Ferry refund" };
const FILE: StainPlace = { app: "editor", path: "docs/refund.md" };
const FILES_FILE: StainPlace = { app: "files", path: "refund.txt" };

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { closeStainKept(); render(null, root); }); root.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const said = () => document.querySelector("[data-stain-kept-said]")?.textContent;
const opens = (scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button.stain-open-place")];

describe("the places' words and checks", () => {
  it("keeps only well-formed places of asked values, once each, at most three", () => {
    const asked = [{ value: "pay@harbourferries.example", origin: SITE }, { value: "€22", origin: SITE }];
    const out = cleanPlaces({ places: [
      { value: "pay@harbourferries.example", origin: SITE, spots: [NOTE, NOTE, { app: "notes", note: "../x" }, { app: "editor", path: "/etc/passwd" }, { app: "files", path: "a/../b" }, { app: "files", path: "C:/x" }, { app: "terminal", path: "x" }, FILE, FILES_FILE, { app: "notes", note: "n_more" }] },
      { value: "made-up@else.example", origin: SITE, spots: [NOTE] },
      { value: "€22", origin: "Not A Site", spots: [NOTE] },
      { value: "€22", origin: SITE, spots: [{ app: "notes", note: "n_x", title: "bad\u0007title" }] },
    ] }, asked);
    expect([...out]).toEqual([
      ["pay@harbourferries.example\nharbourferries.example", [NOTE, FILE, FILES_FILE]],
      ["€22\nharbourferries.example", [{ app: "notes", note: "n_x" }]],
    ]);
    expect(cleanPlaces(null, asked).size).toBe(0);
    expect(cleanPlaces({ places: "x" }, asked).size).toBe(0);
  });

  it("asks each value once, well-formed, at most fifty", () => {
    expect(placesAsks([undefined, { value: "a@b.example", origin: SITE }, { value: "a@b.example", origin: SITE }, { value: " ", origin: SITE }, { value: "x", origin: "BAD" }]))
      .toEqual([{ value: "a@b.example", origin: SITE }]);
    expect(placesAsks(Array.from({ length: 60 }, (_, i) => ({ value: `v${i}`, origin: SITE })))).toHaveLength(50);
  });

  it("names each Open by what it opens and where, and opens the app's main view beside with the params it takes", () => {
    expect([placeButton(NOTE), placeLabel(NOTE)]).toEqual(["Open note “Ferry refund”", "Open note “Ferry refund” in Notes"]);
    expect([placeButton({ app: "notes", note: "n_x" }), placeLabel({ app: "notes", note: "n_x" })]).toEqual(["Open note", "Open note in Notes"]);
    expect([placeButton(FILE), placeLabel(FILE)]).toEqual(["Open refund.md", "Open refund.md in Editor, at docs/refund.md"]);
    expect(placeLabel(FILES_FILE)).toBe("Open refund.txt in Files");
    expect(placeFailedSaid(FILE)).toBe("Editor could not be opened here.");
    expect(placeView(NOTE)).toEqual({ appId: "dev.mini.notes", viewId: "main", slot: "pane", placement: "beside", params: { noteId: "n_ferry1" } });
    expect(placeView(FILE)).toEqual({ appId: "dev.mini.editor", viewId: "main", slot: "pane", placement: "beside", params: { path: "docs/refund.md" } });
    expect(placeView(FILES_FILE)).toMatchObject({ appId: "dev.mini.files", params: { path: "refund.txt" } });
    const open = vi.fn().mockReturnValueOnce("item_1").mockReturnValueOnce(null).mockImplementationOnce(() => { throw new Error("x"); });
    expect([openStainPlace(NOTE, open), openStainPlace(NOTE, open), openStainPlace(NOTE, open)]).toEqual([true, false, false]);
  });
});

describe("readStainPlaces", () => {
  it("asks the Agent once with the values, only with the lab on, and says nothing on a refusal or failure", async () => {
    const asked = [{ value: "pay@harbourferries.example", origin: SITE }];
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { places: [{ ...asked[0], spots: [NOTE] }] }, invocation: "i1" });
    expect([...(await readStainPlaces(asked, async () => true))]).toEqual([["pay@harbourferries.example\nharbourferries.example", [NOTE]]]);
    expect(invoke).toHaveBeenCalledWith({ action: STAIN_PLACES_ACTION, input: { values: asked } });
    invoke.mockClear();
    expect((await readStainPlaces(asked, async () => false)).size).toBe(0);
    expect((await readStainPlaces([], async () => true)).size).toBe(0);
    expect((await readStainPlaces(asked, async () => { throw new Error("away"); })).size).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce({ status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i2" } as never).mockRejectedValueOnce(new Error("down"));
    expect((await readStainPlaces(asked, async () => true)).size).toBe(0);
    expect((await readStainPlaces(asked, async () => true)).size).toBe(0);
  });
});

describe("the sheet", () => {
  const PLACES = new Map<string, StainPlace[]>([
    ["pay@harbourferries.example\nharbourferries.example", [NOTE, FILE]],
    // The row's own words, asked when no mark was pressed for it.
    ["Pay@HarbourFerries.example\nharbourferries.example", [NOTE, FILE]],
    ["EUR 22.00\nharbourferries.example", [FILES_FILE]],
    ["gone@harbourferries.example\nharbourferries.example", [NOTE]],
  ]);
  const setup = (focus?: { value: string; origin: string }, open: (p: StainPlace) => boolean = () => true) => {
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
    const places = vi.fn(async (asks: readonly { value: string; origin: string }[]) => new Map([...PLACES].filter(([k]) => asks.some((a) => `${a.value}\n${a.origin}` === k))));
    const openPlace = vi.fn(open);
    const onClose = vi.fn();
    act(() => render(h(StainKeptSheet, { onClose, labOn: async () => true, focus, places, openPlace }), root));
    return { places, openPlace, onClose };
  };

  it("asks once for each shown value (the pressed one as pressed), never a masked card or an overflow, and shows Opens under the rows", async () => {
    const { places } = setup({ value: "pay@harbourferries.example", origin: SITE });
    await flush();
    expect(places).toHaveBeenCalledTimes(1);
    expect(places.mock.calls[0]?.[0]).toEqual([
      { value: "pay@harbourferries.example", origin: SITE },
      { value: "EUR 22.00", origin: SITE },
      { value: "ops@harbourferries.example", origin: SITE },
    ]);
    const row = document.querySelector<HTMLElement>('[data-stain-row="b2"]');
    expect(row?.textContent).toContain(PLACES_LEAD);
    expect(opens(row ?? document).map((b) => [b.textContent, b.getAttribute("aria-label")])).toEqual([
      ["Open note “Ferry refund”", "Open note “Ferry refund” in Notes"],
      ["Open refund.md", "Open refund.md in Editor, at docs/refund.md"],
    ]);
    expect(opens(row ?? document)[1]?.title).toBe("docs/refund.md");
    expect(opens().map((b) => b.textContent)).toEqual(["Open refund.txt", "Open note “Ferry refund”", "Open refund.md"]);
    // Quiet link-style buttons, and the keyboard stays on the pressed row, not an Open.
    expect(opens().every((b) => b.classList.contains("mini-linkbtn"))).toBe(true);
    expect(document.activeElement).toBe(row);
    // Only one set of Opens for the pressed value: on its row, not again under the status line.
    expect(document.querySelectorAll("[data-stain-places]")).toHaveLength(2);
  });

  it("an Open opens that note or file and closes the sheet; one that could not open says so and keeps the keyboard", async () => {
    const forgetKept = vi.spyOn(api, "forgetStainKept");
    const invoke = vi.spyOn(api, "invoke");
    let ok = false;
    const { openPlace, onClose } = setup(undefined, () => ok);
    await flush();
    const file = opens().find((b) => b.textContent === "Open refund.md");
    file?.focus();
    act(() => file?.click());
    expect(openPlace).toHaveBeenLastCalledWith(FILE);
    expect(onClose).not.toHaveBeenCalled();
    expect(said()).toBe("Editor could not be opened here.");
    expect(document.activeElement).toBe(file);
    ok = true;
    act(() => opens().find((b) => b.textContent === "Open note “Ferry refund”")?.click());
    expect(openPlace).toHaveBeenLastCalledWith(NOTE);
    expect(onClose).toHaveBeenCalledTimes(1);
    // Opening forgets, asks and writes nothing.
    expect(forgetKept).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("shows a pressed value the list lacks under the status line", async () => {
    const { openPlace } = setup({ value: "gone@harbourferries.example", origin: SITE });
    await flush();
    const line = document.querySelector("[data-stain-kept-said] + [data-stain-places]");
    expect(line?.textContent).toContain(PLACES_LEAD);
    expect(opens(line ?? document).map((b) => b.textContent)).toEqual(["Open note “Ferry refund”"]);
    act(() => opens(line ?? document)[0]?.click());
    expect(openPlace).toHaveBeenCalledWith(NOTE);
  });

  it("a row's Forget takes its Opens with it; Forget all takes every one", async () => {
    vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
    vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { forgot: 1 }, invocation: "i1" });
    setup({ value: "gone@harbourferries.example", origin: SITE });
    await flush();
    expect(opens()).toHaveLength(4);
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Forget EUR 22.00 from harbourferries.example"]')?.click());
    await flush();
    expect(opens().map((b) => b.textContent)).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Ferry refund”"]);
    act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Forget all")?.click());
    await flush();
    act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "Forget all").pop()?.click());
    await flush();
    expect(opens()).toEqual([]);
  });

  it("Forget this value takes the pressed value's Opens away, and an Undo that brought it back asks again", async () => {
    const invoke = vi.spyOn(api, "invoke")
      .mockResolvedValueOnce({ status: "ok", output: { forgot: 1, undo: "stu_0123456789abcdef0123" }, invocation: "i1" })
      .mockResolvedValueOnce({ status: "ok", output: { restored: 1 }, invocation: "i2" });
    const { places } = setup({ value: "gone@harbourferries.example", origin: SITE });
    await flush();
    expect(opens(document.querySelector("[data-stain-kept-said] + [data-stain-places]") ?? document)).toHaveLength(1);
    act(() => document.querySelector<HTMLButtonElement>("button.stain-forget-mark")?.click());
    await flush();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-stain-kept-said] + [data-stain-places]")).toBeNull();
    act(() => document.querySelector<HTMLButtonElement>("button.stain-undo-mark")?.click());
    await flush();
    expect(places).toHaveBeenCalledTimes(2);
    expect(places.mock.calls[1]?.[0]).toEqual([{ value: "gone@harbourferries.example", origin: SITE }]);
    expect(opens(document.querySelector("[data-stain-kept-said] + [data-stain-places]") ?? document).map((b) => b.textContent)).toEqual(["Open note “Ferry refund”"]);
  });

  it("shows none when the Agent answers none, and none without a reader", async () => {
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, places: async () => new Map() }), root));
    await flush();
    expect(document.querySelector("[data-stain-places]")).toBeNull();
    act(() => render(null, root));
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true }), root));
    await flush();
    expect(document.querySelector("[data-stain-places]")).toBeNull();
  });
});

describe("where the sheet opens", () => {
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
  const agentOn = (on: boolean) => vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { labsStain: on } : {}) as never);

  it("from Settings › Advanced › Labs asks the Agent with the lab on, and a press goes through the shell's own open", async () => {
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
    agentOn(true);
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { places: [{ value: "Pay@HarbourFerries.example", origin: SITE, spots: [NOTE] }] }, invocation: "i1" });
    act(() => render(h(StainKeptOpener, {}), root));
    act(() => button("See what Mini kept from web pages")?.click());
    await flush();
    // Round one hundred and ten: a note place also asks Notes' own Trash list once (its answer here has no notes).
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenCalledWith({ action: STAIN_PLACES_ACTION, input: { values: [
      { value: "EUR 22.00", origin: SITE }, { value: "Pay@HarbourFerries.example", origin: SITE }, { value: "ops@harbourferries.example", origin: SITE },
    ] } });
    expect(opens().map((b) => b.textContent)).toEqual(["Open note “Ferry refund”"]);
    // Notes is not installed in this test's shell, so the shell's own open refuses and the sheet says so.
    act(() => opens()[0]?.click());
    expect(said()).toBe("Notes could not be opened here.");
    expect(document.querySelector('[aria-label="What Mini kept from web pages"]')).not.toBeNull();
  });

  it("from Settings › Advanced › Labs with the lab off asks nothing", async () => {
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
    agentOn(false);
    const invoke = vi.spyOn(api, "invoke");
    act(() => render(h(StainKeptOpener, {}), root));
    act(() => button("See what Mini kept from web pages")?.click());
    await flush();
    expect(invoke).not.toHaveBeenCalled();
    expect(opens()).toEqual([]);
  });

  it("from a stained card asks nothing: the card stays a decision", async () => {
    vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
    agentOn(true);
    const invoke = vi.spyOn(api, "invoke");
    act(() => render(h(StainKeptCardOpener, { onClose: () => {} }), root));
    act(() => button("See what Mini kept from web pages")?.click());
    await flush();
    expect(document.querySelector('[aria-label="What Mini kept from web pages"]')).not.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    expect(opens()).toEqual([]);
  });
});
