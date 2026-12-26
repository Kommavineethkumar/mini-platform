// @vitest-environment happy-dom
// "Save files from this page": the script run in a page, then what the Browser makes of its answer.
import { afterEach, expect, it, vi } from "vitest";
import { readFacts, readFiles } from "./pageFiles";
import { askFactsScript, pageFilesScript, stopFactsScript, takeFactsScript } from "./pageFilesScript";

const run = (s: string) => new Function(`return (${s})`)();
const read = (html: string) => {
  document.body.innerHTML = html;
  const got = readFiles(run(pageFilesScript()));
  if (!got) throw new Error("not read");
  return got;
};
const picture = (el: Element | null, w: number, h: number, more: Record<string, unknown> = {}) => {
  for (const [k, v] of Object.entries({ naturalWidth: w, naturalHeight: h, complete: true, ...more })) Object.defineProperty(el, k, { value: v, configurable: true });
};
afterEach(() => { document.body.innerHTML = ""; vi.unstubAllGlobals(); });

it("reads links that look like files, with their words and the size beside them", () => {
  const l = read(`<ul><li><a href="https://x.example/one.pdf">Week one</a> (1.2 MB)</li><li><a href="https://x.example/two.docx"><img alt="Second week"></a></li>
    <li><a href="https://x.example/page.html">A page</a><a href="https://x.example/">Home</a><a href="mailto:a@x.example">Mail</a></li></ul>
    <a href="https://x.example/get?name=three.csv" aria-label="Third"></a><a href="https://x.example/9" download="four.zip">Four</a><p><a href="https://x.example/five.exe">Five</a></p>`);
  expect(l.files.map((f) => [f.name, f.words, f.bytes])).toEqual([["one.pdf", "Week one", 1_200_000], ["two.docx", "Second week", undefined], ["three.csv", "Third", undefined], ["four.zip", "Four", undefined]]);
  expect(l.programs).toEqual(["five.exe"]);
});

it("does not take a size that belongs to one of several files", () => {
  const l = read(`<p><a href="https://x.example/a.pdf">A</a> 1 MB, <a href="https://x.example/b.pdf">B</a> 2 MB</p>`);
  expect(l.files.map((f) => f.bytes)).toEqual([undefined, undefined]);
});

it("looks in a link's shadow root and takes what a player plays", () => {
  document.body.innerHTML = `<div id="host"></div><audio aria-label="Interview"><source src="https://x.example/talk.mp3" type="audio/mpeg"></audio><video src="https://x.example/live.m3u8"></video>`;
  const host = document.getElementById("host") as HTMLElement;
  host.attachShadow({ mode: "open" }).innerHTML = `<a href="https://x.example/in.pdf">Inside</a>`;
  expect(readFiles(run(pageFilesScript()))?.files.map((f) => [f.name, f.words])).toEqual([["in.pdf", "Inside"], ["talk.mp3", "Interview"]]);
});

it("lists larger pictures once, by the bigger one a small picture links to", () => {
  document.body.innerHTML = `<img id="a" src="https://x.example/a.png" alt="Bay"><img id="b" src="https://x.example/icon.png"><a href="https://x.example/big.jpg"><img id="c" src="https://x.example/small.jpg" alt="Hill"></a><img id="d" src="https://x.example/d.png" loading="lazy"><figure><img id="e" src="https://x.example/e.png"><figcaption>The river</figcaption></figure>`;
  picture(document.getElementById("a"), 900, 700); picture(document.getElementById("b"), 40, 40); picture(document.getElementById("c"), 400, 300); picture(document.getElementById("e"), 900, 700);
  picture(document.getElementById("d"), 0, 0, { complete: false, loading: "lazy" });
  const l = readFiles(run(pageFilesScript()));
  expect(l?.files.map((f) => [f.name, f.words, f.size])).toEqual([["big.jpg", "Hill", undefined], ["a.png", "Bay", { w: 900, h: 700 }], ["e.png", "The river", { w: 900, h: 700 }]]);
  expect(l?.later).toBe(1);
});

it("only reads: the page is as it was", () => {
  document.body.innerHTML = `<p><a href="https://x.example/one.pdf">One</a></p>`;
  const was = document.documentElement.outerHTML, own = Object.keys(window).length;
  run(pageFilesScript());
  expect(document.documentElement.outerHTML).toBe(was);
  expect(Object.keys(window)).toHaveLength(own);
});

it("asks the site about a few files at a time with the page's sign-in, and leaves nothing behind", async () => {
  let now = 0, most = 0;
  const asked: [string, RequestInit][] = [];
  vi.stubGlobal("fetch", (u: string, o: RequestInit) => {
    asked.push([u, o]); now++; most = Math.max(most, now);
    return new Promise((ok, no) => setTimeout(() => { now--; u.endsWith("3.pdf") ? no(new Error("x")) : ok({ status: 200, headers: new Headers({ "content-type": "application/pdf", "content-length": "77" }) }); }, 5));
  });
  const list = Array.from({ length: 7 }, (_, id) => ({ id, url: `https://x.example/</script>${id}.pdf` }));
  run(askFactsScript("__k", list));
  await new Promise((r) => setTimeout(r, 60));
  const got = readFacts(run(takeFactsScript("__k")));
  expect(got?.done).toBe(true);
  expect(got?.facts.map((f) => f.id)).toEqual([0, 1, 2, 4, 5, 6]);
  expect(got?.facts[0]).toEqual({ id: 0, status: 200, type: "application/pdf", bytes: 77 });
  expect(most).toBe(3);
  expect(asked[0]?.[1]).toMatchObject({ method: "HEAD", credentials: "same-origin" });
  expect("__k" in window).toBe(false);
});

it("stops asking when it is told to", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", (u: string) => { asked.push(u); return new Promise(() => {}); });
  run(askFactsScript("__k", Array.from({ length: 7 }, (_, id) => ({ id, url: `https://x.example/${id}.pdf` }))));
  run(stopFactsScript("__k"));
  expect("__k" in window).toBe(false);
  expect(asked).toHaveLength(3);
  expect(run(takeFactsScript("__k"))).toEqual({ rows: [], done: true });
});
