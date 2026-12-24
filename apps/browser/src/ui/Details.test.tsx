// Fill in your details, what a person sees: the list says exactly what goes in and only ticked lines do, the empty case, choosing
// between sets, and making, changing and deleting a set.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptySet, planFor, type DetailSet, type Kept } from "../core/details";
import type { PageField } from "../core/detailsFields";

const kept = signal<Kept | null>(null), fillForm = vi.fn(async () => {}), saveSet = vi.fn(async (_s: DetailSet, _at?: number) => true), removeSet = vi.fn(async (_id: string) => true), dismissDetails = vi.fn(), letGo = vi.fn(), typedSet = vi.fn();
let looked: unknown, sets: DetailSet[] = [], readable = true;
vi.mock("../details", () => ({
  keptDetails: kept, fillForm, saveSet, removeSet, dismissDetails, letGo, typedSet, holdOffer: () => () => {}, lookAtForm: async () => looked,
  useKept: () => ({ ready: (async () => { if (readable) kept.value = { sets }; return readable; })(), done: () => { kept.value = null; } }), planOf: (f: { fields: PageField[] }, s: DetailSet) => planFor(f.fields, s, "en"),
}));
const tab = { id: "t1", url: "https://shop.example/checkout" };
vi.mock("../state", () => ({ activeTab: { value: tab, peek: () => tab }, tabs: signal({ tabs: [tab] }), settings: signal({ labsDetails: true }), uid: (p: string) => `${p}_new` }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../shell", () => ({ occlude: () => () => {} }));
vi.mock("../icons", () => ({ siteIcons: signal({}) }));
const { DetailsChip, DetailsPanel } = await import("./DetailsPanel"), { DetailsDialog } = await import("./DetailsDialog"), G = await import("../detailsGate");

const home: DetailSet = { ...emptySet("h", "Home", "US"), given: "Sam", family: "Reyes", email: "sam@harbour.example", street: "742 Evergreen Terrace", city: "Springfield", postcode: "97403", region: "Oregon" };
const work: DetailSet = { ...home, id: "w", label: "Work", email: "sam@work.example", company: "Harbour" };
const field = (i: number, label: string, x: Partial<PageField> = {}): PageField => ({ i, tag: "input", type: "text", auto: "", name: "", id: "", label, hint: "", max: 0, form: 0, caption: "", has: false, focus: false, seen: true, off: false, ...x });
const form = (...fields: PageField[]) => ({ form: { fields, private: false, typed: fields.filter((f) => f.has).length } });
let root: HTMLDivElement;
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const panel = async () => { G.detailsPanel.value = { tabId: "t1", x: 10, y: 10 }; await act(async () => { render(h(DetailsPanel, {}), root); }); await settle(); };
const dialog = async (ask: NonNullable<typeof G.detailsDialog.value>) => { G.detailsDialog.value = ask; await act(async () => { render(h(DetailsDialog, {}), root); }); await settle(); };
const button = (name: string) => { const b = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim() === name); if (!b) throw new Error(`no button ${name}`); return b; };
const tap = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
const input = (label: string) => { const l = [...document.body.querySelectorAll("label")].find((x) => x.textContent === label), el = l && document.getElementById(l.htmlFor); if (!el) throw new Error(`no field ${label}`); return el as HTMLInputElement; };
const type = (label: string, v: string) => act(async () => { const el = input(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const lines = () => [...document.body.querySelectorAll(".dt-rows li")].map((l) => [l.querySelector(".dt-k")?.textContent, l.querySelector(".dt-v")?.textContent, l.querySelector("input")?.checked]);

beforeEach(() => { root = document.createElement("div"); document.body.append(root); sets = [home]; readable = true; looked = form(field(0, "Full name"), field(1, "Email", { has: true }), field(2, "City", { seen: false }), field(3, "Card number")); for (const f of [fillForm, saveSet, removeSet, dismissDetails, letGo, typedSet]) f.mockClear(); });
afterEach(() => { G.detailsOffer.value = null; G.detailsPanel.value = null; G.detailsDialog.value = null; render(null, root); root.remove(); });

describe("the list", () => {
  it("names each field with the value that goes in, unticks what was typed already, and says what stays the person's", async () => {
    await panel();
    expect(lines()).toEqual([["Name", "Sam Reyes", true], ["Email", "sam@harbour.example", false], ["City", "Springfield", true]]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Something is there already"); expect(text).toContain("Further down the page");
    expect(text).toContain("Card numbers, birth dates, ID numbers and passwords stay yours to type.");
    expect(document.activeElement?.textContent).toBe("Fill in 2 fields");
    expect(fillForm).not.toHaveBeenCalled();
  });
  it("fills exactly the ticked lines, on the press, and closes", async () => {
    await panel();
    await act(async () => { document.body.querySelectorAll<HTMLInputElement>(".dt-rows input")[2]?.click(); });
    await tap("Fill in 1 field");
    expect(fillForm).toHaveBeenCalledOnce();
    const [, set, rows] = fillForm.mock.calls[0] as unknown as [unknown, DetailSet, { label: string }[]];
    expect(set.id).toBe("h"); expect(rows.map((r) => r.label)).toEqual(["Name"]);
    expect(G.detailsPanel.value).toBeNull(); expect(letGo).not.toHaveBeenCalled();
  });
  it("lets the person choose between sets, and shows that one's values", async () => {
    sets = [home, work]; await panel();
    await act(async () => { [...document.body.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Work")?.click(); });
    expect(lines()[1]).toEqual(["Email", "sam@work.example", false]);
    await act(async () => { document.body.querySelectorAll<HTMLInputElement>(".dt-rows input")[1]?.click(); });
    expect(document.body.textContent).toContain("Replaces what is there"); button("Fill in 3 fields");
  });
  it("Not now closes and says so to the offer; a page without a form says why", async () => {
    await panel(); await tap("Not now");
    expect(dismissDetails).toHaveBeenCalledWith("t1"); expect(letGo).toHaveBeenCalledOnce();
    looked = { why: "unsafe" }; render(null, root); await panel();
    expect(document.body.textContent).toContain("without protection"); button("Close");
  });
  it("offers to add details when there are none, starting from what was typed only when asked", async () => {
    sets = []; looked = form(field(0, "Full name", { has: true }), field(1, "City", { has: true })); await panel();
    expect(typedSet).not.toHaveBeenCalled();
    typedSet.mockResolvedValue({ ...home, id: "d_new" });
    await tap("Start from what I typed here");
    expect(typedSet).toHaveBeenCalledOnce();
    expect(G.detailsDialog.value).toMatchObject({ add: true, from: { tabId: "t1" }, typed: { given: "Sam" } });
  });
  it("the chip names the site, and is there only with an offer", async () => {
    const onOpen = vi.fn();
    await act(async () => { render(h(DetailsChip, { onOpen }), root); });
    expect(root.textContent).toBe("");
    await act(async () => { G.detailsOffer.value = { tabId: "t1", url: tab.url, host: "shop.example" }; });
    const chip = root.querySelector<HTMLElement>(".details-chip"); chip?.click();
    expect(chip?.getAttribute("aria-label") ?? chip?.title).toBe("Fill in your details on shop.example"); expect(onOpen).toHaveBeenCalled();
  });
});

describe("the details themselves", () => {
  it("a few fields first; saving goes back to the form the person came from", async () => {
    sets = []; const from = { tabId: "t1", x: 1, y: 2 }; await dialog({ add: true, from });
    expect(document.querySelector<HTMLDetailsElement>("details.dt-det")?.open).toBe(false);
    await tap("Save details");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Type at least your name"); expect(saveSet).not.toHaveBeenCalled();
    await type("First name", " Sam "); await type("Email", "sam"); await tap("Save details");
    expect(document.body.textContent).toContain("An email has an @ in it"); expect(saveSet).not.toHaveBeenCalled();
    await type("Email", "sam@harbour.example"); await tap("Save details");
    expect(saveSet.mock.calls[0]?.[0]).toMatchObject({ label: "Home", given: "Sam", email: "sam@harbour.example" });
    expect(G.detailsDialog.value).toBeNull(); expect(G.detailsPanel.value).toEqual({ ...from, set: "d_new" });
  });
  it("has no field for a birth date, an ID, a card, a password or a gender", async () => {
    sets = []; await dialog({ add: true });
    expect([...document.body.querySelectorAll("label")].map((l) => l.textContent).join(" ")).not.toMatch(/birth|\bID\b|card|password|gender|title|tax/i);
  });
  it("lists the sets, deletes one with Undo that puts it back in its place, and says when saving fails", async () => {
    sets = [home, work]; await dialog({});
    expect(document.body.textContent).toContain("742 Evergreen Terrace");
    await tap("Delete Home"); expect(removeSet).toHaveBeenCalledWith("h");
    await tap("Undo"); expect(saveSet).toHaveBeenLastCalledWith(home, 0);
    await tap("Change Work"); saveSet.mockResolvedValueOnce(false); await type("City", "Salem"); await tap("Save details");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("couldn't save");
  });
  it("says so when the details can't be opened", async () => {
    readable = false; await dialog({}); expect(document.body.textContent).toContain("Mini couldn't open your details");
  });
});
