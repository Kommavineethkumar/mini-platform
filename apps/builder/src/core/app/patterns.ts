// Examples by use case (plan first). A model that writes a whole app in one pass does better with the right skeleton in
// front of it. Each pattern here is a short, original sketch of one kind of app: the shape of its data, the one render
// function, and how events are wired. They are not apps: no markup, no styles, a few hundred bytes each. `pickPatterns`
// chooses the one or two that fit the request and its brief; `createMessages` adds them only while they fit the token
// budget, and drops them before it cuts the brief.
// Pure: no DOM, no Preact.

export interface Pattern {
  id: string;
  /** What kind of app the sketch is for, as the builder model reads it. */
  title: string;
  /** Words in a request or a brief that point at this kind of app. */
  words: RegExp;
  sketch: string;
}

export const PATTERNS: readonly Pattern[] = [
  {
    id: "list",
    title: "Tracker or list (things added, ticked, changed, removed)",
    words: /\b(track(er|ing)?|lists?|to-?dos?|tasks?|habits?|checklists?|shopping|grocer(y|ies)|inventory|collection|reading|books?|wishlist|contacts?|plants?|chores?)\b/gi,
    sketch: `let items = load("app:items", []); // [{id, text, done, at}]
function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function save() { try { localStorage.setItem("app:items", JSON.stringify(items)); } catch {} render(); }
function render() { list.replaceChildren(...visible().map(row)); empty.hidden = items.length > 0; count.textContent = left(); }
function row(it) { /* build <li> with textContent; tick, edit in place, delete buttons carry data-id */ }
form.addEventListener("submit", (e) => { e.preventDefault(); const text = input.value.trim(); if (!text) return;
  items.push({ id: crypto.randomUUID(), text, done: false, at: Date.now() }); input.value = ""; save(); });
list.addEventListener("click", (e) => { const id = e.target.closest("[data-id]")?.dataset.id; /* one listener for every row */ });
render();`,
  },
  {
    id: "board",
    title: "Board (cards that move between columns)",
    words: /\b(boards?|kanban|columns?|stages?|pipeline|cards?|swimlanes?|backlog|roadmap|drag)\b/gi,
    sketch: `const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
let cards = load("app:cards", []); // [{id, title, col, order}]
function render() { for (const c of COLUMNS) { const el = columnEl(c.id); const mine = cards.filter((k) => k.col === c.id).sort((a, b) => a.order - b.order);
  el.replaceChildren(...mine.map(cardEl)); countEl(c.id).textContent = mine.length; } }
function move(id, col) { const card = cards.find((k) => k.id === id); if (!card) return; card.col = col; card.order = Date.now(); save(); }
// Drag: cardEl sets draggable=true and dataTransfer.setData("text/plain", id) on dragstart; each column handles
// dragover (preventDefault) and drop (move(id, col)). Every card also has visible "Move left" / "Move right" buttons,
// so the board works from the keyboard and on touch.`,
  },
  {
    id: "calculator",
    title: "Calculator or converter (inputs in, one result out)",
    words: /\b(calculat(e|or|ors|ion)|convert(er|ers|s)?|conversion|split|tip|loan|mortgage|interest|bmi|budget|percent(age)?|units?|currency|estimate|estimator|price|cost)\b/gi,
    sketch: `const fields = { amount: 0, rate: 0 }; // one entry per input; saved under "app:inputs"
function read() { for (const k in fields) fields[k] = Number(document.getElementById(k).value) || 0; }
function compute(f) { /* the ONE place the maths lives; returns { result, parts } and never NaN (guard zero and empty) */ }
function render() { const out = compute(fields); result.textContent = format(out.result); /* fill the breakdown rows from out.parts */ }
const format = (n) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n);
document.querySelector("form").addEventListener("input", () => { read(); save(); render(); }); // live, no Calculate button needed
restore(); render(); // put saved values back into the inputs first`,
  },
  {
    id: "timer",
    title: "Timer (counts down or up, survives a reopen)",
    words: /\b(timers?|countdown|stopwatch|pomodoro|focus|intervals?|alarms?|remind(er|ers)?|breaks?|workouts?|sessions?)\b/gi,
    sketch: `let state = load("app:timer", { endsAt: 0, left: 1500000, running: false }); // times in ms; keep the END time, not a tick count
let tick = 0;
function start() { state.endsAt = Date.now() + state.left; state.running = true; save(); loop(); }
function pause() { state.left = Math.max(0, state.endsAt - Date.now()); state.running = false; clearInterval(tick); save(); }
function loop() { clearInterval(tick); tick = setInterval(step, 250); step(); }
function step() { const left = state.running ? Math.max(0, state.endsAt - Date.now()) : state.left; clock.textContent = mmss(left);
  if (state.running && left === 0) { state.running = false; state.left = 0; clearInterval(tick); save(); finished(); } }
function finished() { if (typeof mini !== "undefined" && mini.notify) mini.notify("Time is up"); /* and log the session */ }
if (state.running) loop(); else step(); // on start: a timer that ran out while closed shows as finished`,
  },
  {
    id: "log",
    title: "Form and log (entries with a date, newest first)",
    words: /\b(logs?|journal|diary|entries|entry|expenses?|spending|mood|workouts?|meals?|water|weight|sleep|notes?|records?|mileage|symptoms?|history)\b/gi,
    sketch: `let entries = load("app:entries", []); // [{id, date: "2025-01-31", amount, category, note}]
const today = () => new Date().toLocaleDateString("en-CA"); // yyyy-mm-dd for <input type="date">
function add(data) { const amount = Number(data.amount); if (!data.date || !(amount > 0)) return showError("Enter a date and an amount.");
  entries.push({ id: crypto.randomUUID(), ...data, amount }); save(); form.reset(); dateInput.value = today(); }
function shown() { return entries.filter(matchesFilter).sort((a, b) => b.date.localeCompare(a.date)); }
function totals(list) { /* the ONE function for every sum: { all, byCategory, thisMonth } */ }
function render() { const list = shown(); log.replaceChildren(...groupByDate(list).map(dayEl)); fillTotals(totals(list)); empty.hidden = entries.length > 0; }
form.addEventListener("submit", (e) => { e.preventDefault(); add(Object.fromEntries(new FormData(form))); });
filter.addEventListener("change", render);`,
  },
  {
    id: "dashboard",
    title: "Dashboard with a hand-drawn chart (numbers summed up, drawn as inline SVG)",
    words: /\b(dashboards?|charts?|graphs?|stats|statistics|trends?|progress|summary|overview|reports?|analytics|weekly|monthly|streaks?)\b/gi,
    sketch: `function summary(rows) { /* the ONE function for the tiles: { total, average, best, byDay: [{ label, value }] } */ }
function tile(label, value) { /* a small card: the number large, the label muted under it */ }
function barChart(points, w = 320, h = 120) { const NS = "http://www.w3.org/2000/svg"; const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", \`0 0 \${w} \${h}\`); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "Chart of " + points.length + " values");
  const max = Math.max(1, ...points.map((p) => p.value)); const bw = w / points.length;
  points.forEach((p, i) => { const r = document.createElementNS(NS, "rect"); const bh = (p.value / max) * (h - 20);
    r.setAttribute("x", i * bw + 4); r.setAttribute("y", h - 16 - bh); r.setAttribute("width", bw - 8); r.setAttribute("height", bh);
    r.setAttribute("rx", 4); r.setAttribute("fill", "var(--accent)"); svg.append(r); /* plus a <text> label under each bar, fill var(--muted) */ });
  return svg; }
function render() { const s = summary(rows); tiles.replaceChildren(tile("Total", s.total), tile("Average", s.average));
  chart.replaceChildren(s.byDay.length ? barChart(s.byDay) : emptyState()); } // no data: the empty state, never an empty chart`,
  },
];

/** The most patterns sent with one build prompt. */
export const MAX_PATTERNS = 2;

function hits(words: RegExp, text: string): number {
  return new Set((text.match(words) ?? []).map((w) => w.toLowerCase())).size;
}

/**
 * The patterns that fit this app, best first, at most `MAX_PATTERNS`. The person's own words count three times what the
 * brief's do, since a brief mentions many things in passing. A second pattern is kept only when it is a real match of its
 * own (named in the request, or at least half as strong as the first). None when nothing matches.
 */
export function pickPatterns(request: string, brief = ""): Pattern[] {
  const scored = PATTERNS.map((pattern, i) => {
    const asked = hits(pattern.words, request);
    return { pattern, i, asked, score: asked * 3 + Math.min(hits(pattern.words, brief), 3) };
  })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const [first, second] = scored;
  if (!first) return [];
  return second && (second.asked > 0 || second.score * 2 >= first.score) ? [first.pattern, second.pattern] : [first.pattern];
}

/** A pattern as it is written into the build prompt. */
export function patternText(pattern: Pattern): string {
  return `PATTERN: ${pattern.title}\n${pattern.sketch}`;
}
