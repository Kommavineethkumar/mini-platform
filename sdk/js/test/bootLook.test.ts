// The first-paint boot script and the look (spec 4.5): `mb.c` and `mb.m` apply under the narrow rules, never under high contrast.
import { describe, expect, it } from "vitest";
import { LOOK_PROPS } from "../src/themeLook";
import { BOOT_SCRIPT } from "../src/vite";

type Opts = { mm?: "match" | "none" | "absent"; contrast?: string; noDataset?: boolean; noSetAttribute?: boolean };
function boot(mb: unknown, o: Opts = {}) {
  const props: Record<string, string> = {};
  const attrs: Record<string, string> = {};
  const root: Record<string, unknown> = {
    classList: { add() {} },
    style: { colorScheme: "", setProperty(k: string, v: string) { props[k] = v; } },
  };
  if (!o.noDataset) root.dataset = o.contrast ? { contrast: o.contrast } : {};
  if (!o.noSetAttribute) root.setAttribute = (k: string, v: string) => { attrs[k] = v; };
  const mm = o.mm === "absent" ? undefined : (_q: string) => ({ matches: o.mm === "match" });
  const search = `?mb=${encodeURIComponent(JSON.stringify(mb))}`;
  new Function("location", "document", "matchMedia", BOOT_SCRIPT)({ search }, { documentElement: root }, mm);
  return { props, attrs, root };
}
const NAME = LOOK_PROPS[0].slice(4);

describe("boot script: look", () => {
  it("applies c and m, and data-look", () => {
    const r = boot({ d: 0, c: { [NAME]: "#aabbcc", "btn-r": "12" }, m: ["pill", "soft"] });
    expect(r.props[`--c-${NAME}`]).toBe("#aabbcc");
    expect(r.attrs["data-look"]).toBe("pill soft");
  });
  it("sets data-look to the empty string for variables with no marks", () => {
    expect(boot({ d: 0, c: { [NAME]: "#fff" } }).attrs["data-look"]).toBe("");
  });
  it("refuses names outside LOOK_PROPS, long values, bad characters and a 13th mark", () => {
    const r = boot({ d: 0, c: { "foo-c": "#fff", "tab-sel-x": "#fff", [NAME]: "a".repeat(80), "seg-c": "url(x)", "seg-r": "var(--a)", "thumb-c": "1.5px", "thumb-r": "#123" },
      m: Array.from({ length: 13 }, (_, i) => `m${i}`) });
    expect(r.props).toEqual({ "--c-thumb-r": "#123" });
    expect(r.attrs["data-look"].split(" ")).toHaveLength(12);
  });
  it("applies nothing when (prefers-contrast: more) matches", () => {
    const r = boot({ d: 0, c: { [NAME]: "#fff" }, m: ["a"] }, { mm: "match" });
    expect(r.props).toEqual({}); expect(r.attrs).toEqual({});
  });
  it("applies nothing when the shell's contrast is more", () => {
    const r = boot({ d: 0, c: { [NAME]: "#fff" }, m: ["a"] }, { contrast: "more" });
    expect(r.props).toEqual({}); expect(r.attrs).toEqual({});
  });
  it("applies under neither", () => {
    expect(boot({ d: 0, c: { [NAME]: "#fff" }, m: ["a"] }, { mm: "none", contrast: "less" }).attrs["data-look"]).toBe("a");
  });
  it("does not throw with matchMedia, dataset or setAttribute missing, with and without a look", () => {
    for (const o of [{ mm: "absent" }, { noDataset: true }, { noSetAttribute: true }] as Opts[]) {
      expect(() => boot({ d: 1, t: { ground: "#000" }, c: { [NAME]: "#fff" }, m: ["a"] }, o)).not.toThrow();
      const r = boot({ d: 1, t: { ground: "#000" } }, o);
      expect(r.props).toEqual({ "--ground": "#000" });
    }
    expect(boot({ d: 0, c: { [NAME]: "#fff" } }, { noDataset: true }).props[`--c-${NAME}`]).toBe("#fff");
    expect(boot({ d: 0, c: { [NAME]: "#fff" } }, { noSetAttribute: true }).props[`--c-${NAME}`]).toBe("#fff");
  });
});
