// Keep what you type, what a person sees: the offer with the words and the ways on, Things you typed, and the switch for a site.
import { signal } from "@preact/signals";
import { h, render, type ComponentType } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KeptMeta, KeptText, PageBox } from "../core/typed";

const typedKept = signal<ReadonlyMap<string, KeptMeta>>(new Map()), here = signal(true);
let texts: KeptText[] = [], readable = true;
const publish = () => { typedKept.value = new Map(texts.map((k) => [k.id, k])); };
const putBack = vi.fn(async (_t: string, _ids: readonly string[]) => true), notNow = vi.fn(), putBackInList = vi.fn(), copyAndToast = vi.fn(async (_t: string, _a: string, _b: string) => true), openTab = vi.fn(), quietToast = vi.fn();
const remove = vi.fn(async (ids: readonly string[]) => { texts = texts.filter((k) => !ids.includes(k.id)); const o = G.typedOffer.value, left = o?.offers.filter((x) => !ids.includes(x.kept.id)) ?? []; G.typedOffer.value = o && left.length ? { ...o, offers: left } : null; publish(); return true; });
const removeAll = vi.fn(async () => { texts = []; publish(); return true; }), setTypedHere = vi.fn(async (_u: string, on: boolean) => { here.value = on; if (!on) { texts = []; publish(); } return true; });
vi.mock("../typed", () => ({ typedKept, putBack, notNow, putBackInList, remove, removeAll, setTypedHere, typedHere: () => here.value, holdTyped: () => () => {}, readOne: async (id: string) => texts.find((k) => k.id === id) ?? null, readTyped: async () => (readable ? texts : null) }));
const tab = { id: "t1", url: "https://garden.example/apply" };
vi.mock("../state", () => ({ activeTab: { value: tab, peek: () => tab }, tabs: signal({ tabs: [tab] }), settings: signal({ labsTyped: true }) }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, copyAndToast, openTab }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../shell", () => ({ occlude: () => () => {} }));
vi.mock("../icons", () => ({ siteIcons: signal({}) }));
vi.mock("../siteLayout", () => ({ siteKey: (u: string) => new URL(u).host }));
const { TypedChip, TypedPanel } = await import("./TypedPanel"), { TypedDialog } = await import("./TypedDialog"), { TypedSection } = await import("./TypedSection"), G = await import("../typedGate");

const text = (id: string, label: string, words: string, x: Partial<KeptText> = {}): KeptText => ({ v: 1, id, url: "https://garden.example/apply", title: "Apply", at: Date.now() - 5 * 60_000, len: words.length, text: words, box: { tag: "textarea", name: id, id: "", label, hint: "", nth: 0 }, ...x });
const cover = text("cover", "Cover letter *", "I have looked after ferns\nfor eleven years."), why = text("why", "Why this garden?", "Because of the ferns.");
const box = (i: number): PageBox => ({ tag: "textarea", type: "textarea", auto: "", name: "", id: "", label: "", hint: "", mode: "", role: "", nth: i, i, len: 0 });
let root: HTMLDivElement;
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async <P extends object>(c: ComponentType<P>, p: P) => { await act(async () => { render(h(c, p), root); }); await settle(); };
const panel = async (list: KeptText[], boxed = list) => { texts = list; G.typedOffer.value = { tabId: "t1", url: tab.url, host: "garden.example", offers: list.map((k, i) => ({ kept: k, ...(boxed.includes(k) ? { box: box(i) } : {}) })) }; G.typedPanel.value = { tabId: "t1", x: 10, y: 10 }; await show(TypedPanel, {}); };
const list = async (all: KeptText[]) => { texts = all; publish(); G.typedList.value = true; await show(TypedDialog, {}); };
const names = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")].map((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim());
const tap = async (name: string) => { const b = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim() === name); if (!b) throw new Error(`no button ${name}: ${names().join(", ")}`); await act(async () => { b.click(); }); await settle(); };
const said = () => document.body.textContent ?? "";
beforeEach(() => { root = document.createElement("div"); document.body.append(root); readable = true; here.value = true; for (const f of [putBack, notNow, putBackInList, copyAndToast, openTab, quietToast, remove, removeAll, setTypedHere]) f.mockClear(); });
afterEach(() => { G.typedOffer.value = null; G.typedPanel.value = null; G.typedList.value = false; render(null, root); root.remove(); });

describe("the offer", () => {
  it("is one quiet chip, and none where there is nothing", async () => {
    await show(TypedChip, { onOpen: () => {} }); expect(names()).toEqual([]);
    const onOpen = vi.fn(); G.typedOffer.value = { tabId: "t1", url: tab.url, host: "garden.example", offers: [{ kept: cover }] }; await show(TypedChip, { onOpen });
    await tap("Bring back what you typed on garden.example"); expect(onOpen).toHaveBeenCalledOnce(); expect(said()).toContain("Bring back what you typed");
  });
  it("shows the words, their box and when, with Put it back under the keyboard; nothing goes in before the press", async () => {
    await panel([cover]);
    expect(document.body.querySelector(".ty-words")?.textContent).toBe(cover.text); expect(said()).toContain("Cover letter5 min ago");
    expect(names()).toEqual(["Put it back", "Copy", "Delete", "Not now"]); expect(document.activeElement?.textContent).toBe("Put it back"); expect(putBack).not.toHaveBeenCalled();
    await tap("Put it back"); expect(putBack).toHaveBeenCalledWith("t1", ["cover"]); expect(G.typedPanel.value).toBeNull();
  });
  it("puts a form's boxes back together or one by one", async () => {
    await panel([cover, why]); expect(names()).toContain("Put back Why this garden?"); await tap("Put all back"); expect(putBack).toHaveBeenCalledWith("t1", ["cover", "why"]);
    await panel([cover, why]); await tap("Put back Why this garden?"); expect(putBack).toHaveBeenLastCalledWith("t1", ["why"]);
  });
  it("still copies when the box is gone, and says so", async () => {
    await panel([cover], []); expect(names()).toEqual(["Copy", "Delete", "Not now"]); expect(said()).toContain("Its box isn't on the page right now."); await tap("Copy"); expect(copyAndToast.mock.calls[0]?.[0]).toBe(cover.text);
  });
  it("says until when words that were sent are kept, closes with the last one deleted, and takes Not now for an answer", async () => {
    const sent = { ...cover, end: { how: "sent" as const, at: Date.now() } }; await panel([sent]); expect(said()).toMatch(/Sent\. Kept until .+ in case you need it\./);
    await tap("Delete"); expect(remove).toHaveBeenCalledWith(["cover"]); expect(G.typedPanel.value).toBeNull();
    const undo = quietToast.mock.calls[0]?.[1] as { label: string; run(): void }; expect(undo.label).toBe("Undo"); undo.run(); expect(putBackInList).toHaveBeenCalledWith(sent);
    await panel([cover]); await tap("Not now"); expect(notNow).toHaveBeenCalledOnce();
  });
});

describe("Things you typed", () => {
  const long = text("long", "", `Start. ${"word ".repeat(120)}heron at the end`, { url: "https://river.example/log" });
  it("lists the words, their box and page, with Copy, Open the page and Delete", async () => {
    await list([cover, long]); expect(document.body.querySelectorAll(".ty-list li")).toHaveLength(2); expect(said()).toContain("Kept on this device for 14 days, then deleted."); expect(said()).toContain("Text box · river.example");
    await tap("Copy Cover letter, garden.example"); expect(copyAndToast.mock.calls[0]?.[0]).toBe(cover.text);
    expect(said()).not.toContain("heron at the end"); await tap("Show all of Text box, river.example"); expect(said()).toContain("heron at the end");
    await tap("Delete Cover letter, garden.example"); expect(document.body.querySelectorAll(".ty-list li")).toHaveLength(1);
    await tap("Open the page of Text box, river.example"); expect(openTab).toHaveBeenCalledWith("https://river.example/log", expect.objectContaining({ after: "t1" })); expect(G.typedList.value).toBe(false);
  });
  it("searches the words once there are several, and shows the place found", async () => {
    await list([long, ...Array.from({ length: 5 }, (_, i) => ({ ...why, id: `w${i}` }))]);
    const field = document.body.querySelector("input") as HTMLInputElement; await act(async () => { field.value = "heron"; field.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
    expect(document.body.querySelectorAll(".ty-list li")).toHaveLength(1); expect(said()).toContain("heron at the end"); expect(said()).toContain("1 of 6");
  });
  it("asks once before all of it goes", async () => {
    await list([cover, why]); await tap("Delete all…"); expect(removeAll).not.toHaveBeenCalled(); expect(said()).toContain("Delete all 2? This can't be undone."); expect(document.activeElement?.textContent).toBe("Cancel");
    await tap("Delete all"); expect(removeAll).toHaveBeenCalledOnce(); expect(said()).toContain("Nothing here yet"); expect(names()).not.toContain("Delete all…");
  });
  it("says so when it can't be read", async () => { readable = false; await list([]); expect(said()).toContain("Mini couldn't do that just now"); });
});

it("Site information has the switch for this site, and says what turning it off deletes", async () => {
  texts = [cover, why]; publish(); await show(TypedSection, { tab }); expect(said()).toContain("Turning it off deletes the 2 texts kept from this site.");
  const t = document.body.querySelector<HTMLElement>('[aria-label="Keep what you type on garden.example"]'); await act(async () => { t?.click(); }); await settle();
  expect(setTypedHere).toHaveBeenCalledWith(tab.url, false); expect(said()).toContain("What you typed here is deleted.");
});
