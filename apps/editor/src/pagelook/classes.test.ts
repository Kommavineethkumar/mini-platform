import { describe, expect, it } from "vitest";
import { changeClasses, stringsOf } from "./classes";

const BTN = `export function Buy({ on }) {\n  return (\n    <a className="px-4 py-2 text-lg" href="#">\n      <button\n        className={cn("px-4 py-2 bg-blue-600", on && "ring-2")}>\n        It's 5 o'clock\n      </button>\n    </a>\n  );\n}\n`;
function disk(files: Record<string, string>) {
  return { files, search: async (q: string) => Object.keys(files).filter((f) => files[f]?.includes(q)), read: async (p: string) => files[p] ?? "", write: async (p: string, c: string) => { files[p] = c; } };
}

describe("classes that a tool makes", () => {
  it("reads strings in code, also behind words with a quote in them", () => {
    expect(stringsOf(`a = "x y"; b = 'z'`).map((s) => s.tokens)).toEqual([["x", "y"], ["z"]]);
    expect(stringsOf(`<p>Don't</p>\n<i className="p-1 m-1">It's</i>\n<b className='x' />`).map((x) => x.tokens)).toEqual([["p-1", "m-1"], ["x"]]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: code with a template in it
    const t = "x = `p-4 ${best ? \"b-1\" : `b-2 ${y}`} m-${n}\n  q`;\n'z'";
    expect(stringsOf(t)).toMatchObject([{ tokens: ["p-4", "m-$", "q"], line: 1 }, { tokens: ["b-1"], line: 1 }, { tokens: ["b-2"], line: 1 }, { tokens: ["z"], line: 3 }]);
    for (const x of stringsOf(t).slice(1)) expect(t.slice(x.start, x.end)).toContain(x.tokens[0]);
    expect(stringsOf(`<a class="p-1\n  m-1">`)[0]).toMatchObject({ line: 1, tokens: ["p-1", "m-1"] });
  });

  it("changes the string that is the whole class list, and back", async () => {
    const d = disk({ "src/Buy.jsx": BTN, "src/Buy.test.jsx": BTN });
    const ask = { all: "px-4 py-2 text-lg", swap: [{ from: "text-lg", to: "text-xl" }, { from: "px-4", to: "px-5" }] };
    expect(await changeClasses(ask, d)).toEqual({ state: "changed", path: "src/Buy.jsx", line: 3 });
    expect(d.files["src/Buy.jsx"]).toBe(BTN.replace("px-4 py-2 text-lg", "px-5 py-2 text-xl"));
    expect(await changeClasses({ all: "px-5 py-2 text-xl", swap: [{ from: "text-xl", to: "text-lg" }, { from: "px-5", to: "px-4" }], file: "src/Buy.jsx", line: 3, exact: true }, d)).toMatchObject({ state: "changed" });
    expect(d.files["src/Buy.jsx"]).toBe(BTN);
  });

  it("finds them under the line the build named when the list is put together", async () => {
    const d = disk({ "src/Buy.jsx": BTN }), all = "px-4 py-2 bg-blue-600 ring-2", swap = [{ from: "bg-blue-600", to: "bg-[#b4512c]" }];
    expect(await changeClasses({ all, swap }, d)).toEqual({ state: "none" });
    expect(await changeClasses({ all, swap, file: "/w/src/Buy.jsx", line: 4 }, d)).toEqual({ state: "changed", path: "src/Buy.jsx", line: 5 });
    expect(d.files["src/Buy.jsx"]).toBe(BTN.replace("bg-blue-600", "bg-[#b4512c]"));
  });

  it("writes nothing when several have it, nor a class that is not one", async () => {
    const d = disk({ "a.jsx": `<i className="p-1" />`, "b.vue": `<i class="p-1" />` });
    expect(await changeClasses({ all: "p-1", swap: [{ from: "p-1", to: "p-2" }] }, d)).toEqual({ state: "several", count: 2 });
    for (const to of ['p-2" onclick="x', "a b", ""]) await expect(changeClasses({ all: "p-1", swap: [{ from: "p-1", to }] }, d)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(changeClasses({ all: "p-1", swap: [{ from: "p-9", to: "p-2" }] }, d)).rejects.toMatchObject({ code: "invalid_input" });
  });
});
