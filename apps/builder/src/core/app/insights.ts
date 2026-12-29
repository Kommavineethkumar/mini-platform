// What an app's records add up to (docs/design/builder-app-kit.md, "Insights"): how many there were in a stretch of time and what they
// came to, next to the stretch before it, how that went, and how it splits by stage, person or kind. An app calls `insights` once
// for each redraw of its view of totals, and every number in it opens the records behind it. Models left such a view out, or wrote one with
// numbers that did not add up, so Mini supplies it, as it does the board and the calendar. The rules for blocks are in blocks.ts.
// The stretches end today and are as long as the one before each, so a month that has only begun is never held against a whole one.
// Pure: no DOM at module level, no Preact.

const r = String.raw;

const css = JSON.stringify(
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mk-in-all{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,max(260px,(100% - 16px*(var(--n,1) - 1))/var(--n,1))),1fr));gap:16px;align-items:stretch}.mk-in-all>.whole{grid-column:1/-1}.mk-in-all>.toolbar{min-width:0}.mk-figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));gap:16px 24px}.mk-figs>div{display:grid;gap:2px;align-content:start;min-width:0}.mk-figs strong{font-size:28px;line-height:1.2;font-weight:650;overflow-wrap:anywhere}.mk-by{display:grid;gap:2px;margin:0 -8px;padding:0;list-style:none}.mk-by button{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;width:100%;padding:8px;border:0;border-radius:var(--r-control,10px);background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}.mk-by button:hover{background:color-mix(in srgb,var(--accent) 6%,transparent)}.mk-by button>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mk-by i{grid-column:1/-1;display:block;height:8px;border-radius:99px;background:var(--accent-light,var(--accent-soft));overflow:hidden}.mk-by i::before{content:\"\";display:block;height:100%;width:var(--w);border-radius:inherit;background:var(--accent-strong,var(--accent))}",
);

export const INSIGHTS_BLOCKS: Readonly<Record<string, string>> = {
  insights: r`function insights(el, tableName, options) {
  miniCss("insights", ${css});
  const s = miniSpec(tableName), o = options || {}, table = mini.table(s.key), all = o.records || table.all(), names = [].concat(o.by || []), sums = [].concat(o.sum || []);
  for (const n of names.concat(sums, o.date || [])) if (n !== "createdAt" && !s.fields.some((f) => f.name === n)) throw new Error('The table "' + s.key + '" has no field called "' + n + '".');
  const field = (n) => s.fields.find((f) => f.name === n), said = s.all[s.key], many = said.many || s.key, where = "app:insights:" + s.key, money = o.format || ((v) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(v)), plain = new Intl.NumberFormat();
  const spans = [["7 days", 7], ["30 days", 30], ["3 months", 91], ["All", 0]];
  let kept = "";
  try { kept = String(JSON.parse(localStorage.getItem(where)) || ""); } catch {}
  const span = spans.find((x) => String(x[1]) === kept) || spans[1], long = span[1];
  const ago = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return miniDay(d); };
  const today = ago(0), day = (x) => miniDay(x[o.date || "createdAt"] || (o.date ? "" : new Date())), within = (from, to) => all.filter((x) => { const d = day(x); return d && d >= from && d <= to; });
  const now = long ? within(ago(long - 1), today) : all, was = long ? within(ago(2 * long - 1), ago(long)) : null;
  const add = (list, n) => list.reduce((t, x) => t + (Number(x[n]) || 0), 0), of = (list) => sums[0] ? add(list, sums[0]) : list.length, show = (v) => sums[0] ? money(v) : plain.format(v);
  const label = (n) => { const f = field(n); return f ? f.label : n; }, cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const figures = [[cap(many), (l) => l.length, (v) => plain.format(v)]].concat(sums.map((n) => [label(n), (l) => add(l, n), money]));
  if (sums[0]) figures.push(["Average", (l) => { const has = l.filter((x) => typeof x[sums[0]] === "number"); return has.length ? add(has, sums[0]) / has.length : 0; }, money]);
  const keysOf = (x, f) => {
    const v = x[f.name];
    if (f.type === "yesno") return [v ? "Yes" : "No"];
    if (f.type === "list") return v && v.length ? v : [""];
    if (f.type === "link") { const to = v && mini.table(f.more).get(v); return [to ? String(to[miniSpec(f.more).title] || "Untitled") : ""]; }
    if (f.type === "record") return [v ? v.name : ""];
    return [v === null || v === undefined ? "" : String(v)];
  };
  const behind = (title, list) => {
    const box = miniEl("dialog", "dialog", null, { "aria-label": title }), rows = miniEl("ul", "list"), foot = miniEl("div", "toolbar"), close = miniEl("button", "button", "Close", { type: "button" });
    for (const x of [...list].sort((a, b) => (day(b) > day(a) ? 1 : -1)).slice(0, 100)) {
      const li = miniEl("li", "item"), b = miniEl("button", "button quiet grow", String(x[s.title] || "Untitled"), { type: "button" });
      b.style.justifyContent = "flex-start";
      b.addEventListener("click", () => { box.close(); if (o.onOpen) o.onOpen(x.id); else editor(s.key, table.get(x.id)); });
      li.append(b);
      if (sums[0] && typeof x[sums[0]] === "number") li.append(miniEl("span", "sub digits", money(x[sums[0]])));
      rows.append(li);
    }
    foot.append(miniEl("span", "grow"), close);
    box.append(miniEl("h2", "", title), rows, foot);
    close.addEventListener("click", () => box.close());
    box.addEventListener("close", () => box.remove());
    document.body.append(box);
    box.showModal();
  };
  const top = miniEl("div", "toolbar whole"), pick = miniEl("div"), figs = miniEl("section", "panel whole mk-figs"), time = miniEl("section", "panel whole"), graph = miniEl("div");
  top.append(pick, miniEl("span", "grow"));
  if (mini.print) {
    const print = miniEl("button", "button", "Print", { type: "button", "data-no-print": "", "data-k": "print" });
    print.addEventListener("click", () => mini.print(el, cap(many)));
    top.append(print);
  }
  for (const [name, get, say] of figures) {
    const box = miniEl("div"), v = get(now), old = was ? get(was) : 0;
    box.append(miniEl("span", "sub", name), miniEl("strong", "digits", say(v)));
    if (was) box.append(miniEl("span", "sub digits", "Before: " + say(old)));
    figs.append(box);
  }
  const rows = [], put = (from, to, text) => rows.push({ label: text, value: of(now.filter((x) => day(x) >= from && day(x) <= to)) }), at = (k) => new Date(k + "T12:00");
  if (long) {
    const step = long > 60 ? 7 : 1;
    for (let i = long - step; i >= 0; i -= step) put(ago(i + step - 1), ago(i), at(ago(i + step - 1)).toLocaleDateString(undefined, long === 7 ? { weekday: "short" } : { month: "short", day: "numeric" }));
  } else {
    const days = now.map(day).filter(Boolean).sort(), last = days[days.length - 1] || today, d = at(last.slice(0, 7) + "-01"), first = days[0] || today;
    for (let i = 0; i < 24 && miniDay(d).slice(0, 7) >= first.slice(0, 7); i++, d.setMonth(d.getMonth() - 1)) {
      const m = miniDay(d).slice(0, 7);
      put(m + "-01", m + "-31", d.toLocaleDateString(undefined, { month: "short", year: i > 10 || first.slice(0, 4) !== last.slice(0, 4) ? "2-digit" : undefined }));
    }
    rows.reverse();
  }
  time.append(miniEl("h2", "", sums[0] ? label(sums[0]) : cap(many)), graph);
  const parts = names.map((n) => {
    const f = field(n), box = miniEl("section", "panel"), list = miniEl("ul", "mk-by"), groups = new Map();
    for (const x of now) for (const k of keysOf(x, f)) groups.set(k, (groups.get(k) || []).concat(x));
    const order = f.type === "choice" ? f.more.split("|").map((x) => x.trim()) : [], sorted = [...groups].sort((a, b) => (order.length ? order.indexOf(a[0]) - order.indexOf(b[0]) : of(b[1]) - of(a[1]))), shown = order.length ? sorted : sorted.slice(0, 8), most = Math.max(1e-9, ...shown.map((x) => of(x[1])));
    for (const [k, got] of shown) {
      const li = miniEl("li"), text = k || "Not set", b = miniEl("button", "", null, { type: "button", "data-k": n + ":" + k }), bar = miniEl("i", "", null, { "aria-hidden": "true" });
      bar.style.setProperty("--w", Math.max(0, of(got) / most * 100) + "%");
      b.append(miniEl("span", "", text), miniEl("strong", "digits", show(of(got))), bar);
      b.addEventListener("click", () => { if (o.onPick) o.onPick(n, k, got); else behind(text, got); });
      li.append(b);
      list.append(li);
    }
    box.append(miniEl("h2", "", f.label), shown.length ? list : miniEl("p", "sub", "Nothing to show yet"));
    return box;
  });
  miniKeep(el, () => { el.classList.add("mk-in-all"); el.style.setProperty("--n", Math.max(1, Math.min(3, parts.length))); el.replaceChildren(top, figs, time, ...parts); });
  picker(pick, { options: spans.map((x) => x[0]), value: span[0], label: "Show", onPick: (v) => {
    try { localStorage.setItem(where, JSON.stringify(String(spans.find((x) => x[0] === v)[1]))); } catch {}
    insights(el, tableName, options);
    const on = pick.isConnected ? null : el.querySelector("[aria-checked=true]");
    if (on) on.focus();
  } });
  chart(graph, { rows, kind: rows.length > 31 ? "line" : "bars", format: show, label: sums[0] ? label(sums[0]) : cap(many) });
}`,
};

export const INSIGHTS_NEEDS: Readonly<Record<string, readonly string[]>> = {
  insights: ["miniEl", "miniCss", "miniKeep", "miniSpec", "miniDay", "picker", "chart", "editor"],
};

/** How the model calls it (look.ts `HELPER_SIGNATURES`). */
export const INSIGHTS_SIGNATURE = 'insights(div, "leads", { by: ["stage", "owner"], date: "closedOn", sum: "value", format: money }): a whole view of totals in cards of its own: 7 days, 30 days, 3 months or all, each figure beside the stretch before, the course over time, a bar list for each field in by that opens its records, and Print. date: the day it happened (left out: the day it was added); sum: a number field, or left out to count';
