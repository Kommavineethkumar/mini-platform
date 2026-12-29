import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type CheckCode, checkApp, type Problem, syntaxProblem } from "../src/core/app/check";
import { parseReply } from "../src/core/app/format";
import { sanitize } from "../src/core/app/sanitize";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const HEADER = { icon: "check" };

/** A small, clean app; each sample below swaps one part in. */
function doc({ style = "", body = "<main id=\"app\"></main>", script = "document.title = 'ok';" } = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
:root{--page:#f8f8fa;--accent:#6d5efc}
${style}
</style>
</head>
<body>
${body}
<script>
${script}
</script>
</body>
</html>`;
}

const codes = (problems: Problem[]) => problems.map((p) => p.code);
const run = (html: string) => checkApp(html, HEADER);
const errors = (html: string) => run(html).filter((p) => p.severity === "error");
const only = (problems: Problem[], code: CheckCode) => problems.filter((p) => p.code === code);

describe("checkApp: each code fires on a minimal sample", () => {
  it("the clean sample has no problems", () => {
    expect(run(doc())).toEqual([]);
  });

  it("html.no-script", () => {
    const html = doc().replace(/<script>[\s\S]*<\/script>/, "");
    expect(run(html)).toEqual([expect.objectContaining({ code: "html.no-script", severity: "error" })]);
  });

  it("html.no-script also fires when the only script is data", () => {
    const html = doc().replace("<script>", '<script type="application/json">');
    expect(codes(run(html))).toEqual(["html.no-script"]);
  });

  it.each([
    ["form action", { body: '<form action="/save"><button>Save</button></form>' }],
    ["formaction", { body: '<button formaction="/x">Go</button>' }],
    ["window.open", { script: "window.open('/x');" }],
    ["location =", { script: "location = '/x';" }],
    ["location.href =", { script: "window.location.href = '/x';" }],
    ["location.assign", { script: "location.assign('/x');" }],
    ["http in src=", { body: '<img src="https://example.com/a.png" alt="">' }],
    ["http in href=", { body: '<a href="http://example.com">Site</a>' }],
    ["// in src=", { body: '<img src="//cdn.example.com/a.png" alt="">' }],
    ["http in url(", { style: ".hero{background:url('https://example.com/a.png')}" }],
    ["http in @import", { style: "@import url(https://fonts.example.com/x.css);" }],
    ["http in a script src assignment", { script: "img.src = 'https://example.com/a.png';" }],
  ])("html.navigate: %s", (_name, parts) => {
    expect(codes(errors(doc(parts)))).toEqual(["html.navigate"]);
  });

  it.each([
    ["fetch(", "fetch('/api');"],
    ["window.fetch(", "window.fetch('/api');"],
    ["XMLHttpRequest", "const x = new XMLHttpRequest();"],
    ["WebSocket", "const s = new WebSocket('ws://x');"],
    ["EventSource", "const e = new EventSource('/s');"],
    ["sendBeacon", "navigator.sendBeacon('/log', '1');"],
  ])("html.network: %s", (_name, script) => {
    const found = errors(doc({ script }));
    expect(codes(found)).toEqual(["html.network"]);
    expect(found[0].message).toContain("which Mini blocks");
    expect(found[0].message).toContain("mini.fetch");
  });

  it("html.inline-handler on a markup attribute", () => {
    const found = errors(doc({ body: '<button onclick="go()">Go</button>' }));
    expect(found).toEqual([expect.objectContaining({ code: "html.inline-handler", line: 11 })]);
  });

  it.each([
    ["window.localStorage", "window.localStorage.setItem('a', '1');"],
    ["window.sessionStorage", "window.sessionStorage.getItem('a');"],
    ["indexedDB", "indexedDB.open('db');"],
  ])("html.storage: %s", (_name, script) => {
    expect(codes(errors(doc({ script })))).toEqual(["html.storage"]);
  });

  it("html.size warns over 64 KB and errors over the most an app may hold", () => {
    const filler = (kb: number) => `<p>${"x".repeat(kb * 1024)}</p>`;
    expect(run(doc({ body: filler(60) }))).toEqual([]);
    expect(run(doc({ body: filler(66) }))).toEqual([expect.objectContaining({ code: "html.size", severity: "warn" })]);
    expect(run(doc({ body: filler(150) }))).toEqual([expect.objectContaining({ code: "html.size", severity: "warn" })]);
    expect(run(doc({ body: filler(161) }))).toEqual([expect.objectContaining({ code: "html.size", severity: "error" })]);
    // A ready-made app for a team carries the script those share, and is large from 80 KB on.
    const team = (kb: number) => run(doc({ body: filler(kb), script: "function drawWhose(el) { el.hidden = true; }" })).map((p) => p.code);
    expect([team(70), team(82)]).toEqual([[], ["html.size"]]);
    // Also one that has no use for the row of names, and so goes without it.
    expect(run(doc({ body: filler(70), script: "let all = 0;\nfunction redrawAll() { all += 1; }" }))).toEqual([]);
    // One written from a spec carries the script of its kind, and is large from 58 KB on.
    const list = (kb: number) => run(doc({ body: filler(kb), script: "const DRAW = { list: drawList };\nfunction drawList(el) { el.hidden = true; }" })).map((p) => p.code);
    expect([list(52), list(58)]).toEqual([[], ["html.size"]]);
    // With a model that takes in less at once, less.
    expect(checkApp(doc({ body: filler(100) }), HEADER, [], 96 * 1024)).toEqual([expect.objectContaining({ code: "html.size", severity: "error", message: expect.stringContaining("Keep it under 96 KB") })]);
  });

  it("js.dialog warns on alert(), confirm() and prompt() in the script, not in comments or look-alikes", () => {
    const found = run(doc({ script: 'alert("hi");\nif (window.confirm("Sure?")) {}\nconst name = prompt("Name");' }));
    expect(found.map((p) => `${p.code}:${p.severity}`)).toEqual(["js.dialog:warn", "js.dialog:warn", "js.dialog:warn"]);
    expect(found[0].message).toBe('The app uses alert(), confirm() or prompt(). Use a .toast or a <dialog class="dialog"> in the page instead.');
    expect(run(doc({ script: '// alert("hi")\n/* confirm("x") */\nshow.alert("x"); myprompt("y");' }))).toEqual([]);
  });

  it("html.emoji warns on emoji in markup and script, but not on (c), (r) or tm signs", () => {
    const found = run(doc({ body: "<h1>Plants \u{1F331}</h1>", script: 'const done = "\u2705";' }));
    expect(found.map((p) => `${p.code}:${p.severity}`)).toEqual(["html.emoji:warn", "html.emoji:warn"]);
    expect(found.map((p) => p.message)).toContain('Emoji found ("\u{1F331}"). Use an inline SVG icon or words.');
    expect(run(doc({ body: "<p>\u00a9 2026 Mini\u00ae Notes\u2122</p>" }))).toEqual([]);
  });

  it("html.placeholder warns on filler text in markup and script strings", () => {
    const found = run(doc({ body: "<p>Lorem ipsum dolor</p>\n<input placeholder=\"Your text here\">", script: 'const who = "John Doe";' }));
    expect(found.map((p) => `${p.code}:${p.severity}`)).toEqual(["html.placeholder:warn", "html.placeholder:warn", "html.placeholder:warn"]);
    expect(found.map((p) => p.message)).toContain('Placeholder text found ("John Doe"). Use real, specific content.');
    expect(run(doc({ body: "<p>Items 10</p><p>Itemize</p>", script: "const johnDoes = 1; // lorem ipsum" }))).toEqual([]);
  });

  it("styles.color warns on hex and rgb outside variable definitions, with the line", () => {
    const found = run(doc({ style: ".a{color:#333}\n.b{background:rgb(1,2,3)}" }));
    expect(found).toEqual([
      expect.objectContaining({ code: "styles.color", severity: "warn", line: 7 }),
      expect.objectContaining({ code: "styles.color", severity: "warn", line: 8 }),
    ]);
  });

  it("styles.color also reads style attributes", () => {
    const found = run(doc({ body: '<p style="color:#123456">Hi</p>' }));
    expect(found).toEqual([expect.objectContaining({ code: "styles.color", line: 11 })]);
  });

  it("app.icon warns when the header icon is not a kit icon", () => {
    expect(codes(checkApp(doc(), { icon: "rocket-ship" }))).toEqual(["app.icon"]);
  });

  it("app.icon warns when the parser already left the icon out", () => {
    const parsed = parseReply(`@@APP {"name":"A","description":"B","icon":"rocket-ship"} @@END\n${doc()}`);
    if (parsed.kind !== "full") throw new Error(`expected a full reply, got ${parsed.kind}`);
    expect(parsed.header.icon).toBe("");
    expect(codes(checkApp(parsed.html, parsed.header, parsed.fixes))).toEqual(["app.icon"]);
  });

  it("js.syntax comes from the smoke frame's parse failure", () => {
    expect(syntaxProblem("Unexpected token '}'", 12)).toEqual({
      code: "js.syntax",
      severity: "error",
      line: 12,
      message: "The script has a mistake and cannot run: Unexpected token '}'.",
    });
  });
});

describe("checkApp: negatives", () => {
  it("el.onclick = in the script raises no inline-handler error", () => {
    expect(run(doc({ script: "const b = document.querySelector('button');\nb.onclick = () => {};" }))).toEqual([]);
  });

  it("a hex inside --page:#fff raises no color warning", () => {
    expect(run(doc({ style: ":root{--page:#fff;--card:#1a1a1a}" }))).toEqual([]);
  });

  it("box-shadow: rgba(…) raises no warning", () => {
    expect(run(doc({ style: ".card{box-shadow:0 1px 2px rgba(0,0,0,.08)}" }))).toEqual([]);
  });

  it("#fff, #ffffff and white raise no warning", () => {
    expect(run(doc({ style: ".a{color:#fff}.b{color:#FFFFFF}.c{color:white}" }))).toEqual([]);
  });

  it("a bare localStorage is fine", () => {
    expect(run(doc({ script: "localStorage.setItem('app:x', '1');\nsessionStorage.getItem('y');" }))).toEqual([]);
  });

  it("look-alikes raise nothing: prefetch(, store.fetch(, ==, =>, local `location` variables, content=", () => {
    const script = [
      "function prefetch() {}",
      "prefetch();",
      "store.fetch();",
      "if (location.hash == '#a') {}",
      "const location = 'Paris';",
      "const pick = (location) => location;",
    ].join("\n");
    const html = doc({ script }).replace("<meta charset", '<meta name="x" content="y"><meta charset');
    expect(run(html)).toEqual([]);
  });

  it("text that looks like code in markup, comments or styles is not read as script", () => {
    const body = '<p>Call fetch(x) or window.open( here</p>\n<!-- <button onclick="x()"> -->';
    expect(run(doc({ body, style: "/* .a{color:#333} */" }))).toEqual([]);
  });

  it("the theme bridge sanitize appends is not checked", () => {
    expect(run(sanitize(doc()).html)).toEqual([]);
  });

  it("caps repeats: one problem per line, at most 5 per code", () => {
    const script = Array.from({ length: 8 }, (_, i) => `fetch('/${i}'); fetch('/again');`).join("\n");
    expect(only(run(doc({ script })), "html.network")).toHaveLength(5);
  });
});

describe("checkApp: probe-style apps have 0 errors", () => {
  it("the E7 probe app (habit tracker), sanitised", () => {
    const { html } = sanitize(fixture("e7_base.html"));
    expect(errors(html)).toEqual([]);
  });

  it("a trimmed probe-style expense splitter, sanitised", () => {
    const app = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Split</title>
<style>
:root{--page:#f8f8fa;--card:#ffffff;--border:#e8e8ee;--text:#18181b;--muted:#71717a;--accent:#6d5efc;--shadow:0 1px 2px rgba(0,0,0,.04)}
@media (prefers-color-scheme: dark){:root{--page:#0f0f12;--card:#17171c;--text:#f4f4f5}}
body{margin:0;background:var(--page);color:var(--text);font:14px/1.5 system-ui}
.card{background:var(--card);border:1px solid var(--border);border-radius:14px;box-shadow:var(--shadow);padding:20px}
.btn{height:36px;border-radius:10px;background:var(--accent);color:#fff;border:0}
.btn:focus-visible{box-shadow:0 0 0 3px rgba(109,94,252,.3)}
.empty{color:var(--muted);text-align:center}
</style>
</head>
<body>
<main class="card">
  <form id="add"><input id="who" placeholder="Who paid?"><input id="amount" type="number"><button class="btn">Add</button></form>
  <ul id="list"></ul>
  <p class="empty" id="empty">No expenses yet.</p>
</main>
<script>
const KEY = "app:expenses";
let items = JSON.parse(localStorage.getItem(KEY) || "[]");
const list = document.getElementById("list");
function save() { localStorage.setItem(KEY, JSON.stringify(items)); }
function render() {
  list.innerHTML = "";
  document.getElementById("empty").hidden = items.length > 0;
  for (const item of items) {
    const li = document.createElement("li");
    li.textContent = item.who + ": " + item.amount.toFixed(2);
    const del = document.createElement("button");
    del.textContent = "Remove";
    del.onclick = () => { if (confirm("Remove this expense?")) { items = items.filter((x) => x !== item); save(); render(); } };
    li.append(del);
    list.append(li);
  }
}
document.getElementById("add").addEventListener("submit", (e) => {
  e.preventDefault();
  const amount = Number(document.getElementById("amount").value);
  if (!amount) return;
  items.push({ who: document.getElementById("who").value || "Someone", amount });
  save();
  render();
});
render();
</script>
</body>
</html>`;
    const found = run(sanitize(app).html);
    expect(found.filter((p) => p.severity === "error")).toEqual([]);
    // Its confirm() is a polish finding, not an error.
    expect(found.map((p) => `${p.code}:${p.severity}`)).toEqual(["js.dialog:warn"]);
  });
});
