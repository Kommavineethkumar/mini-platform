// Fill in your details, the live half (details.ts): when the offer shows and when no page is asked at all, where the details are
// kept, and one fill from the look to the Undo on a made-up page.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { box, filled, inPage, layOut, openPage } from "./test-support/detailsPages";

type T = { id: string; url: string; private?: boolean; agent?: boolean };
const store = new Map<string, unknown>(), commands: ((c: { name: string; args?: unknown }) => void)[] = [];
const toast = vi.fn(), toastError = vi.fn(), evalIn = vi.fn(async (_id: string, script: string): Promise<unknown> => inPage(script));
const pages = signal<Record<string, Record<string, unknown>>>({}), visible = signal(true), cover = signal(false);
const tabs = signal<{ tabs: T[]; activeId: string }>({ tabs: [], activeId: "t" }), settings = signal<Record<string, unknown>>({});
const context = { workspace: "local:a" };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
vi.mock("./mini", () => ({ mini: {
  context, ui: { toast, toastError }, on: (e: string, f: (c: { name: string }) => void) => { if (e === "command") commands.push(f); return () => {}; },
  kv: {
    get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); }, delete: async (k: string) => { store.delete(k); }, invalidate: () => {},
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (!same(store.get(k), was)) return false; if (next === undefined) store.delete(k); else store.set(k, next); return true; },
  },
} }));
vi.mock("./pages", () => ({ pages, visible, cover, evalIn, answersScripts: () => true }));
vi.mock("./state", () => ({ tabs, settings, activeTab: { get value() { return tabs.value.tabs.find((t) => t.id === tabs.value.activeId) ?? null; }, peek: () => tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId) ?? null } }));

const D = await import("./details"), G = await import("./detailsGate"), { emptySet } = await import("./core/details");
const sam = { ...emptySet("s", "Home", "US"), given: "Sam", family: "Reyes", email: "sam@harbour.example", phone: "(555) 123-4567", street: "742 Evergreen Terrace", more: "Apt 4", postcode: "97403", city: "Springfield", region: "Oregon" };
const at = (url: string, x: Partial<T> = {}, page: Record<string, unknown> = {}) => { tabs.value = { tabs: [{ id: "t", url, ...x }], activeId: "t" }; pages.value = { t: { wvId: "w", loadStart: 1, ...page } }; };
const press = (label: string) => { for (const f of commands) f({ name: "toast.action", args: { action: label } }); };
let undoLayout = () => {};
beforeEach(() => {
  undoLayout = layOut(); store.clear(); commands.length = 0; toast.mockClear(); toastError.mockClear(); evalIn.mockClear();
  settings.value = { labsDetails: true, linkSafety: true }; context.workspace = "local:a"; visible.value = true; cover.value = false;
  D.detailsTuning.settleMs = 1; at("https://shop.example/checkout");
});
afterEach(() => { undoLayout(); D.resetDetails(); document.body.replaceChildren(); });

describe("the offer", () => {
  const offered = async () => { await D.checkField(); return G.detailsOffer.value?.host ?? null; };
  it("shows while a field asks for a detail, and goes when another field has focus", async () => {
    openPage("signup");
    expect(await offered()).toBeNull();
    box("town").focus(); expect(await offered()).toBe("shop.example");
    for (const other of ["ssn", "dob", "username", "pw"]) { box(other).focus(); expect([other, await offered()]).toEqual([other, null]); }
  });
  it("asks nothing of a private tab, an Agent's tab, a plain http page, a page that loads, or one Mini warns about", async () => {
    openPage("signup"); box("town").focus();
    const cases: [string, Partial<T>, Record<string, unknown>][] = [
      ["https://shop.example/", { private: true }, {}], ["https://shop.example/", { agent: true }, {}], ["http://shop.example/", {}, {}], ["mini://newtab", {}, {}],
      ["https://shop.example/", {}, { loading: true }], ["https://shop.example/", {}, { failed: "gone" }], ["https://xn--pypal-4ve.com/", {}, {}],
    ];
    for (const [url, tab, page] of cases) { at(url, tab, page); expect([url, await offered()]).toEqual([url, null]); }
    at("https://shop.example/"); cover.value = true; expect(await offered()).toBeNull();
    cover.value = false; settings.value = { labsDetails: false }; expect(await offered()).toBeNull();
    expect(evalIn).not.toHaveBeenCalled();
  });
  it("drops an answer that comes after the page has moved on", async () => {
    openPage("signup"); box("town").focus();
    evalIn.mockImplementationOnce(async (_id, s) => { const v = inPage(s); pages.value = { t: { wvId: "w", loadStart: 2 } }; return v; });
    expect(await offered()).toBeNull();
  });
  it("is quiet after Not now: on this page with details, everywhere before there are any", async () => {
    openPage("signup"); box("town").focus();
    await D.saveSet(sam);
    expect(await offered()).toBe("shop.example");
    D.dismissDetails("t"); expect(await offered()).toBeNull();
    at("https://other.example/"); expect(await offered()).toBe("other.example");
    await D.removeSet("s"); D.dismissDetails("t");
    await vi.waitFor(() => expect(store.get("browser.details")).toEqual({ sets: [], quiet: true }));
    at("https://third.example/"); expect(await offered()).toBeNull();
    await D.saveSet(sam); expect(await offered()).toBe("third.example");
  });
});

describe("what is kept", () => {
  it("reads the details only while something shows them, and leaves no key behind when the last set goes", async () => {
    await D.saveSet(sam);
    expect(D.keptDetails.value).toBeNull();
    const use = D.useKept(); expect(await use.ready).toBe(true);
    expect(D.keptDetails.value?.sets).toEqual([sam]);
    use.done(); expect(D.keptDetails.value).toBeNull();
    await D.removeSet("s"); expect(store.has("browser.details")).toBe(false);
  });
  it("writes over what another window kept since, and nothing into another workspace", async () => {
    await D.saveSet(sam);
    store.set("browser.details", { sets: [sam, { ...sam, id: "other", label: "Work" }] });
    expect(await D.saveSet({ ...sam, city: "Salem" })).toBe(true);
    expect((store.get("browser.details") as { sets: { id: string; city: string }[] }).sets.map((s) => [s.id, s.city])).toEqual([["s", "Salem"], ["other", "Springfield"]]);
    const late = D.saveSet({ ...sam, id: "x" }); context.workspace = "local:b";
    expect(await late).toBe(false);
  });
  it("says so when the switch goes off, and deletes them only on a press", async () => {
    D.startDetails(); await D.saveSet(sam);
    settings.value = { labsDetails: false }; await D.stopDetails();
    expect(toast).toHaveBeenCalledWith("Your details are still kept on this device.", "Delete my details");
    expect(store.has("browser.details")).toBe(true);
    press("Delete my details");
    await vi.waitFor(() => expect(store.has("browser.details")).toBe(false));
  });
});

describe("one fill", () => {
  const look = async () => { const l = await D.lookAtForm("t"); if (!("form" in l)) throw new Error(l.why); return l.form; };
  it("fills the ticked lines alone, waits for the state the country brings, and Undo puts everything back", async () => {
    D.startDetails(); openPage("shop"); box("s_city").focus();
    D.detailsTuning.settleMs = 120;
    const form = await look(), plan = D.planOf(form, sam);
    await D.fillForm(form, sam, plan.rows.filter((r) => r.label !== "Phone"));
    expect(filled()).toEqual({ email: "sam@harbour.example", s_first: "Sam", s_last: "Reyes", s_country: "US", s_state: "OR", s_addr1: "742 Evergreen Terrace", s_addr2: "Apt 4", s_city: "Springfield", s_zip: "97403" });
    expect(toast).toHaveBeenLastCalledWith("Filled in 9 fields.", "Undo filling");
    press("Undo filling");
    await vi.waitFor(() => expect(toast).toHaveBeenLastCalledWith("Put back what was there."));
    expect(filled()).toEqual({});
  });
  it("puts in once more what the page forgot, and says what it won't take", async () => {
    openPage("strict"); D.detailsTuning.settleMs = 200;
    const form = await look();
    await D.fillForm(form, sam, D.planOf(form, sam).rows);
    expect(box("city").value).toBe("Springfield");
    expect(toast).toHaveBeenLastCalledWith("Filled in 4 fields.", "Undo filling");
    openPage("signup"); D.detailsTuning.settleMs = 1;
    box("town").addEventListener("input", (e) => { (e.target as HTMLInputElement).value = ""; });
    const next = await look();
    await D.fillForm(next, sam, D.planOf(next, sam).rows.filter((x) => /name|City/.test(x.label)));
    expect(toast).toHaveBeenLastCalledWith("Filled in 2 fields. This page didn't take city.", "Undo filling");
  });
  it("looks at the page once, before the list covers it", async () => {
    openPage("signup"); evalIn.mockClear();
    await D.openList({ tabId: "t", x: 1, y: 2 });
    expect(G.detailsPanel.value).toEqual({ tabId: "t", x: 1, y: 2 });
    const asked = evalIn.mock.calls.length;
    expect(await D.lookFor("t")).toHaveProperty("form"); expect(evalIn.mock.calls.length).toBe(asked);
    await D.lookFor("t"); expect(evalIn.mock.calls.length).toBeGreaterThan(asked);
  });
  it("fills nothing when the page changed after the list was drawn, and puts no value in what it says", async () => {
    openPage("signup"); const form = await look(), rows = D.planOf(form, sam).rows;
    pages.value = { t: { wvId: "w", loadStart: 2 } };
    await D.fillForm(form, sam, rows);
    expect(filled()).toEqual({}); expect(toast).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("The page changed before it could be filled. Try again.");
  });
  it("won't look at a page over plain http, one Mini warns about, an Agent's tab, or one with nothing to fill", async () => {
    openPage("signup");
    const why = async () => { const l = await D.lookAtForm("t"); return "why" in l ? l.why : "looked"; };
    at("http://shop.example/"); expect(await why()).toBe("unsafe");
    at("https://xn--pypal-4ve.com/"); expect(await why()).toBe("warned");
    at("https://shop.example/", { agent: true }); expect(await why()).toBe("gone");
    settings.value = { labsDetails: false }; at("https://shop.example/"); expect(await why()).toBe("gone");
    expect(evalIn).not.toHaveBeenCalled();
    settings.value = { labsDetails: true }; document.body.replaceChildren(); expect(await why()).toBe("none");
  });
  it("on a private tab fills when the person presses, and never starts a set from what was typed there", async () => {
    openPage("signup"); at("https://shop.example/", { private: true }); box("fname").value = "Sam"; box("town").value = "Springfield";
    const form = await look(); evalIn.mockClear();
    expect(await D.typedSet(form, "n", "Home")).toBeNull(); expect(evalIn).not.toHaveBeenCalled();
    at("https://shop.example/"); expect(await D.typedSet(await look(), "n", "Home")).toMatchObject({ given: "Sam", city: "Springfield" });
  });
});
