// parseLook (spec 4.2): the app side's gate on the shell's compiled look. Tight on purpose: no CSS can pass through it.
import { describe, expect, it } from "vitest";
import { type InitBundle, parseLook } from "../src/protocol";
import { LOOK_PROPS } from "../src/themeLook";

const NAMES = LOOK_PROPS.map((p) => p.slice(4));
const GOOD: Record<string, string> = { c: "#a1b2c3", r: "12px", sh: "0px 1px 3px 0px #1111111f", wt: "500" };
const suffix = (n: string) => (n.endsWith("-sh") ? "sh" : n.endsWith("-wt") ? "wt" : n.endsWith("-r") ? "r" : "c");
const one = (name: string, value: unknown) => parseLook({ c: { [name]: value }, m: [] })?.c[name];

describe("parseLook: shape", () => {
  it("returns null for anything that is not { c: object, m: array }", () => {
    for (const v of [null, undefined, 1, "x", [], { c: {} }, { m: [] }, { c: [], m: [] }, { c: {}, m: {} }, { c: null, m: [] }]) expect(parseLook(v), String(JSON.stringify(v))).toBeNull();
  });
  it("returns null when nothing survives, and { c, m } otherwise", () => {
    expect(parseLook({ c: {}, m: [] })).toBeNull();
    expect(parseLook({ c: { "foo-c": "#ffffff" }, m: ["BAD"] })).toBeNull();
    expect(parseLook({ c: {}, m: ["tab-pill"] })).toEqual({ c: {}, m: ["tab-pill"] });
    expect(parseLook({ c: { "seg-c": "#f4f4f4" }, m: [] })).toEqual({ c: { "seg-c": "#f4f4f4" }, m: [] });
  });
});

describe("parseLook: names", () => {
  it("keeps each of the 41 LOOK_PROPS names, without its prefix, with a valid value for its suffix", () => {
    expect(NAMES).toHaveLength(41);
    for (const n of NAMES) expect(one(n, GOOD[suffix(n)]), n).toBe(GOOD[suffix(n)]);
  });
  it("drops a well-formed name outside the list alone and keeps the rest", () => {
    for (const bad of ["foo-c", "row-x-r", "a-sh", "thumb-wt", "row-sel-badge-x-c", "seg-c-"]) {
      expect(parseLook({ c: { [bad]: "#ffffff", "seg-c": "#f4f4f4" }, m: [] }), bad).toEqual({ c: { "seg-c": "#f4f4f4" }, m: [] });
    }
  });
  it("drops a 15-character name that is not in the list", () => {
    const n = "row-sel-other-c";
    expect(n).toHaveLength(15);
    expect(one(n, "#ffffff")).toBeUndefined();
    expect(NAMES.every((x) => x.length <= 15)).toBe(true);
  });
  it("never finds an inherited name", () => {
    for (const n of ["constructor", "__proto__", "toString", "hasOwnProperty"]) expect(parseLook({ c: JSON.parse(`{"${n}":"#ffffff"}`), m: [] }), n).toBeNull();
  });
  it("a bad entry drops alone", () => {
    expect(parseLook({ c: { "seg-c": "red", "seg-r": "4px", "tile-c": 5 }, m: [] })).toEqual({ c: { "seg-r": "4px" }, m: [] });
  });
});

describe("parseLook: values by suffix", () => {
  const cases: [string, string[], string[]][] = [
    ["seg-c", ["#000000", "#a1b2c3"], ["#fff", "#A1B2C3", "#a1b2c3ff", "red", "rgb(0,0,0)", "var(--x)", "url(x)", ""]],
    ["seg-r", ["0px", "9px", "10px", "40px", "999px", "50%"], ["41px", "99px", "4.5px", "-1px", "50px", "100%", "4em", "4", "round", "012px"]],
    ["thumb-sh", ["none", "0px 1px 3px 0px #1111111f", "inset 0px -2px 0px 0px #2f6bd047", "-1px -2px 80px -3px #000000", "0px 0px 0px 1px #0000000f, 0px 1px 2px 0px #11111114"],
      ["", "0px 0px 0px 1px #000", "0px 0px 0px 1px red", "0px 0px 0px 1px #000000;", "0px 0px 0px 1px #000000}", "0px 0px 0px 1px url(x)", "0px 0px 0px 1px var(--a)", "0px 0px 0px 1px #00000", "0px 0px 0px 1px #0000000", "0px 0px 0px 1px #000000,0px 0px 0px 1px #000000", "0px 0px 0px 1px #000000, ", "0 0 0 1px #000000", "0px 0px 0px 100px #000000", "0px 0px 1000px 1px #000000", "outset 0px 0px 0px 1px #000000", '0px 0px 0px 1px #000000"', "0px 0px 0px 1px #000000'", "0px 0px 0px 1px #000000, 0px 0px 0px 1px #000000, 0px 0px 0px 1px #000000, 0px 0px 0px 1px #000000"]],
    ["label-wt", ["400", "450", "500", "550", "600", "650", "700"], ["300", "800", "475", "bold", "500;", "5000"]],
  ];
  for (const [name, ok, bad] of cases) {
    it(`${name}: accepts and refuses`, () => {
      for (const v of ok) expect(one(name, v), v).toBe(v);
      for (const v of bad) expect(one(name, v), JSON.stringify(v)).toBeUndefined();
    });
  }
  it("a -sh value over 79 characters is refused even when each layer is well formed", () => {
    const layer = "inset -40px -40px 80px -40px #0000000f".replace("-40px", "-4px");
    const three = [layer, layer, layer].join(", ");
    expect(three.length).toBeGreaterThan(79);
    expect(one("card-sh", three)).toBeUndefined();
    expect(one("card-sh", [layer, layer].join(", "))).toBeDefined();
  });
  it("refuses non-strings", () => {
    for (const v of [5, null, true, {}, ["#ffffff"]]) expect(one("seg-c", v)).toBeUndefined();
    expect(one("label-wt", 500)).toBeUndefined();
  });
  it("nothing accepted can contain a CSS escape", () => {
    for (const n of NAMES) for (const bad of ["url(x)", "var(--x)", "#ffffff;", "#ffffff}", '"', "'", "0px;}", "calc(1px)"]) expect(one(n, bad), `${n} ${bad}`).toBeUndefined();
  });
});

describe("parseLook: marks", () => {
  it("accepts ^[a-z][a-z0-9-]{0,20}$ once each and drops the rest alone", () => {
    expect(parseLook({ c: {}, m: ["tab-pill", "tab-pill", "Bad", "1x", "", "a", "x".repeat(21), "x".repeat(22), 5, null, "ok-1"] })?.m).toEqual(["tab-pill", "a", "x".repeat(21), "ok-1"]);
  });
  it("caps marks at 12", () => {
    const m = Array.from({ length: 20 }, (_, i) => `mark-${i}`);
    expect(parseLook({ c: {}, m })?.m).toEqual(m.slice(0, 12));
  });
});

describe("parseLook: limits", () => {
  it("c cannot exceed the 41 known names however many keys arrive", () => {
    const c: Record<string, string> = {};
    for (let i = 0; i < 200; i++) c[`k${i}-c`] = "#ffffff";
    for (const n of NAMES) c[n] = GOOD[suffix(n)] as string;
    expect(Object.keys(parseLook({ c, m: [] })?.c ?? {})).toHaveLength(41);
  });
});

describe("InitBundle", () => {
  it("accepts packLook (raw) beside packTokens", () => {
    const b: InitBundle = { packTokens: null, packLook: { c: { "seg-c": "#f4f4f4" }, m: [] } };
    const loose: InitBundle = { packLook: "anything" };
    expect(parseLook(b.packLook)).toEqual({ c: { "seg-c": "#f4f4f4" }, m: [] });
    expect(parseLook(loose.packLook)).toBeNull();
  });
});
