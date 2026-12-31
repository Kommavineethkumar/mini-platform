// Keep what you type, the live half (typed.ts): which tabs are read at all, what is stored and when it goes, and one text from the
// first letter to being put back, on the made-up pages of test-pages/typed.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { area, byPerson, eraseAll, inPage, layOutBoxes, openTypedPage, typeIn } from "./test-support/typedPages";

type T = { id: string; url: string; title: string; private?: boolean; agent?: boolean; profile?: string };
const store = new Map<string, unknown>(), heard = new Map<string, ((e: unknown) => void)[]>(), wvHeard: ((e: unknown) => void)[] = [];
const toast = vi.fn(), toastError = vi.fn(), evalIn = vi.fn(async (_id: string, script: string): Promise<unknown> => inPage(script));
const pages = signal<Record<string, Record<string, unknown>>>({}), visible = signal(true), cover = signal(false);
const tabs = signal<{ tabs: T[]; activeId: string }>({ tabs: [], activeId: "t" }), settings = signal<Record<string, unknown>>({});
const context = { workspace: "local:a" };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
vi.mock("./mini", () => ({ mini: {
  context, app: { id: "dev.mini.browser" }, ui: { toast, toastError }, on: (e: string, f: (x: unknown) => void) => { heard.set(e, [...(heard.get(e) ?? []), f]); return () => { heard.set(e, (heard.get(e) ?? []).filter((x) => x !== f)); }; },
  kv: {
    get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, invalidate: () => {},
    deleteMany: async (ks: string[]) => { for (const k of ks) store.delete(k); }, list: async (p: string) => [...store.keys()].filter((k) => k.startsWith(p)),
    getPrefix: async (p: string) => [...store].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (!same(store.get(k), was)) return false; store.set(k, next); return true; },
  },
} }));
vi.mock("./pages", () => ({ pages, visible, cover, evalIn, answersScripts: () => true }));
vi.mock("./webview", () => ({ wv: { onEvent: (f: (e: unknown) => void) => { wvHeard.push(f); return () => { wvHeard.splice(wvHeard.indexOf(f), 1); }; } } }));
let uids = 0;
vi.mock("./state", () => ({ uid: (p: string) => `${p}_${++uids}`, tabs, settings, dispatch: async () => {}, activeTab: { get value() { return tabs.value.tabs.find((t) => t.id === tabs.value.activeId) ?? null; }, peek: () => tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId) ?? null } }));

const D = await import("./typed"), G = await import("./typedGate"), { ENDED_MS, KEEP_MS } = await import("./core/typed");
const HERE = String(location.href), LONG = "We walked from hut to hut, and the last one was still open in October.";
const at = (x: Partial<T> = {}, page: Record<string, unknown> = {}) => { tabs.value = { tabs: [{ id: "t", url: HERE, title: "Three days", ...x }], activeId: "t" }; pages.value = { t: { wvId: "w", ...page } }; };
const rows = () => [...store].filter(([k]) => k.startsWith("browser.typed.")).map(([, v]) => v as { id: string; text: string; end?: { how: string }; quiet?: boolean; box: { label: string } });
/** The page loads again: a new document has none of the script's things. */
const reload = (name: string) => { for (const k of Object.getOwnPropertyNames(window)) if (k.startsWith("_mt")) inPage(`window[${JSON.stringify(k)}].stop()`); openTypedPage(name); };
const looks = async (n = 1) => { for (let i = 0; i < n; i++) { await D.tick("t"); await D.look(); } };
const keep = async (box = "comment", text = LONG) => { await looks(); typeIn(area(box), text); await looks(); await D.flush(); };
let undo = () => {};
beforeEach(async () => {
  undo = layOutBoxes(); store.clear(); heard.clear(); for (const f of [toast, toastError, evalIn]) f.mockClear(); evalIn.mockImplementation(async (_id, script) => inPage(script));
  settings.value = { labsTyped: true }; context.workspace = "local:a"; visible.value = true; cover.value = false; D.typedTuning.settleMs = 1; at(); await D.loadTypedForTests();
});
afterEach(() => { reload("thanks"); undo(); D.resetTyped(); document.body.replaceChildren(); });

describe("what is kept", () => {
  it("the words, the box and the page, one key for each box", async () => {
    openTypedPage("comment"); await keep();
    expect(rows()).toEqual([{ v: 1, id: expect.any(String), url: HERE, title: "Three days", box: { tag: "textarea", name: "comment", id: "c", label: "Add a comment", hint: "Be kind", nth: 0 }, at: expect.any(Number), len: LONG.length, text: LONG, sum: expect.any(Number) }]);
    typeIn(area("comment"), " Yes."); await looks(); await D.flush(); expect(rows().map((r) => r.text)).toEqual([`${LONG} Yes.`]);
  });
  it("asks nothing of a private tab, an Agent's tab, Mini's own pages, a failed page, or with the switch off", async () => {
    openTypedPage("comment");
    const cases: [Partial<T>, Record<string, unknown>, boolean?][] = [[{ private: true }, {}], [{ agent: true }, {}], [{ url: "mini://history" }, {}], [{}, { failed: "gone" }], [{}, { wvId: undefined }], [{}, {}, false]];
    for (const [tab, page, on = true] of cases) { settings.value = { labsTyped: on }; at(tab, page); await looks(2); typeIn(area("comment"), LONG); await looks(2); }
    expect(evalIn).not.toHaveBeenCalled(); expect(store.size).toBe(0);
  });
  it("not from a payment or a sign-in, not from a page that says it is another site, and no private key", async () => {
    for (const [name, box] of [["pay", "note"], ["signin", "message"], ["signin", "words"]] as const) { reload(name); await keep(box); expect([name, rows()]).toEqual([name, []]); }
    reload("job"); await keep("nino"); await keep("cover", `-----BEGIN PRIVATE KEY-----${LONG}`); expect(rows()).toEqual([]);
    at({ url: "https://else.example/" }); reload("comment"); await keep(); expect(rows()).toEqual([]);
  });
  it("goes when the form turns out to be a payment", async () => {
    openTypedPage("comment"); await keep(); expect(rows()).toHaveLength(1);
    const card = document.createElement("input"); card.name = "cardnumber"; card.setAttribute("autocomplete", "cc-number"); area("comment").form?.append(card);
    typeIn(area("comment"), " More."); await looks(); await D.flush(); expect(rows()).toEqual([]);
  });
});

describe("a page nobody types on", () => {
  it("is asked a quarter as often after half a minute, and as before once something is typed", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    openTypedPage("comment"); D.startTyped();
    const asks = async (ms: number) => { evalIn.mockClear(); await vi.advanceTimersByTimeAsync(ms); return evalIn.mock.calls.length; };
    await asks(3000); const first = await asks(7000);
    expect(first).toBeGreaterThanOrEqual(9);
    await asks(D.STILL_AFTER_MS);
    const still = await asks(14_000); expect(still).toBeGreaterThan(2); expect(still).toBeLessThanOrEqual(6);
    typeIn(area("comment"), LONG); await asks(D.POLL_MS * D.STILL_EACH + 100); await D.flush(); expect(rows().map((r) => r.text)).toEqual([LONG]);
    expect(await asks(7000)).toBeGreaterThanOrEqual(9);
    await D.stopTyped(); vi.useRealTimers();
  });
});

describe("coming back", () => {
  it("offers the words when the page is there again with an empty box, never fills by itself, and puts them back on the press", async () => {
    openTypedPage("comment"); await keep(); expect(G.typedOffer.value).toBeNull();
    reload("comment"); await looks(2);
    const offer = G.typedOffer.value; expect(offer?.offers.map((o) => [o.kept.box.label, o.box?.name])).toEqual([["Add a comment", "comment"]]);
    expect(JSON.stringify(offer)).not.toContain("hut to hut"); expect(area("comment").value).toBe("");
    expect(await D.putBack("t", offer?.offers.map((o) => o.kept.id) ?? [])).toBe(true);
    expect(area("comment").value).toBe(LONG); await looks(2); expect(G.typedOffer.value).toBeNull();
    typeIn(area("comment"), " Yes."); await looks(); await D.flush(); expect(rows().map((r) => r.text)).toEqual([`${LONG} Yes.`]);
  });
  it("goes on where it was when the person goes back and the page is there as they left it", async () => {
    openTypedPage("comment"); await keep(); const name = Object.getOwnPropertyNames(window).find((k) => k.startsWith("_mt")) ?? "", first = (window as unknown as Record<string, unknown>)[name], was = [...document.body.childNodes];
    const swap = (api: unknown) => Object.defineProperty(window, name, { value: api, configurable: true, enumerable: false });
    byPerson(area("comment").form as Element, "submit"); await looks(); delete (window as unknown as Record<string, unknown>)[name]; openTypedPage("thanks"); await looks(2); await vi.waitFor(() => expect(rows()[0]?.end?.how).toBe("sent"));
    document.body.replaceChildren(...was); swap(first); await looks(3); expect(G.typedOffer.value).toBeNull();
    typeIn(area("comment"), " Yes."); await looks(); await D.flush(); expect(rows().map((r) => r.text)).toEqual([`${LONG} Yes.`]);
  });
  it("offers them again when the page empties its box, for every box of a form", async () => {
    openTypedPage("job"); await keep("cover"); await keep("why", `Because of the ferns. ${LONG}`);
    area("cover").value = ""; area("why").value = ""; await looks(2);
    expect(G.typedOffer.value?.offers.map((o) => o.kept.box.label)).toEqual(["Cover letter *", "Why this garden?"]);
    expect(await D.putBack("t", G.typedOffer.value?.offers.map((o) => o.kept.id) ?? [])).toBe(true); expect([area("cover").value, area("why").value]).toEqual([LONG, `Because of the ferns. ${LONG}`]);
  });
  it("puts words into an editor that keeps its own copy", async () => {
    openTypedPage("editor"); await looks(); const ed = () => document.querySelector(".ed") as HTMLElement;
    typeIn(ed().firstElementChild as HTMLElement, LONG); await new Promise((r) => setTimeout(r, 300)); await looks(); await D.flush(); expect(rows()[0]).toMatchObject({ text: LONG, box: { label: "Your review" } });
    reload("editor"); await looks(2); const id = G.typedOffer.value?.offers[0]?.kept.id ?? "";
    // The test document has no way to type into an editor: what a page doesn't take is said, and the words stay.
    expect(await D.putBack("t", [id])).toBe(false); expect(toastError).toHaveBeenCalledWith(expect.stringContaining("didn't take the words")); expect(rows()).toHaveLength(1);
  });
  it("says a box is missing only after a few looks, and not when the page shows the words", async () => {
    openTypedPage("comment"); await keep(); reload("thanks"); await looks(3); expect(G.typedOffer.value).toBeNull(); await looks(4); expect(G.typedOffer.value?.offers[0]).not.toHaveProperty("box");
    reload("comment"); const d = document.createElement("p"); d.textContent = LONG; document.body.append(d); await looks(7); expect(G.typedOffer.value).toBeNull();
  });
  it("not now puts it aside for good; the list still has it", async () => {
    openTypedPage("comment"); await keep(); reload("comment"); await looks(2); D.notNow(G.typedOffer.value?.offers ?? []); await vi.waitFor(() => expect(rows()[0]?.quiet).toBe(true));
    reload("comment"); await looks(7); expect(G.typedOffer.value).toBeNull(); expect(await D.readTyped()).toHaveLength(1);
  });
  it("not on another page, in another profile, or in a second tab while the words are in the first", async () => {
    openTypedPage("comment"); await keep();
    tabs.value = { tabs: [...tabs.value.tabs, { id: "u", url: HERE, title: "" }], activeId: "u" }; pages.value = { ...pages.value, u: { wvId: "w2" } }; await D.tick("u"); await D.look(); expect(G.typedOffer.value).toBeNull();
    reload("comment"); at({ profile: "project-x" }); await looks(7); expect(G.typedOffer.value).toBeNull();
  });
});

describe("when it goes", () => {
  it("an hour after the form was sent and the page moved on; until then it is offered, in case it failed", async () => {
    openTypedPage("comment"); await keep(); byPerson(area("comment").form as Element, "submit"); for (const f of wvHeard) f({ id: "w", event: "loading", loading: true }); await vi.waitFor(() => expect(rows()).toHaveLength(1)); await looks();
    expect(rows()[0]?.end).toBeUndefined(); reload("comment"); await looks(2); await vi.waitFor(() => expect(rows()[0]?.end?.how).toBe("sent"));
    expect(G.typedOffer.value?.offers).toHaveLength(1);
    vi.useFakeTimers({ now: Date.now() + ENDED_MS, toFake: ["Date"] }); await D.loadTypedForTests(); expect(rows()).toEqual([]); vi.useRealTimers();
  });
  it("sent by the page itself, or cleared by the person: an hour in the list, and not offered", async () => {
    openTypedPage("comment"); await keep("reply"); byPerson(document.querySelector("#quick button") as Element, "click"); byPerson(document.getElementById("quick") as Element, "submit"); await looks(2);
    await keep("comment"); eraseAll(area("comment")); await looks(2); await D.flush();
    expect(rows().map((r) => r.end?.how).sort()).toEqual(["cleared", "sent"]); reload("comment"); await looks(7); expect(G.typedOffer.value).toBeNull();
  });
  it("after 14 days, with the history of its page, its site, its profile or its time, and all of it with the switch", async () => {
    const row = (id: string, x: Record<string, unknown> = {}) => store.set(`browser.typed.${id}`, { v: 1, id, url: "https://shop.example/a", title: "", box: { tag: "textarea" }, at: Date.now(), text: LONG, ...x });
    row("old", { at: Date.now() - KEEP_MS }); row("a"); row("b", { url: "https://www.shop.example/b", at: Date.now() - 9_000 }); row("c", { url: "https://b.example/", profile: "project-x" }); await D.loadTypedForTests();
    const left = () => rows().map((r) => r.id); expect(left()).toEqual(["a", "b", "c"]);
    await G.forgetTyped({ since: Date.now() - 1_000, pages: ["https://b.example/#x"] }); expect(left()).toEqual(["a", "b"]);
    await G.forgetTyped({ origins: ["https://b.example"] }); await G.forgetTyped({ profile: "project-x" }); expect(left()).toEqual(["a", "b"]);
    await G.forgetTyped({ pages: ["https://shop.example/a"] }); expect(left()).toEqual(["b"]); await G.forgetTyped({ origins: ["https://shop.example"] }); expect(left()).toEqual([]);
    row("d"); store.set("browser.typedOff", { "a.example": true }); D.startTyped(); settings.value = { labsTyped: false }; await D.stopTyped();
    expect([...store.keys()]).toEqual(["browser.typedOff"]);
  });
  it("one deleted by hand comes back with the toast's button", async () => {
    D.startTyped(); openTypedPage("comment"); await keep(); const [k] = (await D.readTyped()) ?? []; if (!k) throw new Error("nothing kept");
    await D.removeOne(k); expect(rows()).toEqual([]); expect(toast).toHaveBeenCalledWith("Deleted what you typed.", D.BACK_LABEL);
    for (const f of heard.get("command") ?? []) f({ name: "toast.action", args: { action: "Undo filling" } }); await D.flush(); expect(rows()).toEqual([]);
    for (const f of heard.get("command") ?? []) f({ name: "toast.action", args: { action: D.BACK_LABEL } }); await D.flush(); expect(rows().map((r) => r.text)).toEqual([LONG]);
  });
  it("this site off: what it has is deleted, and nothing typed there is read again until it is on", async () => {
    openTypedPage("comment"); await keep(); expect(await D.setTypedHere(HERE, false)).toBe(true); expect(rows()).toEqual([]); expect(D.typedHere(HERE)).toBe(false);
    evalIn.mockClear(); typeIn(area("comment"), LONG); await looks(2); expect(evalIn).not.toHaveBeenCalled();
    await D.setTypedHere(HERE, true); await looks(2); typeIn(area("comment"), LONG); await looks(2); await D.flush(); expect(rows()).toHaveLength(1);
  });
  it("another workspace has its own, and the host's word that history went is heard", async () => {
    D.startTyped(); openTypedPage("comment"); await vi.waitFor(async () => { await keep(); expect(rows()).toHaveLength(1); });
    store.clear(); for (const f of heard.get("storage.changed") ?? []) f({ prefix: "browser.typed." }); await vi.waitFor(() => expect(D.typedKept.value.size).toBe(0));
    context.workspace = "local:b"; typeIn(area("comment"), " More."); await D.tick("t"); expect(rows()).toEqual([]);
  });
});
