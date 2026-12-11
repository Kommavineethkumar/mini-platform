// The author-facing slot table in ui/mock/THEME-FORMAT.md is the copy theme authors read. It has one row per slot of
// LOOK_SLOTS (the contract the SDK, kit and shell share, spec 2.1), in the same order, so a missing, extra, reordered or
// renamed row fails here rather than going stale.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOOK_SLOTS } from "@mini/sdk/theme-look";

const DOC = readFileSync(join(__dirname, "../../../mock/THEME-FORMAT.md"), "utf8");
const HEADER = "| Component | State | Slot | Kind | What it changes |";

/** The cells of one table row, with the backticks around code taken off. */
const cells = (line: string): string[] => line.slice(1, line.lastIndexOf("|")).split("|").map((c) => c.trim().replace(/^`([^`]*)`$/, "$1"));

function tableRows(): string[][] {
  const lines = DOC.split("\n");
  const at = lines.indexOf(HEADER);
  if (at < 0) return [];
  const rows: string[][] = [];
  for (const line of lines.slice(at + 2)) {
    if (!line.startsWith("|")) break;
    rows.push(cells(line));
  }
  return rows;
}

describe("THEME-FORMAT.md slot table", () => {
  it("has exactly one table with that header", () => {
    expect(DOC.split("\n").filter((l) => l === HEADER)).toHaveLength(1);
  });

  it("lists the slots of LOOK_SLOTS, in order, by component, state, slot and kind", () => {
    const rows = tableRows();
    expect(rows.map((r) => r.slice(0, 4))).toEqual(LOOK_SLOTS.map((s) => [s.component, s.state, s.slot, s.kind]));
    expect(rows).toHaveLength(42);
  });

  it("gives every row a one-line meaning", () => {
    for (const r of tableRows()) {
      expect(r, r.join(" ")).toHaveLength(5);
      expect(r[4]?.length ?? 0, r.join(" ")).toBeGreaterThan(10);
    }
  });

  it("says that the row tile and badge slots are kit rows only, and that tile and group slots are inert on a plain element", () => {
    const meaning = (c: string, s: string, sl: string) => tableRows().find((r) => r[0] === c && r[1] === s && r[2] === sl)?.[4] ?? "";
    expect(meaning("row", "selected", "tile-fill")).toMatch(/Kit rows only/);
    expect(meaning("row", "selected", "badge-fill")).toMatch(/Kit rows only/);
    for (const [c, sl] of [["tile", "fill"], ["tile-accent", "fill"], ["group", "fill"]] as const) expect(meaning(c, "rest", sl)).toMatch(/Only through the kit/);
    expect(DOC).toContain("a plain element with no class is not themed");
  });

  it("documents format, scales, components, the marks, the contrast rules and the old-shell refusal", () => {
    for (const word of ["`format`", "`scales`", "`components`", "`data-look`", "C1:", "C2:", "C3:", "C4:", "theme.format is not part of a theme file"]) expect(DOC, word).toContain(word);
    for (const mark of new Set(LOOK_SLOTS.flatMap((s) => (s.mark === null ? [] : [s.mark])))) expect(DOC, mark).toContain(`\`${mark}\``);
  });
});
