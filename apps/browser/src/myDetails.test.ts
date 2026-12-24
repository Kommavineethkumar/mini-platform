// @vitest-environment node
// "Fill in with my details", the live half: which pages it is offered on, what is refused, what is stored, and Undo.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { store, evalIn } = vi.hoisted(() => ({ store: new Map<string, unknown>(), evalIn: vi.fn() }));
vi.mock("./mini", () => ({ mini: { context: {}, kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); } } } }));
vi.mock("./state", async () => { const { signal } = await import("@preact/signals"); return { tabs: signal({ tabs: [] }), activeTab: signal(null) }; });
vi.mock("./pages", async () => { const { signal } = await import("@preact/signals"); return { pages: signal({}), evalIn, engineInfoOfTab: () => undefined }; });
vi.mock("./integrations", async () => {
  const { tabs } = await import("./state");
  const { pages } = await import("./pages");
  const capturePageActionSource = (tabId: string) => {
    const t = tabs.value.tabs.find((x) => x.id === tabId), p = pages.value[tabId];
    return t && { tabId, url: t.url, private: !!t.private, wvId: p?.wvId, loading: !!p?.loading, loadCompletion: p?.loadCompletion };
  };
  return { capturePageActionSource, isCurrentPageActionSource: (s: { tabId: string }) => JSON.stringify(capturePageActionSource(s.tabId)) === JSON.stringify(s) };
});

import { newSet, type DetailSet } from "./core/formDetails";
import { planFill } from "./core/formFields";
import { fillRows, isSafeToFill, lastFillOn, loadDetails, preferSet, preferredSet, readForm, saveDetails, undoFill } from "./myDetails";
import { formFound, lookForForm, offersFill } from "./myDetailsOffer";
import { pages } from "./pages";
import { tabs } from "./state";

const ann: DetailSet = { ...newSet("a", "Home"), given: "Ann", family: "Lee", email: "ann@example.com", city: "Leeds", region: "Kent", country: "GB" };
const URL_ = "https://shop.example/pay";
const f = (over: Record<string, unknown>) => ({ key: String(over.name), tag: "input", type: "text", autocomplete: "", id: "", label: "", placeholder: "", max: 0, filled: false, seen: true, off: false, form: 0, preset: -1, options: [], ...over });
let answer: unknown;
const open = (url = URL_, extra: object = {}, page: object = {}) => {
  tabs.value = { tabs: [{ id: "t", url, title: "", ...extra }] } as unknown as typeof tabs.value;
  pages.value = { t: { wvId: "w1", loading: false, loadCompletion: 1, ...page } };
  return tabs.value.tabs[0];
};
const pageOf = () => pages.value.t;

beforeEach(() => {
  store.clear(); formFound.value = null;
  answer = { url: URL_, lang: "en", at: -1, fields: [f({ name: "name" }), f({ name: "email" })] };
  evalIn.mockReset().mockImplementation(async (_: string, script: string) => (script.includes("var orders=") ? { held: false, done: [{ key: "email", now: "ann@example.com", was: -1 }] } : script.includes("var items=") ? { emptied: 1, left: 0 } : answer));
});

describe("where it is offered", () => {
  it("after one look at a page with a form, for that load of that page only", async () => {
    const t = open();
    expect(offersFill(t, pageOf())).toBe(false);
    await lookForForm(t);
    expect(evalIn).toHaveBeenCalledTimes(1);
    expect(offersFill(t, pageOf())).toBe(true);
    expect(offersFill(t, { ...pageOf(), loadCompletion: 2 })).toBe(false);
    expect(offersFill(t && { ...t, url: "https://shop.example/other" }, pageOf())).toBe(false);
  });
  it("in a private tab too, as a saved login is", async () => { const t = open(URL_, { private: true }); await lookForForm(t); expect(offersFill(t, pageOf())).toBe(true); });
  it.each([["an agent's tab", URL_, { agent: true }, {}], ["a page of Mini's own", "mini://history", {}, {}], ["a page that is loading", URL_, {}, { loading: true }], ["a page that failed", URL_, {}, { failed: "x" }]])("never on %s, which is not even looked at", async (_, url, extra, page) => {
    const t = open(url, extra, page);
    await lookForForm(t);
    expect(evalIn).not.toHaveBeenCalled();
    expect(offersFill(t, pageOf())).toBe(false);
  });
  it("not without two details to fill in, and not when the page does not answer", async () => {
    const t = open();
    answer = { url: URL_, fields: [f({ name: "email" }), f({ name: "q" })] };
    await lookForForm(t);
    expect(offersFill(t, pageOf())).toBe(false);
    evalIn.mockRejectedValue(new Error("no"));
    await lookForForm(t);
    expect(formFound.value).toBeNull();
  });
});

describe("what is refused", () => {
  it.each(["https://x.example/", "http://localhost:3000/", "http://127.0.0.1:19062/a", "http://[::1]/", "http://app.localhost/"])("%s may be filled in", (u) => expect(isSafeToFill(u)).toBe(true));
  it.each(["http://x.example/", "http://192.168.1.2/", "http://localhost.example.com/", "http://127.0.0.1.example.com/", "file:///a.html", "mini://history", "", "data:text/html,x"])("%s may not", (u) => expect(isSafeToFill(u)).toBe(false));
  it("an insecure page and an agent's tab are not read", async () => {
    open("http://x.example/");
    expect((await readForm("t")).state).toBe("insecure");
    open(URL_, { agent: true });
    expect((await readForm("t")).state).toBe("failed");
    expect((await readForm("gone")).state).toBe("gone");
    expect(evalIn).not.toHaveBeenCalled();
  });
  it("a page that moved on after it was read is not filled in", async () => {
    open();
    const r = await readForm("t");
    if (r.state !== "ready") throw new Error(r.state);
    pages.value = { t: { wvId: "w1", loading: false, loadCompletion: 2 } };
    evalIn.mockClear();
    expect((await fillRows(r, planFill(r.form, ann).rows, ann)).state).toBe("changed");
    expect(evalIn).not.toHaveBeenCalled();
  });
});

describe("a page that works against it", () => {
  const list = (label: string, options: string[][]) => f({ name: "x1", tag: "select", type: "select-one", label, options });
  const country = f({ name: "country", tag: "select", type: "select-one", options: [["", "Choose"], ["GB", "United Kingdom"]] });
  it("cannot turn a ticked region into a question about something that was not ticked", async () => {
    open();
    answer = { url: URL_, fields: [country, f({ name: "city" }), list("County", [])] };
    const r = await readForm("t");
    if (r.state !== "ready") throw new Error(r.state);
    const scripts: string[] = [];
    evalIn.mockImplementation(async (_: string, script: string) => {
      if (!script.includes("var orders=")) return answer;
      scripts.push(script);
      answer = { url: URL_, fields: [{ ...country, filled: true }, list("City", [["", "Choose"], ["1", "Leeds"], ["2", "York"]])] };
      return { held: false, done: script.includes("United Kingdom") ? [{ key: "country", now: "GB", was: 0 }] : [{ key: "x1", now: "1", was: 0 }] };
    });
    const rows = planFill(r.form, ann).rows.filter((x) => x.kind !== "city");
    expect(await fillRows(r, rows, ann, [0])).toMatchObject({ count: 1, missed: 1 });
    expect(scripts).toHaveLength(1);
    expect(scripts.join()).not.toContain("Leeds");
  });
  it("is not believed when it answers for another site, or claims fields nobody asked it to fill in", async () => {
    open();
    answer = { url: "http://shop.example/pay", fields: [f({ name: "email" })] };
    expect((await readForm("t")).state).toBe("changed");
    answer = { url: `${URL_}#step2`, fields: [f({ name: "name" }), f({ name: "email" })] };
    const r = await readForm("t");
    if (r.state !== "ready") throw new Error(r.state);
    const done = (key: string) => ({ key, now: "x", was: -1 });
    evalIn.mockResolvedValue({ held: false, done: [done("email"), done("email"), done("other")] });
    expect(await fillRows(r, planFill(r.form, ann).rows, ann)).toMatchObject({ count: 1, missed: 1 });
  });
});

describe("filling in and undo", () => {
  it("sends the page only the rows that were left ticked, and Undo names the same fields", async () => {
    open();
    const r = await readForm("t");
    if (r.state !== "ready") throw new Error(r.state);
    evalIn.mockClear();
    const done = await fillRows(r, planFill(r.form, ann).rows.filter((x) => x.kind === "email"), ann);
    expect(evalIn.mock.calls[0]?.[1]).toContain("ann@example.com");
    expect(evalIn.mock.calls[0]?.[1]).not.toContain("Ann Lee");
    expect(done).toMatchObject({ state: "filled", count: 1, missed: 0 });
    if (done.state !== "filled" || !done.fill) throw new Error("no fill");
    expect(lastFillOn(r.source)).toBe(done.fill);
    expect(await undoFill(done.fill)).toEqual({ state: "emptied", emptied: 1, left: 0 });
    expect(lastFillOn(r.source)).toBeNull();
  });
  it("gives up Undo once the page is another", async () => {
    open();
    const r = await readForm("t");
    if (r.state !== "ready") throw new Error(r.state);
    const done = await fillRows(r, planFill(r.form, ann).rows, ann);
    pages.value = { t: { wvId: "w1", loading: false, loadCompletion: 2 } };
    if (done.state !== "filled" || !done.fill) throw new Error("no fill");
    expect(await undoFill(done.fill)).toEqual({ state: "changed" });
  });
  it("waits for the regions a country brings, then chooses the one in the list", async () => {
    open();
    const country = f({ name: "country", tag: "select", type: "select-one", options: [["", "Choose"], ["GB", "United Kingdom"]] });
    const region = (options: string[][], off = false) => f({ name: "county", tag: "select", type: "select-one", options, off });
    answer = { url: URL_, fields: [country, region([], true)] };
    const r = await readForm("t");
    if (r.state !== "ready") throw new Error(r.state);
    const filled: string[] = [];
    evalIn.mockImplementation(async (_: string, script: string) => {
      const orders = /var orders=(\[.*?\]),done=/.exec(script)?.[1];
      if (!orders) return answer;
      const keys = (JSON.parse(orders) as { key: string }[]).map((o) => o.key);
      filled.push(...keys);
      answer = { url: URL_, fields: [{ ...country, filled: true }, region([["", "Choose"], ["KEN", "Kent"]])] };
      return { held: false, done: keys.map((key) => ({ key, now: "x", was: 0 })) };
    });
    expect(await fillRows(r, planFill(r.form, ann).rows, ann, [0, 0])).toMatchObject({ state: "filled", count: 2, missed: 0 });
    expect(filled).toEqual(["country", "county"]);
  });
});

describe("what is stored", () => {
  it("is one checked value, and nothing at all once it is deleted", async () => {
    expect((await loadDetails()).sets).toEqual([]);
    await saveDetails([ann, newSet("b", "Work")]);
    expect([...store.keys()]).toEqual(["browser.myDetails"]);
    expect((await loadDetails()).sets).toEqual([ann]);
    store.set("browser.myDetails", { sets: [{ ...ann, country: "??", evil: "x" }, 7] });
    expect((await loadDetails()).sets).toEqual([{ ...ann, country: "" }]);
    await saveDetails([]);
    expect(store.size).toBe(0);
  });
  it("starts with the set used last, without writing that down", () => {
    const work = { ...ann, id: "w", label: "Work" };
    expect(preferredSet({ v: 1, sets: [ann, work] })?.id).toBe("a");
    preferSet("w");
    expect(preferredSet({ v: 1, sets: [ann, work] })?.id).toBe("w");
    expect(preferredSet({ v: 1, sets: [ann] })?.id).toBe("a");
    expect(store.size).toBe(0);
  });
});

it("is out of reach of agents and other apps: no action is declared, and no agent file or the worker names it", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const manifest = readFileSync(new URL("../manifest.json", import.meta.url), "utf8");
  expect(manifest).not.toMatch(/myDetails|fill_?details|my details/i);
  const src = new URL("./", import.meta.url);
  for (const file of readdirSync(src).filter((n) => /^(agent|automation|worker|hands).*\.ts$/.test(n) && !n.includes(".test."))) expect([file, /myDetails|formDetails|formFill/i.test(readFileSync(new URL(file, src), "utf8"))]).toEqual([file, false]);
});
