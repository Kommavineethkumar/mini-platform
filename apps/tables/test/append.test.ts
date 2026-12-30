// Rows a log adds at the end of a CSV file (append.ts) and the worker's actions for it: nothing that is there ever changes, a call
// made again adds nothing twice, and whatever stands in the way is said in words.
import { createTestHost } from "@mini/sdk/testing";
import { openTable } from "@mini/tables/file";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { appendRows, cellOf, createTable, END, isUtf8, type Known, placesOf } from "../src/append";
import type { Disk } from "../src/disk";
import { diskOver, plainBase64 } from "../src/diskOver";
import { FILE_PREFIX, pathKey } from "../src/keep";
import worker from "../src/worker";
import { FakeHost } from "./host";

const COLUMNS = ["Time", "Value", "Page"];
const row = (time: string, value: string, page = "https://bank.example/rates") => [`2026-12-${time}`, value, page];
const setup = (text?: string, path = "Rates.csv") => {
  const host = new FakeHost(), disk: Disk = diskOver((op, a) => host.fs(op, a) as never, plainBase64);
  if (text !== undefined) host.put(path, text);
  const add = (rows: string[][], o: { once?: boolean; known?: Known | null; unsaved?: boolean; now?: number; columns?: string[] } = {}) => appendRows(disk, path, { columns: o.columns ?? COLUMNS, rows, once: o.once }, o);
  return { host, disk, add, text: () => host.text(path) };
};
const ONE = row("24 16:58", "1.0923"), LINE = "2026-12-24 16:58,1.0923,https://bank.example/rates";

describe("where a row goes", () => {
  it("goes at the end, in the file's own way, and leaves every other byte alone", async () => {
    for (const [before, after] of [
      ["Time,Value,Page\r\n", `Time,Value,Page\r\n${LINE}\r\n`],
      ["Time,Value,Page\n2026-12-23 09:00,1.1,x\n", `Time,Value,Page\n2026-12-23 09:00,1.1,x\n${LINE}\n`],
      // No line break at the end, and none after.
      ["Time,Value,Page\n2026-12-23 09:00,1.1,x", `Time,Value,Page\n2026-12-23 09:00,1.1,x\n${LINE}`],
      ["Time;Value;Page\n2026-12-23 09:00;1,1;x\n", `Time;Value;Page\n2026-12-23 09:00;1,1;x\n${LINE.replaceAll(",", ";")}\n`],
      // Its own columns, in its own order, with one that is the person's.
      ["Value,My note,time,Page\n1.1,\"why, though\",2026-12-23 09:00,x\n", "Value,My note,time,Page\n1.1,\"why, though\",2026-12-23 09:00,x\n1.0923,,2026-12-24 16:58,https://bank.example/rates\n"],
      // A title and an empty line above the names.
      ["Rates I watch,,\n\nTime,Value,Page\n2026-12-23 09:00,1.1,x\n2026-12-23 10:00,1.2,x\n", `Rates I watch,,\n\nTime,Value,Page\n2026-12-23 09:00,1.1,x\n2026-12-23 10:00,1.2,x\n${LINE}\n`],
    ]) {
      const t = setup(before);
      expect([(await t.add([ONE])).answer, t.text()]).toEqual([{ added: 1, had: 0 }, after]);
    }
  });

  it("knows a row that is there already however its cells are quoted, which depends on the rest of the file", async () => {
    const one = async (start: string, cells: string[], columns = ["Note"]): Promise<string | undefined> => {
      const t = setup(start), rows = cells.map((c) => (columns.length > 1 ? [c, "1"] : [c]));
      expect((await t.add(rows, { once: true, columns })).answer).toEqual({ added: cells.length, had: 0 });
      const text = t.text();
      expect((await t.add(rows, { once: true, columns })).answer).toEqual({ added: 0, had: cells.length });
      expect(t.text()).toBe(text);
      return text;
    };
    for (const start of ["Note\n", "\ufeffNote\r\n", "Note\nplain\n"]) for (const cells of [["x", "a|b"], ["a,b", "c|d"], ["a;b", "x"], ["a\"|b", "x"]]) await one(start, cells);
    await one("Note;Count\n", ["a|b", "x", "1,5"], ["Note", "Count"]);
    // Quotes that are part of what a cell says make it another row.
    const t = setup("Note\nab\n");
    expect((await t.add([['a"b'], ["ab"]], { once: true, columns: ["Note"] })).answer).toEqual({ added: 1, had: 1 });
  });

  it("adds the columns a chosen table does not have at the right, once", async () => {
    const t = setup("Day,Weight\n2026-12-01,80\n2026-12-02,79\n");
    const first = await t.add([ONE]);
    expect(t.text()).toBe("Day,Weight,Time,Value,Page\n2026-12-01,80,,,\n2026-12-02,79,,,\n,,2026-12-24 16:58,1.0923,https://bank.example/rates\n");
    await t.add([row("25 08:00", "1.1", "x")], { known: first.known });
    expect(t.text()?.split("\n")).toHaveLength(6);
    expect(t.text()).toMatch(/^Day,Weight,Time,Value,Page\n/);
    expect(t.host.names()).toEqual(["Rates.csv"]);
  });

  it("goes on in a column the person gave another name, or moved", async () => {
    const known: Known = { as: { Time: "Time", Value: "Value", Page: "Page" }, names: COLUMNS };
    expect(placesOf(COLUMNS, ["Time", "Dollar to euro", "Page"], known)).toEqual([0, 1, 2]);
    expect(placesOf(COLUMNS, ["Page", "Time", "Value"], known)).toEqual([1, 2, 0]);
    expect(placesOf(COLUMNS, ["Time", "Page"], known)).toEqual([0, -1, 1]);
    expect(placesOf(COLUMNS, ["Rate", "Page", "Time"], { as: { ...known.as, Value: "Rate" }, names: ["Time", "Rate", "Page"] })).toEqual([2, 0, 1]);
    const t = setup("Time,Dollar to euro,Page\n");
    expect([(await t.add([ONE], { known })).known?.as.Value, t.text()]).toEqual(["Dollar to euro", `Time,Dollar to euro,Page\n${LINE}\n`]);
  });

  it("reads only the two ends of a long log", async () => {
    const t = setup(`Time,Value,Page\n${"2026-12-01 09:00,1.1,x\n".repeat(60_000)}`), size = t.host.files.get("Rates.csv")?.bytes.length ?? 0;
    let read = 0;
    t.host.fault = (op, a) => { if (op === "read") read += a.length ?? 0; };
    expect((await t.add([ONE])).answer).toEqual({ added: 1, had: 0 });
    expect([size > 20 * END, read, t.text()?.endsWith(`,x\n${LINE}\n`)]).toEqual([true, 2 * END, true]);
    expect((await t.add([ONE], { once: true })).answer).toEqual({ added: 0, had: 1 });
  });

  it("finds the names over a long log whose cells have line breaks and quotes", async () => {
    const t = setup(`Time,Value,Page\n${'2026-12-01 09:00,"a ""b"",\nc",x\n'.repeat(4000)}`);
    expect((await t.add([ONE])).answer).toEqual({ added: 1, had: 0 });
    expect((await openTable(new TextEncoder().encode(t.text()), "Rates.csv")).kind).toBe("csv");
    expect((await (await openTable(new TextEncoder().encode(t.text()), "Rates.csv")).sheet(0)).text(4000, 1)).toBe("1.0923");
  });
});

describe("text of a page in a cell", () => {
  it("never is a formula, and stays on its line", async () => {
    expect(["=HYPERLINK(\"http://x\")", "@SUM(A1)", "+cmd|' /C calc'!A0", "-2+3+cmd", "\uff1d1+1", "\t=1"].map(cellOf).every((c) => c.startsWith("'"))).toBe(true);
    expect(["-5", "+3.2%", "-", "1,234.50", "€1.09"].map(cellOf)).toEqual(["-5", "+3.2%", "-", "1,234.50", "€1.09"]);
    const t = setup("Time,Value,Page\n");
    const r = await createTestHostFor(t.host).run(worker, "tables.append.v1", { path: "Rates.csv", columns: COLUMNS, rows: [["2026-12-24 16:58", "=1+1\nsold \u202eout, \"now\"", "x"]] });
    expect([r, t.text()]).toEqual([{ added: 1, had: 0 }, "Time,Value,Page\n2026-12-24 16:58,\"'=1+1 sold out, \"\"now\"\"\",x\n"]);
  });

  it("does not mix letters into a file that is written another way", async () => {
    const t = setup();
    t.host.files.set("Rates.csv", { bytes: Uint8Array.from([..."Time,Value,Caf"].map((c) => c.charCodeAt(0)).concat(0xe9, 10)), mtime: 1 });
    expect((await t.add([["2026-12-24 16:58", "€1"]], { columns: ["Time", "Value"] })).answer).toMatchObject({ added: 0, why: "format", wait: false });
    expect((await t.add([["2026-12-24 16:58", "1"]], { columns: ["Time", "Value"] })).answer).toEqual({ added: 1, had: 0 });
    expect(t.host.files.get("Rates.csv")?.bytes[14]).toBe(0xe9);
    t.host.files.set("Rates.csv", { bytes: Uint8Array.from([0xff, 0xfe, 84, 0, 44, 0, 86, 0]), mtime: 1 });
    expect((await t.add([ONE])).answer).toMatchObject({ why: "format" });
    expect([isUtf8(new TextEncoder().encode("é€😀")), isUtf8(new TextEncoder().encode("a😀").subarray(0, 3)), isUtf8(new TextEncoder().encode("€b").subarray(1)), isUtf8(Uint8Array.of(97, 0xe9, 98))]).toEqual([true, true, true, false]);
  });
});

describe("a call made again", () => {
  it("adds no row twice when the answer to the first was lost", async () => {
    const t = setup("Time,Value,Page\r\n");
    t.host.after = (op) => { if (op === "write") throw Object.assign(new Error("late"), { code: "timeout" }); };
    expect((await t.add([ONE])).answer).toMatchObject({ added: 0, why: "host", wait: true });
    t.host.after = undefined;
    const two = row("24 17:58", "1.1");
    expect((await t.add([ONE, two], { once: true })).answer).toEqual({ added: 1, had: 1 });
    expect(t.text()?.split("\r\n")).toEqual(["Time,Value,Page", LINE, LINE.replace("16:58", "17:58").replace("1.0923", "1.1"), ""]);
  });
});

describe("a file that cannot take a row", () => {
  it("comes with the next try when the file is empty only while somebody saves it", async () => {
    const t = setup("Time,Value,Page\r\n"), all = t.text() ?? "";
    t.host.put("Rates.csv", "");
    t.host.after = (op) => { if (op === "read") t.host.put("Rates.csv", all); };
    expect((await t.add([ONE])).answer).toMatchObject({ added: 0, why: "changed", wait: true });
    expect((await t.add([ONE])).answer).toMatchObject({ added: 1 });
  });

  it("says why and whether to wait, and writes nothing", async () => {
    const now = 10 * 86_400_000, text = "Time,Value,Page\n";
    const cases: [Parameters<ReturnType<typeof setup>["add"]>[1], (h: FakeHost) => void, string, boolean][] = [
      [{ unsaved: true }, () => {}, "unsaved", true],
      [{ now }, (h) => h.put(".~lock.Rates.csv#", "", { mtime: now - 1000 }), "open", true],
      [{}, (h) => h.files.delete("Rates.csv"), "gone", false],
      [{}, (h) => h.put("Rates.csv", text, { link: true }), "link", false],
      [{}, (h) => h.put("Rates.csv", text, { readonly: true }), "locked", false],
      [{}, (h) => h.put("Rates.csv", "1,2,3\n4,5,6\n"), "unnamed", false],
      [{}, (h) => h.put("Rates.csv", `Day,Weight\n${"2026-12-01,80\n".repeat(90_000)}`), "columns", false],
      [{}, (h) => { h.fault = (op) => { if (op === "write") throw new Error("No space left on device (os error 28)"); }; }, "full", true],
    ];
    for (const [o, spoil, why, wait] of cases) {
      const t = setup(text);
      spoil(t.host);
      const before = t.text(), { answer } = await t.add([ONE], o);
      expect(answer, why).toMatchObject({ added: 0, why, wait });
      expect((answer as { words: string }).words, why).toMatch(/^[A-Z.].*\.$/);
      expect(t.text(), why).toBe(before);
    }
  });
  it("is not held back by what a crashed program left behind", async () => {
    const t = setup("Time,Value,Page\n"), now = 10 * 86_400_000;
    t.host.put("~$Rates.csv", "", { mtime: now - 2 * 86_400_000 });
    expect((await t.add([ONE], { now })).answer).toEqual({ added: 1, had: 0 });
  });
});

describe("a new table for a log", () => {
  it("takes a free name and holds the columns, ready for a first row", async () => {
    const { host, disk } = setup("mine", "Dollar - euro.csv");
    expect([await createTable(disk, "Dollar / euro", COLUMNS), host.text("Dollar - euro.csv")]).toEqual([{ path: "Dollar euro.csv" }, "mine"]);
    expect(await createTable(disk, "Dollar / euro", COLUMNS)).toEqual({ path: "Dollar euro 2.csv" });
    expect(await createTable(disk, " .env", COLUMNS)).toEqual({ path: "env.csv" });
    // A name with a bar in it is one column, whichever mark parts the cells of other files.
    await createTable(disk, "Pages", ["Title | Site"]);
    expect(host.text("Pages.csv")).toBe("\"Title | Site\"\r\n");
    expect((await appendRows(disk, "Dollar euro.csv", { columns: COLUMNS, rows: [["2026-12-24 16:58", "€1.09", "x"]] })).answer).toEqual({ added: 1, had: 0 });
    expect([...(host.files.get("Dollar euro.csv")?.bytes.subarray(0, 3) ?? [])]).toEqual([0xef, 0xbb, 0xbf]);
    expect(host.text("Dollar euro.csv")).toBe("Time,Value,Page\r\n2026-12-24 16:58,€1.09,x\r\n");
  });
});

const createTestHostFor = (host: FakeHost, kv: Record<string, unknown> = {}) => createTestHost({ manifest, kv, actor: { kind: "app", appId: "dev.mini.browser" }, caps: { "host.fs": (op: string, a: Record<string, unknown>) => host.fs(op, a) } });

describe("who may add to a table", () => {
  it("is the person and the Browser's own log, never an agent, a run or another app", async () => {
    const t = setup("Time,Value,Page\n"), h = createTestHostFor(t.host), input = { path: "Rates.csv", columns: COLUMNS, rows: [ONE] };
    for (const who of [{ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.other" } }, { task: "run_1" }] as const) {
      await expect(h.run(worker, "tables.append.v1", input, who)).rejects.toMatchObject({ code: "forbidden" });
      await expect(h.run(worker, "tables.create.v1", { name: "x", columns: COLUMNS }, who)).rejects.toMatchObject({ code: "forbidden" });
      await expect(h.run(worker, "tables.files.v1", undefined, who)).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect(h.run(worker, "tables.append.v1", { ...input, expectedWorkspace: "elsewhere" })).rejects.toMatchObject({ code: "conflict" });
    await expect(h.run(worker, "tables.append.v1", { ...input, path: "../x.csv" })).rejects.toThrow("outside your workspace");
    expect(t.text()).toBe("Time,Value,Page\n");
    expect(await h.run(worker, "tables.append.v1", input)).toEqual({ added: 1, had: 0 });
    expect(await h.run(worker, "tables.append.v1", { ...input, path: "Rates.xlsx" })).toMatchObject({ added: 0, why: "format", wait: false });
  });

  it("waits while the person has changes to the file that are not saved", async () => {
    const t = setup("Time,Value,Page\n"), h = createTestHostFor(t.host, { [FILE_PREFIX + pathKey("Rates.csv")]: { path: "Rates.csv", at: 1, unsaved: 2 } });
    expect(await h.run(worker, "tables.append.v1", { path: "Rates.csv", columns: COLUMNS, rows: [ONE] })).toMatchObject({ added: 0, why: "unsaved", wait: true });
    expect(t.text()).toBe("Time,Value,Page\n");
  });

  it("says that the workspace has no folder, and not that this computer refused", async () => {
    const t = setup("Time,Value,Page\n"), h = createTestHostFor(t.host);
    t.host.fault = () => { throw Object.assign(new Error("no folder is available for this app"), { code: "forbidden", detail: { reason: "no_workspace_folder" } }); };
    expect(await h.run(worker, "tables.create.v1", { name: "Rates", columns: COLUMNS })).toEqual({ path: "", why: "noFolder", words: "This workspace has no folder to save in yet." });
    expect(await h.run(worker, "tables.append.v1", { path: "Rates.csv", columns: COLUMNS, rows: [ONE] })).toEqual({ added: 0, why: "noFolder", words: "This workspace has no folder, so Mini can't reach Rates.csv.", wait: false });
    expect(await h.run(worker, "tables.files.v1", undefined)).toEqual({ files: [], why: "noFolder" });
    t.host.fault = () => { throw Object.assign(new Error("file: permission denied"), { code: "forbidden" }); };
    expect(await h.run(worker, "tables.create.v1", { name: "Rates", columns: COLUMNS })).toMatchObject({ path: "", why: "readOnly" });
  });

  it("lists the CSV tables to choose from by name, without what is in them", async () => {
    const t = setup("secret,1\n", "money/Rates.csv");
    t.host.put("Budget.xlsx", "x"); t.host.put("a.txt", "x");
    expect(await createTestHostFor(t.host).run(worker, "tables.files.v1", undefined)).toEqual({ files: [{ path: "money/Rates.csv", name: "Rates.csv", folder: "money" }] });
  });
});
