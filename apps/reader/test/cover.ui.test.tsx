// @vitest-environment happy-dom
// Cover details in a PDF (Labs) as a person meets it: nothing with the switch off; the list, the bars and undo; and the last step,
// which says only what was checked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, opened: 0 }));
vi.mock("@mini/sdk", async () => ({ ...(await import("../../../sdk/js/src/source")), mini: { theme: "light", get settings() { return h.settings; }, context: { workspace: "w1" }, on: () => () => {}, kv: { get: async () => undefined, set: async () => {} }, cap: async () => ({}), ui: { toast: () => {} } } }));
vi.mock("../src/cover/open", () => ({ openDesk: async () => { h.opened++; return "no"; }, saverFor: () => ({}) }));

import { CoverDesk } from "../src/cover/desk";
import { CoverPage, CoverUi } from "../src/cover/CoverUi";
import type { CoverSave, Ready } from "../src/cover/open";
import { SaveSheet } from "../src/cover/SaveSheet";
import { useCover, type CoverApi } from "../src/cover/useCover";
import type { DocState, ReaderSession } from "../src/session";
import { must, pageOf } from "./cover-kit";

const host = document.createElement("div");
document.body.append(host);
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
afterEach(() => { act(() => render(null, host)); h.settings = {}; h.opened = 0; });
const session = { state: { path: "Flat/Statement.pdf", name: "Statement.pdf", page: 1, generation: 1, status: "ready" }, doc: { numPages: 2 } } as unknown as ReaderSession;
const PAGES = [pageOf([["Account name Zoë Łukasz", 50, 100], ["Account number 41778830", 50, 130], ["zoe@post.example", 50, 160]]), pageOf([["Dear Ms Łukasz, for Zoë", 50, 100], ["Łukasz and others", 50, 113], ["Rent £40.00", 50, 200]], 2)];
async function show(said: string[] = [], shown: number[] = []) {
  const desk = new CoverDesk({ pages: 2, read: async (n) => must(PAGES[n - 1]), say: (t) => said.push(t), show: (n) => shown.push(n) });
  await act(async () => { render(<>{[1, 2].map((n) => <CoverPage key={n} desk={desk} rotation={0} box={{ page: n, row: 0, x: 0, y: 0, w: 595, h: 842, scale: 1 }} />)}<CoverUi desk={desk} session={session} page={() => 1} narrow={false} crowded={false} onClose={() => {}} /></>, host); });
  await act(async () => { await desk.readAll(); });
  await settle(5);
  return desk;
}
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const by = (text: string) => all("button, [role=menuitem]").find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === text);
const press = async (e: HTMLElement | null | undefined) => { if (!e) throw new Error("nothing to press"); await act(() => { e.click(); }); await settle(); };
const bars = () => all("[data-cover]").map((b) => b.getAttribute("aria-label"));

describe("the switch", () => {
  const Host = ({ api }: { api: { now?: CoverApi } }) => { api.now = useCover({ session, pages: { current: null }, say: () => {}, problem: () => {}, focusPage: () => {}, makeWay: () => {}, narrow: false }, session.state as DocState); return <div>{api.now.row(() => {})}{api.now.layer(false)}</div>; };
  it("off, shows nothing and does nothing", async () => { const api: { now?: CoverApi } = {}; act(() => render(<Host api={api} />, host)); await settle(20); expect([host.textContent, api.now?.on, api.now?.over, h.opened]).toEqual(["", false, undefined, 0]); });
  it("on, has a row in the Reader's menu, and still looks at nothing before it is pressed", async () => {
    h.settings = { labsCoverPdf: true };
    act(() => render(<Host api={{}} />, host));
    await settle(20);
    expect([host.textContent, h.opened]).toEqual(["Cover details…", 0]);
    await press(by("Cover details…")); await settle(20);
    expect(h.opened).toBe(1);
  });
});

describe("covering", () => {
  it("goes on with the keyboard at the first detail that Show all brought", async () => {
    const was = PAGES[0]; PAGES[0] = pageOf(Array.from({ length: 50 }, (_, i): [string, number, number] => [`p${i}@post.example`, 50, 50 + i * 14]));
    await show(); PAGES[0] = was as (typeof PAGES)[number];
    await press(all(".cover-what")[0]);
    const before = all(".cover-jump").length, more = by("Show all 50"); more?.focus(); await press(more);
    expect([all(".cover-jump").length, all(".cover-jump").indexOf(document.activeElement as HTMLElement)]).toEqual([50, before]);
  });
  it("offers kinds with counts and covers nothing until pressed", async () => {
    const desk = await show();
    expect(all(".cover-kind b").map((b) => b.textContent)).toEqual(["Email address", "Account number", "Amount"]);
    expect([desk.covers.length, by("Save a covered copy")?.hasAttribute("disabled")]).toEqual([0, true]);
    await press(by("Cover 1 email address"));
    expect([bars(), document.querySelector(".cover-status")?.textContent]).toEqual([["Covered: zoe@post.example"], "1 covered"]);
    await press(by("Email address: covered. Uncover"));
    expect(bars()).toEqual([]);
  });
  it("covers a name on every page, over a line break too, and then offers the surname on its own", async () => {
    const desk = await show();
    await press(by("Cover Zoë Łukasz, 2 places"));
    expect(desk.covers.map((c) => [c.page, c.rects.length])).toEqual([[1, 1], [2, 2]]);
    // "Zoë" alone is the one in the email address.
    expect(desk.otherWays()).toEqual([{ text: "Łukasz", count: 1 }, { text: "Zoë", count: 1 }]);
    await press(by("Cover Łukasz, 1 place"));
    expect(document.querySelector(".cover-status")?.textContent).toBe("3 covered");
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); });
    expect(desk.covers).toHaveLength(2);
    await press(by("Uncover Zoë Łukasz"));
    expect(desk.covers).toEqual([]);
  });
  it("a word picked on the page can be covered in every other place, moved to and taken off by keyboard", async () => {
    const shown: number[] = [], desk = await show([], shown), word = must(PAGES[0]?.words.find((w) => w.text === "Łukasz"));
    await act(() => desk.coverWords(1, [word])); await settle();
    await press(by("Cover the 2 others too"));
    expect(desk.covers.map((c) => c.page)).toEqual([1, 2, 2]);
    await press(all(".cover-row .cover-what").find((b) => b.textContent?.includes("Łukasz")));
    expect(shown).toEqual([1]);
    const bar = must(document.querySelector<HTMLElement>("[data-cover]"));
    await act(() => { bar.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
    expect(desk.covers).toHaveLength(2);
  });
  it("a part of the page moves and grows with the arrow keys, and asks before it is all forgotten", async () => {
    const desk = await show();
    await act(() => desk.coverArea(1, { x: 300, y: 300, w: 60, h: 40 })); await settle();
    const bar = must(document.querySelector<HTMLElement>("[data-area]"));
    await act(() => { bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true })); });
    expect(desk.covers[0]?.rects[0]).toEqual({ x: 306, y: 300, w: 60, h: 46 });
    await press(by("More for covering")); await press(all("[role=menuitem]").find((b) => b.textContent?.includes("Stop covering")));
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Mini does not keep what you covered");
  });
  it("forgets everything when it closes", async () => { const desk = await show(); await act(() => { desk.coverName("Zoë Łukasz"); desk.close(); }); expect([desk.covers, desk.asked, desk.found, desk.pages.size]).toEqual([[], [], [], 0]); });
});

describe("the last step", () => {
  const ready = (o: Partial<Ready> = {}): Ready => ({ bytes: new Uint8Array(4), pictures: [1, 2], also: [2], buried: [], still: [], chaptersGone: 0, looks: [], name: "Statement (covered).pdf", renamed: false, left: ["the title, author and other file details", "one comment"], large: false, ...o });
  async function sheet(o: Partial<CoverSave>) {
    const desk = new CoverDesk({ pages: 2, read: async (n) => must(PAGES[n - 1]), say: () => {}, show: () => {} });
    await desk.readAll(); desk.coverKind("email"); desk.coverKind("account");
    const save = vi.fn(async (_c: Ready, name: string) => ({ name, path: `Flat/${name}` })), to: CoverSave = { folder: "Flat", locked: false, make: async () => ready(), tells: () => undefined, save, open: () => {}, ...o };
    await act(async () => { render(<SaveSheet desk={desk} to={to} onClose={() => {}} onDone={() => {}} />, host); });
    await settle(5);
    return { desk, save };
  }
  const said = () => document.querySelector("[role=dialog]")?.textContent ?? "";
  it("says what was checked, which pages become pictures and what is left out, then saves under the name", async () => {
    const { save, desk } = await sheet({});
    expect(said()).toContain("Checked: none of the 2 covered details can be found in the copy.");
    expect(said()).toContain("Page 1 becomes a picture, so its text looks the same but can’t be edited. The words you left can still be searched. To be safe, page 2 becomes one too.");
    expect(said()).toContain("Also left out: the title, author and other file details and one comment.");
    await press(by("Save a covered copy"));
    expect(save.mock.calls[0]?.[1]).toBe("Statement (covered).pdf");
    expect([said().includes("Your covered copy is saved"), desk.dirty]).toEqual([true, false]);
  });
  it("offers nothing to save when something is still there", async () => {
    await sheet({ make: async () => { throw new Error("Mini looked through the copy and could still find something you covered, so nothing was saved."); } });
    expect([said().includes("could still find something"), said().includes("Checked"), by("Save a covered copy")]).toEqual([true, false, undefined]);
  });
  it("warns of a covered word left elsewhere, and refuses a name that says one", async () => {
    await sheet({ make: async () => ready({ still: [{ text: "£40.00", pages: [2] }], buried: [1] }), tells: () => "Zoë Łukasz" });
    expect(said()).toContain("Checked: what you covered is gone from every place you covered it.");
    expect(said()).toContain("“£40.00” still shows on page 2, where you did not cover it.");
    expect(said()).toContain("Page 1 already had words hidden under something drawn over them. They are gone from the copy too.");
    expect(said()).toContain("This name still says “Zoë Łukasz”, which you covered. Choose another.");
    expect(by("Save a covered copy")?.hasAttribute("disabled")).toBe(true);
  });
});
