// @vitest-environment happy-dom
// The Reports window of an app in another language (core/app/reports.ts, reportsPanel.ts, reportsWords.ts): its texts in every language
// Mini has words for, and the packaged page in German, Tamil and Arabic, with nothing left in English and what a person wrote as it is.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { type AppRecord, recordTools, RECORD_LIMITS, tablesOf } from "../src/core/app/records";
import { REPORT_LIMITS, reportTools } from "../src/core/app/reports";
import print from "../src/core/app/print.ts?raw";
import workedOut from "../src/core/app/reports.ts?raw";
import panel from "../src/core/app/reportsPanel.ts?raw";
import { REPORT_REFUSALS, reportsWords } from "../src/core/app/reportsWords";
import { sayer, saidIn, textsOf } from "../src/core/app/say";
import { WORD_LANGUAGES } from "../src/core/app/words";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
import kept from "../../../sdk/js/src/teamReports.ts?raw";
import recordsKept from "../../../sdk/js/src/teamRecords.ts?raw";
import { office } from "./office";
import { expectWhole, spoken } from "./said";

const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const APPS = {
  de: { name: "Aufträge", one: "Auftrag", many: "Aufträge", labels: { name: "Titel", stage: "Phase", value: "Wert" }, stages: ["Neu", "Gewonnen"] },
  ta: { name: "ஒப்பந்தங்கள்", one: "ஒப்பந்தம்", many: "ஒப்பந்தங்கள்", labels: { name: "தலைப்பு", stage: "நிலை", value: "மதிப்பு" }, stages: ["புதியது", "வென்றது"] },
  ar: { name: "الصفقات", one: "صفقة", many: "صفقات", labels: { name: "العنوان", stage: "المرحلة", value: "القيمة" }, stages: ["جديدة", "رابحة"] },
};
type Code = keyof typeof APPS;
const tables = (of: (typeof APPS)[Code]) => `<script type="application/json" data-mini-tables>${JSON.stringify({ deals: { one: of.one, many: of.many, title: "name", labels: of.labels, fields: { name: "text!", stage: `choice: ${of.stages.join(" | ")}`, value: "number" } } })}</script>`;
async function open(code: Code, names = ["a", "b", "c"]) {
  const of = APPS[code];
  const html = `<!doctype html><html lang="${code}"><head><title>${of.name}</title></head><body><main class="page"><h1>${of.name}</h1><ul id="list"></ul></main>${tables(of)}<script>const deals = mini.table("deals"); const draw = () => { document.getElementById("list").textContent = deals.all().map((d) => d.name).join(); }; deals.onChange(draw); draw(); document.body.setAttribute("data-started", "");</script></body></html>`;
  const app: AppDraft = { html, header: { name: of.name, description: of.name, icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
  const draft: Draft = { ...withApp(draftOf("focus"), app), name: of.name };
  const kv = names.map((name, i): [string, unknown] => [`tb:deals:r${i}`, { id: `r${i}`, createdAt: Date.now() - i * 86_400_000, updatedAt: 1, name, stage: of.stages[i % 2], value: i === 2 ? null : 50.5 * (i + 1) }]);
  const p = office(draft).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  const shadow = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  await wait(() => expect((shadow("[data-mini-records]")?.querySelectorAll("button")[1] as HTMLButtonElement)?.hidden).toBe(false));
  const way = shadow("[data-mini-records]").querySelectorAll("button")[1] as HTMLButtonElement;
  const say = sayer(saidIn(reportsWords, code));
  const root = () => shadow("[data-mini-reports-window]");
  const find = (label: string) => [...root().querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label);
  const press = async (label: string) => { await wait(() => { if (!find(label)) throw new Error(`no "${label}" in "${root().textContent}"`); }); find(label)?.click(); };
  /** Every text on show and every name a reader hears. */
  const texts = () => {
    const out: string[] = [];
    const go = (n: Node) => {
      if (n.nodeType === 3) out.push(n.textContent ?? "");
      const e = n as Element;
      if (e.tagName === "STYLE") return;
      for (const a of ["aria-label", "title", "placeholder"]) { const v = e.getAttribute?.(a); if (v) out.push(v); }
      for (const c of Array.from(n.childNodes)) go(c);
    };
    go(root());
    return out.map((t) => t.trim()).filter(Boolean);
  };
  const quote = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const own = new Set(textsOf(reportsWords.said[code] ?? ""));
  const english = reportsWords.english.filter((t) => /[a-z]{2}/i.test(t.replace(/\{\d\}/g, "")) && !own.has(t)).map((t) => new RegExp(`^${t.split(/\{\d\}/).map(quote).join(".+")}$`));
  /** What is still English of it. */
  const left = () => texts().filter((t) => !names.includes(t) && english.some((e) => e.test(t)));
  return { p, say, way, root, press, texts, left, of };
}

describe("the words of the Reports window", () => {
  it("are whole in every language, and each is one that the window says", () => {
    expectWhole(reportsWords);
    const { missing, unused } = spoken(`${workedOut}\n${panel}\n${print}`, reportsWords);
    expect(missing).toEqual([]);
    expect(unused).toEqual([...REPORT_REFUSALS]);
  });

  it("have what the shared reports say when one cannot be kept", () => {
    const sdk = `${kept}\n${recordsKept}`.replace("${REPORT_ROWS}", "40");
    for (const text of REPORT_REFUSALS) expect(sdk).toContain(text);
    expect(sayer(saidIn(reportsWords, "de")).why(REPORT_REFUSALS[3] ?? "")).toBe("Sie können diesen Bericht ansehen, aber nicht ändern.");
  });
});

describe("the report Mini makes by itself", () => {
  it("reads in each language as a whole, with no gap left open", () => {
    const [t] = tablesOf(tables(APPS.de));
    if (!t) throw new Error("no table");
    const rows = ["a", "b", "c"].map((name, i) => ({ id: name, createdAt: i * 86_400_000, updatedAt: 1, name, stage: i ? "Gewonnen" : "Neu", value: i === 2 ? null : 5 }));
    const made = (code: string) => {
      const about = reportTools(recordTools(RECORD_LIMITS), REPORT_LIMITS, [t], code ? sayer(saidIn(reportsWords, code)) : undefined);
      const of = () => rows as unknown as AppRecord[];
      const start = about.starting(of);
      return [start.title, ...[...start.parts, { table: "deals", by: "stage", of: "value", average: true, look: "bars" } as const].flatMap((part) => {
        const got = about.result(part, "week", of, new Date(5 * 86_400_000));
        return [got.title, got.measure, got.split, ...got.notes, ...got.rows.map((r) => r.label)];
      })];
    };
    expect(made("").slice(0, 4)).toEqual(["Overview", "Aufträge", "Aufträge", ""]);
    for (const code of WORD_LANGUAGES) {
      const said = made(code);
      expect(said.length).toBe(made("").length);
      expect([code, ...said.filter((x) => /\{\d\}|undefined|\b(?:by|has|have|average|total of)\b/.test(x))]).toEqual([code]);
    }
  });
});

describe("the Reports window of an app in another language", () => {
  it.each(["de", "ta", "ar"] as const)("says everything in it: %s", async (code) => {
    const { say, way, root, press, texts, left, of } = await open(code);
    way.click();
    await wait(() => expect(root().querySelector("h2")?.textContent).toBe(say("Reports")));
    expect(left()).toEqual([]);
    expect(root().textContent).toContain(say("Mini makes this one from what {0} keeps.", of.name));
    expect(root().textContent).toContain(say("{0} of {1} {2} has no {3}.", 1, 3, of.many, of.labels.value));
    // Making one: every step of it.
    await press(say("New report"));
    await wait(() => expect(root().querySelector("h2")?.textContent).toBe(say("New report")));
    expect(left()).toEqual([]);
    await press(say("Save"));
    await wait(() => expect(root().textContent).toContain(say("Give the report a name.")));
    await press(say("Add a figure or chart"));
    await wait(() => expect(root().textContent).toContain(say("Count")));
    expect(left()).toEqual([]);
    const split = [...root().querySelectorAll("select")].find((s) => s.getAttribute("aria-label") === say("Split by")) as HTMLSelectElement;
    split.selectedIndex = [...split.options].findIndex((o) => o.textContent === say("Day it was added"));
    expect(split.selectedIndex).toBeGreaterThan(0);
    split.dispatchEvent(new (root().ownerDocument.defaultView as Window & typeof globalThis).Event("change", { bubbles: true }));
    expect(left()).toEqual([]);
    await press(say("Add"));
    await wait(() => expect(root().querySelector("h2")?.textContent).toBe(say("New report")));
    expect(left()).toEqual([]);
  });

  it("is laid out from right to left in Arabic", async () => {
    const { p, way, root } = await open("ar");
    way.click();
    await wait(() => expect(root().querySelector("h2")).toBeTruthy());
    expect(p.win.document.documentElement.dir).toBe("rtl");
    expect(panel).not.toMatch(/text-align:(?:left|right)|(?:margin|padding|border)-(?:left|right):/);
  });

  it("keeps what a person called something, also where Mini has the same words", async () => {
    const { p, way, root, press, say } = await open("de", ["Overview", "No answer", "Remove"]);
    expect(p.el("#list").textContent).toBe("Remove,No answer,Overview");
    way.click();
    await press(say("New report"));
    const name = root().querySelector("input[type=text]") as HTMLInputElement;
    name.value = "Save";
    name.dispatchEvent(new p.win.Event("input") as never);
    await press(say("Add a figure or chart"));
    await press(say("Add"));
    await press(say("Save"));
    const report = () => [...root().querySelectorAll("select")].find((s) => s.getAttribute("aria-label") === say("Report")) as HTMLSelectElement;
    await wait(() => expect([...report().options].map((o) => o.textContent)).toEqual(["Überblick", "Save"]));
    expect([...p.kv].filter(([k]) => k.startsWith("rp:")).map(([, v]) => (v as { title: string }).title)).toEqual(["Save"]);
  });
});
