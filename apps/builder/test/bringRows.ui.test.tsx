// @vitest-environment happy-dom
// Bring in your rows (ui/BringRows.tsx): an app made from a table is offered the table's rows once it is in this Mini. They go in
// through the app's own actions, here the real ones over a store in memory, and Undo takes exactly those out.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeAppRequest } from "@mini/sdk";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { kvRecordStore, RECORD_LIMITS, recordActions, recordManifestActions, recordTools, recordWorkerConfig, tablesOf } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { tableFile, type BringHost } from "../src/ui/BringRows";
import type { Origin } from "../src/core/seed";

const DECLARED = { suppliers: { one: "supplier", title: "name", fields: { name: "text!", status: "choice: New | Active", due: "date" } } };
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Supplier book</title><script type="application/json" data-mini-tables>${JSON.stringify(DECLARED)}</script></head><body><main class="page"><h1>Supplier book</h1><ul id="l"></ul></main><script>const t = mini.table("suppliers"); const draw = () => { document.getElementById("l").textContent = t.all().map((r) => r.name).join(", "); }; t.onChange(draw); draw();</script></body></html>`;
const APP = `@@SAY Supplier book is ready.\n@@APP\n${JSON.stringify({ name: "Supplier book", description: "Suppliers.", icon: "list", permissions: [] })}\n@@END\n${html}\n`;
const PLAN = "APP: Supplier book - a list.\nFOR: Me.\nDATA: suppliers: name, status, due.\nVIEWS: One view: the list.\nSCREEN: The list.\nFEATURES:\n- Add → puts it in the list.\nDONE WHEN: Adding shows it.\n";
const model = {
  complete: async function* (messages: { content: string }[]) {
    const all = messages.map((m) => m.content).join("\n");
    yield { type: "text" as const, text: all.startsWith("You are a senior product planner") ? PLAN : all.startsWith("You are a senior product designer") ? APP : "@@OK" };
    yield { type: "done" as const };
  }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
} as unknown as HostModel;
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); for (const m of document.querySelectorAll('[role="menu"],[role="dialog"]')) m.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const until = async (ok: () => unknown) => { for (let i = 0; i < 150 && !ok(); i++) await settle(); expect(ok()).toBeTruthy(); };
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (name: string) => { expect(button(name), name).toBeTruthy(); await act(async () => { button(name)?.focus(); button(name)?.click(); }); await settle(); };
const line = () => root.querySelector(".bd-origin-rows")?.textContent ?? "";
const dialog = () => document.querySelector<HTMLElement>(".bd-bring");
const look = async () => { await act(async () => { dispatchEvent(new Event("focus")); }); await settle(); };

const ROWS = ["Harbor Paper,active,2026-01-04,Pune", "Lakeside Ink,New,soon,Goa", "Old Mill,Closed,2026-02-11,Pune", ",New,,Goa"];
const FILE = ["Supplier,Status,Due,City", ...ROWS].join("\n");

/** Mini with the table file, and the made app's own actions once it is `installed` as an id. */
function mini() {
  const kv = new Map<string, unknown>(), kept = new Map<string, unknown>();
  const s = { file: FILE, mtime: 1, id: "", calls: [] as string[], fail: "" };
  const cap = async (_c: string, op: string, a: Record<string, unknown> = {}) => {
    if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(String(a.prefix))).map(([key, value]) => ({ key, value })) };
    if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(a.prefix))) };
    if (op === "get") return { value: kv.get(String(a.key)) ?? null };
    if (op === "set") kv.set(String(a.key), a.value);
    if (op === "delete") kv.delete(String(a.key));
    return {};
  };
  const tables = tablesOf(html);
  const bring: BringHost = {
    stat: async () => ({ size: s.file.length, mtime: s.mtime }), read: async () => new TextEncoder().encode(s.file),
    actions: async () => (s.id ? recordManifestActions(s.id, "Supplier book", tables).map((a) => ({ id: String(a.id), input: a.input })) : []),
    installed: async () => (s.id ? [{ id: s.id }] : []),
    call: async (action, input) => {
      s.calls.push(action);
      if (s.fail && /\.add\.v1$/.test(action)) throw new Error(s.fail);
      return recordActions(recordWorkerConfig(s.id, tables, "Supplier book"), recordTools(RECORD_LIMITS), kvRecordStore)[action]?.(input, { cap });
    },
    kept: { get: async (p) => kept.get(p), set: async (p, v) => { if (v) kept.set(p, JSON.parse(JSON.stringify(v))); else kept.delete(p); } },
  };
  const names = () => [...kv].filter(([k]) => k.startsWith("tb:")).map(([, v]) => (v as { name: string }).name);
  return { s, kv, kept, bring, names };
}

/** Builder with an app just made from the table. Returns the id it would be installed under. */
async function made(m: ReturnType<typeof mini>, over: Partial<Host> = {}) {
  let hand: ((i: { intent: string; data: unknown; from?: string }) => void) | undefined, book: unknown;
  const store = new Store(null);
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model, smoke, openView: () => {},
    onHanded: (f) => { hand = f; return () => {}; }, origins: { get: async () => book, set: async (v) => { book = v; } }, bring: m.bring, ...over,
  };
  await act(async () => { render(h(App, { initial: draftOf("focus"), host }), root); });
  await settle();
  const table = { columns: [{ name: "Supplier" }, { name: "Status" }, { name: "Due" }, { name: "City" }], rows: [["Harbor Paper", "active", "2026-01-04", "Pune"]], count: 4 };
  await act(async () => { hand?.({ intent: "make.app", from: "dev.mini.tables", data: makeAppRequest({ kind: "table", title: "Suppliers", table, back: { view: "main", params: { path: "Shop/Suppliers.csv" } } }).data }); });
  await settle();
  await press("Make it");
  await until(() => /Version 1/.test(root.querySelector("header")?.textContent ?? ""));
  const project = (book as { origins: Origin[] }).origins[0]?.project ?? "";
  return { project, id: async () => (await store.project(project)).id, draft: () => store.project(project) };
}

it("says what publishing is for, then offers the rows, shows the match, brings them in once and takes them out again", async () => {
  const m = mini(), app = await made(m);
  await until(line);
  expect(line()).toBe("Publish it to your Mini, then you can bring in your 3 rows.");
  expect(button("Bring in your 3 rows")).toBeUndefined();

  m.s.id = (await app.id()).toLowerCase();
  await look();
  await until(() => button("Bring in your 3 rows"));
  expect(m.names()).toEqual([]);
  await press("Bring in your 3 rows");
  await until(dialog);
  const said = dialog()?.textContent ?? "";
  expect(said).toContain("From “Suppliers” to the suppliers in Supplier book");
  expect(said).toContain("They go into the app on this computer. When you give the app to someone, the rows do not go with it.");
  const picks = [...(dialog()?.querySelectorAll("select") ?? [])];
  expect(picks.map((p) => [p.labels?.[0]?.textContent ?? dialog()?.querySelector(`label[for="${p.id}"]`)?.textContent, p.selectedOptions[0]?.textContent])).toEqual([["Name", "Supplier"], ["Status", "Status"], ["Due", "Due"]]);
  expect(said).toContain("Not used: City.");
  expect(said).toContain("1 value does not fit its field and stays empty: 1 in Due.");
  expect(said).toContain("1 value of Status is not one of the app's choices and becomes “New”.");
  expect(said).toContain("1 row without name stays out, because the app needs it.");
  expect(m.names()).toEqual([]);

  await press("Bring in 3 rows");
  await until(() => line().startsWith("3 rows brought in."));
  expect(dialog()).toBeNull();
  expect(m.names().sort()).toEqual(["Harbor Paper", "Lakeside Ink", "Old Mill"]);
  expect([...m.kv.values()]).toContainEqual(expect.objectContaining({ name: "Harbor Paper", status: "Active", due: "2026-01-04" }));
  expect(button("Bring in your 3 rows")).toBeUndefined();
  // Nothing of a row is in the app, its versions or what Builder remembers.
  expect(JSON.stringify(await app.draft())).not.toContain("Lakeside");
  expect(JSON.stringify([...m.kept.values()])).not.toContain("Lakeside");
  await until(() => document.activeElement?.getAttribute("aria-label") === "Undo bringing in the rows");

  // One the person made is left alone by Undo.
  await m.bring.call(`${m.s.id}.suppliers.add.v1`, { name: "Mine" });
  await press("Undo bringing in the rows");
  await until(() => line().includes("3 rows taken out again."));
  expect(m.names()).toEqual(["Mine"]);
  expect(m.kept.size).toBe(0);
  expect(button("Bring in your 3 rows")).toBeTruthy();
});

it("offers only what is new after that, and nothing while the records are shared", async () => {
  const m = mini(), app = await made(m);
  m.s.id = (await app.id()).toLowerCase();
  await look();
  await until(() => button("Bring in your 3 rows"));
  await press("Bring in your 3 rows");
  await until(dialog);
  await press("Bring in 3 rows");
  await until(() => line().startsWith("3 rows brought in."));
  m.s.file += "\nBay Print,Active,2026-03-01,Goa"; m.s.mtime = 2;
  await look();
  await until(() => button("Bring in 1 more"));
  m.kv.set("team/v1/in-use", { at: "team/v1/r/" });
  m.kv.set("team/v1/r/suppliers/e/x1", { value: { name: "Shared one" }, at: 1 });
  await look();
  await until(() => !button("Bring in 1 more"));
  expect(line()).toContain("3 rows brought in.");
  expect(m.names()).toHaveLength(3);
});

it("another column can be chosen or a field left empty, and closing brings in nothing", async () => {
  const m = mini(), app = await made(m);
  m.s.id = (await app.id()).toLowerCase();
  await look();
  await until(() => button("Bring in your 3 rows"));
  await press("Bring in your 3 rows");
  await until(dialog);
  const pick = async (n: number, value: string) => { const s = dialog()?.querySelectorAll("select")[n] as HTMLSelectElement; await act(async () => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
  await pick(0, "-");
  expect(dialog()?.textContent).toContain("The app needs this. Choose a column.");
  expect((button("Bring in") as HTMLButtonElement).disabled).toBe(true);
  await pick(0, "3");
  expect(button("Bring in 4 rows")).toBeTruthy();
  await press("Cancel");
  expect(dialog()).toBeNull();
  expect(m.names()).toEqual([]);
  expect(m.kept.size).toBe(0);
});

it("says why when the app takes none, and keeps offering them", async () => {
  const m = mini(), app = await made(m);
  m.s.id = (await app.id()).toLowerCase();
  await look();
  await until(() => button("Bring in your 3 rows"));
  m.s.fail = "Mini did not answer.";
  await press("Bring in your 3 rows");
  await until(dialog);
  await press("Bring in 3 rows");
  await until(() => line().includes("3 rows did not come in. Mini did not answer."));
  expect(m.names()).toEqual([]);
  expect(button("Bring in your 3 rows")).toBeTruthy();
  expect(button("Undo bringing in the rows")).toBeUndefined();
});

it("nothing is offered when Builder cannot read the file, and only table files are looked at", async () => {
  const m = mini();
  const read = vi.fn(async () => { throw new Error("not granted"); });
  m.bring.stat = read;
  await made(m);
  await until(() => read.mock.calls.length > 0);
  await settle();
  expect(root.querySelector(".bd-origin")).toBeTruthy();
  expect(root.querySelector(".bd-origin-rows")).toBeNull();
  const from = (kind: Origin["kind"], path: unknown): Origin => ({ project: "p", at: 1, app: "dev.mini.files", appName: "Files", kind, title: "T", back: { view: "main", params: { path } } });
  expect(tableFile(from("table", "Shop/A.csv"))).toBe("${workspace}/Shop/A.csv");
  expect(tableFile(from("file", "${workspace}/A.xlsx"))).toBe("${workspace}/A.xlsx");
  for (const p of ["/etc/a.csv", "../a.csv", "~/a.csv", "a.txt", 4, undefined]) expect(tableFile(from("file", p))).toBeNull();
  expect(tableFile(from("note", "A.csv"))).toBeNull();
  expect(tableFile(null)).toBeNull();
});
