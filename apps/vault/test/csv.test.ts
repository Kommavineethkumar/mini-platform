import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "../src/csv";

describe("CSV reading", () => {
  it("reads quoted fields with commas, doubled quotes and newlines inside them", () => {
    const text = 'name,note\n"Smith, Ava","She said ""hi""\nand left"\nplain,last\n';
    const out = parseCsv(text);
    expect(out.rows).toEqual([["name", "note"], ["Smith, Ava", 'She said "hi"\nand left'], ["plain", "last"]]);
    expect(out.lines).toEqual([1, 2, 4]);
    expect(out.unclosedAt).toBeUndefined();
  });

  it("drops a byte-order mark and reads CRLF and lone CR line ends", () => {
    expect(parseCsv("﻿a,b\r\n1,2\r\n").rows).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a,b\r1,2\r").rows).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv('a,b\r\n"x\r\ny",2').rows).toEqual([["a", "b"], ["x\r\ny", "2"]]);
  });

  it("keeps empty fields, skips blank lines and reads a last line with no line end", () => {
    const out = parseCsv("a,b,c\n\n,,\n1,,3\n\n\nlast,,");
    expect(out.rows).toEqual([["a", "b", "c"], ["", "", ""], ["1", "", "3"], ["last", "", ""]]);
    expect(out.lines).toEqual([1, 3, 4, 7]);
  });

  it("an empty file has no rows", () => {
    for (const text of ["", "﻿", "\n\r\n\n"]) expect(parseCsv(text).rows).toEqual([]);
  });

  it("reads a file that separates fields with semicolons or tabs", () => {
    expect(parseCsv('url;username;password\n"https://a.example";ava;"p;w"\n').rows).toEqual([["url", "username", "password"], ["https://a.example", "ava", "p;w"]]);
    expect(parseCsv("url\tusername\tpassword\nhttps://a.example\tava\tp,w\n").rows).toEqual([["url", "username", "password"], ["https://a.example", "ava", "p,w"]]);
  });

  it("stops at a quote that never closes and says where it began", () => {
    const out = parseCsv('a,b\n1,2\n3,"never closed\n4,5\n');
    expect(out.rows).toEqual([["a", "b"], ["1", "2"]]);
    expect(out.unclosedAt).toBe(3);
  });

  it("keeps a quote in the middle of an unquoted field as it is", () => {
    expect(parseCsv('a\n5" disk,x\n').rows).toEqual([["a"], ['5" disk', "x"]]);
  });

  it("reads a large file in one pass", () => {
    const row = 'Example,https://example.com/login,"user, name","pass ""word"" with\nnewline"\n';
    const count = 60_000;
    const out = parseCsv(`name,url,username,password\n${row.repeat(count)}`);
    expect(out.rows).toHaveLength(count + 1);
    expect(out.rows[count]).toEqual(["Example", "https://example.com/login", "user, name", 'pass "word" with\nnewline']);
  });
});

describe("CSV writing", () => {
  it("quotes what needs quoting and reads back the same", () => {
    const rows = [["name", "site"], ['He said "hi"', "a,b"], ["two\nlines", " spaced "], ["plain", ""]];
    const text = toCsv(rows);
    expect(text).toBe('name,site\r\n"He said ""hi""","a,b"\r\n"two\nlines"," spaced "\r\nplain,\r\n');
    expect(parseCsv(text).rows).toEqual(rows);
  });
});
