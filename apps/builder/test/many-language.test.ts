// The screens of the Records window about many records and "Print or save" (core/app/bulkPanel.ts, takeOutPanel.ts), in the language of
// the app (core/app/say.ts, manyWords.ts).
// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { recordBulk } from "../src/core/app/bulk";
import { BULK_CSS } from "../src/core/app/bulkPanel";
import { withApp } from "../src/core/app/history";
import { longPaper } from "../src/core/app/longText";
import { MANY } from "../src/core/app/manyWords";
import { PRINT_CSS, printer } from "../src/core/app/print";
import { type AppRecord, RECORD_LIMITS, recordTools, type TableField, type TableSpec, tablesOf } from "../src/core/app/records";
import { recordsSaid } from "../src/core/app/recordsWords";
import { type Said, saidIn, sayer } from "../src/core/app/say";
import { OUT_CSS, PAPER_CSS } from "../src/core/app/takeOutPanel";
import { TIES } from "../src/core/app/tiesWords";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";
import { expectWhole, spoken } from "./said";

// The rest of the window has a list of its own. These screens are looked at here with theirs, whether that one is there or not.
vi.mock("../src/core/app/recordsWords", async (whole) => {
  const real = await whole<typeof import("../src/core/app/recordsWords")>();
  return { ...real, recordsSaid: (code: string): Said | null => real.recordsSaid(code) ?? saidIn(MANY, code) };
});

const source = (name: string) => readFileSync(`${import.meta.dirname}/../src/core/app/${name}.ts`, "utf8");
const TABLES = '<script type="application/json" data-mini-tables>{"deals":{"one":"Vertrag","many":"Verträge","title":"name","fields":{"name":"text!","stage":"choice: Neu | Fertig","value":"number","code":"text unique","hot":"yesno","who":"link!: people","notes":"long"}},"people":{"one":"Person","many":"Personen","title":"name","fields":{"name":"text!"}}}</script>';
const page = (lang: string) => `<!doctype html><html lang="${lang}"><head><title>Kontor</title></head><body><main class="page"><div id="top"></div></main>${TABLES}<script>
const deals = mini.table("deals"), people = mini.table("people"), several = mini.several("deals");
if (several) document.getElementById("top").append(several.key);
const draw = () => several && several.look(deals.all());
deals.onChange(draw); draw(); document.body.setAttribute("data-started", "");
</script></body></html>`;
const tools = recordTools(RECORD_LIMITS);
const specs = tablesOf(page("de"));
const spec = (name: string) => specs.find((t) => t.name === name) as TableSpec;
const field = (name: string) => spec("deals").fields.find((f) => f.name === name) as TableField;
const wait = <T>(what: () => T) => vi.waitFor(what, { timeout: 4000, interval: 10 });

// One is named like a button of Mini's: what a person wrote is never put in other words.
const DEALS = [["a", { name: "Delete", value: 3 }], ["b", { name: "Birke", value: 1, notes: "Angerufen" }], ["c", { name: "birke", value: 5 }], ["d", { name: "Yes" }]] as const;
const KV = [["tb:people:p", { id: "p", name: "Ada", createdAt: 1, updatedAt: 1 }], ...DEALS.map(([id, v], i) => [`tb:deals:${id}`, { id, stage: "Neu", value: null, code: "", hot: false, who: "p", notes: "", ...v, createdAt: i + 1, updatedAt: i + 1 }])] as [string, unknown][];
const OWN = new Set(["Delete", "Yes"]);

/** `way`: from the app's own list, or by Mini's button and the start of the window. */
async function start(lang: string, way: "list" | "window" = "list") {
  const app: AppDraft = { html: page(lang), header: { name: "Kontor", description: "Kontor.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
  const p = office({ ...withApp(draftOf("focus"), app), name: "Kontor" } as Draft).person("Me", "member", { team: false, kv: KV });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  const say = sayer(saidIn(MANY, lang));
  const all = (s: string) => [...((p.el("[data-mini-records-window]")?.shadowRoot as unknown as ShadowRoot | undefined)?.querySelectorAll(s) ?? [])] as HTMLElement[];
  const h = {
    p, say, all,
    text: () => all("dialog")[0]?.textContent ?? "",
    says: (words: string) => wait(() => expect(h.text()).toContain(words)),
    title: (words: string) => wait(() => expect(all("h2")[0]?.textContent).toBe(words)),
    /** `words`: in English, as the source has them. */
    press: async (words: string, ...put: unknown[]) => (await wait(() => { const b = all("dialog button").find((x) => x.textContent === say(words, ...put) && !(x as HTMLButtonElement).disabled); if (!b) throw new Error(`no "${say(words, ...put)}" in "${h.text()}"`); return b; })).click(),
    tick: (name: string) => all(".rows .line").find((r) => r.querySelector(".f")?.textContent === name)?.querySelector("span")?.click(),
    named: (words: string, ...put: unknown[]) => all("[aria-label]").find((e) => e.getAttribute("aria-label") === say(words, ...put)) as HTMLInputElement,
    /** What of the screen is still one of the English texts. */
    english: () => {
      const seen = all("dialog, dialog *").filter((e) => e.tagName !== "STYLE").flatMap((e) => [...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? ""), ...["aria-label", "placeholder", "title"].map((a) => e.getAttribute(a) ?? "")]).map((s) => s.trim()).filter((s) => s && !OWN.has(s));
      return seen.filter((s) => MANY.english.some((en) => {
        if (say(en) === en) return false;
        const plain = en.split(/\{\d\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+");
        return new RegExp(en.split(" ").length > 3 ? plain : `^${plain}$`, "i").test(s);
      }));
    },
  };
  (await wait(() => { const b = way === "list" ? p.el("#top")?.querySelector("button") : p.el("[data-mini-records]")?.shadowRoot?.querySelector("button"); expect(b).toBeTruthy(); return b as unknown as HTMLButtonElement; })).click();
  if (way === "window") (await wait(() => { const b = all("dialog button").find((x) => x.textContent?.startsWith(sayer(recordsSaid(lang))("Open the table"))); expect(b).toBeTruthy(); return b as HTMLElement; })).click();
  await h.title(way === "list" ? say("Select several {0}", "Verträge") : say("Look after many at once"));
  return h;
}

describe("what the screens about many records say", () => {
  it("is there in every language, with nothing missing and nothing left over", () => {
    expectWhole(MANY);
    expect(spoken(["bulkPanel", "bulk", "takeOutPanel", "print"].map(source).join("\n"), MANY)).toEqual({ missing: [], unused: [] });
  });
  it("is there in every language for how records are linked", () => {
    expectWhole(TIES);
    // Those two are on the screens beside it too.
    expect(spoken(source("tiesPanel"), TIES)).toEqual({ missing: ["Back", "Done"], unused: [] });
    expect(["Back", "Done"].filter((en) => !MANY.english.includes(en))).toEqual([]);
  });
  it("has no side of its own where the text runs the other way", () => {
    // How a long text stands on paper is in longText.ts.
    for (const css of [BULK_CSS, OUT_CSS, PAPER_CSS.replace(longPaper("[data-mini-paper]"), "")]) expect(css).not.toMatch(/text-align:(left|right)|(margin|padding|border)-(left|right)/);
  });
});

describe.each(["de", "ar", "ta"])("an app in the language %s", (lang) => {
  it("finds, changes and deletes many in its words, and leaves the person's as they are", async () => {
    const h = await start(lang);
    expect(h.english()).toEqual([]);
    expect(h.all(".rows .line .f").map((e) => e.textContent)).toEqual(["Delete", "Birke", "birke", "Yes"]);
    h.tick("Delete"); h.tick("Yes");
    await h.says(h.say("{0} ticked", 2));
    expect(h.english()).toEqual([]);
    await h.press("Change a field");
    expect(h.named("Field to change")).toBeTruthy();
    expect(h.english()).toEqual([]);
    const value = h.named("Field to change") as unknown as HTMLSelectElement;
    value.selectedIndex = [...value.options].findIndex((o) => o.textContent === "Value");
    value.dispatchEvent(new h.p.win.Event("change", { bubbles: true }) as never);
    const box = h.all('input[aria-label="Value"]')[0] as HTMLInputElement;
    box.value = "7"; box.dispatchEvent(new h.p.win.Event("input", { bubbles: true }) as never);
    await h.press("Change {0}", "2 Verträge");
    await h.says(h.say("{0} is now {1} in {2}.", "Value", "7", "2 Verträge"));
    expect(h.english()).toEqual([]);
    h.all(".sheet")[0]?.dispatchEvent(Object.assign(new h.p.win.Event("keydown", { bubbles: true, cancelable: true }), { key: "a", ctrlKey: true }) as never);
    await h.press("Untick all");
    h.tick("Delete");
    await h.press("Delete");
    await h.says(h.say("Delete {0}?", "1 Vertrag"));
    expect(h.english()).toEqual([]);
    await h.press("Delete {0}", "1 Vertrag");
    await h.says(h.say("{0} was deleted.", "1 Vertrag"));
    expect(h.english()).toEqual([]);
  });
  it("joins two of the same in its words", async () => {
    const h = await start(lang, "window");
    await h.press("Find the same {0} twice", "Vertrag");
    await h.title(h.say("The same {0} twice", "Vertrag"));
    await h.says(h.say("These {0} have the same {1}.", 2, "name"));
    expect(h.english()).toEqual([]);
    await h.press("Join into one");
    await wait(() => expect(h.text()).toContain(h.say("\"{0}\" is one {1} now, joined from {2}.", "Birke", "Vertrag", 2)));
    await h.says(h.say("No two {0} have the same {1}.", "Verträge", "name"));
    expect(h.english()).toEqual([]);
  });
  it("prints and saves in its words", async () => {
    const h = await start(lang);
    await h.press("Print or save");
    await h.title(h.say("Print or save {0}", "Verträge"));
    expect(h.english()).toEqual([]);
    expect(h.all(".page")[0]?.textContent).toContain("Delete");
    // What a spreadsheet holds is read again by "Bring in records", which knows Yes and No.
    await h.press("Save as .csv instead");
    await wait(() => expect(h.p.saved).toHaveLength(1));
    expect(await h.p.saved[0]?.text()).toMatch(/Name,Stage,Value,Code,Hot,Who,Notes\r\nDelete,Neu,3,,No,Ada/);
    const [before, after] = h.say("Saved as {0}. Look in your downloads.", "\n").split("\n") as [string, string];
    await wait(() => expect(h.all('[role="status"]').some((e) => e.textContent?.startsWith(before) && e.textContent.endsWith(after))).toBe(true));
    expect(h.english()).toEqual([]);
  });
});

describe("the parts beside the window", () => {
  const rec = (id: string, v: object): AppRecord => ({ id, createdAt: 1, updatedAt: 1, stage: "Neu", value: null, code: "", hot: false, who: "p", notes: "", ...v });
  const rows = (name: string) => (name === "deals" ? [rec("a", { name: "Birke", hot: true }), rec("b", { name: "Ulme" })] : [rec("p", { name: "Ada" }), rec("q", { name: "Bo" }), rec("r", { name: "bo" })]);
  const why = (own: Said | null | undefined, f: string, given: unknown, ids = ["a", "b"]) => {
    try { recordBulk(tools, specs, rows, undefined, undefined, own === undefined ? undefined : sayer(own)).change(spec("deals"), ids, field(f), given); } catch (e) { return (e as Error).message; }
    return "";
  };
  it("say what cannot be, in the app's words", () => {
    const de = saidIn(MANY, "de"), say = sayer(de);
    expect(why(de, "name", "")).toBe(say("Each {0} must have a {1}.", "Vertrag", "name"));
    expect(why(de, "who", "Nobody")).toBe(say('There is no {0} called "{1}".', "Person", "Nobody"));
    expect(why(de, "who", "Bo")).toBe(say('There are {0} {1} called "{2}". Choose another way to say which one.', 2, "Personen", "Bo"));
    expect(why(de, "name", "x".repeat(9999))).toMatch(/höchstens/);
  });
  it("say the same as ever in English, with words given or not", () => {
    for (const own of [null, undefined]) {
      expect(why(own, "name", "")).toBe("Each Vertrag must have a name.");
      expect(why(own, "who", "Nobody")).toBe('There is no Person called "Nobody".');
    }
    const say = sayer(null);
    for (const text of MANY.english) expect(say(text, "{0}", "{1}", "{2}")).toBe(text);
  });
  it("shows Yes and No in the app's words in the table", () => {
    const show = (own: Said | null) => { const b = recordBulk(tools, specs, rows, undefined, undefined, sayer(own)); return [true, false].map((v) => b.show(field("hot"), v)); };
    expect(show(saidIn(MANY, "de"))).toEqual(["Ja", "Nein"]);
    expect(show(null)).toEqual(["Yes", "No"]);
  });
  it("say that there is nothing to print", async () => {
    const said = async (own: Said | null) => { try { await printer(window as never, PRINT_CSS, sayer(own))(null as never, ""); } catch (e) { return (e as Error).message; } return ""; };
    expect(await said(saidIn(MANY, "ar"))).toBe(sayer(saidIn(MANY, "ar"))("There is nothing to print."));
  });
});
