// The new table Mini's Agent makes (src/makeTable.ts, src/sourceFile.ts), on a disk held in memory and through the worker.
import { createTestHost } from "@mini/sdk/testing";
import { openTable } from "@mini/tables/file";
import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { openSource } from "../src/openSource";
import { readSourceText, rowSource } from "../src/sourceFile";
import worker from "../src/worker";

const fail = (code: string, message: string) => { throw Object.assign(new Error(message), { code }); };
function home(files: Record<string, string>, actor: object = { kind: "agent", appId: "dev.mini.agent", runId: "r" }) {
  const ops: string[] = [];
  const disk = new Map(Object.entries(files)), at = (path: string) => path.replace(/^\$\{workspace\}\/?/, "");
  const h = createTestHost({ manifest, actor: actor as never, caps: { "host.fs": (op, a: { path: string; content?: string }) => {
    ops.push(op);
    const path = at(a.path), text = disk.get(path), folder = !path || [...disk.keys()].some((p) => p.startsWith(`${path}/`));
    if (op === "stat") return text !== undefined ? { exists: true, kind: "file", size: text.length } : { exists: folder, kind: folder ? "dir" : "other", size: 0 };
    if (op === "create") { if (text !== undefined) fail("conflict", "there"); disk.set(path, a.content ?? ""); return {}; }
    return fail("invalid_input", op);
  } } });
  return { disk, ops, run: <T = { path: string; rows: number }>(action: string, input: unknown) => h.run<T>(worker, action, input) };
}
const FILES = { "Invoices/march.pdf": "%PDF", "Invoices/Café Zoë, June.docx": "PK" };
const opened = async (text: string, name = "t.csv") => { const file = await openTable(new TextEncoder().encode(text), name), sheet = await file.sheet(0); return { sheet, rows: Array.from({ length: sheet.rows }, (_, r) => sheet.columns.map((_c, c) => sheet.text(r, c))), columns: sheet.columns.map((c) => c.name) }; };

describe("a table made from files", () => {
  it("opens in Tables with every value under its own name, and each row with its file and page", async () => {
    const { disk, run } = home(FILES);
    const made = await run("tables.make.v1", { name: "Invoices 2026", columns: ["Supplier", "Total"], rows: [{ cells: ["Müller, Söhne \"GmbH\"", 1234.5], file: "Invoices/march.pdf", page: 2 }, { cells: ["Zoë", ""], file: "Invoices/Café Zoë, June.docx", page: 1 }] });
    expect(made).toMatchObject({ path: "Invoices 2026.csv", name: "Invoices 2026.csv", rows: 2 });
    const { columns, rows, sheet } = await opened(disk.get(made.path) ?? "");
    expect(columns).toEqual(["Supplier", "Total", "File"]);
    expect(rows).toEqual([["Müller, Söhne \"GmbH\"", "1234.5", "Invoices/march.pdf, page 2"], ["Zoë", "", "Invoices/Café Zoë, June.docx"]]);
    expect(rowSource(sheet, 0, made.path)).toEqual([{ name: "march.pdf", place: { kind: "document", path: "Invoices/march.pdf", page: 2 } }]);
    expect(rowSource(sheet, 1, made.path)[0]?.place).toEqual({ kind: "file", path: "Invoices/Café Zoë, June.docx" });
  });

  it("never runs what a file says as a formula, and keeps a value on one line", async () => {
    const { disk, run } = home(FILES);
    await run("tables.make.v1", { name: "T", columns: ["=A", "b"], rows: [{ cells: ["=HYPERLINK(\"http://x\")", "-12.50"] }, { cells: ["@SUM(1)\nnext", "+49 30 1234"] }] });
    const text = disk.get("T.csv") ?? "";
    expect(text).toContain("'=HYPERLINK"); expect(text).toContain("'@SUM(1) next"); expect(text).toContain(",-12.50\r\n"); expect(text).toContain(",+49 30 1234\r\n");
    expect(text.split("\r\n")).toHaveLength(4);
  });

  it("never replaces a file: a taken name gets a number", async () => {
    const { disk, run } = home({ "T.csv": "mine", "T 2.csv": "mine too" });
    expect((await run("tables.make.v1", { name: "T.csv", columns: ["a"], rows: [["1"]] })).path).toBe("T 3.csv");
    expect([disk.get("T.csv"), disk.get("T 2.csv")]).toEqual(["mine", "mine too"]);
  });

  it.each([
    [{ columns: ["a", "b"], rows: [{ cells: ["1", "2"] }, { cells: ["1"] }] }, /Row 2 has 1 cells and the table has 2: a, b.*No table was made/],
    [{ columns: ["a"], rows: [{ cells: ["1"], file: "Invoices/april.pdf" }] }, /no file Invoices\/april.pdf in the workspace.*No table/],
    [{ columns: ["a"], rows: [{ cells: ["1"], file: "../secret.txt" }] }, /outside the workspace/],
    [{ columns: ["a", "A"], rows: [["1", "2"]] }, /Two columns are called/],
    [{ columns: ["a", "File"], rows: [{ cells: ["1", "2"], file: "Invoices/march.pdf" }] }, /Leave the File column out/],
    [{ columns: ["a"], rows: [] }, /Give the rows/],
    [{ columns: [] }, /1 to 50 column names/],
    [{ columns: ["a"], rows: [["1"]], folder: "Nowhere" }, /no folder Nowhere/],
    [{ columns: ["a"], rows: [["1"]], folder: ".ssh" }, /passwords and keys/],
    [{ name: "a/b", columns: ["a"], rows: [["1"]] }, /cannot contain/],
  ])("writes nothing for %j", async (input, words) => {
    const { disk, run } = home(FILES);
    await expect(run("tables.make.v1", { name: "T", ...input })).rejects.toThrow(words);
    expect(disk.size).toBe(2);
  });
});

describe("new tables only", () => {
  it("is for Mini's Agent alone", async () => {
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "app", appId: "dev.mini.browser" }, { kind: "agent", appId: "x.outside", runId: "r" }]) {
      const { disk, run } = home(FILES, actor);
      await expect(run("tables.make.v1", { name: "T", columns: ["a"], rows: [["1"]] }), JSON.stringify(actor)).rejects.toThrow("Only Mini's Agent");
      expect(disk.size).toBe(2);
    }
  });
  it("only ever asks the disk what is there and makes a file", async () => {
    const { ops, run } = home({ ...FILES, "T.csv": "mine" });
    await run("tables.make.v1", { name: "T", columns: ["a"], rows: [{ cells: ["1"], file: "Invoices/march.pdf" }] });
    expect([...new Set(ops)].sort()).toEqual(["create", "stat"]);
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
