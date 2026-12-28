// What the launcher says of a made app's record that has formatted notes: the words, never the marks (sdk/types/plainLong.ts).
import type { MadeTable } from "@mini/sdk/madeRecords";
import { recordName } from "@mini/sdk/madeRecords";
import { describe, expect, it } from "vitest";
import { findRecords, recordRow } from "./recordFind";

const table = (title: string): MadeTable => ({
  appId: "local.visits", app: "Visits", action: "local.visits.visits.list.v1", table: "visits", one: "visit", many: "visits", title,
  fields: [{ name: "place", type: "text", words: "place" }, { name: "notes", type: "long", words: "notes" }],
}) as unknown as MadeTable;
const NOTES = "# Before we go\n- cups\n- [the map](https://map.example/harbour)\n[mini.example](https://other.example/)";
const row = (title = "place") => recordRow(table(title), { id: "v1", value: { place: "Harbour", notes: NOTES }, at: 1 }, "own", "main", () => undefined);

describe("a record with formatted notes", () => {
  it("shows them as plain words, with the address where the words would mislead", () => {
    expect(row().item.detail?.text).toBe("Before we go\n• cups\n• the map\nhttps://other.example/");
  });
  it("is found by its words and by where its links go", () => {
    for (const q of ["before cups", "map.example"]) expect(findRecords([row()], q, 5)).toHaveLength(1);
  });
  it("is named by its words where the notes are its name", () => {
    expect(recordName(table("notes"), { notes: "## A bigger sign" })).toBe("A bigger sign");
    expect(row("notes").item.title).toMatch(/^Before we go • cups/);
    expect(recordName(table("place"), { place: "# 5" })).toBe("# 5");
  });
});
