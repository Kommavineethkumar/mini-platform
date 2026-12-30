import { describe, expect, it } from "vitest";
import { everydayLine, everydayProblems, readEveryday, withKept } from "../src/core/app/flows";
import { type FrameMode, runSmoke, type SmokePass } from "../src/core/app/smoke";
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
const pass = (html: string) => (seed: Record<string, string>, _signal: AbortSignal, everyday?: FrameMode): Promise<SmokePass> => runApp(html, seed, undefined, everyday);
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
    ["the form saves nothing", ["books.push({ id: Date.now(), title, pages: Number($(\"pages\").value) });"], "everyday.add"],
    ["a new item is not drawn", ["$(\"d\").close(); keep(); draw();", "$(\"d\").close(); keep(); if (open) draw();"], "everyday.add"],
    ["nothing is saved", ["const keep = () => localStorage.setItem(\"books\", JSON.stringify(books));", "const keep = () => {};"], "everyday.keep"],
    ["what was saved is not read back", ["JSON.parse(localStorage.getItem(\"books\") || \"null\") || "], "everyday.keep"],
    ["a change goes nowhere", ["open.title = title;"], "everyday.edit"],
    ["the search box does nothing", ["$(\"find\").addEventListener(\"input\", draw);"], "everyday.search"],
    ["search minds capitals", [".toLowerCase().includes(q)", ".includes(q)"], "everyday.search"],
    ["Remove does nothing", ["drop.addEventListener(\"click\", () => remove(b));"], "everyday.remove"],
    ["Remove offers no Undo", ["$(\"toast\").append(undo);"], "everyday.undo"],
    ["Undo brings nothing back", ["books.splice(at, 0, b); "], "everyday.undo"],
  ])("finds that %s", async (_what, [part, by], code) => {
    const problems = everydayProblems(await used(without(part, by)));
    expect(problems.map((p) => p.code)).toEqual([code]);
    expect(problems[0].severity).toBe("warn");
  });

  it("finds an Undo that is still fading in, where the browser stands still in a frame nobody sees", async () => {
    const toast = (to: string) => without('<div id="toast" role="status"></div>', '<div id="toast" role="status" style="opacity:0"></div>').replace("draw();\n</script>", `$("toast").getAnimations = () => [{ effect: { getKeyframes: () => [{ opacity: "0" }, { opacity: "${to}" }] } }];\ndraw();\n</script>`);
    expect(states(await used(toast("1")))).toMatchObject({ remove: "works", undo: "works" });
    // One that stays unseen is no Undo.
    expect(states(await used(toast("0")))).toMatchObject({ remove: "works", undo: "broken" });
  });
  it("a form that says what it needs is not a fault", async () => {
    const report = await used(without("if (!title)", "if (title !== \"Emma\")"));
    expect(states(report)).toEqual({ search: "works", add: "unclear" });
    expect(report.findings.find((f) => f.step === "add")?.note).toContain("Give it a title");
  });

  it("leaves out what the form will not have, and picks from what it offers", async () => {
    const ALL = { add: "works", keep: "works", edit: "works", search: "works", remove: "works", undo: "works" };
    // Pages may not be made up: marked on the field, with no words of its own.
    const picky = APP.replace('b ? b.pages : ""', 'b ? b.pages || "" : ""').replace('if (!title)', '$("pages").setAttribute("aria-invalid", String($("pages").value !== "")); if ($("pages").value !== "" && !open) return; if (!title)');
    expect(states(await used(picky))).toEqual(ALL);
    // An owner is one of those the app knows.
    const combo = APP.replace('<p id="error"', '<label>Owner <input id="owner" role="combobox" aria-controls="owners"></label><ul id="owners" role="listbox" hidden><li role="option">Ann</li></ul><p id="error"')
      .replace('draw();\n</script>', `let owner = null;
$("owner").addEventListener("input", () => { owner = null; $("owners").hidden = false; });
$("owners").firstElementChild.addEventListener("click", () => { owner = "Ann"; $("owner").value = "Ann"; $("owners").hidden = true; });
draw();\n</script>`)
      .replace("if (!title)", "if (!open && !owner) { $(\"error\").textContent = \"Choose an owner\"; return; } if (!title)");
    expect(combo).toContain("Choose an owner");
    expect(states(await used(combo))).toEqual(ALL);
  });

  it("finds Edit and Remove in the More menu of the item's own page, and leaves the app's menu alone", async () => {
    const html = APP
      .replace('<ul id="list">', `<button id="appMore" aria-haspopup="menu" aria-expanded="false">More</button><div id="appMenu" hidden><button id="wipe">Remove examples</button></div>
<ul id="list">`)
      .replace('<dialog id="d"', '<section id="detail" hidden><h2 id="dn"></h2><button id="more" aria-haspopup="menu" aria-expanded="false">More</button><div id="menu" hidden><button id="ed">Edit</button><button id="rm">Remove</button></div></section><dialog id="d"')
      .replace("li.append(name, edit, drop);", 'li.append(name); li.addEventListener("click", () => { shown = b; $("detail").hidden = false; $("dn").textContent = b.title; $("menu").hidden = true; });')
      .replace("function form(b) {", `let shown = null;
const menu = (button, list) => $(button).addEventListener("click", () => { $(list).hidden = !$(list).hidden; $(button).setAttribute("aria-expanded", String(!$(list).hidden)); });
menu("more", "menu"); menu("appMore", "appMenu");
$("wipe").addEventListener("click", () => { books = books.filter((b) => b.id > 2); keep(); draw(); });
$("ed").addEventListener("click", () => { $("menu").hidden = true; form(shown); });
$("rm").addEventListener("click", () => { $("detail").hidden = true; remove(shown); });
function form(b) {`)
      .replace("open.title = title;", 'open.title = title; $("dn").textContent = title;');
    const report = await used(html);
    expect(states(report)).toEqual({ add: "works", keep: "works", edit: "works", search: "works", remove: "works", undo: "works" });
  });

  it("a removal that asks first needs no Undo", async () => {
    const report = await used(without("const at = books.indexOf(b);", "if (!window.confirm('Remove it?')) return; const at = 0;").replace("$(\"toast\").append(undo);", ""));
    expect(states(report)).toMatchObject({ remove: "works", undo: "none" });
  });

  // Calls that belong to a client, kept in tables and with examples in them, as the apps that Mini makes for a team are.
  const CALLS = `<!doctype html><html><head><title>Calls</title></head><body>
<header><div><h1>Calls</h1></div><button id="new" class="button primary" type="button" data-mini-needs="add clients">Somebody rang</button></header>
<main><section><h2 id="client"></h2><p id="who">Nobody has it yet</p><button id="editClient" type="button">Change</button><button id="call" type="button">Add a call</button><ul id="calls"></ul></section>
<input type="search" id="find" aria-label="Search clients"><ul id="list"></ul></main>
<dialog id="d"><form id="f"><label>Name <input id="name" required></label><button type="button" id="gone">Remove</button><button type="button" id="cancel">Cancel</button><button class="primary">Save</button></form></dialog>
<div id="toast" role="status"></div>
<script type="application/json" data-mini-tables>{ "clients": { "one": "client", "title": "name", "fields": { "name": "text!" } }, "calls": { "one": "call", "title": "name", "fields": { "name": "text!", "client": "link!: clients" } } }</script>
<script>
const $ = (id) => document.getElementById(id), T = { clients: mini.table("clients"), calls: mini.table("calls") };
let open = null, at = "", told = null;
const now = () => T.clients.get(at) || T.clients.all()[0];
function draw() {
  const q = $("find").value.toLowerCase(), c = now();
  $("client").textContent = c ? c.name : "";
  $("calls").replaceChildren(...T.calls.all().filter((x) => c && x.client === c.id).map((x) => { const li = document.createElement("li"); li.textContent = x.name; return li; }));
  $("list").replaceChildren(...T.clients.all().filter((x) => x.name.toLowerCase().includes(q)).map((x) => { const li = document.createElement("li"), b = document.createElement("button"); b.textContent = x.name; b.addEventListener("click", () => { at = x.id; draw(); }); li.append(b, " Nobody has it yet"); return li; }));
}
const form = (table, r) => { open = { table, r }; $("name").value = r ? r.name : ""; $("gone").hidden = !r; $("d").showModal(); };
$("new").addEventListener("click", () => form("clients"));
$("call").addEventListener("click", () => form("calls"));
$("editClient").addEventListener("click", () => form("clients", now()));
$("cancel").addEventListener("click", () => $("d").close());
$("find").addEventListener("input", draw);
$("gone").addEventListener("click", () => { $("d").close(); const { table, r } = open; mini.removeRecord(table, r.id, (undo) => { const b = document.createElement("button"); b.textContent = "Undo"; b.addEventListener("click", () => { undo(); $("toast").textContent = ""; }); $("toast").replaceChildren("Removed", b); }); });
$("f").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("name").value.trim(), { table, r } = open, c = now();
  if (!name) return;
  if (r) T[table].update(r.id, { name });
  else if (table === "clients") at = T.clients.add({ name }).id;
  else if (c.demo) T.calls.examples([...T.calls.all(), { id: "try", name, client: c.id }]);
  else T.calls.add({ name, client: c.id });
  $("d").close(); draw();
});
for (const t of Object.values(T)) t.onChange(draw);
T.clients.examples([{ id: "c1", name: "Birch Dental" }, { id: "c2", name: "Hill Bakery" }]);
T.calls.examples([{ id: "k1", name: "About the invoice", client: "c1" }]);
draw();
</script></body></html>`;

  it("adds what is one's own: with the button that says it adds, and not a part of an example, which is never saved", async () => {
    expect(states(await used(CALLS))).toEqual({ add: "works", keep: "works", edit: "works", search: "works", remove: "works", undo: "works" });
    // Where only an example can be added to, nothing was found out about what is kept.
    const only = await used(CALLS.replace('data-mini-needs="add clients">', 'data-mini-needs="edit clients" hidden>'));
    expect(states(only)).not.toHaveProperty("keep");
    expect(only.findings.find((f) => f.step === "add")?.note).toContain("with the examples");
  });

  it("does not hold a box against an item that belongs to another list", async () => {
    // Each client's row says who rang last, and the box finds clients.
    const rings = CALLS.replace('data-mini-needs="add clients">Somebody rang', 'data-mini-needs="add calls">Somebody rang').replace('$("new").addEventListener("click", () => form("clients"))', '$("new").addEventListener("click", () => form("calls"))')
      .replace('li.append(b, " Nobody has it yet")', 'li.append(b, ...T.calls.all().filter((c) => c.client === x.id).map((c) => { const p = document.createElement("p"); p.textContent = c.name; return p; }))')
      .replace('else if (c.demo) T.calls.examples([...T.calls.all(), { id: "try", name, client: c.id }]);', "").replace('<ul id="calls"></ul>', '<ul id="calls" hidden></ul>').replace('<h2 id="client">', '<h2 id="client" hidden>');
    expect(states(await used(rings))).toMatchObject({ add: "works", keep: "works", search: "works" });
    // One that finds neither is broken.
    const broken = await used(rings.replace("x.name.toLowerCase().includes(q)", "x.name.includes(q.toUpperCase())"));
    expect(states(broken)).toMatchObject({ search: "broken" });
  });

  it("takes the Change beside the item, not the first one on the page, and leaves Mini's own question to a person", async () => {
    const list = CALLS.replace("<h1>Calls</h1>", '<h1>Calls</h1><button id="editTeam" type="button">Change</button>');
    expect(states(await used(list))).toMatchObject({ edit: "works", remove: "works", undo: "works" });
    // A client who has calls: Mini says what goes with them before anything does.
    const asked = await used(CALLS.replace("at = T.clients.add({ name }).id;", 'T.calls.add({ name: "First call", client: at = T.clients.add({ name }).id });'));
    expect(asked.findings.find((f) => f.step === "remove")).toMatchObject({ state: "unclear", note: expect.stringContaining("Mini asked") });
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
    expect(with_.problems.filter((p) => p.code.startsWith("everyday."))).toHaveLength(1);
    expect(with_.run.steps.find((s) => s.action === "Everyday use")).toMatchObject({ ok: true, output: expect.stringContaining("Does not work: change.") });
    const without_ = await runSmoke(pass(html), { signal });
    expect(without_.everyday).toBeUndefined();
    expect(without_.run.steps.some((s) => s.action === "Everyday use")).toBe(false);
  });

  it("a frame that does not finish says nothing", async () => {
    const result = await runSmoke((seed, signal, everyday) => (everyday ? new Promise(() => {}) : pass(APP)(seed, signal)), { signal: new AbortController().signal, everyday: true, deadlineMs: 1500 });
    expect(result.everyday).toBeUndefined();
    expect(result.problems.filter((p) => p.code.startsWith("everyday."))).toEqual([]);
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
