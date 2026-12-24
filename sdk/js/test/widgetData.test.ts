// What `checkWidgetData` takes and refuses, with the cases the host's own checker runs (crates/mini-contract/src/widgets.rs).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkWidgetData } from "../src/widgets";

interface Case { name: string; data: unknown; refused?: string }
const { cases } = JSON.parse(readFileSync(fileURLToPath(new URL("../contract/widget-data.cases.json", import.meta.url)), "utf8")) as { cases: Case[] };

describe("widget data", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const got = checkWidgetData(c.data);
    if (c.refused === undefined) expect(got).toBeNull(); else expect(got).toContain(c.refused);
  });
});
