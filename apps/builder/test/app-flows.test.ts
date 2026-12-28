import { describe, expect, it } from "vitest";
import { type EverydayMode, everydayLine, everydayProblems, readEveryday, withKept } from "../src/core/app/flows";
import { runSmoke, type SmokePass } from "../src/core/app/smoke";
import { runApp } from "./smokeRun";

// A small list app that does everything right. Each test breaks one thing in it, the way made apps do.
const APP = `<!doctype html><html><head><title>Books</title></head><body>
<header><h1>Books</h1><button id="new" class="button primary" type="button">Add book</button></header>
<input type="search" id="find" aria-label="Search books">
<ul id="list"></ul>
<dialog id="d" class="dialog"><form id="f"><label>Title <input id="title" required></label><label>Pages <input id="pages" type="number" min="1"></label>
<label>Shelf <select id="shelf"><option value="">Choose</option><option value="a">Hall</option></select></label>
<p id="error" role="alert"></p><button type="button" id="cancel">Cancel</button><button class="primary">Save</button></form></dialog>
<div id="toast" role="status"></div>
<script>
const $ = (id) => document.getElementById(id);
let books = JSON.parse(localStorage.getItem("books") || "null") || [{ id: 1, title: "Emma", pages: 400 }, { id: 2, title: "Dracula", pages: 418 }];
let open = null;
const keep = () => localStorage.setItem("books", JSON.stringify(books));
function draw() {
  const q = $("find").value.trim().toLowerCase();
  $("list").textContent = "";
  for (const b of books.filter((x) => x.title.toLowerCase().includes(q))) {
    const li = document.createElement("li");
    const name = document.createElement("span"); name.textContent = b.title;
    const edit = document.createElement("button"); edit.textContent = "Edit"; edit.addEventListener("click", () => form(b));
    const drop = document.createElement("button"); drop.textContent = "Remove"; drop.addEventListener("click", () => remove(b));
    li.append(name, edit, drop);
    $("list").append(li);
  }
}
function form(b) { open = b; $("title").value = b ? b.title : ""; $("pages").value = b ? b.pages : ""; $("d").showModal(); }
function remove(b) {
  const at = books.indexOf(b);
  books = books.filter((x) => x !== b);
  keep(); draw();
  const undo = document.createElement("button"); undo.textContent = "Undo";
  undo.addEventListener("click", () => { books.splice(at, 0, b); keep(); draw(); $("toast").textContent = ""; });
  $("toast").textContent = "Removed " + b.title;
  $("toast").append(undo);
}
$("new").addEventListener("click", () => form(null));
$("cancel").addEventListener("click", () => $("d").close());
$("find").addEventListener("input", draw);
$("f").addEventListener("submit", (e) => {
  e.preventDefault();
  const title = $("title").value.trim();
  if (!title) { $("error").textContent = "Give it a title"; return; }
  if (open) { open.title = title; } else { books.push({ id: Date.now(), title, pages: Number($("pages").value) }); }
  $("d").close(); keep(); draw();
});
draw();
</script></body></html>`;

const without = (part: string, by = "") => {
  expect(APP).toContain(part);
  return APP.replace(part, by);
};
const pass = (html: string) => (seed: Record<string, string>, _signal: AbortSignal, everyday?: EverydayMode): Promise<SmokePass> => runApp(html, seed, undefined, everyday);
/** Both frames of everyday use, as `runSmoke` puts them together, without the button run. */
async function used(html: string) {
  const first = await runApp(html, {}, undefined, { kind: "use" });
  if (!first.everyday) throw new Error("No everyday report.");
  const kept = first.everyday.mark ? await runApp(html, first.saved, undefined, { kind: "kept", mark: first.everyday.mark }) : undefined;
  return withKept(first.everyday, kept?.everyday);
}
const states = (report: Awaited<ReturnType<typeof used>>) => Object.fromEntries(report.findings.map((f) => [f.step, f.state]));

describe("everyday use of a made app", () => {
  it("adds, reopens, changes, searches, removes and brings back", async () => {
    const report = await used(APP);
    expect(states(report)).toEqual({ add: "works", keep: "works", edit: "works", search: "works", remove: "works", undo: "works" });
    expect(everydayProblems(report)).toEqual([]);
    expect(everydayLine(report)).toBe("Works: add, keep after reopening, change, search, remove, undo.");
  });

  it.each([
    ["the form saves nothing", ["books.push({ id: Date.now(), title, pages: Number($(\"pages\").value) });"], "use.add"],
    ["a new item is not drawn", ["$(\"d\").close(); keep(); draw();", "$(\"d\").close(); keep(); if (open) draw();"], "use.add"],
    ["nothing is saved", ["const keep = () => localStorage.setItem(\"books\", JSON.stringify(books));", "const keep = () => {};"], "use.keep"],
    ["what was saved is not read back", ["JSON.parse(localStorage.getItem(\"books\") || \"null\") || "], "use.keep"],
    ["a change goes nowhere", ["open.title = title;"], "use.edit"],
    ["the search box does nothing", ["$(\"find\").addEventListener(\"input\", draw);"], "use.search"],
    ["search minds capitals", [".toLowerCase().includes(q)", ".includes(q)"], "use.search"],
    ["Remove does nothing", ["drop.addEventListener(\"click\", () => remove(b));"], "use.remove"],
    ["Remove offers no Undo", ["$(\"toast\").append(undo);"], "use.undo"],
    ["Undo brings nothing back", ["books.splice(at, 0, b); "], "use.undo"],
  ])("finds that %s", async (_what, [part, by], code) => {
    const problems = everydayProblems(await used(without(part, by)));
    expect(problems.map((p) => p.code)).toEqual([code]);
    expect(problems[0].severity).toBe("warn");
  });

  it("a form that says what it needs is not a fault", async () => {
    const report = await used(without("if (!title)", "if (title !== \"Emma\")"));
    expect(states(report)).toEqual({ search: "works", add: "unclear" });
    expect(report.findings.find((f) => f.step === "add")?.note).toContain("Give it a title");
  });

  it("a removal that asks first needs no Undo", async () => {
    const report = await used(without("const at = books.indexOf(b);", "if (!window.confirm('Remove it?')) return; const at = 0;").replace("$(\"toast\").append(undo);", ""));
    expect(states(report)).toMatchObject({ remove: "works", undo: "none" });
  });

  it("says nothing of an app with nothing to add", async () => {
    const report = await used(`<!doctype html><html><body><h1>Tip</h1><label>Bill <input id="b" type="number"></label><button id="go">Work it out</button><p id="o"></p>
<script>document.getElementById("go").addEventListener("click", () => { document.getElementById("o").textContent = document.getElementById("b").value * 1.1; });</script></body></html>`);
    expect(report.findings.filter((f) => f.state === "works" || f.state === "broken")).toEqual([]);
    expect(everydayLine(report)).toContain("Nothing to add or change was found");
  });

  it("names a button that changes nothing", async () => {
    const report = await used(APP.replace('<ul id="list">', '<button type="button">Plan my week</button><ul id="list">'));
    expect(report.idle).toEqual(["Plan my week"]);
  });

  it("runs beside the smoke run when it is asked for, and its faults stay warnings", async () => {
    const html = without("open.title = title;");
    const signal = new AbortController().signal;
    const with_ = await runSmoke(pass(html), { signal, everyday: true });
    expect(with_.run.passed).toBe(true);
    expect(with_.problems.filter((p) => p.code.startsWith("use."))).toHaveLength(1);
    expect(with_.run.steps.find((s) => s.action === "Everyday use")).toMatchObject({ ok: true, output: expect.stringContaining("Does not work: change.") });
    const without_ = await runSmoke(pass(html), { signal });
    expect(without_.everyday).toBeUndefined();
    expect(without_.run.steps.some((s) => s.action === "Everyday use")).toBe(false);
  });

  it("a frame that does not finish says nothing", async () => {
    const result = await runSmoke((seed, signal, everyday) => (everyday ? new Promise(() => {}) : pass(APP)(seed, signal)), { signal: new AbortController().signal, everyday: true, deadlineMs: 1500 });
    expect(result.everyday).toBeUndefined();
    expect(result.problems.filter((p) => p.code.startsWith("use."))).toEqual([]);
  });
});

describe("readEveryday", () => {
  it("keeps only what a report can hold", () => {
    const report = readEveryday({
      findings: [{ step: "add", state: "works" }, { step: "add", state: "broken" }, { step: "fly", state: "works" }, { step: "edit", state: "perfect" }, { step: "undo", state: "broken", note: "x".repeat(500) }, null],
      mark: "<img>",
      idle: ["Go", 4, "y".repeat(90)],
    });
    expect(report?.findings.map((f) => [f.step, f.state, f.note?.length])).toEqual([["add", "works", undefined], ["undo", "broken", 160]]);
    expect(report?.mark).toBeUndefined();
    expect(report?.idle).toEqual(["Go", "y".repeat(60)]);
    expect(readEveryday("no")).toBeUndefined();
  });
});
