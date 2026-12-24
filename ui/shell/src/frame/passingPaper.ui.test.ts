// @vitest-environment happy-dom
// Passing paper (Labs): with the switch off the pane menu is as it was; on, "Pass this pane…" opens the dialog (Lend / Give / Copy,
// a person, Can edit for a lend, what each means, the preview line), handing across records a lend, and "What crossed" lists it
// with "End lend", which ends it. A copy has no "End lend".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PaneMenu } from "./ViewActions";
import { DEVICE_LINE, LentBand, PassingPaperMount, PREVIEW_LINE, WINDOWS_LINE, endTime } from "./PassingPaper";
import { apps, layout, peerWindows, titles, toasts } from "../state/store";
import { emptyRooms, roomFromArrangement } from "../state/rooms";
import { currentRoomId, roomsState } from "../state/roomsStore";
import { PRESENCE_KEY, askedHere, borrowed, lentOut } from "../state/paperRoomsStore";
import { labPaper } from "../state/labs";
import { PAPER_KEY, askForBack, crossedOpen, paper, passDialogFor, recordPass, resetPaperForTest } from "../state/passingPaper";

const findPeople = vi.fn(async (_q: string) => [{ userId: "usr_p", name: "Priya Nair" }]);
vi.mock("../state/sharedLayouts", () => ({ findPeople: (q: string) => findPeople(q) }));
vi.mock("./Panes", () => ({ arrange: vi.fn(), arrangeOps: { can: () => ({ ok: true }) } }));

const item = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane", params: { note: "venues" } } as const;
let root: HTMLElement, overlays: HTMLElement;
/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined): T { if (v === null || v === undefined) throw new Error("missing"); return v; }
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.trim() === text);
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 260)); }); };

function openMenu() {
  act(() => render(h(PaneMenu, { item, x: 0, y: 0, onClose: () => act(() => render(null, root)) }), root));
}

beforeEach(() => {
  resetPaperForTest();
  apps.value = [{ id: item.appId, manifest: { name: "Notes", category: "tool", views: [{ id: "main", title: "Notes", slots: ["pane", "dock"] }] } } as never];
  titles.value = { n1: { title: "Venue shortlist" } };
  root = document.createElement("div"); overlays = document.createElement("div");
  document.body.append(root, overlays);
  act(() => render(h(PassingPaperMount, {}), overlays));
});
afterEach(() => {
  act(() => { render(null, root); render(null, overlays); });
  root.remove(); overlays.remove();
  labPaper.value = false; apps.value = []; titles.value = {}; toasts.value = [];
  roomsState.value = emptyRooms(); currentRoomId.value = null; layout.value = { mode: 1, items: [] }; borrowed.value = new Map();
  lentOut.value = new Map(); askedHere.value = new Map(); peerWindows.value = []; localStorage.removeItem(PRESENCE_KEY);
  resetPaperForTest(); findPeople.mockClear();
});

describe("passing paper in the pane menu", () => {
  it("adds nothing while the lab is off", () => {
    openMenu();
    expect(document.body.textContent).toContain("Close view");
    expect(document.body.textContent).not.toContain("Pass this pane");
    expect(document.body.textContent).not.toContain("Lent and copied panes");
    // even a dialog asked for directly does not draw
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "x" } }; crossedOpen.value = true; });
    expect($('[role="dialog"]')).toBeNull();
  });

  it("lends a pane to a person, says nothing is sent, and ends the lend from Lent and copied panes", async () => {
    act(() => { labPaper.value = true; });
    openMenu();
    click(byText('[role="menuitem"]', "Lend or copy this pane…"));
    const dlg = must($('[role="dialog"][aria-labelledby="pp-t"]'));
    expect(dlg).not.toBeNull();
    expect(must(dlg.querySelector("h2")).textContent).toBe("Pass “Notes: Venue shortlist”");
    expect(dlg.textContent).toContain(PREVIEW_LINE);
    const tabs = [...dlg.querySelectorAll('[role="radio"]')].map((t) => t.textContent);
    expect(tabs).toEqual(["Lend", "Give", "Copy"]);
    expect(must(dlg.querySelector("[data-pp-means]")).textContent).toContain("You keep it and can end the lend");
    expect(dlg.querySelector('[role="switch"][aria-label="Can edit"]')).not.toBeNull();

    // switching modes changes the line; Can edit is for a lend only
    click(byText('[role="radio"]', "Give"));
    expect(must(dlg.querySelector("[data-pp-means]")).textContent).toContain("You keep nothing unless you keep a copy");
    expect(dlg.querySelector('[role="switch"][aria-label="Can edit"]')).toBeNull();
    expect(dlg.textContent).toContain("Keep a copy for me");
    click(byText('[role="radio"]', "Lend"));

    await flush();
    expect(findPeople).toHaveBeenCalled();
    const hand = byText("button", "Hand across") as HTMLButtonElement;
    expect(hand.disabled).toBe(true);
    click(must([...dlg.querySelectorAll<HTMLLabelElement>(".mini-radio, .mini-check")].find((l) => l.textContent === "Priya Nair")).querySelector("input"));
    click(dlg.querySelector('[role="switch"][aria-label="Can edit"]'));
    expect(hand.disabled).toBe(false);
    click(hand);

    expect($('[role="dialog"]')).toBeNull();
    expect(paper.value.passes).toHaveLength(1);
    expect(paper.value.passes[0]).toMatchObject({ mode: "lend", canEdit: true, holder: { userId: "usr_p", name: "Priya Nair" }, pane: { key: "n1", title: "Notes: Venue shortlist" } });
    expect(localStorage.getItem(PAPER_KEY)).toContain("Priya Nair");
    expect(must(toasts.value.at(-1)).text).toContain("Nothing was sent");

    openMenu();
    click(byText('[role="menuitem"]', "Lent and copied panes"));
    const panel = must($('[role="dialog"][aria-labelledby="pp-x-t"]'));
    expect(panel.textContent).toContain(PREVIEW_LINE);
    const row = must(panel.querySelector(".pp-entry"));
    expect(row.textContent).toContain("Lent Notes: Venue shortlist to Priya Nair, may edit");
    expect(row.textContent).toContain("until you end it");
    click(panel.querySelector('[aria-label="End lend of Notes: Venue shortlist to Priya Nair"]'));
    expect(must(paper.value.passes[0]).revokedAt).toBeTypeOf("number");
    expect(must(panel.querySelector(".pp-entry")).textContent).toContain("You ended it");
    expect(panel.querySelector('[aria-label^="End lend"]')).toBeNull();
  });

  it("refuses to lend a pane that is already lent, but still offers a copy", async () => {
    act(() => { labPaper.value = true; });
    recordPass({ pane: { key: "n1", appId: item.appId, viewId: "main", title: "Notes: Venue shortlist" }, mode: "lend", holder: { userId: "usr_s", name: "Sam" } });
    openMenu();
    click(byText('[role="menuitem"]', "Lend or copy this pane…"));
    const dlg = must($('[role="dialog"]'));
    expect(dlg.textContent).toContain("Lent to Sam now");
    await flush();
    click(must([...dlg.querySelectorAll<HTMLLabelElement>(".mini-radio, .mini-check")].find((l) => l.textContent === "Priya Nair")).querySelector("input"));
    expect((byText("button", "Hand across") as HTMLButtonElement).disabled).toBe(true);
    click(byText('[role="radio"]', "Copy"));
    expect((byText("button", "Hand across") as HTMLButtonElement).disabled).toBe(false);
    click(byText("button", "Hand across"));
    expect(paper.value.passes.map((p) => p.mode)).toEqual(["lend", "copy"]);
    expect(must(paper.value.passes[1]).snapshot).toMatchObject({ params: { note: "venues" } });
  });

  it("offers a typed name when no one is found, and a copy has no End lend", async () => {
    act(() => { labPaper.value = true; });
    findPeople.mockImplementation(async () => []);
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "Venue shortlist" } }; });
    const input = $('[aria-label="Find a person"]') as HTMLInputElement;
    act(() => { input.value = "Ana"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    const opt = must([...document.querySelectorAll<HTMLLabelElement>(".mini-radio, .mini-check")].find((l) => l.textContent?.startsWith("Ana")));
    expect(opt.textContent).toContain("just a name, for this preview");
    click(byText('[role="radio"]', "Copy"));
    click(opt.querySelector("input"));
    click(byText("button", "Hand across"));
    expect(paper.value.passes[0]).toMatchObject({ mode: "copy", holder: { userId: "local:Ana", name: "Ana" } });
    act(() => { crossedOpen.value = true; });
    const panel = must($('[role="dialog"][aria-labelledby="pp-x-t"]'));
    expect(panel.textContent).toContain("Sent a copy of Venue shortlist to Ana");
    expect(panel.textContent).toContain("Their own copy");
    expect(panel.querySelector('[aria-label^="End lend"]')).toBeNull();
  });

  it("closes on Escape and on a press of the backdrop", () => {
    act(() => { labPaper.value = true; });
    act(() => { crossedOpen.value = true; });
    act(() => { must($('[role="dialog"]')).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(crossedOpen.value).toBe(false);
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "Venue shortlist" } }; });
    act(() => { must($(".sl-modal")).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(passDialogFor.value).toBeNull();
  });

  it("closes when the lab is turned off", () => {
    act(() => { labPaper.value = true; });
    act(() => { crossedOpen.value = true; });
    expect($('[role="dialog"]')).not.toBeNull();
    act(() => { labPaper.value = false; });
    expect($('[role="dialog"]')).toBeNull();
  });
});

describe("passing to a room on this device", () => {
  function withRoom() {
    layout.value = { mode: 1, items: [item] };
    const birch = roomFromArrangement({ mode: 1, items: [{ id: "t1", appId: "term", viewId: "main", slot: "pane" }] }, [], { maxCols: 3, now: Date.now() }, { id: "rm_bbbb2222", name: "Client Birch", origin: "save" });
    act(() => { roomsState.value = { ...emptyRooms(), rooms: [birch] }; labPaper.value = true; });
  }

  it("offers the other rooms, says the pass is real, and lends the pane into the room", () => {
    withRoom();
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "Notes: Venue shortlist" }, params: item.params }; });
    const dlg = must($('[role="dialog"][aria-labelledby="pp-t"]'));
    expect(dlg.textContent).toContain(DEVICE_LINE);
    expect(dlg.textContent).toContain(PREVIEW_LINE);
    const rooms = must(dlg.querySelector('[role="radiogroup"][aria-label="Rooms"]'));
    click(must([...rooms.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Client Birch")).querySelector("input"));
    click(byText("button", "Hand across"));
    expect($('[role="dialog"]')).toBeNull();
    expect(paper.value.passes[0]).toMatchObject({ mode: "lend", holder: { userId: "room:rm_bbbb2222", name: "Client Birch" }, place: { roomId: "rm_bbbb2222", key: "c1" }, from: { name: "your panes outside a room" } });
    expect(roomsState.value.rooms[0]?.layout.panes?.map((p) => p.appId)).toEqual(["term", item.appId]);
    expect(layout.value.items.map((i) => i.id)).toEqual(["n1"]);
    expect(must(toasts.value.at(-1)).text).toBe("Lent Notes: Venue shortlist to Client Birch.");
  });

  it("lists where in the room it can land and puts it beside the pane the person picked (round twenty-eight)", () => {
    withRoom();
    // Client Birch: Sheets and the Terminal side by side
    act(() => {
      apps.value = [...apps.value, { id: "sheets", manifest: { name: "Sheets", category: "tool", views: [{ id: "main", title: "Sheets", slots: ["pane"] }] } } as never, { id: "term", manifest: { name: "Terminal", category: "tool", views: [{ id: "main", title: "Terminal", slots: ["pane"] }] } } as never];
      roomsState.value = { ...roomsState.value, rooms: roomsState.value.rooms.map((r) => ({ ...r, tabs: {}, layout: { ...r.layout, mode: 2, weights: [1, 1], panes: [{ col: 0, appId: "sheets", viewId: "main" }, { col: 1, appId: "term", viewId: "main" }] } })) };
    });
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "Notes: Venue shortlist" }, params: item.params }; });
    const dlg = must($('[role="dialog"][aria-labelledby="pp-t"]'));
    // nothing to place until a room is picked
    expect(dlg.querySelector("[data-pp-where]")).toBeNull();
    click(must([...dlg.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Client Birch")).querySelector("input"));
    expect(dlg.textContent).toContain("Where in Client Birch");
    const where = must(dlg.querySelector<HTMLElement>("[data-pp-where]"));
    const opts = [...where.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(opts.map((o) => o.closest("label")?.textContent?.trim())).toEqual(["Beside Terminal", "Beside Sheets", "In the dock, under the panes"]);
    expect(opts.map((o) => o.checked)).toEqual([true, false, false]);
    click(opts[1]);
    click(byText("button", "Hand across"));
    expect($('[role="dialog"]')).toBeNull();
    expect(paper.value.passes[0]).toMatchObject({ mode: "lend", place: { roomId: "rm_bbbb2222", key: "c1", inserted: true } });
    expect(roomsState.value.rooms[0]?.layout.panes?.map((p) => p.appId)).toEqual(["sheets", item.appId, "term"]);
    expect(must(toasts.value.at(-1)).text).toBe("Lent Notes: Venue shortlist to Client Birch, beside Sheets.");
  });

  it("says why a pass to a full room is refused, and changes nothing", () => {
    withRoom();
    act(() => { roomsState.value = { ...roomsState.value, rooms: roomsState.value.rooms.map((r) => ({ ...r, layout: { ...r.layout, mode: 3, weights: [1, 1, 1], panes: [0, 1, 2].map((col) => ({ col, appId: "term", viewId: "main" })), dock: { size: 200, span: "first", appId: "term", viewId: "main" } } })) }; });
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "Notes" } }; });
    click(must([...document.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Client Birch")).querySelector("input"));
    click(byText("button", "Hand across"));
    expect(must($('[role="dialog"]')).textContent).toContain("Client Birch is full");
    expect(paper.value.passes).toHaveLength(0);
  });

  it("with no other room, says how to make one", () => {
    act(() => { labPaper.value = true; passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "Notes" } }; });
    expect(must($('[role="dialog"]')).textContent).toContain("No other rooms yet");
  });

  it("a lent pane wears a band naming where it came from, and Give it back ends the lend", () => {
    withRoom();
    const r = recordPass({ pane: { key: "elsewhere", appId: item.appId, viewId: "main", title: "Notes" }, mode: "lend", holder: { userId: "room:rm_bbbb2222", name: "Client Birch" }, place: { roomId: "rm_bbbb2222", key: "c1", appId: item.appId, viewId: "main" }, from: { name: "Research" } });
    if (!r.ok) throw new Error(r.message);
    act(() => render(h(LentBand, { item }), root));
    expect($("[data-pp-band]")).toBeNull();
    act(() => { borrowed.value = new Map([["n1", r.pass.id]]); });
    const band = must($("[data-pp-band]"));
    expect(band.textContent).toContain("Lent from Research · view only");
    click(byText("button", "Give it back"));
    expect(must(paper.value.passes[0])).toMatchObject({ returned: true });
    expect(paper.value.log[0]).toMatchObject({ ended: "returned" });
  });
});

describe("end times", () => {
  it("an hour from now, or midnight tonight", () => {
    const now = new Date(2026, 11, 8, 15, 30).getTime();
    expect(endTime("never", now)).toBeUndefined();
    expect(endTime("hour", now)).toBe(now + 3_600_000);
    expect(endTime("today", now)).toBe(new Date(2026, 11, 9, 0, 0).getTime());
  });
});

describe("the owner's strip, asks for it back, and windows", () => {
  const birchPlace = { roomId: "rm_bbbb2222", key: "c1", appId: item.appId, viewId: "main" };
  const birch = { userId: "room:rm_bbbb2222", name: "Client Birch" };
  beforeEach(() => { labPaper.value = true; });
  function lent(mode: "lend" | "give" = "lend") {
    const r = recordPass({ pane: { key: "n1", appId: item.appId, viewId: "main", title: "Notes" }, mode, holder: birch, place: birchPlace, from: { name: "Research", roomId: "rm_aaaa1111", key: "c0" } });
    if (!r.ok) throw new Error(r.message);
    return r.pass;
  }

  it("the owner's pane wears a dashed Lent to strip with Ask for it back and End lend", () => {
    const p = lent();
    act(() => render(h(LentBand, { item }), root));
    expect($("[data-pp-strip]")).toBeNull();
    act(() => { lentOut.value = new Map([["n1", p.id]]); });
    const strip = must($("[data-pp-strip]"));
    expect(strip.textContent).toContain("Lent to Client Birch · view only");
    expect($("[data-pp-band]")).toBeNull();
    click(byText("button", "Ask for it back"));
    expect(must(paper.value.passes[0]).askedAt).toBeTypeOf("number");
    expect(must($("[data-pp-strip]")).textContent).toContain("you asked for it back");
    expect(byText("button", "Ask for it back")).toBeUndefined();
    click(byText("button", "End lend"));
    expect(must(paper.value.passes[0]).revokedAt).toBeTypeOf("number");
    expect(must(toasts.value.at(-1)).text).toBe("Ended the lend of Notes to Client Birch.");
  });

  it("a lend to a person shows the strip as a preview, with End lend only", () => {
    const r = recordPass({ pane: { key: "n1", appId: item.appId, viewId: "main", title: "Notes" }, mode: "lend", holder: { userId: "usr_p", name: "Priya Nair" }, canEdit: true });
    if (!r.ok) throw new Error(r.message);
    act(() => { lentOut.value = new Map([["n1", r.pass.id]]); });
    act(() => render(h(LentBand, { item }), root));
    expect(must($("[data-pp-strip]")).textContent).toContain("Lent to Priya Nair · can edit · a preview");
    expect(byText("button", "Ask for it back")).toBeUndefined();
    expect(byText("button", "End lend")).toBeDefined();
  });

  it("the holder's band shows an ask, answered only by their press", () => {
    const p = lent();
    askForBack(p.id);
    act(() => { borrowed.value = new Map([["n1", p.id]]); });
    act(() => render(h(LentBand, { item }), root));
    const band = must($("[data-pp-band]"));
    expect(band.textContent).toContain("Research asks for it back · view only");
    expect(band.hasAttribute("data-pp-ask")).toBe(true);
    click(byText("button", "Keep it for now"));
    expect(must(paper.value.passes[0]).keptAt).toBeTypeOf("number");
    expect(must($("[data-pp-band]")).textContent).toContain("Lent from Research · view only");
    expect(byText("button", "Keep it for now")).toBeUndefined();
    expect(must(paper.value.passes[0]).revokedAt).toBeUndefined();
  });

  it("a given pane shows its giver's ask with Keep it and Give it back", () => {
    const p = lent("give");
    act(() => render(h(LentBand, { item }), root));
    act(() => { askedHere.value = new Map([["n1", p.id]]); });
    expect($("[data-pp-band]")).toBeNull();
    act(() => { askForBack(p.id); });
    expect(must($("[data-pp-band]")).textContent).toContain("Research asks for it back. It is yours, so it is your choice.");
    click(byText("button", "Keep it"));
    expect(must(paper.value.passes[0]).keptAt).toBeTypeOf("number");
    expect($("[data-pp-band]")).toBeNull();
  });

  it("Lent and copied panes offers Ask for it back on a pass on this device, and says it was asked", () => {
    lent();
    act(() => { labPaper.value = true; crossedOpen.value = true; });
    click(must($('[aria-label="Ask Client Birch for Notes back"]')));
    expect(must(paper.value.passes[0]).askedAt).toBeTypeOf("number");
    expect(must($(".pp-log")).textContent).toContain("Lent now · until you end it · you asked for it back");
    expect($('[aria-label="Ask Client Birch for Notes back"]')).toBeNull();
  });

  it("the dialog lists other windows in no room, and lends to one", () => {
    layout.value = { mode: 1, items: [item] };
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_2: { room: null, at: Date.now() }, win_3: { room: "rm_x", at: Date.now() } }));
    act(() => { peerWindows.value = [{ windowId: "win_2", title: "Notes", views: [], focusedAt: 0 }, { windowId: "win_3", title: "Editor", views: [], focusedAt: 0 }]; labPaper.value = true; });
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "Notes: Venue shortlist" }, params: item.params }; });
    const dlg = must($('[role="dialog"][aria-labelledby="pp-t"]'));
    expect(dlg.textContent).toContain(WINDOWS_LINE);
    expect(dlg.textContent).toContain("Notes window");
    expect(dlg.textContent).not.toContain("Editor window");
    const opt = must([...document.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Notes window"));
    const radio = must(opt.querySelector("input"));
    click(byText('[role="radio"]', "Give"));
    expect(radio.disabled).toBe(false);
    click(byText('[role="radio"]', "Lend"));
    click(radio);
    click(byText("button", "Hand across"));
    expect(paper.value.passes[0]).toMatchObject({ mode: "lend", holder: { userId: "win:win_2", name: "Notes window" }, window: { windowId: "win_2" } });
    expect($('[role="dialog"][aria-labelledby="pp-t"]')).toBeNull();
    expect(must(toasts.value.at(-1)).text).toBe("Lent Notes: Venue shortlist to Notes window.");
  });

  it("gives to a window, says it is on its way in Lent and copied panes, and calls it off", () => {
    layout.value = { mode: 1, items: [item] };
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_2: { room: null, at: Date.now() } }));
    act(() => { peerWindows.value = [{ windowId: "win_2", title: "Notes", views: [], focusedAt: 0 }]; labPaper.value = true; });
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "Notes: Venue shortlist" }, params: item.params }; });
    click(byText('[role="radio"]', "Give"));
    click(must([...document.querySelectorAll<HTMLLabelElement>(".sl-opt")].find((l) => l.textContent === "Notes window")?.querySelector("input")));
    click(byText("button", "Hand across"));
    expect(paper.value.passes[0]).toMatchObject({ mode: "give", window: { windowId: "win_2", params: { note: "venues" } } });
    expect(must(toasts.value.at(-1)).text).toBe("Giving Notes: Venue shortlist to Notes window. It leaves here once that window opens it.");
    act(() => { crossedOpen.value = true; });
    expect(must($(".pp-log")).textContent).toContain("On its way · Notes window has not opened it yet");
    click(must($('[aria-label="Call off Notes: Venue shortlist to Notes window"]')));
    expect(must(paper.value.passes[0]).undoneAt).toBeTypeOf("number");
    expect(must($(".pp-log")).textContent).toContain("Called off");
    expect($('[aria-label="Call off Notes: Venue shortlist to Notes window"]')).toBeNull();
  });
});
