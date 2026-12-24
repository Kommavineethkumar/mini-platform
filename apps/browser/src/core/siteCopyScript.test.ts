// @vitest-environment happy-dom
// Copying a part of a page as data: what is in the copy, and what never is.
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyShows, readPageCopy, type CopyBox, type PageCopy } from "@mini/types/pageCopy";
import { copyPartsScript } from "./siteCopyScript";

const run = (src: string): unknown => new Function(`return (${src})`)();
const copy = (html: string, path = "#a"): PageCopy | null => {
  document.body.innerHTML = html;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 200, height: 80 } as DOMRect);
  return readPageCopy((run(copyPartsScript([{ find: { path } }])) as unknown[] | null)?.[0]);
};
const said = (b: CopyBox | undefined): string => (b?.c ?? []).map((k) => (typeof k === "string" ? k : said(k))).join("");
afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });

it("copies the words, the boxes and the site's own look", () => {
  const c = copy(`<div style="background-color: rgb(1, 2, 3)"><section id="a" style="color: rgb(200, 0, 0); display: flex"><b style="font-weight: 700">Out for</b> <i>delivery</i></section></div>`);
  expect(c).toMatchObject({ w: 200, h: 80 });
  expect(said(c?.root)).toBe("Out for delivery");
  expect(c?.styles[c.root.s]).toMatchObject({ color: "rgb(200, 0, 0)", display: "flex" });
});
it("leaves out what is typed, hidden or not drawn", () => {
  const c = copy(`<div id="a">Total 5<input value="SECRET"><textarea>SECRET</textarea><span contenteditable>SECRET</span><p style="display:none">SECRET</p><script>SECRET</script><iframe src="x"></iframe></div>`);
  expect(JSON.stringify(c)).not.toContain("SECRET");
  expect(said(c?.root)).toBe("Total 5");
});
it("carries no address: links are words, and a style that would load something is left out", () => {
  const c = copy(`<div id="a" style="background-image: url(https://track.example/p.png)"><a href="https://shop.example/pay" onclick="x()">Pay</a></div>`);
  expect(JSON.stringify(c)).not.toMatch(/https?:|onclick|url\(/);
  expect(said(c?.root)).toBe("Pay");
});
it("copies a drawn icon as shapes", () => {
  const c = copy(`<div id="a"><svg viewBox="0 0 24 24"><g fill="red" transform="scale(2)"><path d="M1 1h2"/></g><script>1</script><image href="https://x.example/a.png"/></svg></div>`);
  expect(c?.root.c?.[0]).toMatchObject({ vb: "0 0 24 24", svg: [{ t: "path", a: { d: "M1 1h2", fill: "red", transform: "scale(2)" } }] });
});
it("answers null for a part that is gone, and leaves the page as it was", () => {
  expect(copy(`<p id="b">x</p>`)).toBeNull();
  copy(`<p id="a" class="k">x</p>`);
  expect(document.body.innerHTML).toBe(`<p id="a" class="k">x</p>`);
});

describe("a copy is checked before it is drawn", () => {
  const base = { w: 10, h: 10, bg: "rgb(1, 1, 1)", styles: [{}], root: { s: 0, c: ["x"] } };
  it("keeps only known properties with plain values", () => {
    const c = readPageCopy({ ...base, styles: [{ color: "red", "background-image": "url(https://x.example)", content: '"x"', "font-family": "A; } body { color: red", width: "expression(1)", position: "fixed", behavior: "x", __proto__: "y" }] });
    expect(c?.styles).toEqual([{ color: "red", position: "relative" }]);
    expect(readPageCopy({ ...base, styles: [{ "background-image": "image-set('a.png' 1x)" }, { "background-image": "linear-gradient(rgb(1, 2, 3), red)" }, { width: "var(--x)" }] })?.styles).toEqual([{}, { "background-image": "linear-gradient(rgb(1, 2, 3), red)" }, {}]);
  });
  it("keeps pictures only as small data", () => {
    const imgs = ["https://x.example/a.png", "data:image/svg+xml;base64,AAAA", `data:image/png;base64,${"A".repeat(200_000)}`, "data:image/png;base64,AAAA"].map((img) => ({ s: 0, img }));
    expect(readPageCopy({ ...base, root: { s: 0, c: imgs } })?.root.c?.map((k) => typeof k === "object" && !!k.img)).toEqual([false, false, false, true]);
  });
  it("cuts what is too much, and refuses what is no copy", () => {
    const deep = (n: number): unknown => (n ? { s: 0, c: [deep(n - 1)] } : { s: 0, c: ["end"] });
    expect(JSON.stringify(readPageCopy({ ...base, root: deep(60) }))).not.toContain("end");
    const many = readPageCopy({ ...base, root: { s: 0, c: Array.from({ length: 5000 }, () => ({ s: 0, c: ["y".repeat(100)] })) } });
    expect(many?.root.c?.length).toBeLessThanOrEqual(400);
    expect(said(many?.root).length).toBeLessThanOrEqual(6000);
    for (const raw of [null, "x", {}, { ...base, w: -1 }, { ...base, w: "10" }, { ...base, root: "x" }]) expect(readPageCopy(raw)).toBeNull();
    expect(readPageCopy({ ...base, bg: "url(x)" })?.bg).toBe("");
  });
  it("knows a copy that shows nothing", () => {
    expect(copyShows({ s: 0, c: [" ", { s: 0 }] })).toBe(false);
    expect(copyShows({ s: 0, c: [{ s: 0, c: ["x"] }] })).toBe(true);
  });
});
