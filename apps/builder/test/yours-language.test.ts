// @vitest-environment happy-dom
// "Yours" in an app in another language (core/app/yours.ts, yoursWords.ts): its texts and the words it understands a status by, in every
// language Mini has words for, and the page itself in German, Tamil and Arabic, as the made app's script has it.
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AppRecord, recordTools, RECORD_LIMITS, tablesOf } from "../src/core/app/records";
import { saidIn, sayer, textsOf } from "../src/core/app/say";
import { surfaceBootSource } from "../src/core/app/surfaces";
import { WORD_LANGUAGES } from "../src/core/app/words";
import { type YoursIo, type YoursPage, yourRecords, yoursSource } from "../src/core/app/yours";
import source from "../src/core/app/yours.ts?raw";
import { forms, statesIn, yoursStates, yoursWords } from "../src/core/app/yoursWords";
import { expectWhole, spoken } from "./said";

const PEOPLE = [{ name: "Priya Nair", me: true }, { name: "Ben Ode", me: false }];
const iso = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const tables = (declared: object) => tablesOf(`<script type="application/json" data-mini-tables>${JSON.stringify(declared)}</script>`);
const record = (r: Record<string, unknown>, i: number) => ({ id: `r${i}`, createdAt: i, updatedAt: i, ...r }) as AppRecord;
const read = (code: string, declared: object, rows: Record<string, unknown>[]) => {
  const all = rows.map(record);
  return yourRecords(recordTools(RECORD_LIMITS), sayer(saidIn(yoursWords, code)), statesIn(code)).list({ tables: tables(declared), rows: () => all, people: () => PEOPLE, asks: () => false }, new Date()).map((y) => `${y.group} ${y.title}`);
};
const jobs = (options: string[], more: object = {}) => ({ jobs: { one: "Aufgabe", many: "Aufgaben", title: "name", fields: { name: "text!", owner: "text", status: `choice: ${options.join(" | ")}`, ...more } } });

describe("the words of Yours", () => {
  it("are whole in every language, and each is one that the page says", () => {
    expectWhole(yoursWords);
    expect(spoken(source, yoursWords)).toEqual({ missing: [], unused: [] });
  });

  it("are in the app's script only where it is in that language", () => {
    const page = (lang: string) => surfaceBootSource({ tables: tables(jobs(["Neu", "Erledigt"])) } as never, `<html lang="${lang}"><body><h1>Aufgaben</h1></body></html>`);
    expect(page("de")).toContain("Wartet auf Ihre Antwort");
    expect(page("de")).not.toContain("En attente de votre réponse");
    expect(page("en")).not.toContain("Wartet auf Ihre Antwort");
  });
});

describe("the words a status has", () => {
  it("are there in every language, and each means one thing", () => {
    expectWhole(yoursStates);
    for (const code of WORD_LANGUAGES) {
      const all = Object.values(statesIn(code) ?? {}).flat();
      expect([code, ...all.filter((w, i) => !w || /[()/|]/.test(w) || all.indexOf(w) !== i)]).toEqual([code]);
    }
    expect(forms("terminé(e)(s)")).toEqual(["terminé", "terminés", "terminée", "terminées"]);
    expect(forms("hech(o/a)")).toEqual(["hecho", "hecha"]);
    expect(statesIn("")).toBeNull();
    expect(statesIn("kn")).toBeNull();
  });

  it("take what is finished away, and leave what is not, in every language", () => {
    for (const code of WORD_LANGUAGES) {
      const states = statesIn(code) ?? {};
      for (const [en, words] of Object.entries(states)) {
        // Still to do: it was sent back, or it is simply in use.
        const stays = en === "sent back" || en === "active";
        for (const word of words) {
          const got = read(code, jobs(["Neu 1", word]), [{ name: "a", owner: "Priya Nair", status: word }, { name: "b", owner: "Priya Nair", status: "Neu 1" }]);
          expect([code, word, got.some((x) => x.endsWith(" a")), got.some((x) => x.endsWith(" b"))]).toEqual([code, word, stays, true]);
        }
      }
    }
  });

  it("are understood however they are written", () => {
    const one = (code: string, status: string) => read(code, jobs(["Neu", status]), [{ name: "a", owner: "Priya Nair", status }]);
    for (const [code, status] of [["de", "ERLEDIGT"], ["de", "Erledigt ✓"], ["tr", "İptal edildi"], ["ru", "ОТМЕНЁН"], ["ru", "Отменен"], ["ar", "أُلغِيَ"], ["fr", "Terminée"], ["ja", "【完了】"], ["de", "Done"]] as const) expect([status, ...one(code, status)]).toEqual([status]);
    expect(one("de", "In Arbeit")).toEqual(["rest a"]);
  });

  it("know a yes that is not the end, and what still waits for one", () => {
    const orders = jobs(["Beantragt", "Genehmigt", "Abgelehnt", "Geliefert"], { approver: "text" });
    expect(read("de", orders, [
      { name: "a", approver: "Priya Nair", status: "Beantragt" }, { name: "b", owner: "Priya Nair", status: "Genehmigt" }, { name: "c", owner: "Priya Nair", status: "Abgelehnt" }, { name: "d", owner: "Priya Nair", status: "Geliefert" },
    ])).toEqual(["answer a", "rest b"]);
  });

  it("know a tick by what it is called on the page, and beside a status only one that says done", () => {
    const tick = (label: string, more = {}) => ({ ...jobs(["Neu", "In Arbeit"]), notes: { one: "Notiz", many: "Notizen", title: "name", labels: { tick: label }, fields: { name: "text!", owner: "text", tick: "yesno", ...more } } });
    const left = (label: string, more = {}) => {
      const all = tick(label, more), row = { name: "a", owner: "Priya Nair", tick: true, status: "Neu" };
      return yourRecords(recordTools(RECORD_LIMITS), sayer(saidIn(yoursWords, "de")), statesIn("de")).list({ tables: tables(all), rows: (t) => (t === "notes" ? [record(row, 0)] : []), people: () => PEOPLE, asks: () => false }, new Date()).length;
    };
    const status = { status: "choice: Neu | In Arbeit" };
    expect([left("Erledigt"), left("Bezahlt"), left("Wichtig")]).toEqual([0, 0, 1]);
    expect([left("Erledigt", status), left("Bezahlt", status)]).toEqual([0, 1]);
  });

  it("finds people and answers by the table's name in the code, when a record is called something else", () => {
    const declared = {
      members: { one: "Mitglied", many: "Mitglieder", title: "name", fields: { name: "text!" } },
      plans: { one: "Plan", many: "Pläne", title: "name", fields: { name: "text!", approver: "link: members" } },
      answers: { one: "Antwort", many: "Antworten", title: "words", fields: { words: "text!", plan: "link: plans" } },
    };
    const rows: Record<string, AppRecord[]> = {
      members: [record({ name: "Priya Nair" }, 0)], plans: [record({ name: "Fest", approver: "r0" }, 1), record({ name: "Ausflug", approver: "r0" }, 2)], answers: [record({ words: "Ja", plan: "r2" }, 3)],
    };
    const list = yourRecords(recordTools(RECORD_LIMITS), sayer(saidIn(yoursWords, "de")), statesIn("de")).list({ tables: tables(declared), rows: (t) => rows[t] ?? [], people: () => PEOPLE, asks: () => false }, new Date());
    expect(list.map((y) => `${y.group} ${y.title}`)).toEqual(["answer Fest"]);
  });
});

const APPS = {
  de: { one: "Aufgabe", many: "Aufgaben", states: ["Offen", "Erledigt"] },
  ta: { one: "பணி", many: "பணிகள்", states: ["திறந்தது", "முடிந்தது"] },
  ar: { one: "مهمة", many: "مهام", states: ["مفتوحة", "مكتملة"] },
};
const windows: unknown[] = [];
/** The page as the made app's script draws it, over records that are given here. */
async function open(code: keyof typeof APPS | "kn", titles: [string, number, number][], of = APPS[code as "de"] ?? APPS.de) {
  // A window of its own: a page goes on putting its first page back for as long as it is open.
  const window = new Window() as unknown as globalThis.Window & typeof globalThis, document = window.document;
  windows.push(window);
  document.documentElement.lang = code;
  document.documentElement.dir = code === "ar" ? "rtl" : "";
  document.body.innerHTML = '<main class="page"><h1>Team</h1><section><ul><li>x</li></ul></section></main>';
  const rows = titles.map(([name, days, state], i) => record({ name, owner: "Priya Nair", due: iso(days), status: of.states[state] }, i));
  const changed: (() => void)[] = [];
  let start = "";
  const io: YoursIo = {
    tables: tables({ tasks: { one: of.one, many: of.many, title: "name", fields: { name: "text!", owner: "text", due: "date", status: `choice: ${of.states.join(" | ")}` } } }), tools: recordTools(RECORD_LIMITS), rows: () => rows, shared: () => true, people: () => PEOPLE, asks: () => false,
    open: () => {}, quick: () => Object.assign(document.createElement("span"), { hidden: true }), onChange: (fn) => { changed.push(fn); }, start: { get: () => start, set: (v) => { start = v; } },
  };
  (new Function("window", "document", `return ${yoursSource(code === "kn" ? "" : code)}`)(window, document) as (io: YoursIo) => YoursPage)(io);
  await new Promise((r) => setTimeout(r, 20));
  const root = () => document.querySelector("[data-mini-yours]")?.shadowRoot as ShadowRoot | undefined;
  const texts = () => [...(root()?.querySelectorAll("*:not(style)") ?? [])].flatMap((e) => [...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? ""), e.getAttribute("aria-label") ?? ""]).filter((t) => t.trim());
  const quote = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const english = yoursWords.english.filter((t) => !textsOf(yoursWords.said[code] ?? "").includes(t)).map((t) => new RegExp(`^${t.split(/\{\d\}/).map(quote).join(".+")}$`));
  return { page: document, say: sayer(saidIn(yoursWords, code)), root, texts, rows, change: () => { for (const fn of changed) fn(); }, left: () => texts().filter((t) => english.some((e) => e.test(t))) };
}
afterEach(async () => { for (const w of windows.splice(0)) await (w as Window).happyDOM.close(); });

describe("Yours in an app in another language", () => {
  it.each(["de", "ta", "ar"] as const)("starts the app with what waits, in its words: %s", async (code) => {
    const { page, say, root, texts, left, rows, change } = await open(code, [["Halle", -2, 0], ["Plakat", 1, 0], ["Becher", 20, 0], ["", 0, 0], ["Alt", -9, 1]]);
    expect(page.querySelector("[data-mini-yours]")?.getAttribute("data-mini-yours")).toBe("mine");
    expect([...(root()?.querySelectorAll("h2") ?? [])].map((h) => h.firstChild?.textContent)).toEqual([say("Late"), say("Next 7 days"), say("Later, or with no date")]);
    expect([...(root()?.querySelectorAll(".what b") ?? [])].map((b) => b.textContent)).toEqual(["Halle", expect.stringContaining(APPS[code].one), "Plakat", "Becher"]);
    expect(texts()).toEqual(expect.arrayContaining([say("{0} days late", 2), say("Today"), say("Tomorrow"), say("Everyone's"), say("Open this app with everyone's first")]));
    expect(left()).toEqual([]);
    for (const r of rows) r.status = APPS[code].states[1];
    change();
    await vi.waitFor(() => expect(texts()).toContain(say("Nothing waits for you")));
    expect(texts()).toContain(say("What has your name on it shows up here. Everyone's {0} are one press away.", APPS[code].many));
    expect(left()).toEqual([]);
  });

  it("points the other way where an app is read from right to left", async () => {
    const arrow = async (code: "ar" | "de") => (await open(code, [["a", 0, 0]])).root()?.querySelector("path")?.getAttribute("d");
    expect(await arrow("ar")).not.toBe(await arrow("de"));
    expect(source).not.toMatch(/text-align:(?:left|right)|(?:margin|padding|border)-(?:left|right):/);
  });

  it("leaves what a person wrote as it is, also where Mini says the same", async () => {
    const { root } = await open("de", [["Late", -1, 0], ["Tomorrow", 1, 0], ["Nothing waits for you", 2, 0]]);
    expect([...(root()?.querySelectorAll(".what b") ?? [])].map((b) => b.textContent)).toEqual(["Late", "Tomorrow", "Nothing waits for you"]);
  });

  it("stays away in a language whose words for a status Mini does not know", async () => {
    const { page } = await open("kn", [["a", 0, 0]]);
    expect(page.querySelector("[data-mini-yours]")).toBeNull();
  });
});
