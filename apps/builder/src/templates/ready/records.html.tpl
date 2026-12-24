<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__NAME__</title>
<style>
.row{flex:1 1 200px;min-width:0;display:grid;gap:2px;padding:4px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}
.row:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.row strong{font-weight:600;overflow-wrap:anywhere}
.row .sub{overflow-wrap:anywhere}
.row:hover strong{text-decoration:underline}
.done strong{color:var(--muted);text-decoration:line-through}
.due{white-space:nowrap}
.late{color:var(--danger)}
.tick{appearance:none;flex:none;width:28px;height:28px;margin:0;border:5px solid var(--card);border-radius:8px;background:var(--card);outline:1.5px solid var(--muted);outline-offset:-4px;cursor:pointer}
.tick:checked{background:var(--accent);outline-color:var(--accent)}
.tick:focus-visible{outline:2px solid var(--accent);outline-offset:0}
#editor-title{margin-bottom:14px}
.actions{justify-content:flex-end;margin-top:16px}
</style>
</head>
<body>
<main class="page">
  <header class="toolbar"><h1 class="grow">__NAME__</h1><button class="button primary" id="add"></button></header>
  <nav class="view-tabs" role="tablist" aria-label="Show" id="tabs"></nav>
  <section class="panel">
    <input class="field" type="search" id="find" placeholder="Search" aria-label="Search">
    <ul class="list" id="items"></ul>
    <div class="empty" id="empty" hidden><h2 id="empty-title"></h2><p id="empty-help"></p></div>
  </section>
</main>
<dialog class="dialog" id="editor" aria-labelledby="editor-title">
  <form id="form" novalidate>
    <h2 id="editor-title"></h2>
    <div class="form-grid" id="fields"></div>
    <p class="form-error" id="error" role="alert" hidden></p>
    <div class="toolbar actions">
      <button class="button danger" type="button" id="remove">Remove</button>
      <button class="button quiet" type="button" id="cancel">Cancel</button>
      <button class="button primary" type="submit">Save</button>
    </div>
  </form>
</dialog>
<div class="toast" id="toast" role="status"><span id="toast-text"></span><button type="button" id="undo">Undo</button></div>
<script type="application/json" data-mini-tables>
__TABLES__
</script>
<script>
const APP = __APP__;
const $ = (id) => document.getElementById(id);
const table = mini.table(APP.table);
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };
const dayFrom = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };
const asDay = (text) => new Date(text + "T12:00:00");
const dayText = (text) => new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(asDay(text));
let shown = "open";
let editing = null;
let undoRecord = null;
let toastTimer = 0;

const isDone = (r) => APP.done.includes(r[APP.status]);
const isLate = (r) => !!APP.due && !isDone(r) && !!r[APP.due] && r[APP.due] < today();
const byDue = (a, b) => String((APP.due && a[APP.due]) || "9999").localeCompare(String((APP.due && b[APP.due]) || "9999")) || b.createdAt - a.createdAt;
const words = (r) => APP.fields.map((f) => String(r[f.key] ?? "")).join(" ").toLowerCase();

function matching() {
  const q = $("find").value.trim().toLowerCase();
  return table.all()
    .filter((r) => (shown === "open" ? !isDone(r) : shown === "done" ? isDone(r) : true))
    .filter((r) => q.split(/\s+/).every((w) => words(r).includes(w)))
    .sort(byDue);
}

function detailOf(r) {
  const parts = APP.show.map((key) => {
    const v = r[key];
    if (!v) return "";
    const f = APP.fields.find((x) => x.key === key);
    return f && f.type === "date" ? dayText(v) : String(v);
  });
  return parts.filter(Boolean).join(" · ");
}

function rowOf(r) {
  const li = document.createElement("li");
  li.className = isDone(r) ? "item done" : "item";
  const tick = document.createElement("input");
  tick.type = "checkbox";
  tick.className = "tick";
  tick.checked = isDone(r);
  tick.setAttribute("aria-label", (isDone(r) ? "Open again: " : APP.doneVerb + ": ") + r[APP.title]);
  tick.addEventListener("change", () => { table.update(r.id, { [APP.status]: tick.checked ? APP.done[0] : APP.first }); });
  const open = document.createElement("button");
  open.type = "button";
  open.className = "row";
  const name = document.createElement("strong");
  name.textContent = r[APP.title];
  const sub = document.createElement("span");
  sub.className = "sub";
  sub.textContent = detailOf(r);
  open.append(name, sub);
  open.addEventListener("click", () => edit(r.id));
  li.append(tick, open);
  if (APP.due && r[APP.due]) {
    const due = document.createElement("span");
    due.className = isLate(r) ? "sub due late" : "sub due";
    due.textContent = isLate(r) ? "Late, " + dayText(r[APP.due]) : r[APP.due] === today() ? "Today" : dayText(r[APP.due]);
    li.append(due);
  }
  const tag = document.createElement("span");
  tag.className = "tag";
  tag.textContent = r[APP.status];
  li.append(tag);
  return li;
}

function renderTabs() {
  const all = table.all();
  const counts = { open: all.filter((r) => !isDone(r)).length, done: all.filter(isDone).length, all: all.length };
  $("tabs").replaceChildren(...APP.tabs.map(([id, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(shown === id));
    b.textContent = label + " " + counts[id];
    b.addEventListener("click", () => { shown = id; render(); });
    return b;
  }));
}

function saveWidget() {
  const mine = table.all().filter((r) => !r.demo && !isDone(r)).sort(byDue).slice(0, 5);
  localStorage.setItem("app:widget", JSON.stringify(mine.length
    ? { label: APP.widget, items: mine.map((r) => ({ title: r[APP.title], subtitle: APP.due && r[APP.due] ? (isLate(r) ? "Late" : dayText(r[APP.due])) : detailOf(r), ...(isLate(r) ? { tint: "danger" } : {}) })) }
    : { value: 0, label: APP.widget }));
}

function render() {
  const list = matching();
  renderTabs();
  $("items").replaceChildren(...list.map(rowOf));
  $("empty").hidden = list.length > 0;
  const searching = $("find").value.trim() !== "";
  $("empty-title").textContent = searching ? "Nothing matches" : shown === "done" ? "Nothing here yet" : APP.emptyTitle;
  $("empty-help").textContent = searching ? "Try fewer words." : APP.emptyHelp;
  saveWidget();
}

function fieldOf(f, value) {
  const label = document.createElement("label");
  label.className = f.type === "long" || f.key === APP.title ? "label whole" : "label";
  label.append(f.label);
  let input;
  if (f.type === "choice") {
    input = document.createElement("select");
    for (const o of f.options) { const opt = document.createElement("option"); opt.textContent = o; opt.value = o; input.append(opt); }
  } else if (f.type === "long") {
    input = document.createElement("textarea");
    input.rows = 3;
  } else {
    input = document.createElement("input");
    input.type = f.type === "date" ? "date" : "text";
  }
  input.className = "field";
  input.name = f.key;
  input.value = value ?? (f.type === "choice" ? f.options[0] : "");
  label.append(input);
  return label;
}

function edit(id) {
  editing = id ? table.get(id) : null;
  $("editor-title").textContent = editing ? "Change this " + APP.one : APP.add;
  $("fields").replaceChildren(...APP.fields.map((f) => fieldOf(f, editing ? editing[f.key] : undefined)));
  $("remove").hidden = !editing;
  $("error").hidden = true;
  $("editor").showModal();
  $("fields").querySelector(".field").focus();
}

function toast(text, record) {
  undoRecord = record;
  $("toast-text").textContent = text;
  $("undo").hidden = !record;
  $("toast").setAttribute("data-open", "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").removeAttribute("data-open"), 6000);
}

$("add").textContent = APP.add;
$("add").addEventListener("click", () => edit(null));
$("find").addEventListener("input", render);
$("cancel").addEventListener("click", () => $("editor").close());
$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const values = Object.fromEntries(APP.fields.map((f) => [f.key, $("form").elements[f.key].value.trim()]));
  try {
    if (!values[APP.title]) throw new Error("Fill in “" + APP.fields[0].label + "” first.");
    if (editing) table.update(editing.id, values, editing); else table.add(values);
    $("editor").close();
  } catch (err) {
    $("error").textContent = err.message;
    $("error").hidden = false;
  }
});
$("remove").addEventListener("click", () => {
  if (!editing) return;
  const gone = table.remove(editing.id);
  $("editor").close();
  toast("Removed", gone);
});
$("undo").addEventListener("click", () => {
  if (undoRecord) table.restore(undoRecord);
  undoRecord = null;
  $("toast").removeAttribute("data-open");
});

table.examples(APP.examples.map((x) => (APP.due && typeof x.inDays === "number" ? { ...x.values, [APP.due]: dayFrom(x.inDays) } : x.values)));
table.onChange(render);
render();
</script>
</body>
</html>
