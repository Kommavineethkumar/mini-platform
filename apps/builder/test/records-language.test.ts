// @vitest-environment happy-dom
// Mini's Records window in an app that is not in English (core/app/recordsPanel.ts, recordsWords.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { RECORD_ERRORS, RECORD_ERRORS_SAID, RECORDS, recordsSaid, WAY, waySaid } from "../src/core/app/recordsWords";
import { sayer, textsOf } from "../src/core/app/say";
import { TIES } from "../src/core/app/tiesWords";
import { WORD_LANGUAGES } from "../src/core/app/words";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft } from "../src/core/types";
import { office } from "./office";
import { expectWhole, spoken } from "./said";

const at = (path: string) => readFileSync(join(import.meta.dirname, "../src/core", path), "utf8");

describe("the words of the Records window", () => {
  it("are there in every language, with the same gaps", () => {
    expectWhole(WAY);
    expectWhole(RECORDS);
    expect(Object.keys(RECORD_ERRORS_SAID).sort()).toEqual([...WORD_LANGUAGES].sort());
    for (const [code, said] of Object.entries(RECORD_ERRORS_SAID)) {
      const own = textsOf(said);
      expect([code, own.length]).toEqual([code, RECORD_ERRORS.length]);
      // What a person wrote is in the sentence again, all of it.
      for (const [i, pattern] of RECORD_ERRORS.entries()) expect([code, pattern, [...new Set(own[i]?.match(/\d(?=\D|$)/g) ?? [])].length]).toEqual([code, pattern, (pattern.match(/(?<!\\)\((?!\?)/g) ?? []).length]);
    }
  });

  it("are the ones the window says, and no others", () => {
    const source = at("app/recordsPanel.ts"), cut = source.indexOf("function recordsPanel(");
    expect(cut).toBeGreaterThan(0);
    const way = source.slice(0, cut), panel = source.slice(cut);
    expect(spoken(way, WAY)).toEqual({ missing: [], unused: [] });
    const said = spoken(panel, RECORDS), counted = spoken(panel, RECORDS, "counted");
    // The button beside the table says what that screen is called (tiesWords.ts).
    expect([said.missing.filter((t) => !TIES.english.includes(t)), counted.missing]).toEqual([[], []]);
    // The rest are what a file, a copy or a record's own checks say.
    const elsewhere = ["sheet/read.ts", "app/bring.ts", "app/broughtIn.ts", "app/records.ts"].map(at).join("\n");
    expect(said.unused.filter((t) => counted.unused.includes(t) && !elsewhere.includes(t))).toEqual([]);
  });

  it("say what went wrong with what the person wrote in it", () => {
    const de = sayer(recordsSaid("de"));
    expect(de.why('There is no firm called "Undo".')).toBe("„Undo“ gibt es nicht (firm).");
    expect(de.why("Nothing was changed. That did not work. Try again.")).toBe("Es wurde nichts geändert. Das hat nicht geklappt. Bitte noch einmal versuchen.");
    expect(de.why("Mini stopped answering, so some of them may have been saved. Look again when it is back.")).toMatch(/wieder da ist\.$/);
    expect(de.why("Give the name of the deal.")).toBe("Name: bitte ausfüllen.");
    expect(sayer(null).why("Nothing was changed. X.")).toBe("Nothing was changed. X.");
    expect(recordsSaid("en")).toBeNull();
    expect(waySaid("en")).toBeNull();
  });
});

// A table called Records and a record called Undo: words of Mini's in English, and the person's here.
const TABLES = '<script type="application/json" data-mini-tables>{"records":{"one":"record","title":"name","fields":{"name":"text!"}},"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: New | Won","value":"number","firm":"link: records"}}}</script>';
const SCRIPT = `const deals = mini.table("deals"), list = document.getElementById("list");
const draw = () => { list.textContent = deals.all().map((d) => d.name).join(","); };
deals.onChange(draw); draw(); document.body.setAttribute("data-started", "");`;
const BODY: Record<string, string> = { de: "Geschäfte und Firmen im Überblick", ar: "الصفقات والشركات في مكان واحد", en: "Deals and firms in one place" };
const app = (lang: string): AppDraft => ({ html: `<!doctype html><html lang="${lang}"><head><title>Crm</title></head><body><main class="page"><p>${BODY[lang]}</p><ul id="list"></ul></main>${TABLES}<script>${SCRIPT}</script></body></html>`, header: { name: "Crm", description: "Crm.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} });
/** Words that German has not. */
const ENGLISH = /\b(?:the|are|were|of|with|and|or|your|you|rows?|back|copy|here|take|bring|add|added|this|one|not|there|empty|choose|sheet)\b/i;
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const CSV = "Name,Status,Price,Firm\r\nUndo,won,\"1,200\",Records\r\nBirch,Lost,abc,Records\r\n,New,1,\r\nCedar,New,3,Pine\r\n";

async function open(lang: string, kv: [string, unknown][] = []) {
  const p = office({ ...withApp(draftOf("focus"), app(lang)), name: "Crm" }).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  const say = sayer(recordsSaid(lang)), shadow = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  const way = () => shadow("[data-mini-records]")?.querySelector("button") as HTMLButtonElement;
  const inside = () => shadow("[data-mini-records-window]"), dialog = () => inside().querySelector("dialog") as HTMLDialogElement;
  /** All a person reads or hears on a screen, one piece of text per line. */
  const read = () => {
    const out: string[] = [], walk = (n: Node) => {
      if (n.nodeType === 3) out.push(n.textContent ?? "");
      const e = n as Element;
      if (e.tagName === "STYLE") return;
      if (n.nodeType === 1) for (const a of ["aria-label", "title", "placeholder"]) if (e.hasAttribute(a)) out.push(e.getAttribute(a) ?? "");
      for (const c of [...n.childNodes]) walk(c);
    };
    walk(dialog());
    return out.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
  };
  const title = (t: string) => wait(() => expect(inside().querySelector("h2")?.textContent).toBe(t));
  const press = async (label: string) => (await vi.waitFor(() => {
    const found = [...dialog().querySelectorAll("button")].find((b) => b.textContent?.startsWith(label) && !b.disabled);
    if (!found) throw new Error(`no "${label}" in "${read().join(" | ")}"`);
    return found;
  }, { timeout: 4000 })).click();
  const drop = (name: string, text: string) => {
    const bytes = new TextEncoder().encode(text), e = new p.win.Event("drop", { bubbles: true, cancelable: true }) as unknown as { dataTransfer: unknown };
    e.dataTransfer = { files: [{ name, size: bytes.length, arrayBuffer: async () => bytes.buffer, text: async () => text }] };
    dialog().querySelector(".drop")?.dispatchEvent(e as never);
  };
  return { p, say, way, dialog, read, title, press, drop, stored: () => [...p.kv].filter(([k]) => k.startsWith("tb:deals:")).map(([, v]) => (v as { name: string }).name).sort() };
}

/** The whole way from a file to records and back. What is on each screen. */
async function through(lang: string): Promise<Record<string, string[]>> {
  let h = await open(lang);
  const { say } = h, on: Record<string, string[]> = {};
  await wait(() => expect(h.way()).toBeTruthy());
  on.way = [h.way().textContent ?? ""];
  h.way().click();
  await h.title(say("Bring in from a spreadsheet"));
  on.file = h.read();
  h.drop("x.pdf", "%PDF\u0000");
  await wait(() => expect(h.dialog().querySelector('[role="alert"]')).toBeTruthy());
  on.wrong = h.read();
  h.drop("deals.csv", CSV);
  await h.title(say("Match the columns"));
  on.columns = h.read();
  await h.press(say("Next"));
  await h.title(say("Check before you bring them in"));
  on.check = h.read();
  await h.press(say("Bring in {0}", say.other ? "" : "3 deals").trim());
  await h.title(say("Done"));
  on.done = h.read();
  expect(h.stored()).toEqual(["Birch", "Cedar", "Undo"]);
  // Closed, and opened again another day.
  h = await open(lang, [...h.p.kv]);
  await wait(() => expect(h.way().textContent).toBe(say("Records")));
  h.way().click();
  await h.title(say("Records"));
  on.full = h.read();
  await h.press(say("Take back…"));
  await h.title(say("Take this back?"));
  on.back = h.read();
  await h.press(say("Take it back"));
  await h.title(say("Records"));
  await wait(() => expect(h.stored()).toEqual([]));
  on.home = h.read();
  return on;
}

// In a page every date and list is said in the app's language (language.ts `languageBoot`). Here the scripts share this file's own `Intl`.
const intl = Intl as { ListFormat: typeof Intl.ListFormat }, { ListFormat } = Intl, dates = { toLocaleString: Date.prototype.toLocaleString, toLocaleDateString: Date.prototype.toLocaleDateString, toLocaleTimeString: Date.prototype.toLocaleTimeString };
const speak = (lang: string) => {
  intl.ListFormat = class extends ListFormat { constructor(l?: Intl.LocalesArgument, o?: Intl.ListFormatOptions) { super(l ?? lang, o); } };
  for (const [name, own] of Object.entries(dates)) Object.defineProperty(Date.prototype, name, { configurable: true, writable: true, value(this: Date, l?: Intl.LocalesArgument, o?: Intl.DateTimeFormatOptions) { return own.call(this, l ?? lang, o); } });
};
afterEach(() => { intl.ListFormat = ListFormat; Object.assign(Date.prototype, dates); });

describe("the Records window in another language", () => {
  it("is in Arabic from the first screen to the last", async () => {
    speak("ar");
    const on = await through("ar");
    // Latin letters are left only in names of products and files, and in what the person wrote.
    const left = Object.entries(on).flatMap(([screen, texts]) => texts.filter((t) => t.replace(/Google Sheets|Excel|Numbers|Mini|PDF|\.csv|\.xlsx|\.json|\bCrm\b|\b(?:records?|deals?|name|stage|value|firm|new|won|status|price|undo|birch|cedar|pine|lost|abc)\b/gi, "").match(/[A-Za-z]{2,}/)).map((t) => `${screen}: ${t}`));
    expect(left).toEqual([]);
    expect(on.way).toEqual(["استيراد من جدول بيانات"]);
    expect(on.check?.join(" ")).toContain("سيُضاف: 3 deals");
  });

  it("is in German, and leaves a table called Records and a record called Undo as they are", async () => {
    speak("de");
    const on = await through("de"), check = on.check?.join(" ") ?? "";
    const left = Object.entries(on).flatMap(([screen, texts]) => texts.filter((t) => ENGLISH.test(t.replace(/Google Sheets/g, ""))).map((t) => `${screen}: ${t}`));
    expect(left).toEqual([]);
    expect(on.wrong?.join(" ")).toContain("Das ist keine Tabelle, die Mini lesen kann.");
    expect(check).toMatch(/Neu: 3 deals/);
    expect(check).toContain("Zeile 4: Name: bitte ausfüllen.");
    expect(check).toContain('Zeile 3: Value: "abc" ist keine Zahl.');
    expect(check).toContain("Undo");
    expect(check).toMatch(/2 records/);
  });

  it("is as it was in an English app", async () => {
    const on = await through("en");
    expect(on.way).toEqual(["Bring in from a spreadsheet"]);
    expect(on.check?.join(" ")).toContain("3 deals are added and 1 is left out. 2 records are added too.");
    expect(on.home?.join(" ")).toContain("3 deals and 2 records were removed.");
  });

  it("saves a copy and puts it back in German", async () => {
    speak("de");
    const h = await open("de", [["tb:records:f", { id: "f", name: "Undo", createdAt: 1, updatedAt: 1 }], ["tb:deals:a", { id: "a", name: "Records", stage: "Won", value: 5, firm: "f", createdAt: 1, updatedAt: 1 }]]), { say } = h;
    await wait(() => expect(h.way()?.textContent).toBe("Einträge"));
    h.way().click();
    await h.title("Einträge");
    await h.press("Kopie von allem speichern");
    await wait(() => expect(h.read().join(" ")).toMatch(/Gespeichert als Crm Kopie \S+\.json, Einträge darin: 2\./));
    const text = (await h.p.saved[0]?.text()) ?? "", bytes = new TextEncoder().encode(text);
    await h.press("Kopie zurückspielen");
    const input = h.p.el("[data-mini-records-window]").shadowRoot?.querySelector('input[type="file"]') as unknown as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [{ name: "copy.json", size: bytes.length, arrayBuffer: async () => bytes.buffer, text: async () => text }] });
    input.dispatchEvent(new h.p.win.Event("change") as never);
    await h.title(say("Put a copy back"));
    const seen = h.read();
    expect(seen).toContain("Es ist schon dasselbe");
    expect(seen.join(" ")).toContain("Eine Kopie von Crm, gespeichert am ");
    expect(seen.filter((t) => ENGLISH.test(t))).toEqual([]);
  });
});
