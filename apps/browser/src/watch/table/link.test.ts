// "Keep it up to date" from the press to the file: the watcher and Tables are the real ones over a small host (world.fixture.ts). What
// goes into the file is Tables' own page-merge.test.ts; here it is that the right table comes, at the right time, and what is told.
import { describe, expect, it } from "vitest";
import { type PageTable, readTables } from "../../core/pageTables";
import { tablesOfHtml } from "../../core/pageTablesHtml";
import { READ_SCRIPT } from "../core/page";
import type { Watch } from "../core/types";
import { DOWN_SCRIPT } from "../load";
import { TICK_ACTION, watchActions } from "../worker";
import { PAGE, time, useWorldTime, world } from "../world.fixture";
import { goOn, pointAt, putTableBack, type TableLink, tableOf } from "./link";
import { refOf, type TableRef } from "./ref";

useWorldTime();
const tr = (tag: string, c: string[]) => `<tr>${c.map((x) => `<${tag}>${x}</${tag}>`).join("")}</tr>`;
const grid = (rows: string[][], columns = ["Currency", "Buy", "Sell"], more = "") => `<h1>Rates</h1><p>What our counters pay for money today, with the prices of the day before.</p><table><caption>Rates today</caption>${tr("th", columns)}${rows.map((r) => tr("td", r)).join("")}</table>${more}`;
const ROWS = [["Dollar", "84.10", "85.90"], ["Euro", "91.20", "93.40"], ["Pound", "107.00", "110.10"], ["Yen", "0.5410", "0.5630"], ["Franc", "95.00", "97.80"], ["Dirham", "22.80", "23.50"]];
const but = (f: (rows: string[][]) => unknown) => { const rows = ROWS.map((r) => [...r]); f(rows); return rows; };
const refIn = (html: string, at = 0): TableRef => refOf(readTables(tablesOfHtml(html, PAGE))?.tables[at] as PageTable, at);
const FILE = "Rates today.csv", TELLS = /follow a web page|is paused/;
type World = ReturnType<typeof world>;
const keep = (w: World, input: object = {}) => watchActions["browser.table.keep.v1"]({ url: PAGE, title: "Money", every: "hour", ...("table" in input ? {} : { table: refIn(w.state.body) }), ...input }, w.person as never);
const linkOf = async (w: World, id = ""): Promise<TableLink | null> => tableOf(w.person, id || ((await list(w))[0]?.id ?? ""));
const list = async (w: World): Promise<Watch[]> => (await watchActions["browser.watch.list.v1"]({}, w.person as never)).watches;
const body = (w: World, path = FILE) => (w.text(path) ?? "").split("\r\n").slice(0, -1);

describe("keeping a table up to date", () => {
  it("is one press: the file, then every change of the page, with no Browser view open", async () => {
    const w = world(grid(ROWS));
    const started = await keep(w);
    expect(started).toMatchObject({ path: FILE, key: ["Currency"], watch: { title: "Money", every: 60, tell: "summary", means: "Keeps the table “Rates today” up to date in Tables." } });
    expect(started.differs).toBeUndefined();
    expect(body(w)).toEqual(["Currency,Buy,Sell", ...ROWS.map((r) => r.join(","))]);
    await w.later(grid(but((r) => { r[0]![1] = "84.35"; r.push(["Krona", "7.90", "8.30"]); })));
    expect(body(w)[1]).toMatch(/^Dollar,84\.35,85\.90,2026-12-24 \d\d:\d\d Changed: Buy was 84\.10$/);
    expect(body(w)[7]).toMatch(/^Krona,7\.90,8\.30,2026-12-24 \d\d:\d\d New$/);
    expect(await linkOf(w)).toMatchObject({ path: FILE, said: { changed: 1, added: 1, gone: 0 }, at: time.now, changedAt: time.now });
    // The news of the page name the table, and nobody is told that something is wrong.
    expect((await watchActions["browser.watch.updates.v1"]({}, w.person as never)).updates).toMatchObject([{ title: "Rates today, Money", added: ["Dollar · 84.35 · 85.90", "Krona · 7.90 · 8.30"] }]);
    expect(w.toasts.filter((t) => TELLS.test(t.text))).toEqual([]);
  });

  it("takes the columns the person ticked, and only that table of the page", async () => {
    const other = `<table><caption>Gold</caption>${tr("th", ["Weight", "Price"])}${tr("td", ["1 g", "7,100"])}${tr("td", ["10 g", "71,000"])}</table>`, w = world(grid(ROWS, undefined, other));
    expect(await keep(w, { take: [0, 2] })).toMatchObject({ path: FILE });
    expect(body(w)[1]).toBe("Dollar,85.90");
    await w.later(`${other.replace("7,100", "7,200")}${grid(but((r) => { r[1]![2] = "93.00"; }))}`);
    expect([body(w)[2], body(w).length]).toEqual([expect.stringMatching(/^Euro,93\.00,.*Sell was 93\.40$/), 7]);
  });

  it("asks once: a second press shows the file that is there", async () => {
    const w = world(grid(ROWS));
    await keep(w);
    expect(await keep(w)).toMatchObject({ path: FILE, had: true });
    expect([(await list(w)).length, [...w.files.keys()]]).toEqual([1, [FILE]]);
  });

  it("opens the page when its script fills the table in, and says when that is not there without a sign-in", async () => {
    const shell = grid(ROWS.map(([a = ""]) => [a, "–", "–"])), full = grid(ROWS), w = world(shell);
    let drawn = full;
    w.state.opened = (script) => (script === READ_SCRIPT || script === DOWN_SCRIPT ? undefined : tablesOfHtml(drawn, PAGE));
    expect(await keep(w, { table: refIn(full) })).toMatchObject({ path: FILE, watch: { via: "page" } });
    expect(body(w)[1]).toBe("Dollar,84.10,85.90");
    drawn = grid(but((r) => { r[0]![1] = "84.00"; }));
    await w.later();
    expect(body(w)[1]).toMatch(/^Dollar,84\.00,/);

    const v = world(`<h1>Sign in</h1><p>Welcome back to the bank, where we keep the rates that we agreed on with you.</p>${"<p>If you are new here, one of our people at the counter opens an account for you, on any day of the week.</p>".repeat(5)}`);
    v.state.opened = (script) => (script === READ_SCRIPT || script === DOWN_SCRIPT ? undefined : { url: PAGE, tables: [], more: 0 });
    expect(await keep(v, { table: refIn(full) })).toEqual({ path: "", words: "Mini opens the page by itself, without your sign-in, and this table isn’t there then." });
    expect([await list(v), [...v.files.keys()]]).toEqual([[], []]);
  });

  it("says when the page shows the person other figures than it shows Mini", async () => {
    const w = world(grid(ROWS)), mine = grid(ROWS.map(([a = ""]) => [a, "1.00", "2.00"]));
    w.state.opened = (script) => (script === READ_SCRIPT || script === DOWN_SCRIPT ? undefined : tablesOfHtml(w.state.body, PAGE));
    expect(await keep(w, { table: refIn(mine) })).toMatchObject({ path: FILE, differs: true });
  });

  it("leaves nothing behind when the file cannot be made", async () => {
    const w = world(grid(ROWS));
    w.state.down = (action) => { if (action === "tables.page.start.v1") throw Object.assign(new Error("x"), { code: "not_found" }); };
    expect(await keep(w)).toEqual({ path: "", words: "Tables is not in Mini right now. Add it from the Library first." });
    expect([await list(w), [...w.files.keys()]]).toEqual([[], []]);
  });

  it("is only for the person", async () => {
    const w = world(grid(ROWS)), table = refIn(w.state.body);
    for (const actor of [{ kind: "agent" }, { kind: "app", appId: "dev.other" }]) {
      const ctx = { ...w.person, actor } as never;
      await expect(watchActions["browser.table.keep.v1"]({ url: PAGE, table }, ctx)).rejects.toMatchObject({ code: "forbidden" });
      await expect(watchActions["browser.watch.create.v1"]({ url: PAGE, table }, ctx)).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect(keep(w, { table: { name: "x" } })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(keep(w, { private: true })).rejects.toMatchObject({ code: "forbidden" });
    expect([...w.files.keys()]).toEqual([]);
  });
});

describe("when it cannot go on", () => {
  const renamed = grid(ROWS, ["Currency", "We pay", "We ask"]);
  it("pauses on another layout, tells once in plain words, and goes on when the person says that it is right", async () => {
    const w = world(grid(ROWS));
    await keep(w);
    const text = w.text(FILE);
    await w.later(renamed); await w.later(renamed);
    expect([w.text(FILE), w.toasts.filter((t) => TELLS.test(t.text)).map((t) => t.text)]).toEqual([text, ["Rates today.csv is paused. The table on the page has no columns “Buy” and “Sell” any more. It has “We pay” and “We ask” now."]]);
    expect((await linkOf(w))?.held).toMatchObject({ anyway: true, wait: false, told: true });
    const [watch] = await list(w);
    expect(await goOn(w.person, watch!.id, true)).toMatchObject({ path: FILE });
    expect((await linkOf(w))?.held).toBeUndefined();
  });
  it("goes on by itself when the page is as before again", async () => {
    const w = world(grid(ROWS));
    await keep(w);
    await w.later(renamed);
    await w.later(grid(but((r) => { r[0]![1] = "80.00"; })));
    expect([body(w)[1], (await linkOf(w))?.held]).toEqual([expect.stringMatching(/^Dollar,80\.00/), undefined]);
  });
  it("is a page that cannot be checked when the table is gone, and nothing in the file changes", async () => {
    const w = world(grid(ROWS));
    await keep(w);
    const text = w.text(FILE), gone = `<h1>Rates</h1><p>Our counters are closed until the new year. We wish you a good time, and are back with new rates then.</p>${"<p>Until then you can ask the counters at the station, which are open every day from eight in the morning until ten at night.</p>".repeat(4)}`;
    w.state.opened = (script) => (script === READ_SCRIPT || script === DOWN_SCRIPT ? undefined : { url: PAGE, tables: [], more: 0 });
    await w.later(gone); await w.later(undefined, 600); await w.later(undefined, 600);
    expect((await list(w))[0]).toMatchObject({ problem: { code: "table_gone" }, trouble: { title: "The table is not on the page" } });
    expect(w.text(FILE)).toBe(text);
    expect(w.toasts.map((t) => t.text).filter((t) => t.startsWith("Mini can’t check"))).toEqual(["Mini can’t check “Rates today” on “Money”. The table is not on the page."]);
  });
  it("waits without a word while the file is open elsewhere, and puts it in even if the page cannot be read then", async () => {
    const w = world(grid(ROWS));
    await keep(w);
    w.files.set(`.~lock.${FILE}#`, { bytes: new Uint8Array(), mtime: time.now + 3_600_000 });
    await w.later(grid(but((r) => { r[0]![1] = "80.00"; })));
    expect([body(w)[1], (await linkOf(w))?.held]).toMatchObject(["Dollar,84.10,85.90", { wait: true }]);
    w.files.delete(`.~lock.${FILE}#`);
    w.state.status = 503;
    await w.later();
    expect(body(w)[1]).toMatch(/^Dollar,80\.00/);
    expect(w.toasts.filter((t) => TELLS.test(t.text))).toEqual([]);
  });
  it("goes on in the file the person points at after it was renamed", async () => {
    const w = world(grid(ROWS)), next = grid(but((r) => { r[0]![1] = "80.00"; }));
    await keep(w);
    const id = (await list(w))[0]!.id, file = w.files.get(FILE)!;
    w.files.delete(FILE); w.files.set("Money for May.csv", file); w.files.set("Other.csv", { bytes: new TextEncoder().encode("a,b\n1,2\n"), mtime: 1 });
    await w.later(next);
    expect((await linkOf(w))?.held).toMatchObject({ lost: true, wait: false });
    expect(await pointAt(w.person, id, "Other.csv")).toBe("Other.csv does not hold the rows of this table. Choose the file that followed the page.");
    expect(await linkOf(w)).toMatchObject({ path: FILE, held: { lost: true } });
    expect(await pointAt(w.person, id, "Money for May.csv")).toMatchObject({ path: "Money for May.csv", said: { changed: 1 } });
    expect([body(w, "Money for May.csv")[1], (await linkOf(w))?.held]).toEqual([expect.stringMatching(/^Dollar,80\.00/), undefined]);
    await w.later(grid(but((r) => { r[0]![1] = "70.00"; })));
    expect(body(w, "Money for May.csv")[1]).toMatch(/^Dollar,70\.00/);
  });
  it("writes once when Tables' answer is lost", async () => {
    const w = world(grid(ROWS)), next = grid(but((r) => { r.push(["Krona", "7.90", "8.30"]); }));
    await keep(w);
    w.state.lost = (action) => { if (action === "tables.page.update.v1") throw Object.assign(new Error("late"), { code: "timeout" }); };
    await w.later(next);
    expect((await linkOf(w))?.held).toMatchObject({ wait: true, words: "Tables did not answer. Mini tries again at the next check." });
    w.state.lost = undefined;
    await w.later(next);
    expect(body(w).filter((l) => l.startsWith("Krona"))).toHaveLength(1);
    expect((await linkOf(w))?.held).toBeUndefined();
  });
});

describe("stopping", () => {
  it("leaves the file as it is, from the Browser or from Tables, and Undo brings it back", async () => {
    const w = world(grid(ROWS)), next = grid(but((r) => { r[0]![1] = "80.00"; }));
    await keep(w);
    const [watch] = await list(w), was = await linkOf(w), text = w.text(FILE);
    await watchActions["browser.watch.remove.v1"]({ id: watch!.id }, w.person as never);
    await w.later(next);
    expect([w.text(FILE), await tableOf(w.person, watch!.id)]).toEqual([text, null]);
    await putTableBack(w.person, watch!.id, was as TableLink);
    await watchActions["browser.watch.restore.v1"]({ watch }, w.person as never);
    await w.later(next);
    expect(body(w)[1]).toMatch(/^Dollar,80\.00/);
    // In Tables: the next look finds it out, and the page is not looked at any more.
    const now = w.text(FILE);
    await (w.person as { invoke(a: string, i: unknown): Promise<unknown> }).invoke("tables.page.stop.v1", { id: watch!.id });
    await w.later(grid(but((r) => { r[0]![1] = "70.00"; })));
    expect([w.text(FILE), await list(w), await tableOf(w.person, watch!.id)]).toEqual([now, [], null]);
    expect(await watchActions[TICK_ACTION]({}, w.ctxOf("dev.mini.browser", { kind: "system" }))).toMatchObject({ checked: 0 });
  });
});
