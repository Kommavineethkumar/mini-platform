// What leaves the run card: a CSV file and its name, a table for the clipboard, a note. Secrets are covered in all of them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CmdEntry } from "../src/cmdLog";
import { noteOf } from "../src/runcard/runNote";
import type { RunTable } from "../src/runcard/runTable";
import { another, commandLine, coverTable, csvOf, markdownOf, tableFileName, tsvOf } from "../src/runcard/tableFile";

const END = new Date(2026, 11, 24, 15, 14, 5).getTime(), KEY = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
const entry = (o: Partial<CmdEntry> = {}): CmdEntry => ({ n: 1, command: "docker ps", untold: null, cwd: "/home/pat/shop", startedAt: END - 12_000, endedAt: END, running: false, exit: 0, prompt: null, start: null, end: null, gap: 1, endCol: 0, ...o });
const table = (headers: string[], ...rows: string[][]): RunTable => ({ headers, rows, kind: "columns", from: 0, to: rows.length });

// The person's clock, as an English computer writes it.
beforeEach(() => {
  const time = Date.prototype.toLocaleTimeString, day = Date.prototype.toLocaleDateString;
  vi.spyOn(Date.prototype, "toLocaleTimeString").mockImplementation(function (this: Date, _l?: unknown, o?: Intl.DateTimeFormatOptions) { return time.call(this, "en-US", o); });
  vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (this: Date, _l?: unknown, o?: Intl.DateTimeFormatOptions) { return day.call(this, "en-US", o); });
});
afterEach(() => { vi.restoreAllMocks(); });

it("names the file after the command and when it ended, with nothing in it that a computer refuses", () => {
  const name = (command: string | null) => tableFileName(entry({ command }), END);
  expect(name("docker ps")).toBe("docker ps, Dec 24 3.14 PM.csv");
  expect(name(null)).toBe("Table, Dec 24 3.14 PM.csv");
  expect(name('cat "C:\\data\\a|b?.csv" > out')).toBe("cat C data a b .csv out, Dec 24 3.14 PM.csv");
  expect(name("./list.sh")).toBe("list.sh, Dec 24 3.14 PM.csv");
  expect(name("../../..")).toBe("Table, Dec 24 3.14 PM.csv");
  expect(name("kubectl get pods --all-namespaces --sort-by=.metadata.creationTimestamp -o wide")).toBe("kubectl get pods --all-namespaces, Dec 24 3.14 PM.csv");
  expect(name("ps aux |\n  sort -k3")).toBe("ps aux sort -k3, Dec 24 3.14 PM.csv");
  expect(name(`curl -H "Authorization: Bearer ${KEY}" api/list`)).not.toContain("ghp_");
  expect([another("a.csv", 1), another("a.csv", 2), another("a.csv", 3)]).toEqual(["a.csv", "a 2.csv", "a 3.csv"]);
});

it("writes a CSV file that any sheet reads as it is, and that holds no formula", () => {
  const t = table(["name", "note"], ["a, b", 'say "hi"'], ["=HYPERLINK(1)", "@now"], ["-x", "+cmd|' /C calc'!A0"], ["-12.5", "-"], ["-rw-r--r--", "+3 %"], ["two\nlines", " x"], ["東京", "e\u202eexe"]);
  expect(csvOf(t)).toBe(`\ufeffname,note\r\n"a, b","say ""hi"""\r\n'=HYPERLINK(1),'@now\r\n'-x,'+cmd|' /C calc'!A0\r\n-12.5,-\r\n-rw-r--r--,+3 %\r\n"two\nlines"," x"\r\n東京,eexe\r\n`);
  expect(tsvOf(table(["a", "b"], ["1\t2", "x\ny"], ["=1", ""]))).toBe("a\tb\n1 2\tx y\n'=1\t");
});

it("covers a value by what it is, by its heading and by the name beside it", () => {
  const { table: t, covered } = coverTable(table(["user", "API key", "note"], ["ada", "k-123-abc", `uses ${KEY} here`], ["tom", "", "nothing"]));
  expect(t.rows).toEqual([["ada", "<covered>", "uses <covered> here"], ["tom", "", "nothing"]]);
  expect(covered).toBe(2);
  expect(coverTable(table(["Name", "Value"], ["DB_PASSWORD", "hunter2"], ["DB_HOST", "localhost"])).table.rows).toEqual([["DB_PASSWORD", "<covered>"], ["DB_HOST", "localhost"]]);
  // A name that only speaks of a secret, in a list of things, hides nothing beside it.
  const secrets = table(["NAME", "TYPE", "DATA", "AGE"], ["db-password", "Opaque", "1", "3d"]);
  expect(coverTable(secrets)).toEqual({ table: secrets, covered: 0 });
});

it("covers a long table quickly", () => {
  const row = ["root", "1", "0.0", "0.0", "169404", "13140", "?", "Ss", "Dec23", "0:04", "/usr/lib/policykit-1/polkitd --no-debug"];
  const big = table("USER PID %CPU %MEM VSZ RSS TTY STAT START TIME COMMAND".split(" "), ...Array.from({ length: 5000 }, () => row));
  const at = performance.now();
  coverTable(big);
  if (process.env.TIMES) console.log(Math.round(performance.now() - at), "ms");
  expect(performance.now() - at).toBeLessThan(1500);
});

it("writes Markdown that shows each cell as it was printed", () => {
  expect(markdownOf(table(["name", "ports"], ["a|b", "80, 443"], ["*x*", "#1"], ["a`b", "<none>"], ["left", "out"]), 3)).toBe("| name | ports |\n| --- | --- |\n| a\\|b | 80, 443 |\n| `*x*` | `#1` |\n| ``a`b`` | <none> |");
});

const out = (text: string, cut = false) => ({ text, cut });

it("a note says how the run went, then the table", () => {
  const rows = Array.from({ length: 103 }, (_, i) => [String(i), "x"]), note = noteOf(entry(), out("…"), table(["id", "v"], ...rows), END);
  expect(note.title).toBe("docker ps");
  expect(note.text.startsWith("Done in 12s on Dec 24, 3:14 PM, in shop.\n\n| id | v |\n| --- | --- |\n| 0 | x |\n")).toBe(true);
  expect(note.text.endsWith("| 99 | x |\n\n3 more rows were left out.")).toBe(true);
});

it("without a table: the last 200 lines in a block that nothing in them can end, with secrets covered", () => {
  const lines = Array.from({ length: 205 }, (_, i) => `line ${i}`);
  lines[203] = "```"; lines[204] = `TOKEN=${KEY}`; lines[1] = `OLD_TOKEN=${KEY}`;
  const { text } = noteOf(entry({ command: `deploy --token ${KEY}`, exit: 1 }), out(lines.join("\n")), null, END);
  expect(text.split("\n").slice(0, 6)).toEqual(["Failed with exit code 1 after 12s on Dec 24, 3:14 PM, in shop. 2 values that look like secrets were covered.", "", "5 earlier lines were left out.", "", "````", "line 5"]);
  expect(text.endsWith("line 202\n```\nTOKEN=<covered>\n````")).toBe(true);
  expect(text).not.toContain("ghp_");
});

it("a note for a command with several lines, one that is not told, and output that is gone", () => {
  expect(noteOf(entry({ command: "for f in *; do\n  echo $f\ndone" }), out("a"), null, END)).toEqual({ title: "for f in *; do echo $f done", text: "Done in 12s on Dec 24, 3:14 PM, in shop.\n\n```sh\nfor f in *; do\n  echo $f\ndone\n```\n\n```\na\n```" });
  expect(noteOf(entry({ command: null, untold: "private", exit: null, startedAt: null, cwd: "" }), null, null, END)).toEqual({ title: "A command in Terminal", text: "Stopped on Dec 24, 3:14 PM.\n\nIts output is no longer in the terminal." });
  expect(noteOf(entry(), out(""), null, END).text).toBe("Done in 12s on Dec 24, 3:14 PM, in shop.\n\nIt printed nothing.");
});

it("tells the command on one line, covered", () => {
  expect(commandLine({ command: `a \\\n  --password hunter22 b` })).toBe("a \\ --password <covered> b");
  expect(commandLine({ command: null })).toBeNull();
});
