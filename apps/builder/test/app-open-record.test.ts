// @vitest-environment node
// Opening an app at one record (core/app/openRecord.ts): the page's `mini.onOpen`, what Mini draws when the app has none, the
// check of what arrives from outside, and the way it takes from the shell's messages (core/installedRuntime.ts).
import { Window } from "happy-dom";
import { checkWidgetData } from "@mini/sdk";
import { describe, expect, it, vi } from "vitest";
import { installedHost } from "../src/core/installedRuntime";
import { OPEN_RECORD_USE, type OpenedAt } from "../src/core/app/openRecord";
import { appBootSource } from "../src/core/app/runtime";
import { surfacesOf, widgetDataOf } from "../src/core/app/surfaces";
import { WINDOW_LANGUAGES, WINDOW_TEXTS, windowWords } from "../src/core/app/windowWords";
import { WORD_LANGUAGES } from "../src/core/app/words";

const TABLES = {
  customers: { one: "customer", title: "name", fields: { name: "text!", stage: "choice: New | Regular", vip: "yesno", tags: "list", notes: "long" } },
  timeEntries: { one: "time entry", title: "what", fields: { what: "text!", customer: "link: customers", hours: "number" } },
};
const page = (script: string) => `<!doctype html><html><head><title>Shop</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><script>${script}</script></body></html>`;
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const rec = (id: string, fields: object) => ({ id, createdAt: 1, updatedAt: 1, ...fields });

/** The page's boot and the app's script, over a storage and a Mini that opens it somewhere. */
async function open(script: string, seed: Record<string, unknown> = {}, first?: OpenedAt, html = page(script), host: Record<string, unknown> = {}, dates = "") {
  const win = new Window();
  if (dates) (win as any).miniHome = { dates };
  const posted: Array<{ type: string; message?: string }> = [];
  Object.defineProperty(win, "parent", { value: { postMessage: (m: { type: string }) => posted.push(m) } });
  // The window's own shadow root is closed to the page; the test holds on to it.
  let root: any = null;
  const attach = win.Element.prototype.attachShadow;
  win.Element.prototype.attachShadow = function (this: unknown, init: any) { const made = attach.call(this, init); if (!(this as any).hasAttribute("data-mini-acted")) root = made; return made; };
  win.document.body.innerHTML = "<main>the app</main>";
  new Function("window", "document", appBootSource(surfacesOf(html), html))(win, win.document);
  const mb = (win as any).__mb;
  const kv = new Map(Object.entries(seed));
  const watchers: Array<(keys: string[] | null) => void> = [];
  let to: (at: OpenedAt) => void = () => undefined;
  mb.kv({
    ...host,
    watch: (fn: any) => void watchers.push(fn),
    onOpen: (fn: any) => { to = fn; if (first) fn(first); },
    cap: async (_c: string, op: string, args: any) => {
      if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(args.prefix)).map(([key, value]) => ({ key, value })) };
      if (op === "getMany") return { values: Object.fromEntries(args.keys.map((k: string) => [k, kv.get(k)])) };
      if (op === "setMany") for (const [k, v] of Object.entries(args.entries)) kv.set(k, v);
      return { ok: true };
    },
    ...host,
  });
  await mb.start(new Function("localStorage", "sessionStorage", "mini", "window", `return (function(){${script}}).call(null)`).bind(null) as never);
  await settle();
  const dialog = () => root?.querySelector("dialog");
  return {
    win, posted, kv,
    /** Someone else writes a record: the Agent, or the launcher's own form. */
    write: (key: string, value: unknown) => { kv.set(key, value); for (const w of watchers) w([key]); },
    at: async (table: unknown, record: unknown, ms?: number) => { to({ table, record } as OpenedAt); await settle(ms); },
    shown: () => (win.document.querySelector("mini-record") ? String(dialog()?.textContent ?? "") : null),
    dialog,
    press: (name: string) => { const b = [...dialog().querySelectorAll("button")].find((x: any) => x.textContent === name || x.getAttribute("aria-label") === name); if (!b) throw new Error(`no button ${name}`); (b as any).click(); },
  };
}
const SEED = {
  "tb:customers:c1": rec("c1", { name: "Bo Lind", stage: "Regular", vip: true, tags: ["a", "b"], notes: "One.\nTwo." }),
  "tb:timeentries:t1": rec("t1", { what: "Garden plan", customer: "c1", hours: 3 }),
};
const SILENT = 'mini.table("customers"); mini.table("timeEntries");';

describe("a shared record that is due", () => {
  it("says so in the window Mini draws, with the way to choose when to hear", async () => {
    const asked = vi.fn();
    const due = (table: string, id: string) => (table === "customers" ? { line: "Due today.", remind: () => asked(table, id) } : null);
    const p = await open(SILENT, SEED, { table: "customers", record: "c1" }, undefined, { share: async (own: object) => ({ ...own, due }) });
    expect(p.shown()).toContain("Due today.");
    p.press("Reminders…");
    expect(asked).toHaveBeenCalledWith("customers", "c1");
    await p.at("timeEntries", "t1");
    expect(p.shown()).toContain("Garden plan");
    expect(p.shown()).not.toContain("Reminders…");
  });
});

describe("an app with mini.onOpen", () => {
  it("gets the record and the table's name as it wrote it: when Mini opens it there, and while it is open", async () => {
    const box: unknown[] = [];
    vi.stubGlobal("__box", box);
    const script = `${SILENT} mini.onOpen(function (record, table) { globalThis.__box.push([table, record.name || record.what, record.id]); return table === "timeEntries" ? false : undefined; });`;
    const p = await open(script, SEED, { table: "customers", record: "c1" });
    expect(box).toEqual([["customers", "Bo Lind", "c1"]]);
    expect(p.shown()).toBeNull();
    await p.at("timeentries", "t1");
    expect(box[1]).toEqual(["timeEntries", "Garden plan", "t1"]);
    // It said it has no page for that one, so Mini shows it.
    expect(p.shown()).toContain("Garden plan");
    await p.at("customers", "c1");
    expect(box).toHaveLength(3);
    expect(p.shown()).toBeNull();
    vi.unstubAllGlobals();
  });

  it("gets the record that stays when it is opened at one that was joined into it", async () => {
    const p = await open(SILENT, { ...SEED, "tb:customers:c1": { ...SEED["tb:customers:c1"], "~:joined": ["old"] } }, { table: "customers", record: "old" });
    expect(p.shown()).toContain("Bo Lind");
    expect(p.shown()).not.toContain("joined");
  });

  it("whose function fails is told so, and the record shows anyway", async () => {
    const p = await open(`${SILENT} mini.onOpen(function () { throw new Error("no such page"); });`, SEED, { table: "customers", record: "c1" });
    expect(p.posted.filter((m) => m.type === "app-error").map((m) => m.message)).toEqual(["no such page"]);
    expect(p.shown()).toContain("Bo Lind");
  });

  it("is known by its call and nothing that looks like it", () => {
    for (const yes of ["mini.onOpen(fn)", "mini . onOpen (fn)", "if (mini.onOpen) {}"]) expect(OPEN_RECORD_USE.test(yes), yes).toBe(true);
    for (const no of ["gemini.onOpen(fn)", "mini.onOpened(fn)", "mini.open(url)", "x.mini.onOpen()"]) expect(OPEN_RECORD_USE.test(no), no).toBe(false);
  });
});

describe("an app without it", () => {
  it("shows the record in Mini's own window, in words, and leaves the app's page alone", async () => {
    const p = await open(SILENT, SEED, { table: "customers", record: "c1" });
    expect(p.shown()).toMatch(/^CustomerBo Lind.*StageRegular.*VipYes.*Tagsa, b.*NotesOne\.\nTwo\..*Time entriesGarden plan.*Edit$/s);
    expect(p.win.document.querySelector("main")?.innerHTML).toBe("the app");
    expect(p.win.document.querySelectorAll("body > *:not(mini-record):not(main):not(script)")).toHaveLength(0);
    p.press("Close");
    expect(p.shown()).toBeNull();
  });

  it("goes on to what a record belongs to, and back", async () => {
    const p = await open(SILENT, SEED, { table: "timeEntries", record: "t1" });
    p.press("Bo Lind");
    expect(p.shown()).toContain("CustomerBo Lind");
    p.press("Back");
    expect(p.shown()).toContain("Time entryGarden plan");
  });

  it("in a meeting it leaves the bar of the meeting in reach, says when somebody is editing, and closes with Escape", async () => {
    const p = await open(SILENT, SEED), html = p.win.document.documentElement, modals = vi.fn();
    const proto = p.win.HTMLDialogElement.prototype as any, modal = proto.showModal;
    proto.showModal = function () { modals(); modal.call(this); };
    const pressEscape = () => { p.dialog().dispatchEvent(new p.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); };
    const editing = () => p.win.document.querySelector("mini-record")?.hasAttribute("data-editing");
    await p.at("customers", "c1");
    pressEscape();
    // Without a meeting it is a modal window, and Escape is the browser's.
    expect(p.shown()).toContain("Bo Lind");
    p.press("Close");
    html.setAttribute("data-mini-meeting", "in");
    await p.at("customers", "c1");
    expect(modals).toHaveBeenCalledTimes(1);
    expect(p.dialog().open).toBe(true);
    expect(editing()).toBe(false);
    p.press("Edit");
    expect(editing()).toBe(true);
    pressEscape();
    expect([editing(), p.shown()?.includes("Bo Lind")]).toEqual([false, true]);
    pressEscape();
    expect(p.shown()).toBeNull();
  });

  it("says why a sum has no answer, and what the records that belong to it come to", async () => {
    const tables = { jobs: { one: "job", title: "name", fields: { name: "text!", sent: "date", days: "number", due: "worked: days days after sent" } }, parts: { one: "part", title: "what", fields: { what: "text!", job: "link: jobs", price: "number", amount: "number", cost: "worked: price times amount" } } };
    const html = page('mini.table("jobs"); mini.table("parts");').replace(JSON.stringify(TABLES), JSON.stringify(tables));
    const p = await open('mini.table("jobs"); mini.table("parts");', {
      "tb:jobs:j1": rec("j1", { name: "Roof", sent: "2026-01-31", days: null }),
      "tb:parts:p1": rec("p1", { what: "Tiles", job: "j1", price: 2.5, amount: 100 }), "tb:parts:p2": rec("p2", { what: "Nails", job: "j1", price: 0.1, amount: 3 }), "tb:parts:p3": rec("p3", { what: "Paint", job: "j1", price: 9 }),
    }, { table: "jobs", record: "j1" }, html);
    expect(p.shown()).toContain("DueDays is empty");
    expect(p.shown()).toContain(`Cost: ${(250.3).toLocaleString()} (1 has no cost) \u00b7 Amount: 103 (1 has no amount)`);
    p.write("tb:jobs:j1", rec("j1", { name: "Roof", sent: "2026-01-31", days: 30, updatedAt: 2 }));
    await settle();
    expect(p.shown()).toMatch(/Due(?!Days).*2026/);
  });

  it("Edit changes only what was changed, and says what does not fit", async () => {
    const p = await open(SILENT, SEED, { table: "customers", record: "c1" });
    p.press("Edit");
    const field = (n: number) => p.dialog().querySelector(`#f${n}`);
    const submit = () => p.dialog().querySelector("form").dispatchEvent(new (p.win as any).Event("submit", { cancelable: true, bubbles: true }));
    field(0).value = "";
    submit();
    // Beside the field, which has the focus again.
    expect(p.dialog().querySelector("#f0-e").textContent).toBe("Give the name of the customer.");
    expect(field(0).getAttribute("aria-invalid")).toBe("true");
    field(0).value = "Bo Lindh";
    field(2).checked = false;
    // The Agent changes another field while the form is open.
    p.write("tb:customers:c1", { ...(SEED["tb:customers:c1"] as object), stage: "New" });
    await settle(80);
    submit();
    await vi.waitFor(() => expect(p.kv.get("tb:customers:c1")).toMatchObject({ name: "Bo Lindh", vip: false, stage: "New", tags: ["a", "b"], notes: "One.\nTwo." }));
    expect(p.shown()).toContain("CustomerBo Lindh");
  });

  it("a field says what does not fit as it is left, and what was typed is there again after the app was closed", async () => {
    const tables = { visits: { one: "visit", title: "what", fields: { what: "text!", rating: "number", stage: "choice: New | Done" }, checks: { rating: "1 to 5" } } };
    const html = `<!doctype html><html><head><title>Shop</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>mini.table("visits");</script></body></html>`;
    const seed = { "tb:visits:v1": rec("v1", { what: "Garden", rating: 3, stage: "New" }) };
    let p = await open('mini.table("visits");', seed, { table: "visits", record: "v1" }, html);
    const type = (n: number, value: string, leave: boolean) => {
      const el = p.dialog().querySelector(`#f${n}`);
      el.value = value;
      el.dispatchEvent(new (p.win as any).Event("input", { bubbles: true }));
      if (leave) el.dispatchEvent(new (p.win as any).Event("focusout", { bubbles: true }));
    };
    const said = (n: number) => { const e = p.dialog().querySelector(`#f${n}-e`); return e.hidden ? "" : e.textContent; };
    p.press("Edit");
    type(1, "8", true);
    expect(said(1)).toBe("The rating must be from 1 to 5.");
    type(1, "4", false);
    expect(said(1)).toBe("");
    type(0, "Garden and shed", true);
    await vi.waitFor(() => expect([...p.kv.keys()].filter((k) => k.startsWith("df:"))).toEqual(["df:visits:v1"]));
    p = await open('mini.table("visits");', { ...Object.fromEntries(p.kv), "tb:visits:v1": rec("v1", { what: "Garden B", rating: 3, stage: "Done" }) }, { table: "visits", record: "v1" }, html);
    p.press("Edit");
    expect([0, 1, 2].map((n) => p.dialog().querySelector(`#f${n}`).value)).toEqual(["Garden and shed", "4", "Done"]);
    expect(p.shown()).toMatch(/Your draft from .+ is back\. Only you see it\./);
    expect(p.shown()).toContain("Changed meanwhile to “Garden B”. Saving puts yours back.");
    p.press("Start over");
    expect(p.dialog().querySelector("#f0").value).toBe("Garden B");
    type(1, "5", true);
    p.press("Cancel");
    p.press("Edit");
    expect(p.dialog().querySelector("#f1").value).toBe("3");
    type(1, "5", true);
    p.dialog().querySelector("form").dispatchEvent(new (p.win as any).Event("submit", { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(p.kv.get("tb:visits:v1")).toMatchObject({ what: "Garden B", rating: 5 }));
  });

  it("a record from before a rule says beside the field what to put, and is saved without it", async () => {
    const tables = { visits: { one: "visit", title: "what", fields: { what: "text!", phone: "text!", weight: "number", rating: "number" }, checks: { rating: "1 to 5" } } };
    const html = `<!doctype html><html><head><title>Shop</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>mini.table("visits");</script></body></html>`;
    const p = await open('mini.table("visits");', { "tb:visits:v1": rec("v1", { what: "Garden", weight: "12 kg", rating: 9 }) }, { table: "visits", record: "v1" }, html);
    p.press("Edit");
    const at = (id: string) => p.dialog().querySelector(`#${id}`);
    const note = (n: number) => { const e = at(`f${n}-o`); return !e || e.hidden ? "" : e.textContent; };
    const type = (n: number, value: string) => { at(`f${n}`).value = value; for (const e of ["input", "focusout"]) at(`f${n}`).dispatchEvent(new (p.win as any).Event(e, { bubbles: true })); };
    expect([0, 1, 2, 3].map(note)).toEqual(["", "Give the phone of the visit.", "The weight must be a number. It was “12 kg” before.", "The rating must be from 1 to 5."]);
    expect(p.shown()).toContain("Some of this does not fit what is asked for now. It can stay as it is.");
    expect(at("f1").getAttribute("aria-describedby")).toBe("f1-e f1-o");
    type(3, "8");
    expect([note(3), at("f3-e").hidden]).toEqual(["", false]);
    type(3, "9");
    expect([note(3), at("f3-e").hidden]).toEqual(["The rating must be from 1 to 5.", true]);
    type(0, "Garden and shed");
    p.dialog().querySelector("form").dispatchEvent(new (p.win as any).Event("submit", { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(p.kv.get("tb:visits:v1")).toMatchObject({ what: "Garden and shed", rating: 9, "~weight": "12 kg" }));
  });

  it("hostile text is text", async () => {
    const p = await open(SILENT, { "tb:customers:x": rec("x", { name: "<img src=x onerror=alert(1)>", notes: "</p><script>1</script>", tags: ["<b>"] }) }, { table: "customers", record: "x" });
    expect(p.dialog().querySelectorAll("img,script,b")).toHaveLength(0);
    expect(p.shown()).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("a long text in Mini's window", () => {
  const NOTES = "# Visit\n- cups\n- see https://example.com/menu";
  const seed = { "tb:customers:c1": rec("c1", { name: "Bo Lind", stage: "Regular", notes: NOTES }) };
  it("shows its headings, lists and links, and is changed with the buttons above it", async () => {
    const p = await open(SILENT, seed, { table: "customers", record: "c1" });
    const text = p.dialog().querySelector(".mini-long");
    expect([...text.children].map((e: any) => e.localName)).toEqual(["h3", "ul"]);
    expect(text.querySelector("a").getAttribute("role")).toBe("link");
    p.press("Edit");
    const field = p.dialog().querySelector("textarea");
    expect(field.value).toBe(NOTES);
    field.setSelectionRange(3, 3);
    p.press("Heading");
    expect(field.value).toBe(NOTES.slice(2));
    p.dialog().querySelector("form").dispatchEvent(new (p.win as any).Event("submit", { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(p.kv.get("tb:customers:c1")).toMatchObject({ notes: NOTES.slice(2) }));
  });
  it("has the names of its buttons in the app's language", async () => {
    const p = await open(SILENT, seed, { table: "customers", record: "c1" }, page(SILENT).replace("<html>", '<html lang="de">'));
    p.press("Bearbeiten");
    expect(p.dialog().querySelector(".mini-bar button").getAttribute("aria-label")).toBe("Überschrift");
  });
});

describe("what arrives from outside", () => {
  it("a record that is gone is said, after a moment for one that was only just added", async () => {
    const p = await open(SILENT, SEED);
    await p.at("customers", "later");
    p.write("tb:customers:later", rec("later", { name: "Just added" }));
    await settle(300);
    expect(p.shown()).toContain("Just added");
    await p.at("customers", "gone", 2900);
    expect(p.shown()).toContain("That customer was deleted");
    p.press("Close");
    expect(p.shown()).toBeNull();
  });

  it("a record a teammate shares, for someone who uses their own: Mini's line above the app takes it, and nobody says it was deleted", async () => {
    const asked: unknown[] = [];
    let shares = true;
    const p = await open(SILENT, SEED, undefined, undefined, { share: async (own: object) => ({ ...own, missing: (on: unknown) => { asked.push(on); return shares; } }) });
    await p.at("timeEntries", "theirs", 2900);
    expect(asked).toEqual([{ table: "timeentries", id: "theirs" }]);
    expect(p.shown()).toBeNull();
    shares = false;
    await p.at("customers", "gone", 2900);
    expect(p.shown()).toContain("That customer was deleted");
  }, 15_000);

  it("a table that is not declared, or an id that is none, opens nothing", async () => {
    const p = await open(SILENT, SEED);
    for (const [t, r] of [["secrets", "c1"], ["__proto__", "c1"], ["customers", ""], ["customers", { id: "c1" }], ["customers", "x".repeat(201)], [null, "c1"]]) await p.at(t, r);
    expect(p.shown()).toBeNull();
    expect(p.posted.filter((m) => m.type === "app-error")).toEqual([]);
  });

  it("only the last of two presses counts", async () => {
    const p = await open(SILENT, SEED);
    void p.at("customers", "nobody");
    await p.at("timeentries", "t1", 2900);
    expect(p.shown()).toContain("Garden plan");
  });

  it("the installed page hears it from the shell: at its start, while it is open, and not again after a move", async () => {
    const run = (view: object) => {
      const win = new Window({ url: "http://127.0.0.1:1/" });
      const parent = { postMessage: () => undefined };
      const listeners: Array<(e: unknown) => void> = [];
      const host = new Function("window", "parent", "document", "addEventListener", "fetch", "setInterval", "clearInterval", `return (${installedHost.toString()})()`)(
        win, parent, win.document, (_t: string, fn: any) => listeners.push(fn), () => undefined, () => 0, () => undefined,
      ) as ReturnType<typeof installedHost>;
      const say = (data: object) => listeners.forEach((l) => l({ source: parent, data: { mini: 1, ...data }, stopImmediatePropagation: () => undefined }));
      say({ type: "init", token: "t".repeat(12), hostUrl: "http://127.0.0.1:1", view });
      const got: unknown[] = [];
      host.opens((at) => got.push(at));
      return { got, say };
    };
    const at = { table: "customers", record: "c1" };
    const { got, say } = run({ params: { ...at, more: 1 } });
    expect(got).toEqual([at]);
    say({ type: "command", name: "view.params", args: { ...at, record: "c2", params: { ...at, record: "c2" } } });
    say({ type: "command", name: "view.params", args: { record: 3, table: "customers" } });
    expect(got).toEqual([at, { table: "customers", record: "c2" }]);
    expect(run({ params: at, resume: true }).got).toEqual([]);
    expect(run({}).got).toEqual([]);
    // Another app opens one of this app's records by the set it read it from.
    const other = { intent: "show.record", data: { set: "customers", id: "c1" }, from: "com.acme.jobs" };
    expect(run({ params: other }).got).toEqual([at]);
    expect(run({ params: { ...other, intent: "show.note" } }).got).toEqual([]);
    expect(run({ params: { ...other, data: { set: 4, id: "c1" } } }).got).toEqual([]);
  });
});

describe("a row of the widget", () => {
  const limits = { value: 40, label: 60, caption: 120, items: 8, itemText: 80, points: 31 };
  const saved = { label: "To do", items: [{ title: "Garden plan", table: "timeEntries", record: "t1" }, { title: "Elsewhere", table: "secrets", record: "t1" }, { title: "Odd", table: "timeEntries", record: { a: 1 } }, "Plain"] };
  it("opens its record, only in a table of the app and only in the app itself", () => {
    const data = widgetDataOf(saved, "Shop", limits, { app: "com.acme.shop", tables: ["customers", "timeentries"] }) as { items: Array<{ open?: unknown }> };
    expect(data.items.map((i) => i.open)).toEqual([{ app: "com.acme.shop", view: "main", params: { table: "timeentries", record: "t1" } }, undefined, undefined, undefined]);
    expect(checkWidgetData(data as never)).toBeNull();
  });
  it("without tables nothing opens", () => {
    expect(JSON.stringify(widgetDataOf(saved, "Shop", limits))).not.toContain("open");
  });
});

describe("the files of a record in Mini's own window", () => {
  const FILED = { claims: { one: "claim", title: "what", fields: { what: "text!", receipt: "file", photo: "file" } } };
  const html = `<!doctype html><html><head><title>Claims</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(FILED)}</script><script>mini.table("claims");</script></body></html>`;
  const PDF = { id: "abcdefgh12", name: "taxi.pdf", type: "application/pdf", size: 9 };
  const PNG = { id: "abcdefgh34", name: "desk.png", type: "image/png", size: 4 };

  it("are named, a picture small, and a press opens them in the viewer, which steps through both", async () => {
    const a = await open('mini.table("claims");', { "tb:claims:c1": rec("c1", { what: "Taxi", receipt: PDF, photo: PNG }), [`fl:${PNG.id}:0`]: "data:image/png;base64,AAAA", [`fl:${PDF.id}:0`]: "data:application/pdf;base64,AAAA" }, undefined, html);
    await a.at("claims", "c1");
    const record = a.dialog();
    expect(record.textContent).toContain("taxi.pdf");
    expect(record.querySelector("img").src).toBe("data:image/png;base64,AAAA");
    record.querySelector("[aria-label='Open taxi.pdf']").click();
    await settle();
    // The viewer is the last shadow root made.
    expect(a.dialog().textContent).toContain("taxi.pdf");
    expect(a.dialog().textContent).toContain("1 of 2");
    expect(a.dialog().textContent).toContain("This file can't be shown here");
    a.press("Next file");
    await settle();
    expect(a.dialog().querySelector("img").alt).toBe("desk.png");
    expect(a.dialog().querySelector("a").download).toBe("desk.png");
  });

  it("several in one field stand under each other, step in the viewer, and one is taken off by its name", async () => {
    const many = html.replace('"photo":"file"', '"photo":"files"');
    const kept = { "tb:claims:c1": rec("c1", { what: "Taxi", receipt: null, photo: [PNG, PDF] }), [`fl:${PNG.id}:0`]: "data:image/png;base64,AAAA", [`fl:${PDF.id}:0`]: "data:application/pdf;base64,AAAA" };
    const a = await open('mini.table("claims");', kept, undefined, many);
    await a.at("claims", "c1");
    expect(a.dialog().querySelectorAll("dd.files > *")).toHaveLength(2);
    a.press("Edit");
    a.press("Remove the file desk.png");
    a.dialog().querySelector("form").dispatchEvent(new (a.win as any).Event("submit", { cancelable: true, bubbles: true }));
    await settle(400);
    expect(a.kv.get("tb:claims:c1")).toMatchObject({ what: "Taxi", receipt: null, photo: [PDF] });
  });

  it("can be taken off in Edit, and only what was changed is saved", async () => {
    const a = await open('mini.table("claims");', { "tb:claims:c1": rec("c1", { what: "Taxi", receipt: PDF, photo: PNG }) }, undefined, html);
    await a.at("claims", "c1");
    a.press("Edit");
    a.press("Remove the receipt");
    a.dialog().querySelector("form").dispatchEvent(new (a.win as any).Event("submit", { cancelable: true, bubbles: true }));
    await settle(400);
    expect(a.kv.get("tb:claims:c1")).toMatchObject({ what: "Taxi", receipt: null, photo: PNG });
  });
});

describe("the window in an app of another language", () => {
  const GERMAN = {
    kunden: { one: "Kunde", title: "name", fields: { name: "text!", stufe: "choice: Neu | Stammkunde", wichtig: "yesno", termin: "date", mail: "email" } },
    besuche: { one: "Besuch", title: "was", fields: { was: "text!", kunde: "link: kunden" } },
  };
  const script = 'mini.table("kunden"); mini.table("besuche");';
  const html = `<!doctype html><html lang="de"><head><title>Laden</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(GERMAN)}</script><script>${script}</script></body></html>`;
  const seed = {
    "tb:kunden:k1": rec("k1", { name: "Bo Lind", stufe: "Neu", wichtig: true, termin: "2027-01-08", mail: "bo@example.com" }),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`tb:besuche:b${n}`, rec(`b${n}`, { was: `Besuch ${n}`, kunde: "k1" })])),
  };

  it("says what Mini draws in the app's language, and what is wrong too", async () => {
    const p = await open(script, seed, { table: "kunden", record: "k1" }, html, {}, "de-AT");
    expect(p.shown()).toContain("Bo Lind");
    for (const word of ["Ja", "8. Jänner 2027", "und 2 weitere", "Bearbeiten"]) expect(p.shown()).toContain(word);
    for (const word of ["Yes", "more", "Edit", "January"]) expect(p.shown()).not.toContain(word);
    p.press("Bearbeiten");
    expect(p.shown()).toContain("Bearbeiten: Bo Lind");
    const mail = [...p.dialog().querySelectorAll("input")].find((i: any) => i.value === "bo@example.com") as any;
    mail.value = "keine";
    p.dialog().querySelector("form").dispatchEvent(new p.win.Event("submit", { cancelable: true }));
    expect(p.shown()).toContain("Mail: bitte eine E-Mail-Adresse eingeben.");
    p.press("Abbrechen");
    p.press("Schließen");
    expect(p.shown()).toBeNull();
    await p.at("kunden", "weg", 2700);
    expect(p.shown()).toContain("Gelöscht: Kunde");
  });

  it("archives in one press, says so when it is opened, and brings it back in one", async () => {
    const p = await open(SILENT, SEED, { table: "timeEntries", record: "t1" });
    const stored = () => p.kv.get("tb:timeentries:t1") as Record<string, unknown>;
    expect(p.shown()).not.toContain("Archived");
    p.press("Archive");
    await vi.waitFor(() => expect(stored()).toMatchObject({ what: "Garden plan", customer: "c1", hours: 3, "~:old": { by: "" } }), { timeout: 3000 });
    await p.at("timeEntries", "t1");
    expect(p.shown()).toMatch(/Archived on \w+/);
    expect(() => p.press("Archive")).toThrow("no button");
    // The one it belongs to still has it, last and by its name with the word.
    await p.at("customers", "c1");
    expect(p.shown()).toContain("Garden plan (Archived)");
    await p.at("timeEntries", "t1");
    p.press("Bring back");
    await vi.waitFor(() => expect(stored()).not.toHaveProperty("~:old"), { timeout: 3000 });
    await p.at("timeEntries", "t1");
    expect(p.shown()).not.toContain("Archived");
  });

  it("says why a sum has no answer, in the app's language", async () => {
    const tables = { posten: { one: "Posten", title: "name", labels: { preis: "Preis", menge: "Menge", summe: "Summe" }, fields: { name: "text!", preis: "number", menge: "number", summe: "worked: preis times menge" } } };
    const said = async (lang: string) => {
      const html = page('mini.table("posten");').replace("<html>", `<html lang="${lang}">`).replace(JSON.stringify(TABLES), JSON.stringify(tables));
      return (await open('mini.table("posten");', { "tb:posten:p1": rec("p1", { name: "Kaffee", preis: 4 }) }, { table: "posten", record: "p1" }, html)).shown();
    };
    expect(await said("de")).toContain("SummeNoch kein Wert: Menge");
    expect(await said("en")).toContain("SummeMenge is empty");
    expect(await said("fi")).toContain("SummeMenge is empty");
  });
  it("has every text in each language Mini has words for, with the same places to fill", () => {
    expect(WINDOW_LANGUAGES).toEqual(WORD_LANGUAGES);
    const holes = (t: string) => [...t.matchAll(/\{\d\}/g)].map((m) => m[0]).sort().join();
    for (const code of WINDOW_LANGUAGES) {
      const words = windowWords(code)?.words ?? {};
      for (const t of WINDOW_TEXTS) {
        expect(words[t]?.trim(), `${code}: ${t}`).toBeTruthy();
        expect(holes(words[t] ?? ""), `${code}: ${t}`).toBe(holes(t));
      }
    }
    expect(windowWords("")).toBeNull();
  });
});

describe("what happened by itself", () => {
  const RULED = `<!doctype html><html><head><title>Deals</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify({ deals: { one: "deal", title: "name", rules: { "stage: Won": { followUp: "3 days after signed" } }, fields: { name: "text!", stage: "choice: New | Won", signed: "date", followUp: "date" } } })}</script><script>__box.deals = mini.table("deals");</script></body></html>`;
  it("is said in Mini's own window of a record, with an Undo that leaves the stage", async () => {
    const box: any = {};
    vi.stubGlobal("__box", box);
    const script = '__box.deals = mini.table("deals");';
    const p = await open(script, { "tb:deals:d1": rec("d1", { name: "Roof", stage: "New", signed: "2030-01-07", followUp: null }) }, { table: "deals", record: "d1" }, RULED);
    const deals = box.deals;
    expect(p.shown()).not.toContain("so Follow up");
    deals.update("d1", { stage: "Won" });
    await settle(400);
    expect(p.shown()).toContain("Stage became Won, so Follow up is 10 January 2030.");
    p.press("Undo");
    expect(deals.get("d1")).toMatchObject({ stage: "Won", followUp: null });
    expect(p.shown()).not.toContain("so Follow up");
  });
});

describe("a time that a teammate wrote in another time zone", () => {
  const html = `<!doctype html><html><head><title>Calls</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify({ calls: { one: "call", title: "what", fields: { what: "text!", at: "datetime", back: "datetime", day: "date" } } })}</script><script>mini.table("calls");</script></body></html>`;
  const seed = { "tb:calls:c1": rec("c1", { what: "Kick-off", at: "2026-12-29T02:30", back: "2026-12-29T09:15", day: "2026-12-31" }) };
  const team = (written: unknown) => ({ share: async (own: object) => Object.assign(own, { written: (_t: string, id?: string) => (id === undefined ? written && {} : written) }) });
  it("is on this person's clock, and says what the other one showed", async () => {
    const p = await open('mini.table("calls");', seed, { table: "calls", record: "c1" }, html, team({ at: "2026-12-28T21:00+00:00", back: "2026-12-29T03:45+00:00" }), "en-GB");
    await settle();
    const said = [...p.dialog().querySelectorAll("dd")].map((d: any) => [...d.childNodes].map((n: any) => n.textContent));
    expect(said).toEqual([["29 December 2026 at 2:30", "28 December 2026 at 21:00 where it was written"], ["29 December 2026 at 9:15", "3:45 where it was written"], ["31 December 2026"]]);
    p.press("Edit");
    expect([...p.dialog().querySelectorAll(".box")].map((b: any) => b.textContent)).toEqual(["What", "AtIn your own time", "BackIn your own time", "Day"]);
  });
  it("is said nowhere while everybody is in one time zone", async () => {
    const p = await open('mini.table("calls");', seed, { table: "calls", record: "c1" }, html, team(null), "en-GB");
    await settle();
    expect(p.shown()).not.toContain("where it was written");
    p.press("Edit");
    expect(p.shown()).not.toContain("your own time");
  });
});
