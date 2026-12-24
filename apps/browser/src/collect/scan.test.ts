import { beforeEach, expect, it, vi } from "vitest";
import { LIMITS, readScan, scanScript, type RawFile, type RawPicture } from "./scan";

// The script itself, run in a page. There is no layout here, so a picture says how large it is drawn.
const scan = (limits?: Parameters<typeof scanScript>[0]) => readScan(new Function(`return ${scanScript(limits)}`)());
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("It is not there"); return v; };
const files = () => must(scan()).items.filter((x): x is RawFile => x.k === "f");
const pictures = () => must(scan()).items.filter((x): x is RawPicture => x.k === "i");
beforeEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { const [w, h] = (this.getAttribute("data-box") ?? "300x200").split("x").map(Number); return new DOMRect(0, 0, w, h); });
});

it("takes links to files with the words around them, and nothing that is a page, a script or data", () => {
  document.body.innerHTML = `<h1>Course</h1><ol><li><a href="https://a.example/w1.pdf">Week 1</a> new</li></ol>
    <table><tr><td>Handbook</td><td><a href="https://a.example/file(3).pdf">Download</a></td></tr></table>
    <a href="https://a.example/get?id=4" download="Rota.xlsx">Rota</a><a href="https://a.example/about">About</a>
    <a href="javascript:alert(1)">x.pdf</a><a href="data:application/pdf;base64,AAAA">y.pdf</a><a href="blob:https://a.example/1">z.pdf</a><a href="file:///etc/passwd.txt">p</a><a href="https://a.example/setup.exe">Get</a>`;
  expect(files().map((x) => [x.u, x.t, x.row, x.list, x.d])).toEqual([
    ["https://a.example/w1.pdf", "Week 1", "new", true, ""], ["https://a.example/file(3).pdf", "Download", "Handbook", false, ""],
    ["https://a.example/get?id=4", "Rota", expect.any(String), false, "Rota.xlsx"], ["https://a.example/setup.exe", "Get", expect.any(String), false, ""],
  ]);
  expect(must(scan()).head).toBe("Course");
});

it("offers every size of a picture, where it leads to and what it is called, and counts the small ones out", () => {
  document.body.innerHTML = `<figure><a href="https://a.example/full.jpg"><img src="https://a.example/s.jpg" srcset="https://a.example/s.jpg 480w, https://a.example/l,1.jpg 1200w" alt="The market"></a><figcaption>Opening</figcaption></figure>
    <img src="https://a.example/icon.png" data-box="24x24"><img src="https://a.example/dot.gif" width="1" height="1" data-box="1x1"><img src="data:image/png;base64,AAAA"><div role="img" aria-label="The harbour" style="background-image:url('https://a.example/bg.jpg')"></div><div class="hero" style="background-image:url(https://a.example/hero.jpg)"></div>`;
  const got = pictures();
  expect(got[0]).toMatchObject({ link: "https://a.example/full.jpg", t: "The market", row: "Opening" });
  expect(got[0]?.from.map((s) => [s.u, s.w])).toEqual([["https://a.example/s.jpg", 480], ["https://a.example/l,1.jpg", 1200]]);
  expect(got[1]).toMatchObject({ u: "https://a.example/bg.jpg", t: "The harbour" });
  expect(got).toHaveLength(2);
  expect(must(scan()).small).toBe(3);
});

it("takes a recording that is a plain file, and leaves alone what is streamed", () => {
  document.body.innerHTML = `<audio src="https://a.example/talk.mp3" title="Guest talk"></audio><video src="blob:https://a.example/5"></video><video><source src="https://a.example/live.m3u8"></video><a href="https://a.example/film.mp4">Film</a><a href="https://a.example/x.mpd">s</a>`;
  const s = must(scan());
  expect(s.items).toEqual([{ k: "m", u: "https://a.example/talk.mp3", t: "Guest talk", type: "audio/" }, { k: "m", u: "https://a.example/film.mp4", t: "Film", type: "" }]);
  expect(s.streams).toBe(3);
});

it("a page with more links than are looked through is cut, and says so, and its answer always fits", () => {
  const n = 3_000;
  document.body.innerHTML = Array.from({ length: n }, (_, i) => `<a href="https://a.example/${i}.pdf">File ${i}</a>`).join("");
  const s = must(scan({ ...LIMITS, links: 1500, ms: 30_000 }));
  expect(s.items).toHaveLength(LIMITS.files);
  expect(s.cut).toBe(true);
  document.body.innerHTML = Array.from({ length: 400 }, (_, i) => `<a href="https://a.example/${"é".repeat(600)}${i}.pdf">${"é".repeat(200)}</a>`).join("");
  const wide = new Function(`return ${scanScript()}`)() as string;
  expect(new TextEncoder().encode(wide).length).toBeLessThan(1024 * 1024);
  expect(must(readScan(wide)).cut).toBe(true);
}, 30_000);

it("believes nothing it is told: only web addresses, short words and sane numbers get through", () => {
  expect(readScan("nonsense")).toBeNull();
  expect(readScan({ items: "x" })).toBeNull();
  const s = must(readScan(JSON.stringify({ url: "https://a.example/", title: 5, head: "h".repeat(999), small: -4, streams: "9", items: [
    { k: "f", u: "javascript:alert(1)" }, { k: "f", u: "https://me:pw@a.example/x.pdf" }, { k: "f", u: "https://a.example/x.pdf", t: "t".repeat(9999), row: {}, list: 1 }, { k: "?", u: "https://a.example/" }, null, 7,
    { k: "i", u: "https://a.example/a.jpg", from: [{ u: "data:x", w: 9 }, { u: "https://a.example/b.jpg", w: 1e99 }], link: "blob:x", w: Number.NaN, h: -1 },
  ] })));
  expect(s.items).toEqual([{ k: "f", u: "https://a.example/x.pdf", t: "t".repeat(200), more: "", row: "", d: "", type: "", list: false }, { k: "i", u: "https://a.example/a.jpg", from: [{ u: "https://a.example/b.jpg", w: 0 }], link: "", w: 0, h: 0, t: "", row: "" }]);
  expect(s).toMatchObject({ title: "", small: 0, streams: 0 });
  expect(s.head).toHaveLength(200);
});
