// "Keep a log" on a watched page: one press starts it, it says where rows go and why they wait, and every choice can be reached.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Watch } from "../watch/core/types";
import type { LogState, PageLog } from "../watch/log/core";
import { LOG_KV, type LogCtx } from "../watch/log/log";

const opened: unknown[] = [];
vi.mock("../mini", () => ({ mini: { context: { workspace: "ws-a" }, ui: { openView: (v: unknown) => { opened.push(v); } } } }));
const { WatchLog } = await import("./WatchLog");

const watch = { id: "w_1", url: "https://fx.example/usd", title: "Dollar to rupee", rule: { kind: "change" }, once: false } as Watch;
const AT = Date.UTC(2026, 11, 24, 11, 28);
let root: HTMLElement, kv: Map<string, unknown>, sent: { action: string; input: unknown }[], answers: Record<string, (input: any) => unknown>;
const ctx: LogCtx = {
  async cap(capability, op, a: any = {}) {
    if (capability !== "storage.kv") return {};
    if (op === "get") return { value: structuredClone(kv.get(a.key)) };
    if (op === "set") kv.set(a.key, a.value);
    if (op === "delete") kv.delete(a.key);
    if (op === "compareExchangeMany") { for (const [k, v] of Object.entries(a.entries)) kv.set(k, v); return { swapped: true }; }
    return {};
  },
  async invoke(action, input) { sent.push({ action, input }); return answers[action]?.(input); },
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const show = async (w: Watch = watch) => { await act(async () => { render(h(WatchLog, { watch: w, ctx }), root); }); await settle(); };
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const named = (name: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").replace(/,\s.*$/, "").trim() === name);
const press = async (name: string) => { const b = named(name); if (!b) throw new Error(`no "${name}" among ${all("button").map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); await act(async () => { b.click(); }); await settle(); };
const put = (log: Partial<PageLog> = {}, state: Partial<LogState> = {}) => {
  kv.set(LOG_KV.log("w_1"), { v: 1, to: { kind: "table", path: "Money/Rates.csv" }, when: "changes", since: AT, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...log });
  kv.set(LOG_KV.state("w_1"), { v: 1, waiting: [], written: 0, ...state });
};
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  kv = new Map(); sent = []; opened.length = 0;
  answers = { "tables.create.v1": () => ({ path: "Dollar to rupee.csv" }), "tables.append.v1": (i) => ({ added: i.rows.length }), "tables.files.v1": () => ({ files: [{ path: "Money/Rates.csv", name: "Rates.csv", folder: "Money" }, { path: "Guests.csv", name: "Guests.csv", folder: "" }] }), "notes.list.v1": () => ({ notes: [{ id: "n_1", title: "Money" }] }), "notes.search.v1": () => ({ notes: [{ id: "n_2", title: "Travel money" }] }), "notes.append.v1": () => ({ id: "n_1" }) };
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; });

describe("starting a log", () => {
  it("takes two presses for a new table, and says where it is", async () => {
    await show();
    expect(root.textContent).toContain("Keep a log");
    await press("Start a log");
    expect(all('[role="menuitem"]').map((b) => b.querySelector(".t")?.firstChild?.textContent)).toEqual(["New table", "New note", "A table you have…", "A note you have…"]);
    await press("New table");
    expect(sent[0]).toEqual({ action: "tables.create.v1", input: { name: "Dollar to rupee", columns: ["Time", "Value", "Page"] } });
    expect(root.textContent).toContain("Dollar to rupee.csv, nothing written yet.");
    await press("Open Dollar to rupee.csv");
    expect(opened).toEqual([{ app: "dev.mini.tables", view: "main", params: { path: "Dollar to rupee.csv" } }]);
  });
  it("lets the person choose a table they have, by its name or folder", async () => {
    await show(); await press("Start a log"); await press("A table you have…");
    const field = document.querySelector<HTMLInputElement>('input[aria-label="Search tables"]');
    if (!field) throw new Error("no field");
    await act(async () => { field.value = "money"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(all(".wl-row").map((r) => r.textContent)).toEqual(["Rates.csvMoney"]);
    await act(async () => { all(".wl-row")[0]?.click(); });
    await settle();
    expect((kv.get(LOG_KV.log("w_1")) as PageLog).to).toEqual({ kind: "table", path: "Money/Rates.csv" });
    expect(root.textContent).toContain("Rates.csv, nothing written yet.");
  });
  it("finds a note they have, and gives the log a heading there", async () => {
    await show(); await press("Start a log"); await press("A note you have…");
    expect(all(".wl-row").map((r) => r.textContent)).toEqual(["Money"]);
    await act(async () => { all(".wl-row")[0]?.click(); });
    await settle();
    expect((kv.get(LOG_KV.log("w_1")) as PageLog).to).toEqual({ kind: "note", id: "n_1", title: "Money", heading: "Dollar to rupee" });
  });
  it("asks for a folder where the workspace has none, and starts by itself once it is there", async () => {
    const none = () => ({ path: "", why: "noFolder", words: "This workspace has no folder to save in yet." });
    answers["tables.create.v1"] = none; answers["tables.files.v1"] = () => ({ files: [], why: "noFolder" });
    const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle(); };
    await show(); await press("Start a log"); await press("A table you have…");
    expect(document.querySelector(".wl-said")?.textContent).toBe("This workspace has no folder yet. Start a new table to set one up.");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await press("Start a log"); await press("New table");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("This workspace has no folder to save in yet.");
    const tries = () => sent.filter((s) => s.action === "tables.create.v1").length;
    await back();
    expect(tries()).toBe(1); // not before they said that they want one
    await press("Set up a folder");
    expect(opened).toEqual([{ app: "core", view: "settings", params: { section: "workspaces", edit: "ws-a", focus: "folder", n: expect.any(Number) } }]);
    await back();
    expect([tries(), !!named("Set up a folder")]).toEqual([2, true]); // back without one
    answers["tables.create.v1"] = () => ({ path: "Dollar to rupee.csv" });
    await back(); await back();
    expect([tries(), root.querySelector('[role="alert"]')]).toEqual([3, null]);
    expect(root.textContent).toContain("Dollar to rupee.csv, nothing written yet.");
  });
  it("goes into a note instead when they would rather not set up a folder", async () => {
    answers["tables.create.v1"] = () => ({ path: "", why: "noFolder", words: "This workspace has no folder to save in yet." });
    answers["notes.create.v1"] = () => ({ id: "n_9" });
    await show(); await press("Start a log"); await press("New table");
    await press("Another place for this log"); await press("New note");
    expect([(kv.get(LOG_KV.log("w_1")) as PageLog).to, !!named("Set up a folder")]).toEqual([{ kind: "note", id: "n_9", title: "Dollar to rupee" }, false]);
  });
  it("says why it could not start, and leaves it to start again", async () => {
    answers["tables.create.v1"] = () => { throw Object.assign(new Error("x"), { code: "not_found" }); };
    await show(); await press("Start a log"); await press("New table");
    expect([root.querySelector('[role="alert"]')?.textContent, !!named("Start a log")]).toEqual(["Tables is not in Mini right now. Add it from the Library first.", true]);
  });
});

describe("a log that runs", () => {
  it("says how many rows there are, and changes when they are written", async () => {
    put({}, { written: 1204, lastAt: AT });
    await show();
    expect(root.textContent).toMatch(/Rates\.csv, 1,204 rows, the last on 2026-12-24 \d\d:\d\d\./);
    await press("More for this log"); await press("At every check");
    expect((kv.get(LOG_KV.log("w_1")) as PageLog).when).toBe("every");
    await press("More for this log");
    expect(all('[aria-current="true"]').map((b) => b.textContent)).toEqual(["At every check"]);
  });
  it("says what rows wait for, and offers another place only when the person has to choose one", async () => {
    put({}, { waiting: [{ at: AT, value: "84.9" }], problem: { words: "Rates.csv looks open in another program. New rows wait until you close it there.", wait: true, since: AT } });
    await show();
    expect([root.querySelector('[role="status"]')?.textContent, !!named("Choose a place")]).toEqual(["Rates.csv looks open in another program. New rows wait until you close it there. 1 row waits, and nothing is lost.", false]);
    put({}, { waiting: [{ at: AT, value: "84.9" }], problem: { words: "Rates.csv is not where it was.", wait: false, since: AT } });
    await show({ ...watch, lastAt: AT });
    await press("Choose a place"); await press("Go on in a new table");
    expect(sent.map((s) => s.action)).toEqual(["tables.create.v1", "tables.append.v1"]);
    expect(root.textContent).toContain("Dollar to rupee.csv, 1 row,");
  });
  it("says in which place's time a log is, once the person is somewhere else, and stops when asked", async () => {
    put({ zone: "Pacific/Port_Moresby" });
    await show();
    expect(root.textContent).toContain("Times are those of Port Moresby.");
    await press("More for this log"); await press("Stop the log");
    expect([kv.size, !!named("Start a log")]).toEqual([0, true]);
  });
});
