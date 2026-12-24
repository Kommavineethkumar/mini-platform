// @vitest-environment happy-dom
// "Sources in this note" with all of them at once: open the pages and PDFs, keep copies of the pages, and look for the quotes again,
// on the page and then in the copy. The Browser and Articles are played here; their side has its own tests.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { checkWords, checkedAll, phraseOf, type Checked } from "../src/sources/copies";

const mocks = vi.hoisted(() => ({ call: vi.fn(), openView: vi.fn() }));
vi.mock("@mini/sdk", async (real) => ({ ...(await real<typeof import("@mini/sdk")>()), mini: { call: mocks.call, invoke: vi.fn(), ui: { openView: mocks.openView }, on: () => () => {}, settings: {} } }));
import { useSourcesPanel } from "../src/sources/useSourcesPanel";

const AT = new Date(new Date().getFullYear(), 2, 3, 12).getTime(), DAY = new Date(AT).toLocaleDateString(undefined, { day: "numeric", month: "long" });
const web = (n: string, ...quotes: string[]) => `${quotes.map((q) => `> ${q}`).join("\n\n")}\n\n> — Source: [${n}](https://${n}.example/) · via Browser`;
const pdf = (n: string, p: number, q: string) => `> ${q}\n> — Source: ${n} · papers/${n}.pdf, page ${p} · via Reader`;
const host = document.createElement("div");
document.body.append(host);
const ref = <T,>(current: T) => ({ current });
const onOpen = vi.fn();
function Panel({ text, shared }: { text: string; shared?: boolean }) {
  const p = useSourcesPanel({ sel: { kind: "note", id: "n" }, draft: text, text, taRef: ref(null), previewRef: ref(null), composition: ref(null), fixed: false, shared, previewing: false, onInput: () => {}, onOpen });
  return <><button type="button" id="go" disabled={!p.start} onClick={p.start}>go</button>{p.sheet}</>;
}
const wait = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const open = async (text: string, shared?: boolean) => { await act(async () => { render(<Panel text={text} shared={shared} />, host); }); await act(async () => { host.querySelector<HTMLButtonElement>("#go")?.click(); }); await wait(); };
const sheet = () => document.querySelector<HTMLElement>(".mini-sheet");
const names = () => [...(sheet()?.querySelectorAll("button") ?? [])].map((b) => (b.textContent ?? "").trim());
const press = async (name: string) => { const b = [...(sheet()?.querySelectorAll("button") ?? [])].find((x) => (x.textContent ?? "").trim() === name); if (!b) throw new Error(`no "${name}" in ${names().join(" | ")}`); await act(async () => { b.click(); }); await wait(); };
const asked = (action: string) => mocks.call.mock.calls.filter(([a]) => a === action).map(([, input]) => input);
const said = () => sheet()?.querySelector(".sources-result")?.textContent;

const LIST = "articles.copies.list.v1", KEEP = "articles.copies.keep.v1", CHECK = "articles.copies.check.v1", OPEN = "browser.tabs.sources.v1";
let answers: Record<string, (input: { url: string }) => unknown>;
beforeEach(() => {
  vi.clearAllMocks();
  answers = { [LIST]: () => ({ copies: [] }), [KEEP]: () => ({ copy: { id: "p1", at: AT, missing: 0 } }), [OPEN]: () => ({ opened: 2, already: 0, group: "Harbour" }) };
  mocks.call.mockImplementation(async (action: string, input: { url: string }) => { const a = answers[action]; if (!a) throw Object.assign(new Error("no"), { code: "not_found" }); return a(input); });
});
afterEach(() => { render(null, host); vi.unstubAllGlobals(); });

describe("open them all", () => {
  const NOTE = `Harbour\n\n${web("tides", "one")}\n\n${web("walls", "two")}\n\n${pdf("a", 7, "seven")}\n\n${pdf("a", 3, "three")}\n\n${pdf("b", 2, "b two")}`;
  it("says how many first, opens the pages as a group in the background, and the PDFs one after another at their quote", async () => {
    await open(NOTE);
    expect(asked(OPEN)).toEqual([]);
    await press("Open 2 pages and 2 PDFs");
    expect(asked(OPEN)).toEqual([{ name: "Harbour", pages: [{ url: "https://tides.example/", title: "tides" }, { url: "https://walls.example/", title: "walls" }] }]);
    expect(onOpen).not.toHaveBeenCalled();
    expect(said()).toBe("2 pages opened in the Browser, in the group “Harbour”. Reader shows one PDF at a time.");
    await press("Open PDF 1 of 2");
    expect(onOpen.mock.calls).toEqual([[expect.objectContaining({ path: "papers/a.pdf", page: 3, quote: "three" })]]);
    await press("Open PDF 2 of 2");
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ path: "papers/b.pdf", page: 2, quote: "b two" }));
    expect(names()).toContain("Open 2 pages and 2 PDFs");
    await press("Show in Browser");
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ url: "https://tides.example/" }));
  });
  it("one PDF opens with the pages; without pages the first of several does", async () => {
    await open(`Harbour\n\n${web("tides", "one")}\n\n${pdf("a", 3, "three")}`); await press("Open 1 page and 1 PDF");
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "papers/a.pdf" }));
    render(null, host);
    await open(`Harbour\n\n${pdf("a", 3, "three")}\n\n${pdf("b", 1, "x")}`); await press("Open 2 PDFs");
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(names()).toContain("Open PDF 2 of 2");
  });
  it("says so without the Browser, and what was open already", async () => {
    delete answers[OPEN];
    await open(NOTE); await press("Open 2 pages and 2 PDFs");
    expect(said()).toContain("The Browser is not here");
    expect(names()).not.toContain("Show in Browser");
    render(null, host);
    answers[OPEN] = () => ({ opened: 0, already: 2, group: null });
    await open(NOTE); await press("Open 2 pages and 2 PDFs");
    expect(said()).toContain("The pages are open in the Browser already.");
  });
  it("above twelve it asks which, and opens only those", async () => {
    await open(`Many\n\n${Array.from({ length: 14 }, (_, i) => web(`s${i}`, `q${i}`)).join("\n\n")}`);
    await press("Open 14 pages…");
    expect(asked(OPEN)).toEqual([]);
    expect(names()).toContain("Open 12 pages");
    await act(async () => { sheet()?.querySelector<HTMLInputElement>(".sources-pick input")?.click(); });
    await press("Open 11 pages");
    expect((asked(OPEN)[0] as { pages: unknown[] }).pages).toHaveLength(11);
  });
});

describe("keep copies", () => {
  const NOTE = `Harbour\n\n${web("tides", "one", "two")}\n\n${web("walls", "three")}\n\n${pdf("a", 3, "x")}`;
  it("opening the panel keeps nothing and reads no site; a press keeps every page that has none, and says which it could not", async () => {
    answers[KEEP] = ({ url }) => (url.includes("walls") ? { copy: null, stop: "sign_in" } : { copy: { id: "p1", at: AT, missing: 0 } });
    await open(NOTE);
    expect(mocks.call.mock.calls.map(([a]) => a)).toEqual([LIST]);
    expect([...(sheet()?.querySelectorAll(".sources-copy > span") ?? [])].map((e) => e.textContent)).toEqual(["No copy", "No copy"]);
    await press("Keep copies");
    expect(asked(KEEP)).toEqual([{ url: "https://tides.example/", quotes: ["one", "two"] }, { url: "https://walls.example/", quotes: ["three"] }]);
    expect(names()).toContain(`Copy kept ${DAY}`);
    expect(sheet()?.textContent).toContain("The site did not let Mini read it. It may need you to sign in. Open it and choose Read later there");
    expect(said()).toBe("1 copy kept. 1 could not be kept, and each one says why.");
    await press(`Copy kept ${DAY}`);
    expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.articles", view: "main", slot: "pane", params: { saved: "p1", find: "\"one\"" } });
  });
  it("keeps one, says when a quote is not in the copy, and puts a newer one in its place on a press", async () => {
    answers[LIST] = () => ({ copies: [{ url: "https://tides.example/", id: "p1", at: AT, missing: 1 }] });
    await open(NOTE);
    expect(sheet()?.textContent).toContain("1 of your 2 quotes is not in it.");
    await press("Keep a newer copy");
    expect(asked(KEEP)).toEqual([{ url: "https://tides.example/", quotes: ["one", "two"], newer: true }]);
    await press("Keep a copy");
    expect(asked(KEEP)).toHaveLength(2);
    expect(names()).not.toContain("Keep copies");
  });
  it("offline nothing is asked for and it says so", async () => {
    await open(NOTE);
    vi.stubGlobal("navigator", { onLine: false });
    await press("Keep copies");
    expect(asked(KEEP)).toEqual([]);
    expect(sheet()?.textContent).toContain("You are offline.");
  });
  it("without Articles there is no word of copies; a PDF on the web is offered to Reader instead", async () => {
    delete answers[LIST];
    await open(`Harbour\n\n${web("tides", "one")}\n\n> two\n> — Source: [Report](https://city.example/report.pdf) · via Browser`);
    expect(names().filter((n) => /cop(y|ies)|quotes$/i.test(n) && n !== "Copy sources")).toEqual([]);
    expect(sheet()?.textContent).not.toContain("No copy");
    await press("Get the PDF");
    expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.reader", view: "main", slot: "pane", params: { web: { url: "https://city.example/report.pdf", at: expect.any(Number) } } });
  });
  it("in a note others can open it says whose the copies are", async () => {
    await open(NOTE, true);
    expect(sheet()?.textContent).toContain("Copies are yours, on this device. Other people in this note do not get them.");
    render(null, host);
    await open(NOTE);
    expect(sheet()?.textContent).not.toContain("Copies are yours");
  });
  it("one quoted page is enough for the panel, one PDF is not", async () => {
    await open(`Harbour\n\n${web("tides", "one")}`);
    expect(names()).toContain("Keep copies");
    expect(names().some((n) => /^Open \d/.test(n))).toBe(false);
    render(null, host);
    await open(`Harbour\n\n${pdf("a", 3, "x")}`);
    expect(sheet()).toBeNull();
  });
});

describe("check the quotes", () => {
  it("looks on the pages, falls back to the copy and says so, and marks the quote that moved", async () => {
    answers[LIST] = () => ({ copies: [{ url: "https://tides.example/", id: "p1", at: AT, missing: 0 }] });
    answers[CHECK] = ({ url }) => (url.includes("tides") ? { page: { has: [true, false] }, copy: { id: "p1", at: AT, has: [true, true] } } : { page: { stop: "gone" } });
    await open(`Harbour\n\n${web("tides", "one", "two")}\n\n${web("walls", "three")}`);
    await press("Check the quotes");
    const text = sheet()?.textContent ?? "";
    expect(text).toContain(`1 quote is not on the page now. It is in your copy from ${DAY}.`);
    expect(text).toContain("There is no page at this address now. There is no copy to look in.");
    expect([...(sheet()?.querySelectorAll(".sources-found") ?? [])].map((e) => [e.parentElement?.textContent])).toEqual([["twoNot on the page now, in your copy"]]);
    expect(said()).toBe("1 quote still on its page, 1 only in your copy. 1 page could not be read.");
  });
  it("has words for each way it can end", () => {
    const day = () => "3 March", copy = (...has: boolean[]) => ({ id: "p", at: AT, has }), say = (c: Checked) => checkWords(c, day);
    expect(say({ page: [true] })).toBe("The quote is still on the page.");
    expect(say({ page: [true, true] })).toBe("All 2 quotes are still on the page.");
    expect(say({ page: [false], copy: copy(true) })).toBe("The quote is not on the page now. It is in your copy from 3 March.");
    expect(say({ page: [false, false], copy: copy(false, true) })).toBe("The quotes are not on the page now. 1 of 2 is in your copy from 3 March.");
    expect(say({ page: null, stop: "offline", copy: copy(true, true) })).toBe("You are offline. Try again when you have a connection. The quotes are in your copy from 3 March.");
    expect(say({ page: [false] })).toBe("The quote is not on the page now. There is no copy to look in.");
    expect(say({ page: null, stop: "gone", copy: copy(false) })).toBe("There is no page at this address now. The quote is not in your copy from 3 March either.");
    expect(say({ page: null, stop: "gone", copy: copy(true, false) })).toBe("There is no page at this address now. 1 of 2 quotes is in your copy from 3 March.");
    expect(phraseOf("The \u201chighest\u201d tide of  the year … 6.4 metres")).toBe('"tide of the year"');
    expect(checkedAll([{ page: null, stop: "gone" }])).toBe("No page could be read. Each one says why.");
  });
});
