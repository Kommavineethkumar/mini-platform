// @vitest-environment happy-dom
// The bar over a page being translated, and the one line that offers it: what it says and what each press does.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "../core/types";

const fx = vi.hoisted(() => ({
  startTranslate: vi.fn(async () => {}), showTranslation: vi.fn(async () => {}), stopTranslate: vi.fn(async () => {}), changeLanguage: vi.fn(async () => {}), translateAll: vi.fn(), keepGoing: vi.fn(),
  takeStep: vi.fn(async () => {}), showKept: vi.fn(async () => ({ at: 1, of: 2 })), hideTip: vi.fn(), dismissOffer: vi.fn(), startWatching: vi.fn(),
}));
vi.mock("../pageTranslate", async () => {
  const { signal } = await import("@preact/signals");
  return { ...fx, translations: signal({}), translateOffer: signal(null), recentLanguages: signal(["de"]), myLanguages: () => ["en", "ta"] };
});
import { translateOffer, translations, type Translation } from "../pageTranslate";
import { TranslateBar } from "./TranslateBar";

const tab = { id: "t1", url: "https://port.example/", title: "Port" } as Tab;
const base: Translation = { from: "fr", to: "en", show: "translated", busy: false, begun: true, kept: { number: 0, lost: 0, long: 0 }, all: false, paused: false, tip: false };
let root: HTMLElement;
const onOpen = vi.fn();
const draw = (t: Partial<Translation> | null, hush = false) => act(async () => { translations.value = t ? { t1: { ...base, ...t } } : {}; render(<TranslateBar tab={tab} hush={hush} onOpen={onOpen} />, root); });
const all = () => [...document.querySelectorAll<HTMLElement>("button")];
const button = (name: string) => all().find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name));
const press = (name: string) => act(async () => { const b = button(name); if (!b) throw new Error(`no ${name}: ${all().map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); b.click(); });
const news = () => root.querySelector(".tr-news")?.textContent ?? "";

beforeEach(() => { root = document.createElement("div"); document.body.append(root); for (const f of Object.values(fx)) f.mockClear(); });
afterEach(() => { render(null, root); root.remove(); translations.value = {}; translateOffer.value = null; });

describe("the bar", () => {
  it("names both languages, shows which words are on the page, and switches between them", async () => {
    await draw({});
    expect(root.querySelector(".tr-row")?.textContent).toContain("From French to");
    expect(button("Translated")?.getAttribute("aria-checked")).toBe("true");
    await press("Original");
    expect(fx.showTranslation).toHaveBeenCalledWith("t1", "original");
    await press("Close and show the original");
    expect(fx.stopTranslate).toHaveBeenCalledWith("t1");
  });
  it("closed, or with its line gone, leaves the keyboard on a control", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    const bar = document.createElement("div"); bar.className = "br-bar"; bar.innerHTML = '<button aria-label="More"></button>';
    document.body.append(bar);
    await draw({ paused: true });
    button("Keep going")?.focus();
    await draw({ paused: false });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.activeElement?.closest(".tr-bar")).not.toBeNull();
    button("Close and show the original")?.focus();
    await press("Close and show the original");
    await draw(null);
    expect(document.activeElement).toBe(bar.firstChild);
    bar.remove(); vi.restoreAllMocks();
  });
  it("does not name a language the page did not give", async () => {
    await draw({ from: null });
    expect(root.querySelector(".tr-pair")?.textContent).toBe("To");
  });
  it("says it is translating quietly, and to a screen reader only what changed for good", async () => {
    await draw({ busy: true });
    expect(root.querySelector(".tr-busy")?.textContent).toContain("Translating…");
    expect(root.querySelector(".tr-busy")?.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector("[role=status]")?.textContent).toBe("Translated into English.");
  });
  it("shows one line of news at a time, the most important first", async () => {
    const kept = { number: 2, lost: 0, long: 0 };
    await draw({ problem: { text: "You are offline.", step: { do: "retry", label: "Try again" } }, paused: true, kept, tip: true });
    expect([root.querySelectorAll(".tr-news").length, news()]).toEqual([1, "You are offline.Try again"]);
    await press("Try again"); expect(fx.takeStep).toHaveBeenCalledWith("t1", "retry", onOpen);
    await draw({ paused: true, kept, tip: true }); expect(news()).toContain("long page");
    await press("Keep going"); expect(fx.keepGoing).toHaveBeenCalledWith("t1");
    await draw({ kept, tip: true }); expect(news()).toContain("2 passages kept as they were, because a number changed.");
    await press("Show it on the page"); expect(news()).toContain("1 of 2");
    await draw({ tip: true }); expect(news()).toMatch(/^Hold (Ctrl|Control) while pointing at a passage/);
    await press("Got it"); expect(fx.hideTip).toHaveBeenCalled();
    await draw({ show: "original", kept, tip: true }); expect(news()).toBe("");
  });
  it("offers the person's languages first, and finds any other by name", async () => {
    await draw({}); await press("English. Change language");
    const rows = () => [...document.querySelectorAll('[role="menuitem"]')].map((r) => r.querySelector(".t")?.firstChild?.textContent);
    expect(rows()).toEqual(["English", "Tamil", "German", "More languages…"]);
    await press("More languages…");
    expect(rows().length).toBeGreaterThan(50);
    const field = document.querySelector('input[aria-label="Find a language"]') as HTMLInputElement;
    await act(async () => { field.value = "ital"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(rows()).toEqual(["Italian"]);
    await press("Italian");
    expect(fx.changeLanguage).toHaveBeenCalledWith("t1", "it");
  });
  it("keeps the whole page behind More, and says what it costs", async () => {
    await draw({}); await press("More translation options");
    expect(document.body.textContent).toContain("Sends the whole page to your model");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')][0]?.click(); });
    expect(fx.translateAll).toHaveBeenCalledWith("t1");
  });
});

describe("the offer", () => {
  it("is one line with Translate, and closing it says what that means", async () => {
    translateOffer.value = { tabId: "t1", from: "fr" }; await draw(null);
    expect(root.textContent).toContain("This page is in French.");
    await press("Translate"); expect(fx.startTranslate).toHaveBeenCalledWith("t1");
    await press("Don't offer to translate French pages"); expect(fx.dismissOffer).toHaveBeenCalled();
  });
  it("waits while something else is asking, and is only for its own tab", async () => {
    translateOffer.value = { tabId: "t1", from: "fr" }; await draw(null, true);
    expect(root.textContent).toBe("");
    translateOffer.value = { tabId: "t2", from: "fr" }; await draw(null);
    expect(root.textContent).toBe("");
  });
});
