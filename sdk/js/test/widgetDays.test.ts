// The strip of days in WidgetData. The cases are shared with crates/mini-contract/src/widgets.rs.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkWidgetData } from "../src/widgets";

interface Case { name: string; days: unknown; problem: string | null }
const { cases } = JSON.parse(readFileSync(new URL("../contract/widget-days.cases.json", import.meta.url), "utf8")) as { cases: Case[] };

describe("a strip of days", () => {
  it.each(cases)("$name", ({ days, problem }) => {
    expect(checkWidgetData({ kind: "metric", value: 1, days })).toBe(problem);
    expect(checkWidgetData({ kind: "list", items: [{ title: "A", days }] })).toBe(problem && `items[0].${problem}`);
  });
});
