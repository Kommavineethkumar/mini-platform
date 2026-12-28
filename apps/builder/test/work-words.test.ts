// @vitest-environment happy-dom
// Why a sum or a date that an app works out shows none, in the app's own language (core/app/workWords.ts): the sentences alone, in the
// page, in Mini's windows and in a job.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { jobTables, tableKitSource } from "../src/core/app/jobs";
import { type AppRecord, readTables, RECORD_LIMITS, recordTools, recordToolsSource, type TableSpec } from "../src/core/app/records";
import { WINDOW_LANGUAGES } from "../src/core/app/windowWords";
import { WORD_LANGUAGES } from "../src/core/app/words";
import { WORK_LANGUAGES, WORK_TEXTS, workWords } from "../src/core/app/workWords";
import { draftOf } from "../src/core/blueprints";
import type { Draft } from "../src/core/types";
import { office } from "./office";

const FIELDS = {
  item: "text!", price: "number", amount: "number", sent: "date", terms: "number",
  total: "worked: price times amount", each: "worked: total divided by amount", due: "worked: terms days after sent", left: "worked: today days until due",
};
const LABELS = { item: "Artikel", price: "Preis", amount: "Menge", sent: "gesendet", terms: "Frist", total: "Summe", each: "Je Stück", due: "Fällig", left: "Tage übrig" };
const html = (lang: string, script = "", fields: object = FIELDS) => `<!doctype html><html lang="${lang}"><head><title>Aufträge</title></head><body><main class="page"><p id="list"></p></main><script type="application/json" data-mini-tables>${JSON.stringify({ orders: { one: "Auftrag", many: "Aufträge", title: "item", labels: LABELS, fields } })}</script><script>${script}</script></body></html>`;
const table = (fields: object = FIELDS) => { const got = readTables(html("de", "", fields)); if (got.problems.length) throw new Error(got.problems.join(" ")); return got.tables[0] as TableSpec; };
const t = table();
const NONE = { item: "x", price: null, amount: null, sent: null, terms: null };
const toolsIn = (lang: string) => recordTools(RECORD_LIMITS, null, null, null, workWords(html(lang)));
const why = (lang: string, name: string, values: object = {}) => { const k = toolsIn(lang); return k.unworked(t, k.work(t, { ...NONE, ...values } as Record<string, unknown>), name); };

describe("the sentences", () => {
  it("are there in every language that Mini's other words are in, each with the same gap", () => {
    expect([...WORK_LANGUAGES].sort()).toEqual([...WORD_LANGUAGES].sort());
    expect([...WORK_LANGUAGES].sort()).toEqual([...WINDOW_LANGUAGES].sort());
    for (const code of WORK_LANGUAGES) {
      const said = workWords(html(code)) ?? [];
      expect([code, said.length - (["ar", "ja", "zh"].includes(code) ? 1 : 0)]).toEqual([code, WORK_TEXTS.length]);
      expect([code, ...WORK_TEXTS.map((en, i) => en.includes("{0}") === said[i]?.includes("{0}") && !!said[i]?.trim())]).toEqual([code, ...WORK_TEXTS.map(() => true)]);
    }
  });
  it("name what is missing as the page does, however deep it lies", () => {
    expect(why("de", "total")).toBe("Noch kein Wert: Preis, Menge");
    expect(why("de-AT", "total", { price: 2 })).toBe("Noch kein Wert: Menge");
    expect(why("de", "left", { terms: 3 })).toBe("Noch kein Wert: Gesendet");
    expect(why("ja", "total")).toBe("まだ値がありません：Preis、Menge");
    expect(why("ar", "total")).toBe("لا توجد قيمة بعد: Preis، Menge");
  });
  it("say what cannot be done", () => {
    expect(why("de", "each", { price: 2, amount: 0 })).toBe("Menge: 0. Durch 0 kann man nicht teilen");
    expect(why("fr", "total", { price: 1e300, amount: 1e300 })).toBe("Le résultat est trop grand");
    expect(why("ta", "due", { sent: "2026-01-01", terms: 1e12 })).toBe("அந்தத் தேதி மிகத் தொலைவில் உள்ளது");
    expect(why("de", "total", { price: 2, amount: 0 })).toBe("");
  });
  it("take a name as it is, whatever stands in it", () => {
    const k = toolsIn("de"), odd = { fields: [{ name: "a", label: "$& {0} $1", type: "number" }, { name: "x", type: "number", works: { a: { field: "a" }, op: "plus", b: { number: 1 } } }] } as unknown as TableSpec;
    expect(k.unworked(odd, { a: null }, "x")).toBe("Noch kein Wert: $& {0} $1");
  });
  it("say why a total shows none, and leave one that is there as it was", () => {
    document.documentElement.lang = "de";
    try {
      const k = toolsIn("de"), rows = (...prices: unknown[]) => prices.map((price, i) => ({ ...NONE, id: String(i), price })) as unknown as AppRecord[];
      const of = (...prices: unknown[]) => k.counting(t, () => rows(...prices)).total("price").text;
      expect([of(), of(null), of(1e308, 1e308), of(2, null)]).toEqual(["Noch kein Wert: Preis", "Noch kein Wert: Preis", "Das Ergebnis ist zu groß", "2"]);
    } finally { document.documentElement.lang = ""; }
  });
});

describe("what an app carries", () => {
  it("is nothing in English, in a language without words, and where nothing is counted", () => {
    expect([workWords(html("en")), workWords(html("fi")), workWords(html("zh-TW")), workWords("")]).toEqual([null, null, null, null]);
    expect(recordToolsSource([t])).toBe(recordToolsSource([t], workWords(html("en"))));
    expect(recordToolsSource([t]).includes(`(${JSON.stringify(RECORD_LIMITS)},null,null,null,null,null,(function fitLabels`)).toBe(true);
    expect(recordToolsSource([table({ item: "text!" })], workWords(html("de")))).toBe(recordToolsSource([table({ item: "text!" })]));
  });
  it("is its own language alone, and works from the source", () => {
    const source = recordToolsSource([t], workWords(html("de"))), k = new Function(`return ${source}`)() as ReturnType<typeof recordTools>;
    expect(k.unworked(t, { ...NONE, price: 2 }, "total")).toBe("Noch kein Wert: Menge");
    expect(source).not.toContain("Pas encore");
  });
  it("is there for a job, which has no page to ask for its language", () => {
    const kit = new Function(`return ${tableKitSource([t], html("de"))}`)() as { tools: ReturnType<typeof recordTools> };
    const rows = [{ ...NONE, id: "a", price: 2, createdAt: 1, updatedAt: 1 }].map((r) => kit.tools.read(t, r) as AppRecord);
    const orders = jobTables([t], kit.tools, new Map([["orders", rows]]), 100).table("orders") as { all(): object[]; total(f: string): { text: string }; reason(r: object | undefined, f: string): string };
    expect([orders.reason(orders.all()[0], "total"), orders.total("total").text, orders.total("price").text]).toEqual(["Noch kein Wert: Menge", "Noch kein Wert: Summe", "2"]);
  });
});

// ---- the page and Mini's windows ---------------------------------------------------------------------------------

type Person = ReturnType<ReturnType<typeof office>["person"]>;
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const kv: [string, unknown][] = [["a", { item: "Seife", price: 2.5 }], ["b", { item: "Tuch", price: 3, amount: 0 }]].map(([id, more], i) => [`tb:orders:${id}`, { id, ...NONE, ...(more as object), createdAt: i + 1, updatedAt: i + 1 }]);
const open = async (lang: string): Promise<Person> => {
  const script = `const orders = mini.table("orders"); document.getElementById("list").textContent = [orders.reason(orders.get("a"), "total"), orders.reason(orders.get("b"), "each"), orders.total("total", [orders.get("a")]).text].join(" | "); document.body.setAttribute("data-started", "");`;
  const draft: Draft = { ...withApp(draftOf("focus"), { html: html(lang, script), header: { name: "Orders", description: "Orders.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} }), name: "Orders" };
  const p = office(draft).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return p;
};
const inside = (p: Person, s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;

describe("in an app", () => {
  it("the page, and the Records window with it, say it in the app's language", async () => {
    const p = await open("de");
    expect(p.list()).toBe("Noch kein Wert: Menge | Menge: 0. Durch 0 kann man nicht teilen | Noch kein Wert: Summe");
    await wait(() => expect(inside(p, "[data-mini-records]")).toBeTruthy());
    (inside(p, "[data-mini-records]").querySelector("button") as HTMLButtonElement).click();
    const dialog = () => inside(p, "[data-mini-records-window]").querySelector("dialog") as HTMLDialogElement;
    await wait(() => { const b = dialog().querySelectorAll("button"); (Array.from(b).find((x) => /^Open the table/.test(x.textContent ?? "")) as HTMLButtonElement).click(); });
    await wait(() => expect(dialog().querySelector(".rows")?.textContent).toContain("Noch kein Wert: Menge"));
    expect(dialog().querySelector(".rows")?.textContent).not.toMatch(/ is empty| are empty/);
  });
  it("one in English says it as before, and one in a language without words keeps the sign", async () => {
    expect((await open("en")).list()).toBe("Menge is empty | Menge is 0, and nothing can be divided by 0 | No Summe yet");
    expect((await open("fi")).list()).toBe("Menge: – | – | –");
  });
});
