import { expect, it } from "vitest";
import { looksLikeLog, sizeWords } from "../../src/logs/model";
import { isLogName, mayBeLog } from "../../src/logs/names";
import { byName, fileOf, refsIn } from "../../src/logs/refs";
import { covered, reportOf } from "../../src/logs/report";
import { JAVA, JSON_LINES, SYSLOG } from "./samples";

it("knows a log by its name, with what rotation adds", () => {
  for (const n of ["server.log", "app.OUT", "x.err", "server.log.1", "catalina.2026-12-24.log", "app.log.2026-12-24", "app.log-20261224"]) expect([n, isLogName(n)]).toEqual([n, true]);
  for (const n of ["log.ts", "server.log.gz", "catalog", "changelog.md", "a.login"]) expect([n, isLogName(n)]).toEqual([n, false]);
  expect([mayBeLog("a.txt"), mayBeLog("a.jsonl"), mayBeLog("a.json")]).toEqual([true, true, false]);
});
it("knows a log by its lines when the name is open", () => {
  expect(looksLikeLog(JAVA, "a.txt")).toBe(true);
  expect(looksLikeLog(SYSLOG.join("\n"), "a.txt")).toBe(true);
  expect(looksLikeLog("Shopping\nMilk\nBread\nWARNING: hot\n", "a.txt")).toBe(false);
  expect(looksLikeLog([...JSON_LINES, ...JSON_LINES].join("\n"), "a.jsonl")).toBe(true);
  expect(looksLikeLog('{"id":1}\n{"id":2}\n{"id":3}', "a.jsonl")).toBe(false);
  expect([900, 1, 2048, 1572864, 209715200, 3221225472].map(sizeWords)).toEqual(["900 bytes", "1 byte", "2 KB", "1.5 MB", "200 MB", "3 GB"]);
});
it("finds the file a trace names, and only when it is surely the one", () => {
  const names = byName(["src/main/java/com/acme/orders/OrderService.java", "old/com/acme/legacy/OrderService.java", "web/src/a.ts", "tools/sync.py"]);
  const first = (l: string) => { const r = refsIn(l)[0]; return r && { file: fileOf(names, r.path), line: r.line, column: r.column, text: l.slice(r.start, r.end) }; };
  expect(first("\tat com.acme.orders.OrderService.pay(OrderService.java:42)")).toEqual({ file: "src/main/java/com/acme/orders/OrderService.java", line: 42, column: undefined, text: "OrderService.java:42" });
  expect(first("\tat com.other.OrderService.pay(OrderService.java:42)")?.file).toBeNull();
  expect(first("failed in OrderService.java:42")?.file).toBeNull();
  expect(first("    at charge (/srv/app/web/src/a.ts:10:3)")).toMatchObject({ file: "web/src/a.ts", line: 10, column: 3 });
  expect(first('  File "/srv/tools/sync.py", line 14, in pull')).toMatchObject({ file: "tools/sync.py", line: 14 });
  expect(refsIn("at 10:42:11 from 10.0.0.1:8080 to example.com:443")).toEqual([]);
});
it("a bug report covers passwords, tokens, keys and addresses, and leaves the rest as it was", () => {
  const r = covered("login password=hunter2secret for ada@example.com\nAuthorization: Bearer abcdefghijklmnop1234\npostgres://app:s3cretpw@db:5432/shop\norder 1841 failed");
  expect(r.text).not.toMatch(/hunter2|ada@|abcdefghij|s3cretpw/);
  expect(r.text).toContain("postgres://app:[covered]@db:5432/shop\norder 1841 failed");
  expect(r.count).toBe(4);
  const long = reportOf({ words: "Disk is full", from: "IOException in B.write", file: "logs/server.log", line: 1200, times: 3487, first: "24 Dec, 14:02:11", last: "24 Dec, 15:00:00", text: Array.from({ length: 260 }, (_, i) => `line ${i}`).join("\n"), whole: false });
  expect(long.text.split("\n").slice(0, 7)).toEqual(["Disk is full", "IOException in B.write", "", "Happened at least 3,487 times, first at 24 Dec, 14:02:11, last at 24 Dec, 15:00:00", "File: logs/server.log, line 1,200", "", "The first time:"]);
  expect(long.text).toContain("… 60 more lines");
});
