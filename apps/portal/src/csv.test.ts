import { describe, expect, it } from "vitest";
import { AUDIT_CSV_HEADERS, auditCsv, auditMatchesTarget, csvCell, csvFileName, csvRecords, toCsv } from "./csv";
import type { AuditRow } from "./types";

describe("csvCell", () => {
  it("leaves plain values alone", () => {
    expect(csvCell("member.role")).toBe("member.role");
    expect(csvCell(42)).toBe("42");
    expect(csvCell(-3)).toBe("-3");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });
  it("quotes commas, quotes and line breaks (RFC 4180)", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("one\ntwo")).toBe('"one\ntwo"');
  });
  it("neutralises spreadsheet formulas", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("+1+1")).toBe("'+1+1");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("-cmd")).toBe("'-cmd");
  });
  it("serialises objects as JSON", () => {
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
  });
});

describe("audit export", () => {
  const rows: AuditRow[] = [
    { id: "a1", actorKind: "user", actorUserId: "u1", actor: { id: "u1", name: "Priya, Ops" }, action: "member.role", targetKind: "user", targetId: "u2", detail: { email: "sara@acme.test", role: "admin" }, at: Date.UTC(2026, 10, 11, 9, 30) },
    { id: "a2", actorKind: "agent", action: "task.create", targetKind: "task", targetId: "t9", detail: {}, at: Date.UTC(2026, 10, 11, 10, 0) },
    { id: "a3", actorKind: "system", action: "policy.publish", targetKind: "policy", targetId: "agent", detail: null, at: Date.UTC(2026, 10, 11, 11, 0) },
  ];
  it("has a header row and one line per event, CRLF", () => {
    const csv = auditCsv(rows, () => "Someone");
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe(AUDIT_CSV_HEADERS.join(","));
    expect(lines).toHaveLength(4);
    expect(csv.endsWith("\r\n")).toBe(true);
  });
  it("matches the table columns: ISO time, actor names, target label and detail", () => {
    const lines = auditCsv(rows, () => "Someone").trimEnd().split("\r\n");
    expect(lines[1]).toBe('2026-11-11T09:30:00.000Z,"Priya, Ops",user,member.role,user,u2,sara@acme.test,"{""email"":""sara@acme.test"",""role"":""admin""}"');
    expect(lines[2]).toBe("2026-11-11T10:00:00.000Z,Agent,agent,task.create,task,t9,,");
    expect(lines[3]!.split(",")[1]).toBe("System");
  });
  it("falls back to the session's name for a user actor without a name", () => {
    const csv = auditCsv([{ ...rows[0]!, actor: null }], (id) => (id === "u1" ? "Priya" : "?"));
    expect(csv.split("\r\n")[1]!.split(",")[1]).toBe("Priya");
  });
  it("toCsv joins header and rows", () => {
    expect(toCsv(["a", "b"], [[1, "x"]])).toBe("a,b\r\n1,x\r\n");
  });
  it("names the file after the org and the day", () => {
    expect(csvFileName("audit", "Acme Inc.", new Date(Date.UTC(2026, 10, 11, 12)))).toBe("audit-acme-inc-2026-11-11.csv");
    expect(csvFileName("audit", "", new Date(Date.UTC(2026, 10, 11, 12)))).toBe("audit-org-2026-11-11.csv");
  });
  it("target filter searches kind, id, label and detail, every word", () => {
    expect(auditMatchesTarget(rows[0]!, "sara")).toBe(true);
    expect(auditMatchesTarget(rows[0]!, "user admin")).toBe(true);
    expect(auditMatchesTarget(rows[0]!, "user nobody")).toBe(false);
    expect(auditMatchesTarget(rows[1]!, "t9")).toBe(true);
    expect(auditMatchesTarget(rows[2]!, "")).toBe(true);
  });
});

describe("csvRecords", () => {
  it("counts records, not lines inside quoted cells", () => {
    expect(csvRecords("")).toBe(0);
    expect(csvRecords("a,b\r\n1,2\r\n")).toBe(2);
    expect(csvRecords('a,b\r\n"line one\nline two",2\r\n3,4')).toBe(3);
    expect(csvRecords(auditCsv([], () => ""))).toBe(1);
  });
});
