// @vitest-environment happy-dom
// Translate a page, the Browser's side, over the real page script on a small page. The model is pretend: tools/e2e/fixtures/translate.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TranslateResult } from "@mini/types";
import { MiniApiError } from "@mini/sdk";
import type { Tab } from "./core/types";
import { cover, pages, visible } from "./pages";
import { ready as init } from "./mini";
import { settings, tabs } from "./state";
import {
  ALL_CHARS, dismissOffer, keepGoing, PAGE_CHARS, recentLanguages, setTranslateForTests, showKept, showTranslation, startTranslate, startWatching, stopTranslate, takeStep, translateAll, translateNow,
  translateOffer, translations, type TranslateDeps,
} from "./pageTranslate";

const dir = resolve(import.meta.dirname, "../../../tools/e2e/fixtures/translate");
const EN = (JSON.parse(readFileSync(join(dir, "answers.json"), "utf8")) as { en: Record<string, string | null> }).en;
type Req = Parameters<TranslateDeps["translate"]>[0];
let asked: Req[] = [], saved: unknown[] = [], answer: (r: Req) => Promise<TranslateResult>;
const kv: { value: unknown } = { value: undefined };
/** How many reads of what is kept fail before one works. */
let unread = 0;
const inPage = (_tab: string, s: string) => Promise.resolve(new Function(`return (${s})`)() as unknown);
const scripts = vi.fn(inPage);
const at = (id: string) => document.getElementById(id) as HTMLElement;
const T = "t1";
const tab = (p: Partial<Tab> = {}): Tab => ({ id: T, url: "https://port.example/", title: "Port", pinned: false, group: null, lastActive: 1, ...p }) as Tab;
const page = (p: Record<string, unknown> = {}) => { pages.value = { ...pages.peek(), [T]: { wvId: "w1", loading: false, loadStart: 1, ...p } as never }; };
const front = (t: Tab, active = true) => { tabs.value = { tabs: [t, tab({ id: "other" })], groups: [], activeId: active ? t.id : "other", rev: 1 }; };
const show = (html: string, lang = "fr") => { document.documentElement.setAttribute("lang", lang); document.body.innerHTML = html; };
const say = (r: Req): TranslateResult => ({ texts: r.texts.map((t) => (t in EN ? (EN[t] ?? null) : `${t} (en)`)), to: r.to });
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const now = () => translations.value[T];
const sent = () => asked.flatMap((r) => r.texts);

beforeEach(async () => {
  await init();
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const y = this.closest(".far") ? 9000 : 100;
    return { x: 0, y, left: 0, top: y, right: 200, bottom: y + 20, width: 200, height: 20, toJSON() {} } as DOMRect;
  });
  asked = []; saved = []; kv.value = undefined; unread = 0; answer = async (r) => say(r);
  scripts.mockReset(); scripts.mockImplementation(inPage);
  setTranslateForTests({
    evalIn: scripts, translate: (r) => { asked.push(r); return answer(r); }, languages: () => ["en-GB", "ta"], offline: () => false,
    load: async () => { if (unread-- > 0) throw new Error("not now"); return kv.value; }, save: async (v) => { saved.push(v); kv.value = v; return true; }, remember: async () => {},
  });
  settings.value = { ...settings.peek(), labsTranslate: true, translateTo: "" };
  visible.value = true; cover.value = false;
  front(tab()); page();
});
afterEach(async () => {
  await stopTranslate(T); setTranslateForTests(null); vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = "";
  settings.value = { ...settings.peek(), labsTranslate: false, translateTo: "" }; pages.value = {}; tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
});

describe("translating", () => {
  it("changes what is in view first, and more only as it comes near", async () => {
    show(`<p id="a">Marées</p><p id="b" class="far">Marée basse</p>`);
    await startTranslate(T); await run(2000);
    expect(asked).toEqual([{ texts: ["Marées"], to: "en", from: "fr" }]);
    expect(at("a").textContent).toBe("Tides");
    expect(now()).toMatchObject({ from: "fr", to: "en", show: "translated", begun: true, busy: false });
    at("b").classList.remove("far"); document.dispatchEvent(new Event("scroll")); await run(1000);
    expect(at("b").textContent).toBe("Low tide");
  });
  it("asks for repeated words once, and for nothing it has already", async () => {
    show(`<p>Marées</p><ul><li>Marées</li><li>Prix</li></ul>`);
    await startTranslate(T); await run(1500);
    expect(sent()).toEqual(["Marées", "Prix"]);
    await stopTranslate(T);
    expect(document.body.textContent).toBe("MaréesMaréesPrix");
    await startTranslate(T); await run(1500);
    expect(document.body.textContent).toBe("TidesTidesPrices");
    expect(asked).toHaveLength(1);
  });
  it("shows the original at once, uses a late answer only when the person comes back, and never asks meanwhile", async () => {
    show(`<p id="a">Marées</p>`); let let_go = () => {};
    answer = (r) => new Promise((ok) => { let_go = () => ok(say(r)); });
    await startTranslate(T); await run(100);
    expect(now()?.busy).toBe(true);
    await showTranslation(T, "original"); let_go(); await run(3000);
    expect([at("a").textContent, now()?.show, now()?.busy]).toEqual(["Marées", "original", false]);
    await translateNow(T); await run(1500);
    expect(at("a").textContent).toBe("Tides");
    expect(asked).toHaveLength(1);
  });
  it("asks at most twice at once", async () => {
    show(Array.from({ length: 60 }, (_, i) => `<p>Phrase ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))} longue</p>`).join(""));
    answer = () => new Promise(() => {});
    await startTranslate(T); await run(5000);
    expect(asked).toHaveLength(2);
    expect(asked[0]?.texts.length).toBeLessThan(asked[1]?.texts.length ?? 0);
  });
  it("keeps a passage whose number changed, or that the model lost, after one more try, and can point to it", async () => {
    show(`<p id="a">Le phare a été réparé en 1954.</p><p id="b">Les mouettes ne lisent pas les panneaux.</p><p id="c">Marées</p>`);
    await startTranslate(T); await run(6000);
    expect([at("a").textContent, at("b").textContent, at("c").textContent]).toEqual(["Le phare a été réparé en 1954.", "Les mouettes ne lisent pas les panneaux.", "Tides"]);
    expect(now()?.kept).toEqual({ number: 1, lost: 1, long: 0 });
    expect(sent().filter((s) => s.startsWith("Le phare"))).toHaveLength(2);
    expect(await showKept(T)).toEqual({ at: 1, of: 2 });
  });
  it("stops to ask before a long page costs more than expected, and goes on when told to", async () => {
    const long = (i: number) => `<p>${`Mot${String.fromCharCode(97 + i)} `.repeat(500)}</p>`;
    show(Array.from({ length: 26 }, (_, i) => long(i)).join(""));
    await startTranslate(T); await run(60_000);
    const before = sent().join("").length;
    expect(now()).toMatchObject({ paused: true, busy: false });
    expect(before).toBeLessThanOrEqual(PAGE_CHARS);
    keepGoing(T); await run(60_000);
    expect(sent().join("").length).toBeGreaterThan(before);
    expect(now()?.paused).toBe(false);
  });
  it("translates all of it only when asked", async () => {
    show(`<p>Marées</p><p id="b" class="far">Marée basse</p>`);
    await startTranslate(T); await run(1000);
    translateAll(T); await run(2000);
    expect(at("b").textContent).toBe("Low tide");
    expect(ALL_CHARS).toBeGreaterThan(PAGE_CHARS);
  });
  it("remembers the language chosen on the bar, not one it guessed", async () => {
    show("<p>Marées</p>");
    await startTranslate(T); await run(500);
    expect(settings.peek().translateTo).toBe("");
    await startTranslate(T, { to: "de" }); await run(500);
    expect([settings.peek().translateTo, recentLanguages.value]).toEqual(["de", ["de"]]);
    expect(asked.at(-1)).toMatchObject({ to: "de" });
    expect(document.querySelector("p")?.getAttribute("lang")).toBe("de");
  });
  it("tells how to see the original once, on this device, and not again", async () => {
    show("<p>Marées</p>");
    await startTranslate(T); await run(1500);
    expect(now()?.tip).toBe(true);
    expect(saved.at(-1)).toMatchObject({ tip: true });
    await stopTranslate(T); await startTranslate(T); await run(1500);
    expect(now()?.tip).toBe(false);
  });
});

describe("when it can't", () => {
  it("says each reason in a sentence, with one next step", async () => {
    show("<p id=a>Marées</p>");
    const fail = async (e: unknown) => { answer = () => Promise.reject(e); await startTranslate(T); await run(1500); return now()?.problem; };
    expect(await fail(new MiniApiError("not_found", "No model"))).toEqual({ text: "Translating needs an AI model. Add one in Settings › Agent › Models.", step: { do: "models", label: "Open Models" } });
    expect(await fail(new MiniApiError("network_error", "x"))).toMatchObject({ text: expect.stringContaining("offline"), step: { do: "retry" } });
    expect(await fail(new MiniApiError("denied_by_rule", "Your organisation doesn't allow this model."))).toEqual({ text: "Your organisation doesn't allow this model." });
    expect(await fail(new Error("boom"))).toEqual({ text: "Your model couldn't translate this.", step: { do: "retry", label: "Try again" } });
    expect(at("a").textContent).toBe("Marées");
    const calls = asked.length; await run(20_000); expect(asked).toHaveLength(calls);
    answer = async (r) => say(r); await takeStep(T, "retry", () => {}); await run(1500);
    expect(at("a").textContent).toBe("Tides");
  });
  it("asks before translating a page that is in that language already", async () => {
    show("<p id=a>Marées</p>", "en-US");
    await startTranslate(T); await run(1500);
    expect(asked).toEqual([]);
    expect(now()?.problem?.step?.do).toBe("anyway");
    await takeStep(T, "anyway", () => {}); await run(1500);
    expect(asked).toEqual([{ texts: ["Marées"], to: "en" }]);
  });
  it("says so when there are no words, the page says no, or they are in a frame", async () => {
    show("<img alt='x'>"); await startTranslate(T); await run(6000);
    expect(now()).toMatchObject({ busy: false, problem: { text: "There are no words to translate on this page." } });
    document.body.setAttribute("translate", "no"); show("<p>Bonjour</p>"); await startTranslate(T); await run(6000);
    expect(now()?.problem).toEqual({ text: expect.stringContaining("This page asks not to be translated.") });
    document.body.removeAttribute("translate");
  });
  it("says so when the page can't be read", async () => {
    show("<p>Marées</p>"); scripts.mockImplementation(() => Promise.reject(new MiniApiError("unsupported_role", "This page can't be read in the browser preview.")));
    await startTranslate(T);
    expect(now()?.problem).toEqual({ text: "This page can't be read in the browser preview." });
  });
});

describe("where it never works", () => {
  it("does nothing on a private tab, an agent's tab, a page of Mini's own, or with the switch off", async () => {
    show("<p>Marées</p>");
    for (const t of [tab({ private: true }), tab({ agent: true }), tab({ url: "mini://newtab" })]) { front(t); await startTranslate(T); startWatching(); await run(1500); }
    front(tab()); settings.value = { ...settings.peek(), labsTranslate: false }; await startTranslate(T); await run(1500);
    expect([asked, translations.value, translateOffer.value]).toEqual([[], {}, null]);
    expect(scripts).not.toHaveBeenCalled();
  });
  it("puts the page back and forgets everything when the switch goes off", async () => {
    show("<p id=a>Marées</p>"); await startTranslate(T); await run(1500);
    expect(at("a").textContent).toBe("Tides");
    settings.value = { ...settings.peek(), labsTranslate: false }; await run(10);
    expect([at("a").textContent, now()]).toEqual(["Marées", undefined]);
    settings.value = { ...settings.peek(), labsTranslate: true }; await startTranslate(T); await run(1500);
    expect(asked).toHaveLength(2);
  });
  it("is quiet while another tab is in front, and goes on when the person is back", async () => {
    show("<p>Marées</p>"); await startTranslate(T); await run(1500);
    front(tab(), false); await run(2000); scripts.mockClear(); await run(10_000);
    expect(scripts).not.toHaveBeenCalled();
    const p = document.createElement("p"); p.textContent = "Prix"; document.body.append(p);
    front(tab()); await run(1500);
    expect(p.textContent).toBe("Prices");
  });
  it("ends with the document, and with the tab's page", async () => {
    show("<p>Marées</p>"); await startTranslate(T); await run(1500);
    scripts.mockImplementation(() => Promise.resolve(null)); page({ loadStart: 2 }); await run(1500);
    expect(now()).toBeUndefined();
    scripts.mockImplementation(inPage);
    show("<p>Marées</p>"); await startTranslate(T); await run(1500);
    page({ wvId: "w2" }); await run(10);
    expect(now()).toBeUndefined();
  });
  it("does not lose a page over one empty answer from the engine", async () => {
    show("<p id=a>Marées</p>"); await startTranslate(T); await run(1500);
    scripts.mockImplementationOnce(() => Promise.resolve(null)); await run(3000);
    expect(now()?.begun).toBe(true);
    await showTranslation(T, "original");
    expect(at("a").textContent).toBe("Marées");
  });
  it("puts nothing into another page when the answer comes late", async () => {
    show("<p id=a>Marées</p>"); let let_go = () => {};
    answer = (r) => new Promise((ok) => { let_go = () => ok(say(r)); });
    await startTranslate(T); await run(100);
    page({ wvId: "w2" }); await run(10); scripts.mockClear();
    let_go(); await run(1000);
    expect(scripts.mock.calls.filter(([, s]) => s.includes("Tides"))).toEqual([]);
  });
});

describe("the quiet offer", () => {
  it("names the page's language from its lang alone, once, and never translates by itself", async () => {
    show("<p>Marées</p>"); startWatching(); await run(5000);
    expect(translateOffer.value).toEqual({ tabId: T, from: "fr" });
    expect(scripts.mock.calls.map(([, s]) => s)).toEqual([expect.stringContaining('getAttribute("lang")')]);
    expect(asked).toEqual([]);
  });
  it("is not made for a language the person reads, or one they closed it for", async () => {
    show("<p>x</p>", "ta"); startWatching(); await run(100);
    expect(translateOffer.value).toBeNull();
    show("<p>x</p>", "fr"); page({ loadStart: 2 }); await run(100);
    expect(translateOffer.value?.from).toBe("fr");
    dismissOffer(); await run(0);
    expect(saved.at(-1)).toMatchObject({ quiet: ["fr"] });
    page({ loadStart: 3 }); await run(100);
    expect(translateOffer.value).toBeNull();
  });
  it("keeps what another window saved meanwhile: a language closed for good there is not offered again", async () => {
    show("<p>Marées</p>"); await startTranslate(T); await run(1500);
    // Another window of the Browser: the person closed the offer for Italian there.
    kv.value = { quiet: ["it"], recent: ["ta"], tip: true };
    await startTranslate(T, { to: "de" }); await run(1500);
    expect(kv.value).toEqual({ quiet: ["it"], recent: ["de", "ta"], tip: true });
    await stopTranslate(T);
    show("<p>x</p>", "it"); page({ loadStart: 2 }); await run(100);
    expect(translateOffer.value).toBeNull();
  });
  it("loses nothing that is kept when it could not be read at the start", async () => {
    kv.value = { quiet: ["it"], recent: ["ta"] };
    unread = 1;
    show("<p>Marées</p>"); await startTranslate(T, { to: "de" }); await run(1500);
    expect(kv.value).toEqual({ quiet: ["it"], recent: ["de", "ta"], tip: true });
  });
  it("goes when the person goes to another tab, and is there again when they come back", async () => {
    show("<p>x</p>"); startWatching(); await run(100); front(tab(), false);
    expect(translateOffer.value).toBeNull();
    front(tab(), true); await run(100);
    expect(translateOffer.value?.from).toBe("fr");
  });
});
