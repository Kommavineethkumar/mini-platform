// @vitest-environment happy-dom
// Passing paper (Labs): with the switch off the pane menu is as it was; on, "Pass this pane…" opens the dialog (Lend / Give / Copy,
// a person, Can edit for a lend, what each means, the preview line), handing across records a lend, and "What crossed" lists it
// with "End lend", which ends it. A copy has no "End lend".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PaneMenu } from "./ViewActions";
import { PassingPaperMount, PREVIEW_LINE, endTime } from "./PassingPaper";
import { apps, titles, toasts } from "../state/store";
import { labPaper } from "../state/labs";
import { PAPER_KEY, crossedOpen, paper, passDialogFor, recordPass, resetPaperForTest } from "../state/passingPaper";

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
  resetPaperForTest(); findPeople.mockClear();
});

describe("passing paper in the pane menu", () => {
  it("adds nothing while the lab is off", () => {
    openMenu();
    expect(document.body.textContent).toContain("Close view");
    expect(document.body.textContent).not.toContain("Pass this pane");
    expect(document.body.textContent).not.toContain("What crossed");
    // even a dialog asked for directly does not draw
    act(() => { passDialogFor.value = { pane: { key: "n1", appId: item.appId, viewId: "main", title: "x" } }; crossedOpen.value = true; });
    expect($('[role="dialog"]')).toBeNull();
  });

  it("lends a pane to a person, says nothing is sent, and ends the lend from What crossed", async () => {
    act(() => { labPaper.value = true; });
    openMenu();
    click(byText('[role="menuitem"]', "Pass this pane…"));
    const dlg = must($('[role="dialog"][aria-labelledby="pp-t"]'));
    expect(dlg).not.toBeNull();
    expect(must(dlg.querySelector("h2")).textContent).toBe("Pass “Notes: Venue shortlist”");
    expect(dlg.textContent).toContain(PREVIEW_LINE);
    const tabs = [...dlg.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
    expect(tabs).toEqual(["Lend", "Give", "Copy"]);
    expect(must(dlg.querySelector("[data-pp-means]")).textContent).toContain("You keep it and can end the lend");
    expect(dlg.querySelector('[role="switch"][aria-label="Can edit"]')).not.toBeNull();

    // switching modes changes the line; Can edit is for a lend only
    click(byText('[role="tab"]', "Give"));
    expect(must(dlg.querySelector("[data-pp-means]")).textContent).toContain("You keep nothing unless you keep a copy");
    expect(dlg.querySelector('[role="switch"][aria-label="Can edit"]')).toBeNull();
    expect(dlg.textContent).toContain("Keep a copy for me");
    click(byText('[role="tab"]', "Lend"));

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
    click(byText('[role="menuitem"]', "What crossed"));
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
    click(byText('[role="menuitem"]', "Pass this pane…"));
    const dlg = must($('[role="dialog"]'));
    expect(dlg.textContent).toContain("Lent to Sam now");
    await flush();
    click(must([...dlg.querySelectorAll<HTMLLabelElement>(".mini-radio, .mini-check")].find((l) => l.textContent === "Priya Nair")).querySelector("input"));
    expect((byText("button", "Hand across") as HTMLButtonElement).disabled).toBe(true);
    click(byText('[role="tab"]', "Copy"));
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
    click(byText('[role="tab"]', "Copy"));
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

describe("end times", () => {
  it("an hour from now, or midnight tonight", () => {
    const now = new Date(2026, 11, 8, 15, 30).getTime();
    expect(endTime("never", now)).toBeUndefined();
    expect(endTime("hour", now)).toBe(now + 3_600_000);
    expect(endTime("today", now)).toBe(new Date(2026, 11, 9, 0, 0).getTime());
  });
});
