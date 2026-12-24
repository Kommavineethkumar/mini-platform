import { describe, expect, it } from "vitest";
import { type Cell, type RowState, AT_ONCE, oneByOne, overAll, patterns, reportRows, rowState, runRows, saysRows } from "../src/core/rows";
import { newCollection, newReq } from "../src/core/request";
import type { Deps, Outcome } from "../src/core/run";
import { MAX_ROWS, type Table, readTable, rowLook, rowWords, scrubTable } from "../src/core/table";
import type { Check, Wire, WireAnswer } from "../src/core/types";

const table = (text: string): Table => { const r = readTable(text); if (!r.ok) throw new Error(r.error); return r.table; };
const PEOPLE = "email\trole\texpected\na@x.test\tadmin\t200\nb@x.test\tguest\t200\nc@x.test\tuser\t200\nd@x.test\tguest\t200\n\t\t\n";
const check = (value: string, more: Partial<Check> = {}): Check => ({ id: "k", on: "status", op: "is", value, ...more });

describe("reading a table", () => {
  it("takes cells from a spreadsheet, with quotes, breaks inside a cell and empty lines left out", () => {
    expect(table(PEOPLE)).toEqual({ names: ["email", "role", "expected"], rows: [["a@x.test", "admin", "200"], ["b@x.test", "guest", "200"], ["c@x.test", "user", "200"], ["d@x.test", "guest", "200"]] });
    expect(table('note\tn\n"two\nlines, ""quoted"""\t1\n5" nail\t2').rows).toEqual([['two\nlines, "quoted"', "1"], ['5" nail', "2"]]);
  });
  it("takes a file with commas or semicolons, and a mark at its start", () => {
    expect(table('\uFEFFname,said\r\nAda,"a, b"\r\nGrace,\r\n').rows).toEqual([["Ada", "a, b"], ["Grace", ""]]);
    expect(table("name;price\nTea;4,5").rows).toEqual([["Tea", "4,5"]]);
    expect(table("{{email}}\nx").names).toEqual(["email"]);
  });
  it("says what is wrong, and what it left out", () => {
    const why = (t: string) => { const r = readTable(t); return r.ok ? r.notes.join() : r.error; };
    expect([why(" "), why("email,role"), why("a,a\n1,2"), why("a{b,c\n1,2"), why("a,,c\n1,2,3")]).toEqual(["There is nothing in it yet.", "The first row names the values, and there is no row under it. Add at least one.", "Two columns are called “a”. Give each its own name.", "“a{b” cannot be a name. The first row needs a short name for each column, without { or }.", "A column without a name is left out."]);
    const long = readTable(`n\n${Array.from({ length: 250 }, (_, i) => i + 1).join("\n")}`);
    expect(long.ok && [long.table.rows.length, long.notes]).toEqual([MAX_ROWS, ["Only the first 200 of 250 rows are used."]]);
  });
  it("is written down without a password or key, and says so", () => {
    const t = scrubTable(table("user,password,note\nada,hunter22,ghp_0123456789abcdefghij\neve,,ok"));
    expect(t).toEqual({ names: ["user", "password", "note"], rows: [["ada", "", ""], ["eve", "", "ok"]], lost: true });
    expect(rowWords(table("user,password\nada,hunter22"), ["ada", "hunter22"], 9)).toBe("user ada");
  });
  it("an empty cell is an empty value, and what was kept from an answer wins", () => {
    const t = table("id,role\n,guest"), look = rowLook(t, t.rows[0] ?? [], (n) => ({ id: "base", kept: "k", site: "s" })[n], { kept: "k" });
    expect([look("id"), look("role"), look("site"), look("kept"), look.empty?.("id"), look.empty?.("site")]).toEqual(["", "guest", "s", "k", true, false]);
  });
});

const T0 = Date.UTC(2026, 11, 24);
function world(answer: (w: Wire) => Partial<WireAnswer>, slow = 0) {
  let t = T0, now = 0, most = 0;
  const sent: string[] = [], deps: Deps = { now: () => (t += 5), send: async (w) => { sent.push(`${w.method} ${w.url}${w.body ? ` ${w.body}` : ""}`); most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, slow)); now--; return { status: 200, url: w.url, headers: {}, body: "{}", ...answer(w) }; } };
  return { deps, sent, most: () => most };
}
const cells = async (w: ReturnType<typeof world>, c: ReturnType<typeof newCollection>, t: Table, stopped = () => false) => { const outcomes = new Map<string, Outcome>(), res = await runRows(c, t, undefined, w.deps, { cell: (i, j, o) => outcomes.set(`${i}:${j}`, o), stopped }, async () => {}); return { ...res, outcomes }; };

describe("running a collection once for each row", () => {
  it("puts each row in place, holds checks to its columns, and names what the failing rows share", async () => {
    const t = table(PEOPLE), c = newCollection("People", [newReq({ name: "Open", url: "https://a.test/open?role={{role}}", checks: [check("{{expected}}")] })]), w = world((x) => ({ status: x.url.includes("guest") ? 403 : 200 }));
    const res = await cells(w, c, t);
    expect(w.sent.sort()).toEqual(["GET https://a.test/open?role=admin", "GET https://a.test/open?role=guest", "GET https://a.test/open?role=guest", "GET https://a.test/open?role=user"]);
    expect(res.cells.map((r) => r[0])).toEqual([{ s: "passed", status: 200 }, { s: "failed", status: 403 }, { s: "passed", status: 200 }, { s: "failed", status: 403 }]);
    expect(res.outcomes.get("1:0")?.why).toBe("expected 200, got 403");
    expect(saysRows(t, res.cells, ["Open"])).toEqual({ head: "2 of 4 rows passed.", rest: "Fails for every row where role is guest (2 of 4)." });
    expect(reportRows(c, t, res, res.outcomes, { when: "today" })).toBe("People: 2 of 4 rows passed. Fails for every row where role is guest (2 of 4).\ntoday\n\nRow 2  email b@x.test, role guest, expected 200\n    Open: expected 200, got 403\nRow 4  email d@x.test, role guest, expected 200\n    Open: expected 200, got 403\n");
  });
  it("sends an empty cell as empty, and compares a number or a text with what is in the cell", async () => {
    const t = table("q,total,said\n,12,tea\nx,13,cup"), c = newCollection("C", [newReq({ url: "https://a.test/?q={{q}}", checks: [check("{{total}}", { on: "body", path: ["total"], at: "$.total", kind: "text" }), check("{{said}}", { id: "s", on: "body", path: ["said"], at: "$.said", kind: "text" })] })]), w = world(() => ({ body: '{"total":12.0,"said":"tea"}' }));
    const res = await cells(w, c, t);
    expect(w.sent).toContain("GET https://a.test/?q=");
    expect(res.cells.map((r) => r[0]?.s)).toEqual(["passed", "failed"]);
  });
  it("a check on a column that is not there fails and says which", async () => {
    const res = await cells(world(() => ({})), newCollection("C", [newReq({ url: "https://a.test/{{a}}", checks: [check("{{gone}}")] })]), table("a\n1"));
    expect(res.outcomes.get("0:0")?.why).toBe("expected the value of gone, got none for it");
  });
  it("goes a few rows at a time only when nothing depends on the order", async () => {
    const t = table(`n\n${"1\n2\n3\n4\n5\n6\n7\n8"}`), read = newReq({ url: "https://a.test/{{n}}" }), many = world(() => ({}), 5), one = world(() => ({ body: '{"id":1}' }), 1);
    expect([oneByOne(newCollection("C", [read])), oneByOne(newCollection("C", [{ ...read, method: "POST" }])), oneByOne(newCollection("C", [{ ...read, keeps: [{ id: "v", name: "id", path: ["id"] }] }]))]).toEqual([false, true, true]);
    await cells(many, newCollection("C", [read]), t);
    expect(many.most()).toBe(AT_ONCE);
    await cells(one, newCollection("C", [{ ...read, keeps: [{ id: "v", name: "id", path: ["id"] }] }]), t);
    expect(one.most()).toBe(1);
  });
  it("slows to one at a time when the server says too many, and stops when asked", async () => {
    const t = table(`n\n${Array.from({ length: 20 }, (_, i) => i).join("\n")}`), c = newCollection("C", [newReq({ url: "https://a.test/{{n}}" })]), w = world(() => ({ status: 429 }), 1);
    await cells(w, c, t);
    expect(w.sent).toHaveLength(20);
    const s = world(() => ({}), 1), res = await cells(s, c, t, () => s.sent.length >= 6);
    expect(res.stopped).toBe(true);
    expect(s.sent.length).toBeLessThan(10);
    expect(res.cells.filter((r) => r[0]?.s === "none").length).toBeGreaterThan(8);
  });
  it("one outcome for each request stands for all rows in the past runs", () => {
    const c = newCollection("C", [newReq({ id: "a" }), newReq({ id: "b" })]), p: Cell = { s: "passed" }, f: Cell = { s: "failed" };
    expect(overAll(new Map(), c, [[p, p], [p, f]], 9).map((o) => [o.id, o.state, o.at])).toEqual([["a", "passed", 9], ["b", "failed", 9]]);
  });
});

describe("what the failing rows share", () => {
  const t = table("who,role,plan\na,guest,free\nb,guest,\nc,admin,free\nd,user,\n"), s = (...x: string[]) => x as RowState[];
  it("is named only when every failing row has it and no other row does", () => {
    expect(patterns(t, s("failed", "failed", "passed", "passed"))).toEqual([{ name: "role", value: "guest" }]);
    expect(patterns(t, s("passed", "failed", "passed", "failed"))).toEqual([{ name: "plan", value: "" }]);
    expect(patterns(t, s("failed", "passed", "passed", "failed"))).toEqual([]);
  });
  it("is not claimed from one row, from no passing row, or over a row that was not run", () => {
    expect(patterns(t, s("failed", "passed", "passed", "passed"))).toEqual([]);
    expect(patterns(t, s("failed", "failed", "failed", "failed"))).toEqual([]);
    const more = table("role\nguest\nguest\nguest\nadmin");
    expect(patterns(more, s("failed", "failed", "held", "passed"))).toEqual([]);
    expect(patterns(table("password,role\nx,guest\nx,guest\ny,admin"), s("failed", "failed", "passed"))).toEqual([{ name: "role", value: "guest" }]);
  });
  it("is said in a sentence, for one request when only that one shows it, and plainly when there is none", () => {
    const row = (...x: string[]): Cell[] => x.map((v) => ({ s: v as Cell["s"] })), P = "passed", F = "failed";
    expect(saysRows(t, [row(P, P), row(P, F), row(P, P), row(P, F)], ["A", "B"]).rest).toBe("Fails for every row where plan is empty (2 of 4).");
    expect(saysRows(t, [row(P, F), row(F, F), row(P, P), row(F, P)], ["A", "B"])).toEqual({ head: "1 of 4 rows passed.", rest: "A fails for every row where plan is empty (2 of 4). B fails for every row where role is guest (2 of 4)." });
    expect(saysRows(t, [row(F), row(P), row(P), row(P)], ["A"]).rest).toBe("Only row 1 failed.");
    expect(saysRows(t, [row(F), row(P), row(P), row(F)], ["A"]).rest).toBe("2 rows failed, and no one value sets them apart.");
    expect(saysRows(t, [row(F), row(F), row(F), row(F)], ["A"])).toEqual({ head: "All 4 rows failed.", rest: "" });
    expect(saysRows(t, [row("blocked"), row(P), row(P), row(P)], ["A"])).toEqual({ head: "3 of 4 rows passed.", rest: "1 row was not run in full, because something was missing." });
    expect(rowState([])).toBe("none");
  });
});
