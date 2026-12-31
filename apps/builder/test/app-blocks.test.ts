// @vitest-environment happy-dom
// The blocks Mini supplies to a made app's script (core/app/blocks.ts), run as they are put in the page: their source text, in a
// function that has `mini` and `localStorage`, over a real DOM. What a person does with each one, redraws that keep their place,
// and text from a record that looks like markup.
import source from "./fixtures/blocks-app.html?raw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCKS, COMPOSED } from "../src/core/app/blocks";
import { checkApp } from "../src/core/app/check";
import { blocksFor } from "../src/core/app/kit";
import { applyStyle, DEFAULT_STYLE } from "../src/core/app/look";
import { reviewSystemPrompt } from "../src/core/app/plan";
import { EDIT_INSTRUCTION } from "../src/core/app/prompt";
import { sanitize } from "../src/core/app/sanitize";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

type Block = (el: Element, options: Record<string, unknown>) => void;
interface Form { read(): Record<string, unknown>; focus(): void; error(message: string): void; dirty(): boolean }
interface Blocks { fields(el: Element, table: string, values?: unknown, skip?: string[]): Form; board: Block; month: Block; chart: Block; picker: Block; undoToast(text: string, undo?: () => void): void }

const HOSTILE = '<img src=x onerror="window.hit=1">';
const TABLES = {
  clients: { one: "client", title: "name", fields: { name: "text!" } },
  Leads: {
    one: "lead",
    title: "company",
    fields: { company: "text!", stage: "choice: New | Talking | Won", value: "number", followUp: "date", at: "datetime", hot: "yesno", client: "link!: clients", mail: "email", site: "url", tags: "list", scan: "file", notes: "long" },
  },
};
const CLIENTS = [{ id: "c2", name: "Birch" }, { id: "c1", name: "Alder" }];

let mini: { table(name: string): { all(): unknown[]; get?(id: string): unknown }; keepFile?: (f: unknown) => Promise<unknown>; fileUrl?: (f: unknown) => Promise<string>; viewFile?: (...a: unknown[]) => boolean } | undefined;
let viewed: unknown[][] = [];
const load = () =>
  new Function("mini", `${blocksFor(Object.keys(BLOCKS).map((n) => `${n}();`).join(""))}\nreturn { ${Object.keys(BLOCKS).join(", ")} };`)(mini) as Blocks;

const $ = <E extends HTMLElement = HTMLElement>(css: string) => document.querySelector(css) as E;
const $$ = (css: string) => [...document.querySelectorAll<HTMLElement>(css)];
const texts = (css: string) => $$(css).map((n) => n.textContent);
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const set = (css: string, value: string) => {
  const el = $<HTMLInputElement>(css);
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
};
let host: HTMLElement;
let b: Blocks;

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><form id="form"><div id="host"></div><button id="save">Save</button></form>`;
  mini = { table: () => ({ all: () => CLIENTS, get: () => null }), keepFile: async () => ({ id: "abcdefgh1", name: "scan.pdf", type: "application/pdf", size: 3 }), fileUrl: async () => "data:image/png;base64,AA==", viewFile: (...a) => { viewed.push(a); return true; } };
  viewed = [];
  host = $("#host");
  b = load();
});
afterEach(() => {
  vi.useRealTimers();
  expect((window as unknown as { hit?: number }).hit).toBeUndefined();
  expect(document.querySelector("img")).toBeNull();
});

describe("fields", () => {
  it("draws a labelled control of the right kind for every field, and says which are needed", () => {
    b.fields($("#form"), "leads", {});
    expect($$("[data-mini-fields] label").map((l) => l.textContent)).toEqual(["Company (required)", "Stage", "Value", "Follow up", "At", "Hot", "Client (required)", "Mail", "Site", "Tags", "Scan", "Choose a file or drop it here", "Notes"]);
    expect($$("[data-mini-fields] [name]").map((n) => (n as HTMLInputElement).type)).toEqual(["text", "select-one", "number", "date", "datetime-local", "checkbox", "select-one", "email", "url", "text", "file", "textarea"]);
    for (const n of $$("[data-mini-fields] [name]")) expect((n as HTMLInputElement).labels?.length, n.getAttribute("name") ?? "").toBe(n.getAttribute("name") === "scan" ? 2 : 1);
    expect($("[name=company]").getAttribute("aria-required")).toBe("true");
    expect($("[name=value]").hasAttribute("aria-required")).toBe(false);
    // The form's own controls are left where they were.
    expect($("#save").parentElement).toBe($("#form"));
    expect($<HTMLFormElement>("#form").noValidate).toBe(true);
  });

  it("offers how often a record comes back as a choice, and starts with not at all", () => {
    $("script[data-mini-tables]").textContent = JSON.stringify({ jobs: { one: "job", title: "what", fields: { what: "text!", due: "date", done: "yesno", repeats: "repeat: due | note" } } });
    expect(b.fields(host, "jobs", {}).read()).toMatchObject({ repeats: "Does not repeat" });
    expect(texts("[name=repeats] option")).toEqual(["Does not repeat", "Every day", "Every weekday", "Every week", "Every 2 weeks", "Every month", "Every 3 months", "Every year"]);
    expect(b.fields(host, "jobs", { repeats: "Every week" }).read()).toMatchObject({ repeats: "Every week" });
  });

  it("reads values the table takes: the first choice, null for blank, numbers, lists and true or false", () => {
    const form = b.fields(host, "leads", {});
    expect(form.read()).toEqual({ company: null, stage: "New", value: null, followUp: null, at: null, hot: false, client: null, mail: null, site: null, tags: [], scan: null, notes: null });
    expect(form.dirty()).toBe(false);
    set("[name=company]", "Acme");
    set("[name=value]", "12.5");
    set("[name=tags]", "red, , blue");
    set("[name=client]", "c1");
    $<HTMLInputElement>("[name=hot]").checked = true;
    expect(form.dirty()).toBe(true);
    expect(form.read()).toMatchObject({ company: "Acme", value: 12.5, tags: ["red", "blue"], client: "c1", hot: true });
  });

  it("fills a record in, and gives back untouched values as they were", () => {
    const tags = ["a, b", "c"];
    const form = b.fields(host, "LEADS", { id: "1", company: HOSTILE, stage: "Lost", value: 0, client: "gone", tags, at: "2026-12-24T10:30", hot: true });
    expect($<HTMLInputElement>("[name=company]").value).toBe(HOSTILE);
    expect(texts("[name=stage] option")).toEqual(["New", "Talking", "Won", "Lost"]);
    expect($<HTMLSelectElement>("[name=client]").selectedOptions[0]?.textContent).toBe("Not there any more");
    expect(form.read()).toMatchObject({ stage: "Lost", value: 0, client: "gone", tags, at: "2026-12-24T10:30", hot: true });
    expect(form.dirty()).toBe(false);
  });

  it("offers a linked table's records by name, in order", () => {
    b.fields(host, "leads", {});
    expect(texts("[name=client] option")).toEqual(["Choose one", "Alder", "Birch"]);
  });

  it("puts an error beside the field it names, else under the form, and clears it when the person types", () => {
    const form = b.fields(host, "leads", {});
    form.error("Give the follow up of the lead.");
    const input = $("[name=followUp]");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Give the follow up of the lead.");
    expect(document.activeElement).toBe(input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    form.error('"company" is not a stage. Use New, Talking or Won.');
    expect(document.activeElement).toBe($("[name=stage]"));
    form.error("Something else went wrong.");
    expect($("[role=alert]").textContent).toBe("Something else went wrong.");
    form.error("");
    expect($("[role=alert]").hidden).toBe(true);
    expect($$("[aria-invalid]")).toEqual([]);
  });

  it("says beside a time whose it is, once somebody in the team writes times in another zone", () => {
    b.fields(host, "leads", {});
    expect(host.textContent).not.toContain("your own time");
    host.replaceChildren();
    mini = { ...mini, written: () => ({}) } as typeof mini;
    b = load();
    b.fields(host, "leads", {});
    const at = $<HTMLInputElement>('[name="at"]');
    expect((at.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent)).toEqual(["", "In your own time"]);
    expect(host.textContent?.match(/In your own time/g)).toHaveLength(1);
  });
  it("leaves out what the app fills in itself, but never the title a person has to give", () => {
    const names = () => $$("#form [name]").map((el) => el.getAttribute("name"));
    b.fields(host, "leads", {}, ["company", "value"]);
    expect(names()).toContain("company");
    expect(names()).not.toContain("value");
    const said = $("script[data-mini-tables]"), spec = JSON.parse(said.textContent ?? "{}");
    spec.Leads.fields.company = "text";
    said.textContent = JSON.stringify(spec);
    b.fields(host, "leads", {}, ["company", "value"]);
    expect(names()).not.toContain("company");
    // Hidden in the table alone, the title stays.
    spec.Leads.hidden = ["company"];
    said.textContent = JSON.stringify(spec);
    b.fields(host, "leads", {});
    expect(names()).toContain("company");
  });

  it("keeps several files in one field, one after another, takes each away, and stops at twelve", async () => {
    const said = $("script[data-mini-tables]"), spec = JSON.parse(said.textContent ?? "{}");
    spec.Leads.fields.scan = "files";
    said.textContent = JSON.stringify(spec);
    let n = 0;
    if (mini) mini.keepFile = async (f) => ({ id: `abcdefgh${++n}`, name: (f as File).name, type: "application/pdf", size: 1 });
    const give = (...names: string[]) => {
      Object.defineProperty(input, "files", { value: names.map((name) => ({ name })), configurable: true });
      input.dispatchEvent(new Event("change"));
    };
    const form = b.fields(host, "leads", {});
    const input = $<HTMLInputElement>("[name=scan]");
    expect(input.multiple).toBe(true);
    expect(form.read().scan).toEqual([]);
    expect(form.dirty()).toBe(false);
    give("a.pdf", "b.pdf");
    expect($("[data-mini-fields]").textContent).toContain("Adding file 1 of 2");
    await vi.waitFor(() => expect(form.read().scan).toMatchObject([{ name: "a.pdf" }, { name: "b.pdf" }]));
    expect(form.dirty()).toBe(true);
    expect($(".mk-drop").textContent).toContain("Add more");
    $("[aria-label='Remove the file a.pdf']").click();
    expect(form.read().scan).toMatchObject([{ name: "b.pdf" }]);
    give(...Array.from({ length: 12 }, (_, i) => `${i}.pdf`));
    await vi.waitFor(() => expect(form.read().scan).toHaveLength(12));
    expect($(".mk-drop").hidden).toBe(true);
    expect($("[data-mini-fields]").textContent).toContain("can hold up to 12 files, so not all of them were added");
  });

  it("keeps a chosen file, says so, and takes it away again", async () => {
    const form = b.fields(host, "leads", {});
    const input = $<HTMLInputElement>("[name=scan]");
    Object.defineProperty(input, "files", { value: [new Blob(["x"])] });
    input.dispatchEvent(new Event("change"));
    expect(() => form.read()).toThrow("Wait a moment: the scan is still being added.");
    await vi.waitFor(() => expect(form.read().scan).toMatchObject({ name: "scan.pdf" }));
    expect($(".mk-file").textContent).toContain("scan.pdf");
    expect($(".mk-drop").hidden).toBe(true);
    $(".mk-file .mk-see").click();
    expect(viewed).toEqual([[expect.objectContaining({ name: "scan.pdf" }), undefined]]);
    $(".mk-file [aria-label='Remove the scan']").click();
    expect(form.read().scan).toBeNull();
    expect($(".mk-drop").hidden).toBe(false);
  });

  it("goes on from a field's only file to the others the app names", () => {
    const { miniFile } = new Function("mini", `${blocksFor("miniFile();")}\nreturn { miniFile };`)(mini) as { miniFile(v: unknown, small?: boolean, all?: unknown[]): HTMLElement };
    const plan = { id: "a", name: "plan.pdf", type: "application/pdf" }, all = [plan, { id: "b", name: "photo.png", type: "image/png" }];
    miniFile([plan], false, all).click();
    expect(viewed).toEqual([[plan, all]]);
  });

  it("takes a file that is dropped on it, and says why one cannot be kept", async () => {
    const form = b.fields(host, "leads", {});
    const drop = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"], files: [new Blob(["x"])] } });
    $(".mk-drop").dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(form.read().scan).toMatchObject({ name: "scan.pdf" }));
    $(".mk-file [aria-label='Remove the scan']").click();
    if (mini) mini.keepFile = async () => { throw new Error("\"film\" is too large: a file can be up to 2 MB."); };
    $(".mk-drop").dispatchEvent(Object.assign(new Event("drop", { bubbles: true }), { dataTransfer: { types: ["Files"], files: [new Blob(["x"])] } }));
    await vi.waitFor(() => expect($(".form-error:not([hidden])").textContent).toContain("too large"));
    expect($(".mk-drop").hidden).toBe(false);
  });

  it("leaves a file field out where files cannot be kept, and names a table that is not there", () => {
    mini = { table: () => ({ all: () => [] }) };
    const plain = load();
    plain.fields(host, "leads", {});
    expect($("[name=scan]")).toBeNull();
    expect(texts("[name=client] option")).toEqual(["None yet"]);
    expect(() => plain.fields(host, "nope", {})).toThrow('This app has no table called "nope".');
  });

  it("starts again in place when called again, with the focus where it was", () => {
    b.fields(host, "leads", {});
    set("[name=company]", "typed");
    $("[name=value]").focus();
    const again = b.fields(host, "leads", { company: "Acme" });
    expect($$("[data-mini-fields]")).toHaveLength(1);
    expect($<HTMLInputElement>("[name=company]").value).toBe("Acme");
    expect(document.activeElement).toBe($("[name=value]"));
    expect(again.dirty()).toBe(false);
    again.focus();
    expect(document.activeElement).toBe($("[name=company]"));
  });
});

describe("board", () => {
  let records: Array<{ id: string; name: string; stage: string }>;
  let opened: unknown[];
  const draw = (more: Record<string, unknown> = {}) =>
    b.board(host, {
      columns: ["New", "Talking", "Won"], records, by: "stage", title: (r: { name: string }) => r.name, sub: () => HOSTILE, onOpen: (id: string) => opened.push(id),
      onMove: (id: string, column: string) => {
        records = records.map((r) => (r.id === id ? { ...r, stage: column } : r));
        draw(more);
      },
      ...more,
    });
  const lanes = () => $$(".lane").map((l) => [l.dataset.lane, ...[...l.querySelectorAll(".mk-open")].map((n) => n.textContent)]);
  beforeEach(() => {
    opened = [];
    records = [{ id: "1", name: HOSTILE, stage: "New" }, { id: "2", name: "Two", stage: "Won" }];
  });

  it("draws every column with its count, its cards and words for an empty one", () => {
    draw({ empty: "No leads" });
    expect(lanes()).toEqual([["New", HOSTILE], ["Talking"], ["Won", "Two"]]);
    expect(texts(".lane .tag")).toEqual(["1", "0", "1"]);
    expect($('[data-lane="Talking"] > .sub').textContent).toBe("No leads");
    $(".mk-open").click();
    expect(opened).toEqual(["1"]);
  });

  it("moves a card with [ and ], keeps the focus on it, says so, and stops at the ends", () => {
    vi.useFakeTimers();
    draw();
    $('[data-id="2"] .mk-open').focus();
    key(document.activeElement as Element, "]");
    expect(lanes()[2]).toEqual(["Won", "Two"]);
    key(document.activeElement as Element, "[");
    expect(lanes()[1]).toEqual(["Talking", "Two"]);
    expect(document.activeElement).toBe($('[data-id="2"] .mk-open'));
    vi.advanceTimersByTime(50);
    expect(texts("[role=status] span")).toEqual(["Two moved to Talking"]);
  });

  const undoKey = (from: Element = document.body) => from.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));

  it("puts a card back with Undo, or Ctrl+Z, to where the first of several key presses found it", () => {
    vi.useFakeTimers();
    draw();
    $('[data-id="1"] .mk-open').focus();
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true }));
    vi.advanceTimersByTime(500);
    key(document.activeElement as Element, "]");
    vi.advanceTimersByTime(50);
    expect(lanes()[2]).toEqual(["Won", HOSTILE, "Two"]);
    $("form").append(document.createElement("input"));
    undoKey($("form > input"));
    expect(lanes()[0]).toEqual(["New"]);
    undoKey();
    expect(lanes()[0]).toEqual(["New", HOSTILE]);
    expect(document.activeElement).toBe($('[data-id="1"] .mk-open'));
    undoKey();
    expect(lanes()[0]).toEqual(["New", HOSTILE]);
    set('[data-id="2"] select', "New");
    vi.advanceTimersByTime(50);
    set('[data-id="2"] select', "Talking");
    vi.advanceTimersByTime(50);
    $("[data-mini-toast] button").click();
    expect(lanes()[0]).toEqual(["New", HOSTILE, "Two"]);
  });

  it("uses the way back the app gives, leaves the app's own words alone, and says nothing of a move that was not taken", () => {
    vi.useFakeTimers();
    const back = vi.fn();
    draw({ onMove: () => back });
    set('[data-id="2"] select', "New");
    vi.advanceTimersByTime(50);
    undoKey();
    expect(back).toHaveBeenCalledTimes(1);
    draw({ onMove: () => b.undoToast("Saved") });
    set('[data-id="2"] select', "New");
    vi.advanceTimersByTime(50);
    expect(texts("[data-mini-toast] span")).toEqual(["Saved"]);
    vi.advanceTimersByTime(9000);
    const refuse = () => draw({ onMove: () => { records = [...records]; refuse(); } });
    refuse();
    set('[data-id="2"] select', "New");
    expect($("[data-mini-toast]")).toBeNull();
  });

  it("moves a card with its Move menu, which names the card and offers the other columns", () => {
    draw();
    const menu = $<HTMLSelectElement>('[data-id="2"] select');
    expect(menu.getAttribute("aria-label")).toBe("Move Two to");
    expect([...menu.options].map((o) => o.textContent)).toEqual(["Move", "New", "Talking"]);
    menu.focus();
    set('[data-id="2"] select', "New");
    expect(lanes()[0]).toEqual(["New", HOSTILE, "Two"]);
    expect(document.activeElement).toBe($('[data-id="2"] select'));
  });

  const pointer = (type: string, x: number, more: Record<string, unknown> = {}, target: Element = host) =>
    target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: 10, pointerId: 1, pointerType: "mouse", button: 0, ...more }));
  const layOut = () => {
    host.getBoundingClientRect = () => ({ left: 0, right: 900 }) as DOMRect;
    $$(".lane").forEach((l, i) => { l.getBoundingClientRect = () => ({ left: i * 300, right: i * 300 + 299 }) as DOMRect; });
  };

  it("drags a card to another lane, and a drag never opens it", () => {
    draw();
    layOut();
    pointer("pointerdown", 40, {}, $('[data-id="1"] .mk-open'));
    pointer("pointermove", 42);
    expect($(".mk-ghost")).toBeNull();
    pointer("pointermove", 420);
    expect($(".mk-ghost").getAttribute("aria-hidden")).toBe("true");
    expect($("[data-over]").dataset.lane).toBe("Talking");
    pointer("pointerup", 420);
    $('[data-id="1"] .mk-open').click();
    expect(opened).toEqual([]);
    expect(lanes()[1]).toEqual(["Talking", HOSTILE]);
    expect($(".mk-ghost")).toBeNull();
  });

  it("marks no words of the page from the press on a card until it is let go", () => {
    draw();
    layOut();
    const marks = () => { const e = new Event("selectstart", { bubbles: true, cancelable: true }); $(".lane h2").dispatchEvent(e); return !e.defaultPrevented; };
    expect(marks()).toBe(true);
    pointer("pointerdown", 40, {}, $('[data-id="1"]'));
    expect(marks()).toBe(false);
    pointer("pointermove", 420);
    expect(marks()).toBe(false);
    pointer("pointerup", 420);
    expect(marks()).toBe(true);
  });

  it("Escape puts a dragged card back, and a finger scrolls instead of dragging", () => {
    draw();
    layOut();
    pointer("pointerdown", 40, {}, $('[data-id="1"]'));
    pointer("pointermove", 420);
    key(document.body, "Escape");
    pointer("pointerup", 420);
    expect(lanes()[0]).toEqual(["New", HOSTILE]);
    pointer("pointerdown", 40, { pointerType: "touch" }, $('[data-id="1"]'));
    pointer("pointermove", 420, { pointerType: "touch" });
    expect($(".mk-ghost")).toBeNull();
  });

  it("draws fifty cards of a long lane and a button for the next, counts them all, and shows a card moved there", () => {
    records = Array.from({ length: 130 }, (_, i) => ({ id: `n${i}`, name: `Card ${i}`, stage: "Talking" }));
    records.push({ id: "z", name: "Last", stage: "New" });
    draw();
    const talking = () => $$('[data-lane="Talking"] .mk-open').map((n) => n.textContent);
    const more = () => $$('[data-lane="Talking"] button').find((n) => /^Show/.test(n.textContent ?? ""));
    expect(texts(".lane .tag")).toEqual(["1", "130", "0"]);
    expect(talking()).toHaveLength(50);
    expect(more()?.textContent).toBe("Show 50 more of 80");
    more()?.click();
    expect(talking()).toHaveLength(100);
    set('[data-id="z"] select', "Talking");
    expect(talking()).toContain("Last");
    expect(texts(".lane .tag")).toEqual(["0", "131", "0"]);
  });

  it("shows a record whose value is no column in a lane of its own, never as moved", () => {
    records.push({ id: "3", name: "Odd", stage: "Lost" }, { id: "4", name: "Bare", stage: "" });
    draw();
    expect(texts(".lane h2")).toEqual(["New", "Talking", "Won", "Lost", "Not set"]);
    expect([...$<HTMLSelectElement>('[data-id="3"] select').options].map((o) => o.value)).toEqual(["", "New", "Talking", "Won"]);
  });

  it("has nothing to move with when the app takes no moves, and keeps its scroll on a redraw", () => {
    draw({ onMove: undefined });
    expect($("select")).toBeNull();
    host.scrollLeft = 120;
    draw({ onMove: undefined });
    expect(host.scrollLeft).toBe(120);
  });
});

describe("month", () => {
  const records = [
    { id: "a", name: HOSTILE, due: "2026-12-24" },
    ...["b", "c", "d", "e"].map((id) => ({ id, name: `Job ${id}`, due: "2026-12-24T09:00" })),
    { id: "f", name: "Trip", due: "2026-12-30", until: "2027-01-02" },
    { id: "g", name: "No day", due: null },
  ];
  const draw = (more: Record<string, unknown> = {}) => b.month(host, { records, date: "due", title: (r: { name: string }) => r.name, at: "2026-12", ...more });
  const cell = (n: string) => $$(".mk-month td").find((td) => !td.classList.contains("mk-out") && td.querySelector(".mk-num")?.firstChild?.textContent === n) as HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 24, 9) });
  });

  it("draws whole weeks from the locale's first day, with today said in words", () => {
    draw();
    expect($("h2").textContent).toBe("December 2026");
    expect($$(".mk-month tbody tr")).toHaveLength(5);
    expect(texts("th")[0]).toBe("Sun");
    expect(cell("24").querySelector(".mk-now")?.textContent).toBe("24, today");
    draw({ onDay: () => undefined });
    expect(cell("24").querySelector("button")?.getAttribute("aria-label")).toBe("Thursday, December 24, today, 5");
  });

  it("draws the shown month alone out of many, with what began before it and is not over", () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ id: `o${i}`, name: `Old ${i}`, due: `2025-${String((i % 12) + 1).padStart(2, "0")}-10` }));
    draw({ records: [...many, { id: "long", name: "Long one", due: "2025-06-10", until: "2026-12-03" }, { id: "in", name: "In it", due: "2026-12-24" }], end: "until" });
    expect(cell("24").textContent).toContain("In it");
    expect(cell("3").textContent).toContain("Long one");
    expect(cell("4").textContent).not.toContain("Long one");
    expect(host.textContent).not.toContain("Old ");
  });

  it("shows three on a full day and the rest behind a button that opens the day", () => {
    draw({ onOpen: () => undefined });
    expect([...cell("24").querySelectorAll(".mk-item")].map((n) => n.textContent)).toEqual([HOSTILE, "Job b", "Job c", "2 more"]);
    cell("24").querySelector<HTMLElement>(".mk-more")?.focus();
    cell("24").querySelector<HTMLElement>(".mk-more")?.click();
    expect(cell("24").querySelectorAll(".mk-item")).toHaveLength(6);
    expect(document.activeElement?.textContent).toBe("Show fewer");
    draw({ onOpen: () => undefined });
    expect(cell("24").querySelectorAll(".mk-item")).toHaveLength(6);
  });

  it("spans the days up to an end field, across the month's edge", () => {
    draw({ end: "until" });
    expect($$(".mk-item").filter((n) => n.textContent === "Trip")).toHaveLength(4);
    draw({ end: "until", at: "2027-01" });
    expect($$(".mk-item").filter((n) => n.textContent === "Trip")).toHaveLength(4);
  });

  it("goes to other months by itself and tells the app, and an app that keeps saying the same month does not pull it back", () => {
    const months: string[] = [];
    draw({ onMonth: (m: string) => months.push(m) });
    $('[aria-label="Next month"]').focus();
    $('[aria-label="Next month"]').click();
    expect($("h2").textContent).toBe("January 2027");
    expect(document.activeElement).toBe($('[aria-label="Next month"]'));
    draw({ onMonth: (m: string) => months.push(m) });
    expect($("h2").textContent).toBe("January 2027");
    $('[aria-label="Previous month"]').click();
    $('[aria-label="Previous month"]').click();
    $('[data-k="today"]').click();
    expect(months).toEqual(["2027-01", "2026-12", "2026-11", "2026-12"]);
    draw({ at: new Date(2026, 5, 3) });
    expect($("h2").textContent).toBe("June 2026");
  });

  it("walks the days with arrow keys, into the next month, and opens one", () => {
    const days: string[] = [];
    draw({ onDay: (d: string) => days.push(d) });
    expect($$('button.mk-num[tabindex="0"]')).toHaveLength(1);
    const now = cell("24").querySelector("button") as HTMLElement;
    now.focus();
    key(now, "ArrowDown");
    expect(document.activeElement?.textContent).toBe("31");
    key(document.activeElement as Element, "ArrowRight");
    expect($("h2").textContent).toBe("January 2027");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Friday, January 1");
    (document.activeElement as HTMLElement).click();
    expect(days).toEqual(["2027-01-01"]);
  });

  describe("moving to another day", () => {
    type Job = { id: string; name: string; due: string | null; until?: string };
    let jobs: Job[];
    const moved: unknown[] = [];
    const movable = (more: Record<string, unknown> = {}) =>
      draw({
        records: jobs, end: "until", onOpen: () => moved.push("opened"),
        onMove: (id: string, values: Partial<Job>) => {
          moved.push([id, values]);
          jobs = jobs.map((j) => (j.id === id ? { ...j, ...values } : j));
          movable(more);
        },
        ...more,
      });
    const item = (k: string) => $(`[data-k="${k}"]`);
    const alt = (k: string) => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, altKey: true, bubbles: true, cancelable: true }));
    const undo = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true }));
    const layOut = () => {
      $$(".mk-month td").forEach((td, i) => { td.getBoundingClientRect = () => ({ left: (i % 7) * 100, right: (i % 7) * 100 + 99, top: 100 + Math.floor(i / 7) * 100, bottom: 199 + Math.floor(i / 7) * 100 }) as DOMRect; });
      $$(".mk-turn").forEach((n, i) => { n.getBoundingClientRect = () => ({ left: 600 + i * 50, right: 640 + i * 50, top: 0, bottom: 40 }) as DOMRect; });
    };
    const pointer = (type: string, x: number, y: number, target: Element = host) =>
      target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0 }));
    beforeEach(() => {
      moved.length = 0;
      jobs = [...records.map((r) => ({ ...r })), { id: "h", name: "Call", due: "2026-12-10T14:30" }];
    });

    it("moves by a day and by a week with the keys, keeps the time of day and the focus, and Undo goes back to the first day", () => {
      movable();
      item("i:2026-12-10:h").focus();
      alt("ArrowRight");
      vi.advanceTimersByTime(300);
      alt("ArrowDown");
      vi.advanceTimersByTime(50);
      expect(moved).toEqual([["h", { due: "2026-12-11T14:30" }], ["h", { due: "2026-12-18T14:30" }]]);
      expect(document.activeElement).toBe(item("i:2026-12-18:h"));
      expect(texts("[data-mini-toast] span")).toEqual(["Call moved to Fri, Dec 18"]);
      undo();
      expect(jobs.at(-1)?.due).toBe("2026-12-10T14:30");
      expect(document.activeElement).toBe(item("i:2026-12-10:h"));
      key(document.activeElement as Element, "[");
      expect(jobs.at(-1)?.due).toBe("2026-12-09T14:30");
    });

    it("says why where the day does not fit what the table takes, and moves nothing", () => {
      draw({ records: jobs, onMove: () => { throw Object.assign(new Error("The due cannot be before today."), { check: "due" }); } });
      item("i:2026-12-30:f").focus();
      alt("ArrowDown");
      vi.advanceTimersByTime(50);
      expect(texts("[data-mini-toast] span")).toEqual(["The due cannot be before today."]);
      expect($("[data-mini-toast] button")).toBeNull();
      expect($("h2").textContent).toBe("December 2026");
      expect(document.activeElement).toBe(item("i:2026-12-30:f"));
    });

    it("goes along into the next month and the next year, and back with Undo", () => {
      const months: string[] = [];
      movable({ onMonth: (m: string) => months.push(m) });
      item("i:2026-12-30:f").focus();
      alt("ArrowDown");
      vi.advanceTimersByTime(50);
      expect(moved).toEqual([["f", { due: "2027-01-06", until: "2027-01-09" }]]);
      expect($("h2").textContent).toBe("January 2027");
      expect(document.activeElement).toBe(item("i:2027-01-06:f"));
      expect(texts("[data-mini-toast] span")).toEqual(["Trip moved to Wed, Jan 6, 2027"]);
      undo();
      expect(jobs[5]).toMatchObject({ due: "2026-12-30", until: "2027-01-02" });
      expect(months).toEqual(["2027-01"]);
    });

    it("opens a full day that it moves to, so that what moved is seen", () => {
      movable();
      item("i:2026-12-10:h").focus();
      alt("ArrowDown");
      alt("ArrowDown");
      expect(cell("24").querySelectorAll(".mk-item")).toHaveLength(7);
      expect(document.activeElement).toBe(item("i:2026-12-24:h"));
    });

    it("drags by the day that was taken hold of, marks the day under the mouse, and a drag opens nothing", () => {
      movable({ onDay: () => moved.push("day") });
      layOut();
      pointer("pointerdown", 450, 510, item("i:2026-12-31:f"));
      pointer("pointermove", 250, 310);
      expect($(".mk-ghost").textContent).toBe("Trip");
      expect($("[data-over]").dataset.at).toBe("2026-12-15");
      pointer("pointerup", 250, 310);
      item("i:2026-12-15:f").click();
      expect(moved).toEqual([["f", { due: "2026-12-14", until: "2026-12-17" }]]);
      expect($(".mk-ghost")).toBeNull();
      expect($("[data-over]")).toBeNull();
    });

    it("turns to the next month while something is held over its button, and Escape puts it back", () => {
      movable();
      layOut();
      pointer("pointerdown", 450, 210, item("i:2026-12-10:h"));
      pointer("pointermove", 660, 20);
      expect($("[data-over]").getAttribute("aria-label")).toBe("Next month");
      vi.advanceTimersByTime(650);
      expect($("h2").textContent).toBe("January 2027");
      layOut();
      pointer("pointermove", 150, 210);
      vi.advanceTimersByTime(3000);
      expect($("h2").textContent).toBe("January 2027");
      pointer("pointerup", 150, 210);
      expect(moved).toEqual([["h", { due: "2027-01-04T14:30" }]]);
      vi.advanceTimersByTime(50);
      undo();
      expect($("h2").textContent).toBe("December 2026");
      expect(jobs.at(-1)?.due).toBe("2026-12-10T14:30");
      moved.length = 0;
      layOut();
      pointer("pointerdown", 450, 210, item("i:2026-12-10:h"));
      pointer("pointermove", 150, 210);
      key(document.body, "Escape");
      pointer("pointerup", 150, 210);
      expect(moved).toEqual([]);
    });

    it("moves nothing the app keeps in place, and puts the focus back where a move is refused", () => {
      movable({ fixed: (j: Job) => j.id === "h" });
      expect(item("i:2026-12-10:h").hasAttribute("data-move")).toBe(false);
      item("i:2026-12-10:h").focus();
      alt("ArrowRight");
      expect(moved).toEqual([]);
      const said = vi.fn((e: ErrorEvent) => e.preventDefault());
      window.addEventListener("error", said as unknown as EventListener);
      draw({ records: jobs, onOpen: () => undefined, onMove: () => { throw new Error("You can look at these records but not change them."); } });
      item("i:2026-12-30:f").focus();
      try { alt("ArrowDown"); } catch {}
      window.removeEventListener("error", said as unknown as EventListener);
      expect($("h2").textContent).toBe("December 2026");
      expect(document.activeElement).toBe(item("i:2026-12-30:f"));
      expect($("[data-mini-toast]")).toBeNull();
      draw({ records: jobs });
      expect($("[data-move]")).toBeNull();
      expect($(".mk-hint")).toBeNull();
    });
  });

  it("is a list of the days with something on them where there is little room", () => {
    Object.defineProperty(host, "clientWidth", { value: 400, configurable: true });
    draw({ end: "until" });
    expect($("table")).toBeNull();
    expect(texts(".mk-agenda .mk-num").map((t) => t?.replace(", today", ""))).toEqual(["Thu, Dec 24", "Wed, Dec 30", "Thu, Dec 31"]);
    draw({ at: "2025-01" });
    expect(host.textContent).toContain("Nothing this month");
  });
});

describe("chart", () => {
  const rows = [{ label: "Mon", value: 12 }, { label: "Tue", value: 0 }, { label: "Wed", value: 87 }];
  const format = (v: number) => `$${v}`;

  it("draws bars on a round axis, with every value in words", () => {
    b.chart(host, { rows, kind: "bars", format, label: "Spending" });
    const svg = $("svg");
    expect(svg.getAttribute("aria-label")).toBe("Spending: Mon $12, Tue $0, Wed $87");
    expect([...svg.querySelectorAll("text")].map((t) => t.textContent)).toEqual(["$0", "$25", "$50", "$75", "$100", "Mon", "Tue", "Wed"]);
    expect($$(".mk-bar1")).toHaveLength(3);
    expect(svg.outerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("shows a value for the point under the arrow keys, and hides it when left", () => {
    b.chart(host, { rows, kind: "line", format, label: "Spending" });
    const svg = $("svg");
    svg.focus();
    svg.dispatchEvent(new Event("focus"));
    expect($(".mk-tip").textContent).toBe("Wed$87");
    key(svg, "Home");
    key(svg, "ArrowLeft");
    expect($(".mk-tip").textContent).toBe("Mon$12");
    svg.dispatchEvent(new Event("blur"));
    expect($(".mk-tip").hidden).toBe(true);
  });

  it("copes with gaps, one point, losses and small whole numbers", () => {
    const labels = () => $$("svg text").map((t) => t.textContent);
    b.chart(host, { rows: [{ label: "a", value: 70 }, { label: "b", value: null }, { label: "c", value: 72 }], kind: "line" });
    expect($$(".mk-dot")).toHaveLength(2);
    // A line far from zero is read by its change; bars always stand on zero.
    expect(labels()[0]).toBe("70");
    b.chart(host, { rows: [{ label: "a", value: -30 }, { label: "b", value: 50 }], kind: "bars" });
    expect(labels().slice(0, 5)).toEqual(["-40", "-20", "0", "20", "40"]);
    b.chart(host, { rows: [{ label: "a", value: 1 }, { label: "b", value: 2 }], kind: "bars" });
    expect(labels().slice(0, 3)).toEqual(["0", "1", "2"]);
    expect(host.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("writes long names out beside their bars", () => {
    b.chart(host, { rows: [{ label: HOSTILE, value: 5 }, { label: "Groceries and household things we need", value: 10 }, ...rows, ...rows, ...rows], kind: "bars", format });
    expect($("svg")).toBeNull();
    expect(texts(".mk-rows .mk-name")[0]).toBe(HOSTILE);
    expect($$(".mk-track i").map((n) => n.style.width)[1]).toMatch(/%$/);
  });

  it("splits a total into labelled shares, the smallest of many as Other", () => {
    b.chart(host, { rows: [40, 30, 10, 8, 6, 4, 2, 0].map((value, i) => ({ label: `P${i}`, value })), kind: "split", format });
    expect(texts(".mk-parts li")).toEqual(["P0$4040%", "P1$3030%", "P2$1010%", "P3$88%", "P4$66%", "Other$66%"]);
    expect($$(".mk-split i")).toHaveLength(6);
  });

  it("says so when there is nothing, and stays one chart however often it is drawn", () => {
    host.append(Object.assign(document.createElement("h2"), { textContent: "Spending" }));
    b.chart(host, { rows: [], kind: "bars" });
    expect(host.textContent).toBe("SpendingNothing to show yet");
    b.chart(host, { rows, kind: "bars" });
    b.chart(host, { rows, kind: "bars" });
    expect($$("#host svg")).toHaveLength(1);
    expect($("#host h2").textContent).toBe("Spending");
  });
});

describe("insights", () => {
  const ago = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const LEADS = [
    { id: "a", company: "Alder", stage: "Won", client: "c1", value: 100, followUp: ago(1) },
    { id: "b", company: HOSTILE, stage: "New", client: "c2", value: 50, followUp: ago(29) },
    { id: "c", company: "Cedar", stage: "New", client: "c2", value: 30, followUp: ago(30) },
    { id: "d", company: "Dogwood", stage: "", client: "", value: null, followUp: ago(200) },
    { id: "e", company: "Elm", stage: "New", client: "", value: 7, followUp: "" },
  ];
  type Insights = (el: Element, table: string, options?: Record<string, unknown>) => void;
  const insights: Insights = (el, table, options) => (b as unknown as { insights: Insights }).insights(el, table, options);
  const figures = () => $$(".mk-figs > div").map((d) => [...d.children].map((c) => c.textContent));
  const bars = () => $$(".mk-by").map((l) => [...l.querySelectorAll("button")].map((x) => `${x.children[0].textContent} ${x.children[1].textContent}`));
  beforeEach(() => {
    localStorage.clear();
    mini = { table: (name) => ({ all: () => (name === "clients" ? CLIENTS : LEADS), get: (id) => (name === "clients" ? CLIENTS : LEADS).find((x) => x.id === id) ?? null }) };
    b = load();
  });
  const by = { by: ["stage", "client"], date: "followUp", sum: "value", format: (v: number) => `$${v}` };

  it("adds up the last 30 days beside the 30 before, and splits them by each field", () => {
    insights(host, "leads", by);
    expect(figures()).toEqual([["Leads", "2", "Before: 1"], ["Value", "$150", "Before: $30"], ["Average", "$75", "Before: $30"]]);
    // A choice keeps the order of its field; the rest goes by size, and a linked record shows its name.
    expect(bars()).toEqual([["New $50", "Won $100"], ["Alder $100", "Birch $50"]]);
  });
  it("shows another stretch when one is picked, and opens on it next time", () => {
    insights(host, "leads", by);
    $$("[role=radio]").find((x) => x.textContent === "All")?.click();
    // One without its day counts in the whole, and nothing stands beside the whole.
    expect(figures()).toEqual([["Leads", "5"], ["Value", "$187"], ["Average", "$46.75"]]);
    insights(host, "leads", by);
    expect($("[role=radio][aria-checked=true]").textContent).toBe("All");
  });
  it("opens the records behind a number, their names as they were written", () => {
    insights(host, "leads", by);
    $$(".mk-by button")[0].click();
    expect(texts("dialog h2")).toEqual(["New"]);
    expect(texts("dialog li button")).toEqual([HOSTILE]);
  });
  it("counts when there is nothing to add up, and says what field it does not know", () => {
    insights(host, "leads", { by: "stage", date: "followUp" });
    expect(figures()).toEqual([["Leads", "2", "Before: 1"]]);
    expect(() => insights(host, "leads", { by: "colour" })).toThrow('has no field called "colour"');
  });
});

describe("picker", () => {
  it("is one tab stop whose arrow keys choose, and keeps the focus when the app redraws", () => {
    const picked: string[] = [];
    let value = "All";
    const draw = () => b.picker(host, { options: ["All", "Open", HOSTILE], value, label: "Show", onPick: (v: string) => { picked.push(v); value = v; draw(); } });
    draw();
    expect([host.getAttribute("role"), host.getAttribute("aria-label")]).toEqual(["radiogroup", "Show"]);
    expect($$('#host [tabindex="0"]').map((n) => n.textContent)).toEqual(["All"]);
    $("#host button").focus();
    key(document.activeElement as Element, "ArrowRight");
    expect(document.activeElement?.textContent).toBe("Open");
    expect($$("#host [aria-checked=true]").map((n) => n.textContent)).toEqual(["Open"]);
    key(document.activeElement as Element, "End");
    key(document.activeElement as Element, "ArrowRight");
    expect(picked).toEqual(["Open", HOSTILE, "All"]);
    $("#host button").click();
    expect(picked).toHaveLength(3);
  });
});

describe("undoToast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("says what happened, undoes once, and goes by itself", () => {
    const undo = vi.fn();
    b.undoToast(HOSTILE, undo);
    expect($("[data-mini-toast]").getAttribute("role")).toBe("status");
    vi.advanceTimersByTime(50);
    expect($("[data-mini-toast] span").textContent).toBe(HOSTILE);
    $("[data-mini-toast] button").click();
    vi.advanceTimersByTime(300);
    expect(undo).toHaveBeenCalledTimes(1);
    expect($("[data-mini-toast]")).toBeNull();
    b.undoToast("Removed", undo);
    vi.advanceTimersByTime(8300);
    expect($("[data-mini-toast]")).toBeNull();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("waits while it is pointed at or focused, gives the focus back, and a second one replaces the first", () => {
    b.undoToast("One", vi.fn());
    vi.advanceTimersByTime(50);
    b.undoToast("Two", vi.fn());
    vi.advanceTimersByTime(50);
    expect(texts("[data-mini-toast] span")).toEqual(["Two"]);
    const toast = $("[data-mini-toast]");
    toast.dispatchEvent(new Event("pointerenter"));
    vi.advanceTimersByTime(20_000);
    expect(toast.hasAttribute("data-open")).toBe(true);
    toast.dispatchEvent(new Event("pointerleave"));
    $("#save").focus();
    $("[data-mini-toast] button").focus();
    key(document.activeElement as Element, "Escape");
    expect(document.activeElement).toBe($("#save"));
  });
});

describe("what the ready-made apps call", () => {
  const c = () => new Function(`${COMPOSED.written}\n${COMPOSED.readsOnce}\n${COMPOSED.partsBy}\nreturn { written, readsOnce, partsBy };`)() as {
    written(v: Date | number, how: Record<string, unknown>): string;
    readsOnce(): { once<T>(key: string, read: () => T): T; whileRead(work: () => void): void };
    partsBy<T>(records: T[], of: (r: T) => string): Map<string, T[]>;
  };
  it("writes dates and numbers as the computer does", () => {
    const { written } = c();
    expect(written(new Date(2026, 11, 24), { month: "long", day: "numeric" })).toBe("December 24");
    expect([1234.5, 2, 3].map((n) => written(n, { maximumFractionDigits: 2 }))).toEqual(["1,234.5", "2", "3"]);
    expect(written(5, { minimumFractionDigits: 2 })).toBe("5.00");
    // What is no date is shown as before, and does not stop the page from being drawn.
    expect(written(new Date("soon"), { month: "long" })).toBe("Invalid Date");
  });
  it("reads a table once while the page is drawn, and again for the next drawing, also after one that failed", () => {
    const { once, whileRead } = c().readsOnce(), read = vi.fn(() => ["a"]);
    whileRead(() => { once("t", read); once("t", read); });
    expect(read).toHaveBeenCalledTimes(1);
    expect(() => whileRead(() => { once("t", read); throw new Error("no"); })).toThrow("no");
    once("t", read);
    once("t", read);
    expect(read).toHaveBeenCalledTimes(4);
  });
  it("reads a table once for one answer outside a drawing too, and again for the next, also after one that failed", () => {
    const { once } = c().readsOnce(), read = vi.fn(() => ["a", "b", "c"]);
    // As a button asks for what stands first: a list in an order that goes by the parts of each thing in it.
    const first = () => once("in order", () => once("t", read).filter((x) => once("parts", read).includes(x)))[0];
    expect(first()).toBe("a");
    expect(read).toHaveBeenCalledTimes(2);
    first();
    expect(read).toHaveBeenCalledTimes(4);
    expect(() => once("no", () => { once("t", read); throw new Error("no"); })).toThrow("no");
    once("t", read);
    expect(read).toHaveBeenCalledTimes(6);
  });
  it("puts records under what is said of them, in the order they come", () => {
    expect([...c().partsBy(["bee", "ant", "bat"], (w) => w.charAt(0))]).toEqual([["b", ["bee", "bat"]], ["a", ["ant"]]]);
  });
  it("takes one change back and leaves what came after it", () => {
    const undone = new Function(`${COMPOSED.undoneIn}\nreturn undoneIn;`)() as (was: unknown, after: unknown, now: unknown) => unknown;
    const read = { id: "r", name: "Read", days: { mon: 1 } }, swim = { id: "s", name: "Swim", days: {} };
    // One was removed. Another was ticked, renamed or added since.
    expect(undone([read, swim], [swim], [{ ...swim, days: { tue: 1 } }])).toEqual([read, { ...swim, days: { tue: 1 } }]);
    expect(undone([read, swim], [swim], [])).toEqual([read]);
    expect(undone([swim], [swim, read], [swim, { ...read, name: "Read more" }])).toEqual([swim, { ...read, name: "Read more" }]);
    expect(undone([swim], [swim, read], [{ ...swim, name: "Dive" }, read])).toEqual([{ ...swim, name: "Dive" }]);
    // A field that it changed goes back, the other fields stay.
    expect(undone([{ ...read, paid: "" }], [{ ...read, paid: "mon" }], [{ id: "r", name: "Books", days: { mon: 1, tue: 1 }, paid: "mon" }])).toEqual([{ id: "r", name: "Books", days: { mon: 1, tue: 1 }, paid: "" }]);
    expect(undone([read], [], [])).toEqual([read]);
  });
  it("marks a person with their initials, in one colour for the first name and the whole name", () => {
    const faceOf = new Function(`${blocksFor("faceOf();")}\nreturn faceOf;`)() as (name: string, mine?: boolean) => HTMLElement;
    const [ana, whole, none] = [faceOf("Ana"), faceOf(" Ana  Costa Lima", true), faceOf("")];
    expect([ana, whole, none].map((el) => el.textContent)).toEqual(["A", "AC", "?"]);
    expect(whole.style.getPropertyValue("--hue")).toBe(ana.style.getPropertyValue("--hue"));
    expect([ana, whole, none].map((el) => [el.hasAttribute("data-me"), el.hasAttribute("data-none")])).toEqual([[false, false], [true, false], [false, true]]);
  });
  it("draws a long list a hundred at a time, with a button for more at its end that keeps its key", () => {
    const again = vi.fn();
    const upTo = (new Function(`${blocksFor("inParts();")}\nreturn inParts;`)() as (again: () => void) => (key: string, all: number[], draw: (n: number) => HTMLElement) => HTMLElement[])(again);
    const row = (n: number) => Object.assign(document.createElement("li"), { textContent: String(n) }), all = Array.from({ length: 230 }, (_, i) => i);
    expect(upTo("few", all.slice(0, 100), row)).toHaveLength(100);
    expect(upTo("few", [], row)).toEqual([]);
    const press = (parts: HTMLElement[]) => { const more = parts.at(-1)?.querySelector("button"); more?.click(); return [parts.length - 1, more?.textContent, more?.dataset.key]; };
    expect(press(upTo("all", all, row))).toEqual([100, "Show 100 more of 130", "more all"]);
    expect(press(upTo("all", all, row))).toEqual([200, "Show 30 more of 30", "more all"]);
    expect(upTo("all", all, row)).toHaveLength(230);
    // Rows of a table: the button stands in a row of its own, as wide as the table.
    const line = () => document.createElement("tr"), last = upTo("table", all, line as unknown as typeof row).at(-1) as HTMLElement;
    expect([last.tagName, last.firstElementChild?.tagName, last.querySelector("td > button")?.textContent]).toEqual(["TR", "TD", "Show 100 more of 130"]);
    expect(again).toHaveBeenCalledTimes(2);
  });
});

describe("in the page", () => {
  const APP = sanitize(applyStyle(source, DEFAULT_STYLE)).html;

  it("an app that uses all of them passes the checks, and keeps none of them in its own html", () => {
    expect(checkApp(APP, { icon: "list" })).toEqual([]);
    expect(APP).not.toContain("function board(");
    expect(APP).toContain("function days("); // a small helper, as before
  });

  it("the prompts that carry an app's file say these functions are Mini's, so nobody writes them again", () => {
    for (const name of Object.keys(BLOCKS)) {
      expect(EDIT_INSTRUCTION, name).toContain(`${name}(`);
      expect(reviewSystemPrompt(), name).toContain(`${name}()`);
    }
  });

  it("the preview and the installed page both get them, once, after the app's own lines", () => {
    const draft: Draft = { ...draftOf("focus"), app: { html: APP, header: { name: "Jobs", description: "Jobs.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } };
    for (const doc of [buildAppDoc(APP, { theme: "light" }), unzipStored(installPackage(draft))["ui/index.html"] ?? ""]) {
      for (const name of [...Object.keys(BLOCKS), "miniEl", "miniKeep", "miniSpec"]) expect(doc.split(`function ${name}(`), name).toHaveLength(2);
      expect(doc.indexOf("function board(")).toBeGreaterThan(doc.indexOf("jobs.onChange(draw)"));
    }
    expect(buildAppDoc(sanitize("<main></main><script>document.title = 'x';</script>").html, { theme: "light" })).not.toContain("function miniEl(");
  });
});
