// A file that follows a table on a web page (pageLink.ts), through the worker's actions as the Browser calls them: made, brought up to
// date, waiting for whoever has the file, paused and stopped. What goes into it is page-merge.test.ts.
import { createTestHost } from "@mini/sdk/testing";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { FILE_PREFIX, pathKey } from "../src/keep";
import { MARK } from "../src/pageMerge";
import worker from "../src/worker";
import { FakeHost } from "./host";

const URL = "https://bank.example/rates?day=today", WHEN = "2026-12-24 16:58", LATER = "2026-12-25 08:00";
const RATES = { columns: ["Currency", "Rate", "Name"], rows: [["USD", "1.0923", "US dollar"], ["GBP", "0.8301", "Pound, sterling"], ["JPY", "171.42", "Yen"], ["CHF", "0.9312", "Franc"], ["INR", "97.10", "Rupee"]] };
const rates = (f: ((rows: string[][]) => string[][]) | ((rows: string[][]) => void)) => { const rows = RATES.rows.map((r) => [...r]); return { ...RATES, rows: f(rows) ?? rows }; };
function setup(kv: Record<string, unknown> = {}) {
  const host = new FakeHost(), h = createTestHost({ manifest, kv, actor: { kind: "app", appId: "dev.mini.browser" }, caps: { "host.fs": (op: string, a: Record<string, unknown>) => host.fs(op, a) } });
  const run = (action: string, input: unknown, who?: object): Promise<any> => h.run(worker, action as never, input as never, who as never) as Promise<any>;
  return {
    host, h, run, text: (path = "Rates.csv") => host.text(path),
    start: (more: object = {}) => run("tables.page.start.v1", { id: "w_rates1", url: URL, title: "Exchange rates", name: "Rates", when: WHEN, table: RATES, ...more }),
    update: (table: unknown, when = LATER, more: object = {}) => run("tables.page.update.v1", { id: "w_rates1", table, when, ...more }),
    link: async () => (await run("tables.page.state.v1", { id: "w_rates1" })).link,
  };
}

describe("a file that follows a page", () => {
  it("begins with the page's table, and is brought up to date", async () => {
    const t = setup();
    expect(await t.start()).toEqual({ path: "Rates.csv", key: ["Currency"] });
    expect(t.text()).toBe('Currency,Rate,Name\r\nUSD,1.0923,US dollar\r\nGBP,0.8301,"Pound, sterling"\r\nJPY,171.42,Yen\r\nCHF,0.9312,Franc\r\nINR,97.10,Rupee\r\n');
    expect(await t.update(rates((r) => { r[0][1] = "1.1002"; }))).toEqual({ path: "Rates.csv", at: LATER, changed: 1, added: 0, gone: 0, back: 0, kept: 0 });
    expect(t.text()).toContain(`Currency,Rate,Name,${MARK}\r\nUSD,1.1002,US dollar,${LATER} Changed: Rate was 1.0923\r\nGBP,`);
    expect([...(t.host.files.get("Rates.csv")?.bytes.subarray(0, 3) ?? [])]).toEqual([0xef, 0xbb, 0xbf]);
    expect(await t.link()).toMatchObject({ url: URL, title: "Exchange rates", at: LATER, changedAt: LATER, rows: 5, said: { changed: 1 } });
    // Nothing new: the file is not touched, and the look is remembered.
    const before = t.host.files.get("Rates.csv")?.mtime;
    await t.update(rates((r) => { r[0][1] = "1.1002"; }), "2026-12-26 08:00");
    expect([t.host.files.get("Rates.csv")?.mtime, await t.link()]).toMatchObject([before, { at: "2026-12-26 08:00", changedAt: LATER }]);
    expect(t.host.names()).toEqual(["Rates.csv"]);
  });

  it("never writes over a file, and runs nothing a page wrote", async () => {
    const t = setup();
    t.host.put("Rates.csv", "mine");
    expect(await t.start({ table: { columns: ["A\nb", "A b", ""], rows: [["=1+1", "x\ny", "@cmd"], ["two", "", "-5%"]] } })).toMatchObject({ path: "Rates 2.csv" });
    expect(t.text()).toBe("mine");
    expect(t.text("Rates 2.csv")).toMatch(/^A b,A b \(2\),Column 3\r\n'=1\+1,x y,'@cmd\r\ntwo,,'?-5%\r\n$/);
    // What was put in front of the formula is no edit of the person's.
    expect(await t.update({ columns: ["A\nb", "A b", ""], rows: [["=1+1", "x\nz", "@cmd"], ["two", "", "-5%"]] })).toMatchObject({ changed: 1, kept: 0 });
  });

  it("does the same comparison again when an answer got lost, and changes nothing twice", async () => {
    const t = setup();
    await t.start();
    const next = rates((r) => { r[0][1] = "1.1002"; r.push(["SEK", "11.02", "Krona"]); }), kv = new Map([...t.h.kv].map(([k, v]) => [k, structuredClone(v)]));
    await t.update(next);
    const text = t.text();
    // The file was written, and then Mini was closed before it could remember that.
    for (const [k, v] of kv) if (k.startsWith("tables:page")) t.h.kv.set(k, v);
    expect(await t.update(next, "2026-12-26 08:00")).toMatchObject({ changed: 0, added: 0 });
    expect(t.text()).toBe(text);
  });
});

describe("two people in one file", () => {
  it("starts again from the file as it is when somebody saves it in between", async () => {
    const t = setup();
    await t.start();
    let once = true;
    // A colleague's save lands after the file was read and before the new one takes its place.
    t.host.after = (op) => { if (op === "create" && once) { once = false; t.host.put("Rates.csv", (t.text() ?? "").replace("Currency,Rate,Name", "Currency,Rate,Name,Note").replace("Yen\r\n", "Yen,ask Kim\r\n").replace("0.8301", "0.8444")); } };
    expect(await t.update(rates((r) => { r[0][1] = "1.1002"; r[1][1] = "0.8350"; }))).toMatchObject({ changed: 1, kept: 1 });
    expect(t.text()).toContain("JPY,171.42,Yen,ask Kim,");
    expect(t.text()).toContain(`GBP,0.8444,"Pound, sterling",,${LATER} Yours kept: Rate on the page is 0.8350`);
    expect(t.text()).toContain("USD,1.1002,US dollar,,");
    expect(t.host.names()).toEqual(["Rates.csv"]);
  });

  it("reads the file again when it is empty for the moment that another program's save takes", async () => {
    const t = setup();
    await t.start();
    const all = t.text() ?? "";
    t.host.put("Rates.csv", "");
    let looks = 0;
    // Many programs empty a file and then write it: the first look falls in between.
    t.host.after = (op) => { if (op === "read" && ++looks === 1) t.host.put("Rates.csv", all.replace("0.8301", "0.8444")); };
    expect(await t.update(rates((r) => { r[0][1] = "1.1002"; }))).toMatchObject({ changed: 1 });
    expect(t.text()).toMatch(/USD,1\.1002,[\s\S]*GBP,0\.8444,/);
  });

  it("waits while there are unsaved changes or another program has it open, and goes on with what waited", async () => {
    const t = setup();
    await t.start();
    const text = t.text(), next = rates((r) => { r[0][1] = "1.1002"; });
    t.h.kv.set(FILE_PREFIX + pathKey("Rates.csv"), { path: "Rates.csv", at: 1, unsaved: 2 });
    expect(await t.update(next)).toMatchObject({ why: "unsaved", wait: true, words: "Rates.csv has changes in Tables that are not saved yet. The page's changes wait until you save them or take them back.", since: LATER });
    // A page that says nothing new has nothing to wait for.
    expect(await t.update(RATES)).toMatchObject({ changed: 0 });
    await t.update(next);
    t.h.kv.delete(FILE_PREFIX + pathKey("Rates.csv"));
    t.host.put(".~lock.Rates.csv#", "x", { mtime: Date.now() });
    expect(await t.run("tables.page.update.v1", { id: "w_rates1" })).toMatchObject({ why: "open", wait: true });
    expect(t.text()).toBe(text);
    t.host.files.delete(".~lock.Rates.csv#");
    expect(await t.run("tables.page.update.v1", { id: "w_rates1" })).toMatchObject({ changed: 1, at: LATER });
    expect((await t.link()).held).toBeUndefined();
    expect(await t.run("tables.page.update.v1", { id: "w_rates1" })).toMatchObject({ why: "none", wait: true });
  });
});

describe("a pause", () => {
  it("says why, writes nothing, and goes on when the person says so", async () => {
    const t = setup();
    await t.start();
    const text = t.text(), other = { columns: ["Currency", "Price", "Name"], rows: RATES.rows };
    expect(await t.update(other)).toEqual({ path: "Rates.csv", why: "columns", words: "The table on the page has no column “Rate” any more. It has “Price” now.", wait: false, anyway: true, since: LATER });
    expect(await t.update(other, "2026-12-26 08:00")).toMatchObject({ why: "columns", since: LATER });
    expect([t.text(), (await t.link()).at]).toEqual([text, WHEN]);
    expect(await t.run("tables.page.update.v1", { id: "w_rates1", anyway: true })).toMatchObject({ changed: 0 });
    expect(await t.update({ columns: ["Currency", "Price", "Name"], rows: rates((r) => { r[0][2] = "Dollar"; }).rows })).toMatchObject({ changed: 1 });
  });
  it("is over by itself when the page is as before", async () => {
    const t = setup();
    await t.start();
    expect(await t.update({ columns: ["A"], rows: [["x"]] })).toMatchObject({ why: "columns" });
    expect(await t.update(rates((r) => { r[0][1] = "2"; }))).toMatchObject({ changed: 1 });
    expect((await t.link()).held).toBeUndefined();
  });
  it("tells what became of the file", async () => {
    const t = setup();
    await t.start();
    const bytes = t.host.files.get("Rates.csv")?.bytes ?? new Uint8Array(), next = rates((r) => { r[0][1] = "2"; });
    t.host.files.delete("Rates.csv");
    expect(await t.update(next)).toMatchObject({ why: "gone", wait: false, words: "Rates.csv is not where it was. It may have been moved, renamed or deleted." });
    t.host.put("Rates.csv", "x\0y");
    expect(await t.update(next)).toMatchObject({ why: "format" });
    t.host.files.set("Rates.csv", { bytes: new Uint8Array(4 * 1024 * 1024 + 1), mtime: 9 });
    expect(await t.update(next)).toMatchObject({ why: "tooBig", words: expect.stringContaining("4 MB") });
    t.host.files.set("Rates.csv", { bytes, mtime: 10, readonly: true });
    expect(await t.update(next)).toMatchObject({ why: "locked" });
    t.host.fault = () => { throw Object.assign(new Error("no folder is available for this app"), { code: "forbidden", detail: { reason: "no_workspace_folder" } }); };
    expect(await t.update(next)).toMatchObject({ why: "noFolder" });
    expect(await t.start({ id: "w_rates2" })).toEqual({ path: "", why: "noFolder", words: "This workspace has no folder to save in yet." });
    t.host.fault = undefined;
    expect(await t.start({ id: "w_rates2", table: { columns: ["A"], rows: [] } })).toMatchObject({ path: "", why: "rows" });
  });
  it("goes on in the file the person points at after a move, with what they wrote in it, and in no other", async () => {
    const t = setup();
    await t.start();
    t.host.put("Rates.csv", (t.text() ?? "").replace("Currency,Rate,Name", "Note,Currency,Rate,Name").replace(/^(USD|GBP|JPY|CHF|INR),/gm, "for $1,$1,").replace("0.8301", "0.9000"));
    const moved = t.host.files.get("Rates.csv")?.bytes ?? new Uint8Array(), point = (file: string) => t.run("tables.page.update.v1", { id: "w_rates1", file });
    t.host.files.delete("Rates.csv");
    t.host.put("Capitals.csv", "Currency,Name,City\nSEK,Krona,Stockholm\nNOK,Krone,Oslo\n"); t.host.put("Codes.csv", "Currency,Page\nUSD,1\nGBP,2\nJPY,3\nCHF,4\nINR,5\n"); t.host.put("Book.xlsx", "x");
    t.host.files.set("money/My rates.csv", { bytes: moved, mtime: 50 });
    expect(await t.update(rates((r) => { r[0][1] = "1.2000"; r[1][1] = "0.8400"; }))).toMatchObject({ why: "gone" });
    const before = ["Capitals.csv", "Codes.csv"].map((f) => t.text(f));
    for (const f of ["Capitals.csv", "Codes.csv", "Book.xlsx", "Nowhere.csv"]) expect(await point(f)).toMatchObject({ path: "", wait: false, words: expect.stringContaining(f) });
    expect([["Capitals.csv", "Codes.csv"].map((f) => t.text(f)), await t.link()]).toMatchObject([before, { path: "Rates.csv", held: { why: "gone" } }]);
    // What waited goes in, and their note and their own figure stay.
    expect(await point("money/My rates.csv")).toMatchObject({ path: "money/My rates.csv", changed: 1, kept: 1 });
    expect(t.text("money/My rates.csv")).toContain("for USD,USD,1.2000,US dollar,");
    expect(t.text("money/My rates.csv")).toContain('for GBP,GBP,0.9000,"Pound, sterling",');
    expect((await t.link()).held).toBeUndefined();
    expect(await t.update(rates((r) => { r[0][1] = "1.3000"; r[1][1] = "0.8400"; }), "2026-12-26 08:00")).toMatchObject({ path: "money/My rates.csv", changed: 1 });
    expect(t.host.names()).toEqual(["Book.xlsx", "Capitals.csv", "Codes.csv", "money/My rates.csv"]);
    // One file follows one table.
    expect(await t.start({ id: "w_rates2" })).toMatchObject({ path: "Rates.csv" });
    expect(await point("Rates.csv")).toMatchObject({ path: "", words: "Rates.csv follows another table already. Choose another file." });
  });
  it("stops, and comes back by Undo", async () => {
    const t = setup(), next = rates((r) => { r[0][1] = "2"; });
    await t.start();
    const text = t.text();
    expect(await t.run("tables.page.stop.v1", { id: "w_rates1" })).toEqual({ done: true });
    expect(await t.update(next)).toMatchObject({ why: "stopped", wait: false });
    expect(t.text()).toBe(text);
    expect(await t.run("tables.page.stop.v1", { id: "w_rates1", back: true })).toEqual({ done: true });
    expect(await t.update(next)).toMatchObject({ changed: 1 });
    expect(await t.run("tables.page.update.v1", { id: "w_never", table: next, when: LATER })).toMatchObject({ path: "", why: "stopped" });
  });
});

it("is for the person and the Browser only, never an agent, a run or another app", async () => {
  const t = setup();
  await t.start();
  const text = t.text();
  for (const who of [{ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.other" } }, { task: "run_1" }]) for (const [action, input] of [["start", { id: "w_other1", url: URL, title: "", name: "x", when: WHEN, table: RATES }], ["update", { id: "w_rates1", table: RATES, when: LATER }], ["state", { id: "w_rates1" }], ["stop", { id: "w_rates1" }]] as const) {
    await expect(t.run(`tables.page.${action}.v1`, input, who)).rejects.toMatchObject({ code: "forbidden" });
  }
  await expect(t.update(RATES, LATER, { expectedWorkspace: "elsewhere" })).rejects.toMatchObject({ code: "conflict" });
  for (const bad of [{ id: "../x" }, { url: "file:///etc/passwd" }, { when: "today" }, { table: { columns: [], rows: [] } }, { table: { columns: ["a"], rows: [["1", "2"]] } }]) await expect(t.start(bad)).rejects.toMatchObject({ code: "invalid_input" });
  expect([t.text(), t.host.names()]).toEqual([text, ["Rates.csv"]]);
});

it("keeps the longest table the Browser reads", async () => {
  const t = setup(), long = { columns: ["Code", "Name", "Price", "Day"], rows: Array.from({ length: 2000 }, (_, i) => [`C${i}`, `Thing number ${i} ${"x".repeat(180)}`, `${i}.50`, "2026-12-24"]) };
  expect(await t.start({ table: long })).toMatchObject({ path: "Rates.csv" });
  expect(await t.update({ ...long, rows: long.rows.slice(1000).map((r) => [r[0], r[1], "1.00", r[3]]) })).toMatchObject({ changed: 1000, gone: 1000 });
  expect(await t.update(long, "2026-12-26 08:00")).toMatchObject({ changed: 1000, added: 0 });
});

it("takes only the columns the person ticked, and still tells what became of the others", async () => {
  const t = setup();
  expect(await t.start({ take: [2, 1] })).toEqual({ path: "Rates.csv", key: ["Name"] });
  expect(t.text()?.split("\r\n")[1]).toBe("US dollar,1.0923");
  expect(await t.update({ columns: ["Name", "Currency", "Rate"], rows: RATES.rows.map(([a, b, c]) => [c, a, a === "USD" ? "1.2" : b]) })).toMatchObject({ changed: 1 });
  expect((await t.link()).fresh).toBeUndefined();
  expect(await t.update({ columns: ["Name", "Currency", "Buy"], rows: RATES.rows.map(([a, b, c]) => [c, a, b]) })).toMatchObject({ why: "columns", words: "The table on the page has no column “Rate” any more. It has “Buy” now." });
});
