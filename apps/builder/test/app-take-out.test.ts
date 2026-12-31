// @vitest-environment happy-dom
// "Print or save" in the Records window (core/app/takeOut.ts, takeOutPanel.ts): the file of a spreadsheet and what comes back from
// it, and the screen with its page as Builder ships it. docs/design/builder-app-take-out.md
import { describe, expect, it, vi } from "vitest";
import { cellReader } from "../src/core/app/bring";
import { withApp } from "../src/core/app/history";
import { type AppRecord, RECORD_LIMITS, recordTools, tablesOf } from "../src/core/app/records";
import { sheetWriter } from "../src/core/app/takeOut";
import { draftOf } from "../src/core/blueprints";
import { openSheet, readSheetText, sheetTable } from "../src/core/sheet";
import { columnReader } from "../src/core/sheet/columns";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";

const block = (spec: unknown) => `<script type="application/json" data-mini-tables>${JSON.stringify(spec)}</script>`;
const SPEC = {
  people: { one: "person", many: "people", title: "name", fields: { name: "text!" } },
  leads: { one: "lead", title: "company", fields: { company: "text!", stage: "choice: New | Won", value: "number", followUp: "date", call: "datetime", hot: "yesno", contact: "link: people", tags: "list", notes: "long" } },
};
const tools = recordTools(RECORD_LIMITS);
const tables = tablesOf(block(SPEC));
const [people, leads] = [tables.find((t) => t.name === "people"), tables.find((t) => t.name === "leads")] as [(typeof tables)[0], (typeof tables)[0]];
const kept = (id: string, v: Record<string, unknown>): AppRecord => ({ id, createdAt: 1, updatedAt: 1, ...v });
const PEOPLE = [kept("p1", { name: "Jo Park" })];
const LEADS = [
  kept("a", { company: 'Ann "A", <Co> & Søn 🎈', stage: "Won", value: -5.25, followUp: "2026-03-31", call: "2026-03-31T09:30", hot: true, contact: "p1", tags: ["x, y"], notes: "one\ntwo_x0041_" }),
  kept("b", { company: "=1+1", stage: "New", value: 0, followUp: "1899-12-31", hot: false, contact: "gone", tags: ["a", "b, c"], notes: "+44 20\u0001" }),
];
const rowsOf = (n: string) => (n === "leads" ? LEADS : PEOPLE);
const writer = sheetWriter(tools, tables, rowsOf);
const part = (t = leads, records = LEADS) => ({ t, fields: t.fields, records });

describe("a spreadsheet of records", () => {
  it("has a sheet for each table, with dates as dates and text as it was written", async () => {
    const book = await openSheet(await writer.xlsx([part(people, PEOPLE), part()]));
    expect(book.names).toEqual(["People", "Leads"]);
    const { rows } = await book.sheet(1);
    expect(rows[0]).toEqual(["Company", "Stage", "Value", "Follow up", "Call", "Hot", "Contact", "Tags", "Notes"]);
    expect(rows[1]).toEqual(['Ann "A", <Co> & Søn 🎈', "Won", "-5.25", "2026-03-31", "2026-03-31T09:30", "Yes", "Jo Park", "x, y;", "one\ntwo_x0041_"]);
    // No text is a formula there, so none needs a mark in front. A day before 1900 is no day in a spreadsheet: it is written out.
    expect(rows[2]?.slice(0, 8)).toEqual(["=1+1", "New", "0", "1899-12-31", "", "No", "", "a; b, c"]);
  });
  it("comes back the same through the import", async () => {
    const cells = cellReader(tools, columnReader("en-GB"));
    const t = sheetTable(await (await openSheet(await writer.xlsx([part()]))).sheet(0));
    const map = leads.fields.map((f) => f.name);
    const back = t.rows.map((row) => Object.fromEntries(cells.goes(leads, map).map((g) => [g.field.name, cells.value(g.field, cells.cellOf(g, row), { order: "day", comma: false })])));
    expect(back[0]).toMatchObject({ company: LEADS[0]?.company, stage: "Won", value: -5.25, followUp: "2026-03-31", call: "2026-03-31T09:30", hot: true, tags: ["x, y"] });
    expect(back[1]).toMatchObject({ company: "=1+1", value: 0, followUp: "1899-12-31", tags: ["a", "b, c"] });
  });
  it("keeps a word of a list with a semicolon in it as one, in a .csv, an .xlsx and on the clipboard", async () => {
    const lists = [["a;b"], ["a;b", "c, d"], ["x, y", "z"], ["x, y"], ["one", "two"], ["-5% off"], ['say "a;b"', '"Big"']];
    const records = lists.map((tags, i) => kept(`r${i}`, { company: "'=Co", tags })), p = { ...part(leads, records), fields: leads.fields.filter((f) => ["company", "tags"].includes(f.name)) };
    const cells = cellReader(tools, columnReader("en-GB")), how = { order: "day" as const, comma: false };
    const back = (rows: string[][]) => rows.slice(1).map((r) => cells.value(p.fields[1] as (typeof leads.fields)[0], r[1] ?? "", how));
    expect(back((await (await openSheet(await writer.xlsx([p]))).sheet(0)).rows)).toEqual(lists);
    const csv = readSheetText(writer.csv(p)).rows;
    expect([back(csv), back(readSheetText(writer.tabbed(p)).rows)]).toEqual([lists, lists]);
    // An apostrophe that somebody typed stays: the one that is taken off is the one that was put in front.
    expect(cells.value(p.fields[0] as (typeof leads.fields)[0], csv[1]?.[0] ?? "", how)).toBe("'=Co");
    const link = { ...p.fields[1], type: "link" } as (typeof leads.fields)[0];
    expect(["'=Co", "'- none", "'Ann"].map((c) => cells.cellOf({ field: link, columns: [0] }, [c]))).toEqual(["=Co", "- none", "'Ann"]);
    // As people write them by hand.
    expect(cells.value(p.fields[1] as (typeof leads.fields)[0], 'red;blue\n"Big"; "dark, red";;', how)).toEqual(["red", "blue", '"Big"', '"dark, red"']);
  });
  it("keeps a long text as it was typed, with its headings in bold", async () => {
    const notes = "# Visit <1>\r\nAll well.\n## Next\n- [the menu](https://example.com/menu)\n\n@Jo Park #3";
    // Nothing makes the file smaller, so what is in it can be read.
    vi.stubGlobal("CompressionStream", undefined);
    const file = await writer.xlsx([part(leads, [kept("a", { company: "# Not one", notes })])]).finally(() => vi.unstubAllGlobals());
    const { rows } = await (await openSheet(file)).sheet(0);
    expect([rows[1]?.[0], rows[1]?.at(-1)]).toEqual(["# Not one", notes.replace("\r", "")]);
    expect([...new TextDecoder().decode(file).matchAll(/<b\/>.*?<t[^>]*>([^<]*)</g)].map((m) => m[1]).filter((x) => x?.startsWith("#"))).toEqual(["# Visit &lt;1&gt;", "## Next"]);
  });
  it("gives every sheet a name that a spreadsheet takes", async () => {
    const named = (many: string) => ({ ...part(people, PEOPLE), t: { ...people, many } });
    const long = "customers of the northern region and beyond";
    expect((await openSheet(await writer.xlsx([named("a/b: c?"), named(long), named(long.toUpperCase()), named("history")]))).names).toEqual(["A b c", "Customers of the northern regio", "CUSTOMERS OF THE NORTHERN R 2", "History 2"]);
  });
});

// ---- the screen

const SCRIPT = `const d = mini.table("leads"); mini.table("people"); const list = document.getElementById("list"); const draw = () => { list.textContent = d.all().map((x) => x.company).join(","); }; d.examples([{ company: "Example" }]); d.onChange(draw); draw(); document.body.setAttribute("data-started", "");`;
const app = (spec: unknown = SPEC): AppDraft => ({ html: `<!doctype html><html><head><title>Sales</title></head><body><main class="page"><ul id="list"></ul><input id="name"><button id="add">Add</button></main>${block(spec)}<script>${SCRIPT}</script></body></html>`, header: { name: "Sales", description: "Sales.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} });
const draft = (spec?: unknown): Draft => ({ ...withApp(draftOf("focus"), app(spec)), name: "Sales" });
const wait = <T>(what: () => T) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const KV = [...PEOPLE.map((r) => [`tb:people:${r.id}`, r]), ...LEADS.map((r) => [`tb:leads:${r.id}`, r]), ["tb:leads:c", kept("c", { company: "Birch", stage: "New" })]] as [string, unknown][];

async function start(kv = KV, first = "Records", spec?: unknown) {
  const p = office(draft(spec)).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  const printed: { title: string; text: string; heads: string[]; css: string }[] = [];
  (p.win as unknown as { print(): void }).print = () => {
    p.win.dispatchEvent(new p.win.Event("beforeprint"));
    const paper = p.el("[data-mini-print]");
    printed.push({ title: p.win.document.title, heads: [...paper.querySelectorAll("h1,h2")].map((h) => h.textContent ?? ""), text: [...paper.children].filter((e) => e.tagName !== "STYLE").map((e) => e.textContent).join("|"), css: paper.querySelector("style")?.textContent ?? "" });
    p.win.dispatchEvent(new p.win.Event("afterprint"));
  };
  const inside = () => p.el("[data-mini-records-window]").shadowRoot as unknown as ShadowRoot;
  const all = (s: string) => [...inside().querySelectorAll(s)] as HTMLElement[];
  const h = {
    p, printed, all,
    page: () => all(".page")[0]?.textContent?.replace(/^.*?@page\{.*?\}\}/s, "") ?? "",
    title: (t: string) => wait(() => expect(all("h2")[0]?.textContent).toBe(t)),
    press: async (label: string) => (await wait(() => { const b = all("dialog button").find((x) => x.textContent?.startsWith(label) && !(x as HTMLButtonElement).disabled); if (!b) throw new Error(`no ${label}`); return b; })).click(),
    choose: (name: string, option: string) => {
      const s = all("select").find((x) => x.getAttribute("aria-label") === name) as HTMLSelectElement;
      s.selectedIndex = [...s.options].findIndex((o) => o.textContent === option);
      expect(s.selectedIndex).toBeGreaterThan(-1);
      s.dispatchEvent(new p.win.Event("change", { bubbles: true }) as never);
    },
  };
  ((await wait(() => { const b = p.el("[data-mini-records]")?.shadowRoot?.querySelector("button"); if (!b) throw new Error("no way in"); return b; })) as unknown as HTMLButtonElement).click();
  await h.title(first);
  return h;
}

describe("the screen to print or save", () => {
  it("shows the page first, prints it alone, and leaves the app as it was", async () => {
    const h = await start();
    await h.press("Leads (3)");
    await h.title("Print or save leads");
    expect(h.page()).toContain("CompanyStageValueFollow upCallHotContactTagsNotes");
    expect(h.page()).toMatch(/Sales · 3 leads · /);
    await h.press("Print or save as PDF");
    await wait(() => expect(h.printed).toHaveLength(1));
    expect(h.printed[0]).toMatchObject({ title: "Leads", heads: ["Leads"] });
    expect(h.printed[0]?.text).toContain("Jo Park");
    expect(h.printed[0]?.css).toContain("size:landscape");
    await wait(() => expect(h.p.el("[data-mini-paper]")).toBeNull());
    expect(h.p.win.document.title).toBe("Sales");
    expect(h.p.el("[data-mini-print-off],[data-mini-print-in]")).toBeNull();
  });
  it("shows the first page as it prints: on its side where the paper can turn, and without a record that has no room on it", async () => {
    const h = await start();
    // Every row starts 400 lower than the one before it, on a page that ends at 1,000.
    (h.p.win.Element.prototype as unknown as { getBoundingClientRect(this: Element): unknown }).getBoundingClientRect = function () {
      const n = this.tagName === "TR" ? Array.from(this.parentElement?.children ?? []).indexOf(this) : -1;
      return { top: 0, left: 0, width: 0, height: 0, bottom: n < 0 ? 1000 : 400 * (n + 1) };
    };
    const on = (value: string) => Object.defineProperty(h.p.win.navigator, "userAgent", { configurable: true, value });
    on("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36");
    const picture = () => h.all(".page > *")[0]?.style.width;
    await h.press("Leads (3)");
    await h.title("Print or save leads");
    expect(picture()).toBe("1123px");
    expect(h.all(".page tbody tr").map((r) => r.style.visibility)).toEqual(["", "", "hidden", "hidden"]);
    // WebKit on Linux in a Mini that cannot turn its paper yet.
    on("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15");
    h.choose("On paper", "Each in full");
    h.choose("On paper", "As a list");
    expect(picture()).toBe("794px");
  });
  it("prints each in full, and leaves columns out of the page and the file", async () => {
    const h = await start();
    await h.press("Leads (3)");
    await h.title("Print or save leads");
    const box = (name: string) => h.all("label.c").find((l) => l.textContent === name)?.querySelector("input") as HTMLInputElement;
    for (const n of ["Notes", "Tags", "Contact", "Hot", "Call", "Value"]) { box(n).checked = false; box(n).dispatchEvent(new h.p.win.Event("change", { bubbles: true }) as never); }
    expect(h.all("summary")[0]?.textContent).toBe("3 of 9 columns");
    expect(h.page()).toContain("CompanyStageFollow up");
    expect(h.page()).not.toContain("Jo Park");
    h.choose("On paper", "Each in full");
    await h.press("Print or save as PDF");
    await wait(() => expect(h.printed).toHaveLength(1));
    expect(h.printed[0]?.heads).toEqual(["Leads", LEADS[0]?.company, "=1+1", "Birch"]);
    // What a record does not have takes no room on the paper.
    expect(h.printed[0]?.text).toContain("BirchStageNew");
    expect(h.printed[0]?.css).not.toContain("landscape");
    expect(h.all(".out .sub").map((e) => e.textContent).join(" ")).toContain("Save as .csv instead. Notes are plain words in it.");
    await h.press("Save as .csv instead");
    await wait(() => expect(h.p.saved).toHaveLength(1));
    expect(await h.p.saved[0]?.text()).toContain("Company,Stage,Follow up\r\n");
  });
  it("shows all the files of a field, and names them in the file", async () => {
    const spec = { ...SPEC, leads: { ...SPEC.leads, fields: { ...SPEC.leads.fields, photos: "files" } } };
    const file = (id: string, type = "image/jpeg") => ({ id, name: id, type, size: 10 });
    const photos = [file("wall.jpg"), file("plan.pdf", "application/pdf"), file("roof.jpg")];
    const h = await start([["tb:leads:c", kept("c", { company: "Birch", stage: "New", photos })]] as typeof KV, "Records", spec);
    await h.press("Leads (1)");
    await h.title("Print or save leads");
    expect(h.page()).toMatch(/Photoswall\.jpg/);
    // A picture that is on a teammate's computer leaves its name.
    await h.press("Print or save as PDF");
    await wait(() => expect(h.printed).toHaveLength(1));
    for (const { name } of photos) expect(h.printed[0]?.text).toContain(name);
    await h.press("Save as .csv instead");
    await wait(() => expect(h.p.saved).toHaveLength(1));
    expect(await h.p.saved[0]?.text()).toContain('"wall.jpg; plan.pdf; roof.jpg"');
  });
  it("takes what the table shows: the ticked ones, the ones that match, in their order", async () => {
    const h = await start();
    await h.press("Open the table");
    await h.title("Look after many at once");
    h.choose("Show", "Leads");
    const search = await wait(() => { const s = h.all('input[type="search"],input[aria-label="Search"]')[0] as HTMLInputElement; expect(s).toBeTruthy(); return s; });
    search.value = "new"; search.dispatchEvent(new h.p.win.Event("input", { bubbles: true }) as never);
    await wait(() => expect(h.all("dialog")[0]?.textContent).toContain("2 of 3 leads"));
    await h.press("Print or save");
    await h.title("Print or save leads");
    expect(h.page()).toMatch(/Sales · 2 leads that match “new” · /);
    expect(h.page()).not.toContain("Ann");
    h.choose("Which", "All 3 leads");
    await wait(() => expect(h.page()).toContain("Ann"));
    await h.press("Back");
    await h.title("Look after many at once");
    await wait(() => expect(h.all("dialog")[0]?.textContent).toContain("2 of 3 leads"));
    h.all('[role="gridcell"]')[0]?.click();
    await h.press("Print or save");
    await h.title("Print or save leads");
    // One record is read whole.
    expect(h.all("select").map((s) => (s as HTMLSelectElement).selectedOptions[0]?.textContent)).toEqual(["The ticked one", "In full"]);
    await h.press("Print or save as PDF");
    await wait(() => expect(h.printed).toHaveLength(1));
    expect(h.printed[0]?.heads).toEqual([h.printed[0]?.title.startsWith("Birch") ? "Birch" : "=1+1"]);
  });
  it("saves everything as one file, and says so", async () => {
    const h = await start();
    await h.press("Everything");
    await h.title("Print or save everything");
    expect(h.page()).toContain("People (1)");
    await h.press("Save as a spreadsheet");
    await wait(() => expect(h.all('[role="status"]')[0]?.textContent).toMatch(/^Saved as Sales \d{4}-\d\d-\d\d\.xlsx\. Look in your downloads\.$/));
    const bytes = new Uint8Array(await (h.p.saved[0] as unknown as Blob).arrayBuffer());
    const book = await openSheet(bytes);
    expect(book.names).toEqual(["People", "Leads"]);
    expect((await book.sheet(1)).rows).toHaveLength(4);
  });
  it("puts the page in the downloads where nothing prints", async () => {
    const h = await start();
    (h.p.win as unknown as { print(): void }).print = () => {};
    const click = vi.spyOn(h.p.win.HTMLElement.prototype, "click");
    await h.press("People (1)");
    await h.press("Print or save as PDF");
    await wait(() => expect(h.all('[role="status"]')[0]?.textContent).toContain("the page is in your downloads"));
    expect(click).toHaveBeenCalled();
    expect(h.p.el("[data-mini-paper]")).toBeNull();
  });
  it("never takes examples, and has nothing to offer without records", async () => {
    const h = await start([], "Bring in from a spreadsheet");
    expect(h.all("dialog")[0]?.textContent).not.toContain("Print or save");
  });
});
