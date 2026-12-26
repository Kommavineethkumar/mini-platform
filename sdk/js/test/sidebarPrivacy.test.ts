// Privacy of sidebar rows: the TypeScript side of crates/mini-contract/src/sidebar_privacy.rs.
// The cases are shared: crates/mini-contract runs the same sdk/js/contract/sidebar-privacy.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { redactSidebarEntry, rowIsPrivate, sidebarRowsPrivate, type AudienceContext } from "@mini/types";

type Case = { name: string; appPrivate: boolean; entry: object; ctx: AudienceContext; expect: unknown };
const doc = JSON.parse(readFileSync(new URL("../contract/sidebar-privacy.cases.json", import.meta.url), "utf8")) as { cases: Case[] };

describe("sidebar row privacy: the cases the Rust side is checked against too", () => {
  it("has the whole table", () => expect(doc.cases.length).toBeGreaterThanOrEqual(24));
  for (const c of doc.cases) it(c.name, () => expect(redactSidebarEntry(c.entry, c.appPrivate, c.ctx)).toEqual(c.expect));

  it("the app's declaration is read from the shell.sidebar capability only", () => {
    expect(sidebarRowsPrivate({ capabilities: [{ id: "shell.sidebar", privacy: "private" }] })).toBe(true);
    expect(sidebarRowsPrivate({ capabilities: [{ id: "shell.sidebar", privacy: "public" }] })).toBe(false);
    expect(sidebarRowsPrivate({ capabilities: [{ id: "storage.kv", privacy: "private" }] })).toBe(false);
    expect(sidebarRowsPrivate({ capabilities: [{ id: "shell.sidebar" }] })).toBe(false);
    expect(sidebarRowsPrivate(undefined)).toBe(false);
  });
  it("a row's own mark beats the declaration both ways", () => {
    expect(rowIsPrivate(false, { private: true })).toBe(true);
    expect(rowIsPrivate(true, { private: false })).toBe(false);
    expect(rowIsPrivate(true, {})).toBe(true);
  });
});
