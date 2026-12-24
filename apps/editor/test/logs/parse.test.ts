import { describe, expect, it } from "vitest";
import { DEBUG, ERROR, exceptionIn, frameIn, goesUnder, INFO, type Level, localWall, logness, OTHER, readLine, readSecond, resolveTime, WARNING } from "../../src/logs/parse";
import { clockWords, dayWords } from "../../src/logs/timeline";
import { JAVA, JSON_LINES, NGINX_ACCESS, SYSLOG, TOMCAT } from "./samples";

const when = (t: number) => `${dayWords(t)} ${clockWords(t)}`;
const read = (line: string) => { const s = readLine(line); if (!s) throw new Error(`not read: ${line}`); return s; };

describe("a line of a log", () => {
  const cases: [string, string, Level, string, string, string][] = [
    ["2026-12-24T14:02:11.482Z ERROR [http-nio-8080-exec-7] c.a.orders.OrderService - Payment for order 1841 failed", "24 Dec 14:02:11", ERROR, "http-nio-8080-exec-7", "c.a.orders.OrderService", "Payment for order 1841 failed"],
    ["2026-12-24 14:02:11,482 [main] WARN  com.acme.Pool - Pool is at 92%", "24 Dec 14:02:11", WARNING, "main", "com.acme.Pool", "Pool is at 92%"],
    ["2026-12-24 14:02:11.482  INFO 8123 --- [           main] c.a.OrdersApplication : Started in 3.1 seconds", "24 Dec 14:02:11", INFO, "main", "c.a.OrdersApplication", "Started in 3.1 seconds"],
    ["24-Dec-2026 14:02:11.482 SEVERE [http-nio-8080-exec-3] org.apache.catalina.core.StandardWrapperValve.invoke Servlet.service() threw exception", "24 Dec 14:02:11", ERROR, "http-nio-8080-exec-3", "org.apache.catalina.core.StandardWrapperValve.invoke", "Servlet.service() threw exception"],
    ["2026/12/24 14:02:11 [error] 1290#1290: *5571 connect() failed (111: Connection refused) while connecting to upstream", "24 Dec 14:02:11", ERROR, "", "", "connect() failed (111: Connection refused) while connecting to upstream"],
    ["[2026-12-24 14:02:11] production.WARNING: Slow query", "24 Dec 14:02:11", WARNING, "", "production", "Slow query"],
    ["2026-12-24 14:02:11,482 - orders.sync - ERROR - Lost the connection", "24 Dec 14:02:11", ERROR, "", "orders.sync", "Lost the connection"],
    ["[Thu Dec 24 14:02:11.123456 2026] [core:error] [pid 811:tid 22] AH00037: Symbolic link not allowed", "24 Dec 14:02:11", ERROR, "pid 811:tid 22", "core", "AH00037: Symbolic link not allowed"],
    ['time="2026-12-24T14:02:11Z" level=warning msg="disk almost full" component=agent', "24 Dec 14:02:11", WARNING, "", "agent", "disk almost full"],
    ["[ERROR] Failed to execute goal", "", ERROR, "", "", "Failed to execute goal"],
    ["WARNING: a value was left out", "", WARNING, "", "", "a value was left out"],
    ["24.12.2026 14:02:11 INFO Dienst gestartet", "24 Dec 14:02:11", INFO, "", "", "Dienst gestartet"],
  ];
  for (const [line, time, level, thread, logger, message] of cases) it(line.slice(0, 60), () => {
    const s = read(line);
    expect([s.time < 0 ? "" : when(s.time), s.level, s.thread, s.logger, s.message]).toEqual([time, level, thread, logger, message]);
  });

  it("reads JSON lines: time in text or numbers, level in words or numbers, a trace inside", () => {
    const [pino, winston] = [read(JSON_LINES[0] ?? ""), read(JSON_LINES[1] ?? "")];
    expect(pino).toMatchObject({ level: ERROR, time: localWall(1798120931482), message: "payment failed", logger: "orders" });
    expect(pino.inside.length).toBe(2);
    expect(winston).toMatchObject({ level: INFO, message: "listening on 8080" });
    expect(when(winston.time)).toBe("24 Dec 14:02:12");
    expect(readLine('{"a":1}')).toBeNull();
  });
  it("reads web requests: the status says how bad", () => {
    expect(NGINX_ACCESS.map((l) => [read(l).level, read(l).message])).toEqual([[INFO, "200 GET /api/orders?page=2"], [ERROR, "502 GET /api/orders/1841/items"], [WARNING, "404 GET /favicon.ico"]]);
    expect(when(read(NGINX_ACCESS[1] ?? "").time)).toBe("24 Dec 14:02:11");
  });
  it("syslog leaves out the year, a short time leaves out the day: both are found from what is near", () => {
    const s = read(SYSLOG[0] ?? "");
    expect(s).toMatchObject({ lacks: "year", logger: "sshd", message: "Failed password for invalid user admin from 203.0.113.9 port 51122 ssh2" });
    const jan2 = Date.UTC(2027, 0, 2) / 1000;
    expect(new Date(resolveTime(s.time, "year", jan2, true) * 1000).toISOString()).toBe("2026-12-24T14:02:11.000Z");
    const t = read("14:02:11.482 INFO  ready");
    expect(t.lacks).toBe("day");
    const midnight = Date.UTC(2026, 11, 25, 0, 5) / 1000;
    expect(new Date(resolveTime(t.time, "day", midnight, true) * 1000).toISOString()).toBe("2026-12-24T14:02:11.000Z");
    expect(new Date(resolveTime(60, "day", Date.UTC(2026, 11, 24, 23, 59) / 1000, false) * 1000).toISOString()).toBe("2026-12-25T00:01:00.000Z");
    expect(read("E1224 14:02:11.123456    1234 server.go:42] boom")).toMatchObject({ level: ERROR, lacks: "year", logger: "server.go:42", message: "boom" });
  });
  it("java.util.logging says its level on the second line", () => {
    const s = read("Dec 24, 2026 2:02:11 PM org.apache.catalina.core.StandardService startInternal");
    expect([when(s.time), s.goesOn]).toEqual(["24 Dec 14:02:11", true]);
    expect(readSecond("SEVERE: Could not start")).toEqual({ level: ERROR, message: "Could not start" });
  });
  it("takes a level only from where one is said", () => {
    expect(read("2026-12-24 14:02:11 INFO Recovered from ERROR state").level).toBe(INFO);
    expect(read("2026-12-24 14:02:11 error reading the file").level).toBe(OTHER);
    expect(read("2026-12-24 14:02:11 fatal: not a git repository").level).toBe(ERROR);
    expect(read("2026-12-24 14:02:11 FINE cache hit").level).toBe(DEBUG);
    for (const plain of ["Starting the server", "Total: 12", "  2026-12-24 14:02:11 indented", "", "2026-99-99 14:02:11 x", "http://example.com/a"]) expect(readLine(plain)).toBeNull();
  });
});

describe("what belongs to the line above", () => {
  it("a trace, an indented or an empty line; not what was printed in between", () => {
    for (const l of ["\tat com.acme.A.b(A.java:4)", "Caused by: java.io.IOException: x", "\t... 12 more", "  detail", "", "}"]) expect(goesUnder(l, true, true)).toBe(true);
    expect(goesUnder("printed by a program", true, true)).toBe(false);
    expect(goesUnder("java.lang.NullPointerException", true, true)).toBe(true);
    expect(goesUnder("java.lang.NullPointerException", true, false)).toBe(false);
    expect(goesUnder("  indented text", false, false)).toBe(false);
  });
  it("names what was thrown and where", () => {
    expect(exceptionIn("Caused by: java.sql.SQLException: Connection reset")).toEqual({ name: "SQLException", cause: true, message: "Connection reset" });
    expect(exceptionIn("An Error happened")).toBeNull();
    expect(frameIn("\tat com.acme.orders.OrderService.lambda$total$3(OrderService.java:88)")).toBe("OrderService.lambda$total");
    expect(frameIn("    at Object.<anonymous> (/srv/app/a.js:10:3)")).toBe("Object.<anonymous>");
    expect(frameIn('  File "/srv/app/sync.py", line 14, in pull')).toBe("pull sync.py");
  });
  it("tells a log from other text", () => {
    expect(logness(JAVA.split("\n"))).toBeGreaterThan(0.9);
    expect(logness(TOMCAT.split("\n"))).toBeGreaterThan(0.7);
    expect(logness(["Shopping", "Milk", "Bread at 14:02", "2026-12-24"])).toBe(0);
  });
});
