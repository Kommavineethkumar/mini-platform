// The author-facing slot table in ui/mock/THEME-FORMAT.md is the copy theme authors read. It has one row per slot of
// LOOK_SLOTS (the contract the SDK, kit and shell share, spec 2.1), in the same order, so a missing, extra, reordered or
// renamed row fails here rather than going stale. The scale limits the document states are checked against LOOK_LIMITS and
// against what compileLook accepts and refuses, so the prose cannot drift from the parser.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileLook, LOOK_LIMITS, LOOK_SLOTS } from "@mini/sdk/theme-look";
import { KIT_WASHES } from "../state/themePack";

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
    expect(rows).toHaveLength(46);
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
    for (const word of ["`format`", "`scales`", "`components`", "`data-look`", "C1:", "C2:", "C3:", "C4:", "C5:", "theme.format is not part of a theme file"]) expect(DOC, word).toContain(word);
    for (const mark of new Set(LOOK_SLOTS.flatMap((s) => (s.mark === null ? [] : [s.mark])))) expect(DOC, mark).toContain(`\`${mark}\``);
  });

  it("documents C5: the kit's washes, the refusal shape, x-chip, and that the glyph slot is optional", () => {
    const c5 = DOC.split("\n").find((l) => l.startsWith("- C5:")) ?? "";
    expect(c5).not.toBe("");
    for (const mode of ["light", "dark"] as const) for (const k of ["hover", "sel", "press"] as const) expect(c5, `${mode} ${k}`).toContain(String(KIT_WASHES[mode][k]).replace(/^0/, ""));
    for (const part of ["--sel", "--press", "--hover", "while hovered|pressed", "it needs", "x-chip", "faint"]) expect(c5, part).toContain(part);
    expect(DOC.split("\n").find((l) => l.startsWith("- C2:")) ?? "").toMatch(/optional/);
    expect(DOC.split("\n").find((l) => l.startsWith("| `chip` | `rest` | `glyph` |")) ?? "").toMatch(/Mist sets none/);
  });
});

const TOKENS = { ground: "#ffffff", ink: "#111111", accent: "#2f6bd0", "on-accent": "#ffffff", hair: "#0000000f" };
const shadow = (...layers: Record<string, unknown>[]) => compileLook({ scales: { shadows: { s: layers as never } } }, TOKENS);
const layer = (extra: Record<string, unknown>) => ({ color: "$ink", ...extra });
const section = (from: string, to: string): string => {
  const a = DOC.indexOf(from);
  const b = DOC.indexOf(to, a + from.length);
  expect(a, from).toBeGreaterThanOrEqual(0);
  expect(b, to).toBeGreaterThan(a);
  return DOC.slice(a, b);
};

describe("THEME-FORMAT.md scale limits", () => {
  const detail = section("**Scales in detail.**", "**The marks.**");
  const nameMax = Number(/^\^\[a-z\]\[a-z0-9-\]\{0,(\d+)\}\$$/.exec(LOOK_LIMITS.scaleName.source)?.[1]) + 1;

  it("states the numbers of LOOK_LIMITS", () => {
    expect(Number.isInteger(nameMax)).toBe(true);
    const { offsetMax, blurMax, radiusMax, radii, shadows, layers, valueLength } = LOOK_LIMITS;
    expect(detail).toContain(`\`${LOOK_LIMITS.scaleName.source}\``);
    expect(detail).toContain(`${nameMax} characters at most`);
    expect(detail).toContain(`1 to ${layers} layers`);
    expect(detail).toContain(`whole numbers from -${offsetMax} to ${offsetMax}`);
    expect(detail).toContain(`whole number from 0 to ${blurMax}`);
    expect(detail).toContain(`at most ${valueLength} characters`);
    expect(detail).toContain(`a whole number 0 to ${radiusMax}`);
    const row = DOC.split("\n").find((l) => l.startsWith("| `scales` |")) ?? "";
    expect(row).toContain(`whole number 0 to ${radiusMax}`);
    expect(row).toContain(`1 to ${layers} layers`);
    expect(row).toContain(`At most ${radii} radii and ${shadows} shadows`);
    expect(row).toContain(`${nameMax} characters at most`);
  });

  it("names the six layer keys, and the parser refuses any other", () => {
    for (const k of ["x", "y", "blur", "spread", "color", "inset"]) expect(detail, k).toContain(`\`${k}\``);
    expect(() => shadow(layer({ blurr: 1 }))).toThrow(/not part of a layer/);
  });

  it("matches the parser at the edges of x, y, spread and blur", () => {
    const { offsetMax, blurMax } = LOOK_LIMITS;
    for (const k of ["x", "y", "spread"]) {
      expect(() => shadow(layer({ [k]: offsetMax })), k).not.toThrow();
      expect(() => shadow(layer({ [k]: -offsetMax })), k).not.toThrow();
      expect(() => shadow(layer({ [k]: offsetMax + 1 })), k).toThrow(/whole number -40 to 40/);
      expect(() => shadow(layer({ [k]: -offsetMax - 1 })), k).toThrow(/whole number -40 to 40/);
      expect(() => shadow(layer({ [k]: 1.5 })), k).toThrow(/whole number/);
    }
    expect(() => shadow(layer({ blur: 0 }))).not.toThrow();
    expect(() => shadow(layer({ blur: blurMax }))).not.toThrow();
    expect(() => shadow(layer({ blur: blurMax + 1 }))).toThrow(/whole number 0 to 80/);
    expect(() => shadow(layer({ blur: -1 }))).toThrow(/whole number 0 to 80/);
    expect(() => shadow(layer({ inset: "yes" }))).toThrow(/true or false/);
  });

  it("matches the parser on the defaults, the layer count and the compiled length", () => {
    expect(detail).toContain("An omitted `x`, `y`, `blur` or `spread` is 0, and an omitted `inset` is `false`");
    const css = (l: Record<string, unknown>) => compileLook({ scales: { shadows: { s: [l] as never } }, components: { card: { rest: { elevation: "$s" } } } }, TOKENS).c;
    expect(Object.values(css(layer({}))).join()).toBe("0px 0px 0px 0px #111111");
    expect(Object.values(css(layer({ inset: true }))).join()).toBe("inset 0px 0px 0px 0px #111111");
    expect(() => shadow(...Array.from({ length: LOOK_LIMITS.layers }, () => layer({})))).not.toThrow();
    expect(() => shadow(...Array.from({ length: LOOK_LIMITS.layers + 1 }, () => layer({})))).toThrow(/1 to 3 layers/);
    expect(() => shadow(layer({ color: undefined }))).toThrow(/must be \$token or \$token@N/);
    expect(detail).toContain("or 9 (`#rrggbbaa`). A token that carries its own transparency (such as `hair`) is already 9");
    const lengthOf = (color: string) => {
      const l = layer({ inset: true, x: 1, y: 1, blur: 1, spread: 1, color });
      return Object.values(css(l)).join().length;
    };
    expect(lengthOf("$ink")).toBe("inset 1px 1px 1px 1px #111111".length);
    expect(lengthOf("$ink@50")).toBe(lengthOf("$ink") + 2);
    expect(lengthOf("$hair")).toBe(lengthOf("$ink") + 2);
    expect(Object.values(css(layer({ color: "$hair" }))).join()).toMatch(/#0000000f$/);
    expect(() => shadow(layer({ color: "$hair@50" }))).toThrow(/already carries its own transparency/);
    expect(detail).toContain("N is 1 to 99");
    expect(() => shadow(layer({ color: "$ink@1" }))).not.toThrow();
    expect(() => shadow(layer({ color: "$ink@99" }))).not.toThrow();
    for (const bad of ["$ink@0", "$ink@100"]) expect(() => shadow(layer({ color: bad })), bad).toThrow(/must be \$token or \$token@N/);
    const long = layer({ inset: true, x: -40, y: -40, blur: 80, spread: -40, color: "$ink@50" });
    expect(() => shadow(long, long, long)).toThrow(new RegExp(`more than ${LOOK_LIMITS.valueLength} characters`));
  });

  it("matches the parser on scale names and on round", () => {
    const named = (name: string) => compileLook({ scales: { radii: { [name]: 4 } } }, TOKENS);
    expect(() => named("a".repeat(nameMax))).not.toThrow();
    expect(() => named("a".repeat(nameMax + 1))).toThrow(/not a valid name/);
    expect(() => named("a-1")).not.toThrow();
    for (const bad of ["1a", "-a", "A", "a_b"]) expect(() => named(bad), bad).toThrow(/not a valid name/);
    expect(() => compileLook({ scales: { radii: { pill: "round" } }, components: { card: { rest: { radius: "$pill" } } } }, TOKENS)).not.toThrow();
    expect(() => compileLook({ components: { card: { rest: { radius: "round" } } } }, TOKENS)).toThrow(/\$radius-name or a whole number 0 to 40/);
    expect(() => compileLook({ components: { card: { rest: { radius: LOOK_LIMITS.radiusMax } } } }, TOKENS)).not.toThrow();
    expect(() => compileLook({ components: { card: { rest: { radius: LOOK_LIMITS.radiusMax + 1 } } } }, TOKENS)).toThrow();
  });

  it("allows $accent as a layer colour", () => {
    expect(detail).toContain("`$accent` is allowed");
    expect(() => shadow(layer({ color: "$accent@20" }))).not.toThrow();
  });
});

describe("THEME-FORMAT.md what format 2 cannot set", () => {
  const cannot = DOC.slice(DOC.indexOf("#### What format 2 cannot set"));

  it("is outside the slot table, which still parses", () => {
    expect(DOC.indexOf("#### What format 2 cannot set")).toBeGreaterThan(DOC.indexOf(HEADER));
    expect(tableRows()).toHaveLength(LOOK_SLOTS.length);
  });

  it("names each thing no slot sets, and no listed thing has a slot", () => {
    for (const word of ["track elevation or ring", "tab's background at rest or on hover", "ink of a tile or a badge", "button variants", "chip's fill on hover or press", "link's colour", "divider's weight", "letter-spacing", "font family"]) expect(cannot, word).toContain(word);
    const has = (c: string, st: string, sl: string) => LOOK_SLOTS.some((s) => s.component === c && s.state === st && s.slot === sl);
    expect(has("seg", "rest", "elevation")).toBe(false);
    expect(has("tab", "rest", "fill") || has("tab", "hover", "fill") || has("tab", "rest", "radius")).toBe(false);
    expect(has("tile", "rest", "ink") || has("badge", "rest", "ink")).toBe(false);
    expect(has("button", "rest", "ink")).toBe(false);
    expect(has("chip", "hover", "fill") || has("chip", "pressed", "fill")).toBe(false);
    expect(LOOK_SLOTS.some((s) => s.component === "link" || s.component === "divider" || s.component === "heading")).toBe(false);
  });

  it("says that more is a kit change", () => {
    expect(DOC).toContain("is a change to the kit, made once");
  });
});
