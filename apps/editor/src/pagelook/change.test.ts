import { describe, expect, it } from "vitest";
import { changeLook } from "./change";

const SITE = ".hero-cta {\n  padding: 12px 20px;\n  background: #b4512c;\n}\n.plan-card { padding: 16px; }\n";
function disk(files: Record<string, string>) {
  return { files, search: async (q: string) => Object.keys(files).filter((f) => f.endsWith(q) || files[f]?.includes(q)), read: async (p: string) => files[p] ?? "", write: async (p: string, c: string) => { files[p] = c; } };
}

describe("changing how a part looks", () => {
  it("writes the values into the rule of the sheet the page names, and takes them back", async () => {
    const d = disk({ "src/site.css": SITE, "old/site.css.bak": SITE });
    const r = await changeLook({ selector: ".hero-cta", file: "/home/me/shop/src/site.css", set: [{ prop: "background-color", value: "var(--leaf)" }, { prop: "border-radius", value: "8px" }] }, d);
    expect(r).toEqual({ state: "changed", path: "src/site.css", line: 1, was: [{ prop: "background-color", value: "#b4512c" }, { prop: "border-radius", value: null }] });
    expect(d.files["src/site.css"]).toBe(SITE.replace("#b4512c;", "var(--leaf);\n  border-radius: 8px;"));
    if (r.state === "changed") await changeLook({ selector: ".hero-cta", file: r.path, exact: true, set: r.was }, d);
    expect(d.files["src/site.css"]).toBe(SITE);
  });

  it("finds the rule when the page does not say where it is, in a Vue file and nested in Sass too", async () => {
    const vue = `<template><b class="card">.card</b></template>\n<style scoped>\n.card { color: red; }\n</style>\n`, d = disk({ "src/Card.vue": vue, "src/app.scss": ".top {\n  .link { color: red; }\n}\n", "src/a.ts": "'.card'" });
    expect(await changeLook({ selector: ".card[data-v-1a2b3c4d]", set: [{ prop: "color", value: "blue" }] }, d)).toMatchObject({ state: "changed", path: "src/Card.vue", line: 3 });
    expect(d.files["src/Card.vue"]).toBe(vue.replace("red", "blue"));
    expect(await changeLook({ selector: ".top .link", set: [{ prop: "font-size", value: "1.25rem" }] }, d)).toMatchObject({ state: "changed", path: "src/app.scss" });
    expect(d.files["src/app.scss"]).toContain("color: red; font-size: 1.25rem;");
  });

  it("writes nothing when it is not sure, or no file has it", async () => {
    const d = disk({ "a/x.css": SITE, "b/y.css": SITE });
    expect(await changeLook({ selector: ".hero-cta", set: [{ prop: "gap", value: "4px" }] }, d)).toEqual({ state: "several", count: 2 });
    expect(await changeLook({ selector: ".text-lg", set: [{ prop: "gap", value: "4px" }] }, d)).toEqual({ state: "none" });
    expect(await changeLook({ selector: ".hero-cta", media: ["(max-width: 9px)"], set: [{ prop: "gap", value: "4px" }] }, d)).toEqual({ state: "none" });
    expect(Object.values(d.files)).toEqual([SITE, SITE]);
  });

  it("takes only how a part looks, in values that are only that", async () => {
    const d = disk({ "a.css": SITE });
    for (const [prop, value] of [["position", "fixed"], ["color", "red; } body { display: none"], ["color", "url(http://x)"], ["background-color", "red}"], ["content", "'x'"]]) await expect(changeLook({ selector: ".hero-cta", set: [{ prop, value }] }, d)).rejects.toThrow();
    expect(d.files["a.css"]).toBe(SITE);
  });
});
