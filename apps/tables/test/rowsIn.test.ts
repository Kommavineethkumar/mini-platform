// Tables an agent makes and adds to (src/rowsIn.ts, src/sourceFile.ts), on a disk held in memory and through the worker.
import { createTestHost } from "@mini/sdk/testing";
import { openTable } from "@mini/tables/file";
import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { openSource } from "../src/openSource";
import { headOf } from "../src/rowsIn";
import { readSourceText, rowSource } from "../src/sourceFile";
import worker from "../src/worker";

const fail = (code: string, message: string) => { throw Object.assign(new Error(message), { code }); };
function home(files: Record<string, string>) {
  const disk = new Map(Object.entries(files)), at = (path: string) => path.replace("${workspace}", "").replace(/^\//, "");
  const h = createTestHost({ manifest, actor: { kind: "agent", appId: "dev.mini.agent", runId: "r" } as never, caps: { "host.fs": (op, a: { path: string; content?: string; append?: boolean }) => {
    const path = at(a.path), text = disk.get(path), folder = !path || [...disk.keys()].some((p) => p.startsWith(`${path}/`));
    if (op === "stat") return text !== undefined ? { exists: true, kind: "file", size: text.length } : { exists: folder, kind: folder ? "dir" : "other", size: 0 };
    if (op === "read") return { content: text ?? fail("not_found", "gone") };
    if (op === "create") { if (text !== undefined) fail("conflict", "there"); disk.set(path, a.content ?? ""); return {}; }
    if (op === "write") { disk.set(path, a.append ? `${text ?? ""}${a.content}` : a.content ?? ""); return {}; }
    if (op === "remove") { disk.delete(path); return {}; }
    return fail("invalid_input", op);
  } } });
  return { disk, run: <T = { path: string; rows: number; undo: { action: string; input: object } }>(action: string, input: unknown) => h.run<T>(worker, action, input) };
}
const FILES = { "Invoices/march.pdf": "%PDF", "Invoices/Café Zoë, June.docx": "PK" };
const opened = async (text: string, name = "t.csv") => { const file = await openTable(new TextEncoder().encode(text), name), sheet = await file.sheet(0); return { sheet, rows: Array.from({ length: sheet.rows }, (_, r) => sheet.columns.map((_c, c) => sheet.text(r, c))), columns: sheet.columns.map((c) => c.name) }; };

describe("a table made from files", () => {
  it("opens in Tables with every value under its own name, and each row with its file and page", async () => {
    const { disk, run } = home(FILES);
    const made = await run("tables.create.v1", { name: "Invoices 2026", columns: ["Supplier", "Total"], rows: [{ cells: ["Müller, Söhne \"GmbH\"", 1234.5], file: "Invoices/march.pdf", page: 2 }, { cells: ["Zoë", ""], file: "Invoices/Café Zoë, June.docx", page: 1 }] });
    expect(made).toMatchObject({ path: "Invoices 2026.csv", name: "Invoices 2026.csv", rows: 2 });
    const { columns, rows, sheet } = await opened(disk.get(made.path) ?? "");
    expect(columns).toEqual(["Supplier", "Total", "File"]);
    expect(rows).toEqual([["Müller, Söhne \"GmbH\"", "1234.5", "Invoices/march.pdf, page 2"], ["Zoë", "", "Invoices/Café Zoë, June.docx"]]);
    expect(rowSource(sheet, 0, made.path)).toEqual([{ name: "march.pdf", place: { kind: "document", path: "Invoices/march.pdf", page: 2 } }]);
    expect(rowSource(sheet, 1, made.path)[0]?.place).toEqual({ kind: "file", path: "Invoices/Café Zoë, June.docx" });
  });

  it("never runs what a file says as a formula, and keeps a value on one line", async () => {
    const { disk, run } = home(FILES);
    await run("tables.create.v1", { name: "T", columns: ["=A", "b"], rows: [{ cells: ["=HYPERLINK(\"http://x\")", "-12.50"] }, { cells: ["@SUM(1)\nnext", "+49 30 1234"] }] });
    const text = disk.get("T.csv") ?? "";
    expect(text).toContain("'=HYPERLINK"); expect(text).toContain("'@SUM(1) next"); expect(text).toContain(",-12.50\r\n"); expect(text).toContain(",+49 30 1234\r\n");
    expect(text.split("\r\n")).toHaveLength(4);
  });

  it("never replaces a file: a taken name gets a number", async () => {
    const { disk, run } = home({ "T.csv": "mine", "T 2.csv": "mine too" });
    expect((await run("tables.create.v1", { name: "T.csv", columns: ["a"], rows: [["1"]] })).path).toBe("T 3.csv");
    expect([disk.get("T.csv"), disk.get("T 2.csv")]).toEqual(["mine", "mine too"]);
  });

  it.each([
    [{ columns: ["a", "b"], rows: [{ cells: ["1", "2"] }, { cells: ["1"] }] }, /Row 2 has 1 cells and the table has 2: a, b.*No row was written/],
    [{ columns: ["a"], rows: [{ cells: ["1"], file: "Invoices/april.pdf" }] }, /no file Invoices\/april.pdf in the workspace.*No row/],
    [{ columns: ["a"], rows: [{ cells: ["1"], file: "../secret.txt" }] }, /outside the workspace/],
    [{ columns: ["a", "A"] }, /Two columns are called/],
    [{ columns: ["a", "File"], files: true }, /Leave the File column out/],
    [{ columns: [] }, /1 to 50 column names/],
    [{ columns: ["a"], folder: "Nowhere" }, /no folder Nowhere/],
    [{ columns: ["a"], folder: ".ssh" }, /passwords and keys/],
    [{ name: "a/b", columns: ["a"] }, /cannot contain/],
  ])("writes nothing for %j", async (input, words) => {
    const { disk, run } = home(FILES);
    await expect(run("tables.create.v1", { name: "T", ...input })).rejects.toThrow(words);
    expect(disk.size).toBe(2);
  });
});

describe("adding rows", () => {
  it("adds at the end, with the file, whoever else adds at the same moment", async () => {
    const { disk, run } = home(FILES);
    const { path } = await run("tables.create.v1", { name: "T", columns: ["Who", "Total"], files: true });
    await Promise.all([1, 2, 3, 4].map((n) => run("tables.rows.add.v1", { path, rows: [{ cells: [`${n}a`, n], file: "Invoices/march.pdf", page: n }, { cells: [`${n}b`, n] }] })));
    const { rows, columns } = await opened(disk.get(path) ?? "");
    expect(columns).toEqual(["Who", "Total", "File"]);
    expect(rows.map((r) => r[0]).sort()).toEqual(["1a", "1b", "2a", "2b", "3a", "3b", "4a", "4b"]);
    expect(rows.find((r) => r[0] === "3a")).toEqual(["3a", "3", "Invoices/march.pdf, page 3"]);
  });

  it("fits into a table somebody else made: its own mark, its line ends, a last line without one", async () => {
    const { disk, run } = home({ "a.csv": "Name;\"Big; total\"\nAnna;1,5" });
    await run("tables.rows.add.v1", { path: "a.csv", rows: [{ cells: ["Bo; Co", "2,5"] }] });
    expect(disk.get("a.csv")).toBe("Name;\"Big; total\"\nAnna;1,5\n\"Bo; Co\";\"2,5\"\n");
    expect(headOf("\ufeffa\tb,c\r\n")).toEqual({ columns: ["a", "b,c"], mark: "\t", end: "\r\n" });
  });

  it("refuses what does not fit, and writes nothing", async () => {
    const { disk, run } = home({ ...FILES, "a.csv": "x,y\r\n1,2\r\n", "b.xlsx": "PK", "c.csv": "" });
    for (const [input, words] of [
      [{ path: "a.csv", rows: [{ cells: ["1", "2"], file: "Invoices/march.pdf" }] }, /no File column/], [{ path: "a.csv", rows: [{ cells: ["1"] }] }, /Row 1 has 1/], [{ path: "a.csv", rows: [] }, /at least one row/],
      [{ path: "b.xlsx", rows: [["1"]] }, /Save this one as CSV/], [{ path: "c.csv", rows: [["1"]] }, /is empty/], [{ path: "none.csv", rows: [["1"]] }, /no table none.csv/], [{ path: "notes.txt", rows: [["1"]] }, /not a table/],
    ] as const) await expect(run("tables.rows.add.v1", input)).rejects.toThrow(words);
    expect(disk.get("a.csv")).toBe("x,y\r\n1,2\r\n");
  });
});

describe("taking it back", () => {
  it("takes out the added rows, then the table, each only while it is as that call left it", async () => {
    const { disk, run } = home(FILES);
    const made = await run("tables.create.v1", { name: "T", columns: ["a"], rows: [["1"]] }), was = disk.get("T.csv") ?? "";
    const more = await run("tables.rows.add.v1", { path: "T.csv", rows: [["2"]] });
    await expect(run(made.undo.action, made.undo.input)).rejects.toThrow("T.csv changed since, so it was left as it is.");
    await run(more.undo.action, more.undo.input);
    expect(disk.get("T.csv")).toBe(was);
    await expect(run(more.undo.action, more.undo.input)).rejects.toThrow(/can no longer be taken back/);
    disk.set("T.csv", was.replace("1", "7"));
    await expect(run(made.undo.action, made.undo.input)).rejects.toThrow(/changed since/);
    disk.set("T.csv", was);
    await run(made.undo.action, made.undo.input);
    expect(disk.has("T.csv")).toBe(false);
  });
});

describe("the file behind a row", () => {
  it("is read from the File column alone, and a name on its own is looked for beside the table too", () => {
    expect(readSourceText("march.pdf", "Invoices").map((s) => "path" in s.place && s.place.path)).toEqual(["march.pdf", "Invoices/march.pdf"]);
    for (const text of ["", "no file", "../../etc/passwd.txt", "/etc/hosts.txt", ".ssh/key.txt", "a.pem"]) expect(readSourceText(text), text).toEqual([]);
  });
  it("opens the one that is there, and says so when none is", async () => {
    const open = vi.fn(), places = readSourceText("march.pdf, page 3", "Invoices").map((s) => s.place), disk = (there: string) => ({ stat: async (path: string) => ({ exists: path === there }) }) as never;
    await openSource(places, disk("Invoices/march.pdf"), open);
    expect(open).toHaveBeenCalledWith({ app: "dev.mini.reader", view: "main", slot: "pane", params: { path: "Invoices/march.pdf", page: 3 } });
    await expect(openSource(places, disk("x"), open)).rejects.toThrow(/no longer there/);
  });
});
