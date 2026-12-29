// The same records as a list, on a board and on a calendar (docs/design/builder-app-kit.md, "List, board and calendar"). An app that
// lists records calls `recordViews` once at each redraw, after drawing its own list. Which ways there are comes from the table: a
// choice that says how far something is makes a board, a date makes a calendar. Moving a record in either changes it, with Undo
// (blocks.ts `board`, `month`). A field is known by its name in the languages that name fields in Latin letters. Where there is only one way, no switch shows. A saved view (views.ts) keeps the way too: the finder
// reads and sets it with `miniWay` and hears of a change by the page's "mini-way". The rules for blocks are in blocks.ts.
// Pure: no DOM at module level, no Preact.

const r = String.raw;

const css = JSON.stringify(
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  "[data-mini-off]{display:none!important}.mk-ways{display:grid;gap:12px;min-width:0}.mk-ways[hidden],.mk-ways>[hidden]{display:none}.mk-ways>.mk-pick{justify-self:start}.mk-ways>.mk-undated{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}.mk-undated .button{min-height:32px;max-width:220px;padding:0 8px;font-size:12px}.mk-undated .button>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
);

export const WAYS_PARTS: Readonly<Record<string, string>> = {
  // With view, "to" is what a saved view asks for: it holds until the view is left, and the person's own way is there again.
  miniWay: r`function miniWay(table, to, view) {
  const all = miniWay.all = miniWay.all || {}, held = miniWay.held = miniWay.held || {}, where = "app:way:" + table;
  if (view) {
    delete all[table];
    held[table] = Boolean(to);
  }
  if (to) {
    all[table] = to;
    if (!held[table]) try { localStorage.setItem(where, JSON.stringify(to)); } catch {}
  }
  if (!(table in all)) try { all[table] = String(JSON.parse(localStorage.getItem(where)) || ""); } catch { all[table] = ""; }
  return all[table];
}`,
};

export const WAYS_BLOCKS: Readonly<Record<string, string>> = {
  recordViews: r`function recordViews(el, tableName, options) {
  miniCss("ways", ${css});
  const s = miniSpec(tableName), o = options || {}, table = mini.table(s.key), records = o.records || table.all(), can = (what, id) => !mini.can || mini.can(what, s.key, id);
  const field = (said, type, first, never) => {
    if (said !== undefined) {
      const f = s.fields.find((x) => x.name === said);
      if (said && !(f && type.test(f.type))) throw new Error('The table "' + s.key + '" has no ' + (type.test("choice") ? "choice" : "date") + ' called "' + said + '".');
      return f;
    }
    const some = s.fields.filter((x) => x.shown && type.test(x.type));
    return some.find((x) => first.test(x.name)) || (never && some.find((x) => !never.test(x.name)));
  };
  const by = field(o.by, /^choice$/, /stage|status|state$|progress|phase|step|etap|estado|situa|stato$|fase$|statut|avancement|stadium|fortschritt|durum|asama|tahap/i), date = field(o.date, /^date(time)?$/, /due|deadline|when|start|visit|^(date|day|on|datum|tag|fecha|data|d[ií]a|jour|giorno|dag|tarih)$|f(ae|ä)llig|termin|frist|beginn|venc|vto$|plazo|limite|inicio|inizio|prazo|scaden|echeance|debut|verval|tanggal/i, /birth|born|creat|added|updat|chang|done|finish|clos|end|until|geburt|erstell|bis$|naci|naiss|nasci|crea|cree|cria|fin[ei]?$|fim$|hasta|dogum/i);
  const end = date && field(o.end, /^date(time)?$/, /start|from|begin|inicio|inizio|debut|desde/i.test(date.name) ? /^(end|until|till|to|finish|last|bis|hasta)|(fin|fine|fim|ende)$/i : /^$/);
  const names = { list: "List", board: "Board", month: "Calendar" }, ways = [o.list && "list", by && "board", date && "month"].filter(Boolean), first = o.first === "calendar" ? "month" : o.first, start = ways.includes(first) ? first : ways[0], kept = miniWay(s.key);
  const way = !table.all().length ? "list" : ways.includes(kept) ? kept : start;
  for (const n of [].concat(o.list || [])) {
    // A long list has its "Show more" beside it.
    const long = n.miniList || [...(n.tBodies || [])].map((x) => x.miniList).find(Boolean);
    for (const x of [n, long && long.more]) if (x) x.toggleAttribute("data-mini-off", way !== "list");
  }
  if (!el.miniWays) {
    el.classList.add("mk-ways");
    // The switch belongs above the list, wherever the page has the div.
    const own = [].concat(o.list || [])[0];
    if (own && own.parentNode === el.parentNode && own.compareDocumentPosition(el) & 4) own.before(el);
    el.append(...(el.miniWays = [miniEl("div"), miniEl("div"), miniEl("div", "mk-undated"), miniEl("div", "panel")]));
  }
  const [pick, lanes, more, cal] = el.miniWays, title = o.title || ((x) => String(x[s.title] || "")), open = o.onOpen || ((id) => editor(s.key, table.get(id)));
  el.hidden = !table.all().length || (ways.length < 2 && way === "list");
  pick.hidden = ways.length < 2;
  lanes.hidden = way !== "board";
  cal.hidden = more.hidden = way !== "month";
  for (const n of [lanes, cal]) if (n.hidden) n.replaceChildren();
  if (el.hidden) return;
  if (ways.length > 1) picker(pick, { options: ways.map((w) => names[w]), value: names[way], label: "Show as", onPick: (v) => {
    const to = ways.find((w) => names[w] === v);
    miniWay(s.key, to === start ? "first" : to);
    recordViews(el, tableName, options);
    document.dispatchEvent(new Event("mini-way"));
  } });
  const put = o.onMove || ((id, values) => table.update(id, values)), fixed = (x) => !can("edit", x.id);
  const said = (k) => new Date(k.slice(0, 7) + "-" + (k.slice(8, 10) || "01") + "T12:00").toLocaleDateString(undefined, k.length > 7 ? { month: "short", day: "numeric" } : { month: "long", year: "numeric" });
  if (way === "board") board(lanes, {
    columns: by.more.split("|").map((x) => x.trim()).filter(Boolean), records, by: by.name, title, fixed, empty: o.empty, onOpen: open,
    sub: o.sub || ((x) => (date && miniDay(x[date.name]) ? said(miniDay(x[date.name])) : "")),
    onMove: (id, to) => put(id, { [by.name]: to }),
  });
  if (way !== "month") return;
  const from = (x) => miniDay(x[date.name]).slice(0, 7), until = (x) => (end && miniDay(x[end.name]).slice(0, 7)) || from(x);
  const rest = () => {
    const at = cal.miniMonth.at, dated = records.filter(from), none = records.filter((x) => !from(x)), out = [], away = !dated.some((x) => from(x) <= at && until(x) >= at) && dated.map(from).sort();
    const button = (text, key, run) => {
      const b = miniEl("button", "button quiet", null, { type: "button", "data-k": key, title: text });
      b.append(miniEl("span", "", text));
      b.addEventListener("click", run);
      return b;
    };
    const to = away && (away.find((m) => m > at) || away.pop());
    if (to) out.push(button("Go to " + said(to), "go", () => { cal.miniMonth.at = to; cal.miniMonth.draw(); rest(); cal.querySelector("button").focus(); }));
    if (none.length) out.push(miniEl("span", "sub", "No date:"), ...none.slice(0, el.miniAll ? none.length : 5).map((x) => button(title(x) || "Untitled", "n:" + x.id, () => open(x.id))));
    if (none.length > 5) out.push(button(el.miniAll ? "Show fewer" : none.length - 5 + " more", "all", () => { el.miniAll = !el.miniAll; rest(); }));
    miniKeep(more, () => more.replaceChildren(...out));
    more.hidden = !out.length;
  };
  month(cal, {
    records, date: date.name, end: end && end.name, title, fixed, onOpen: open, onMonth: rest,
    onMove: put,
    onDay: can("add") && (o.onDay || ((day) => editor(s.key, { [date.name]: date.type === "date" ? day : day + "T09:00" }))),
  });
  rest();
}`,
};

export const WAYS_NEEDS: Readonly<Record<string, readonly string[]>> = {
  recordViews: ["miniEl", "miniCss", "miniKeep", "miniSpec", "miniDay", "miniWay", "picker", "board", "month", "editor"],
};

/** How the model calls it (look.ts `HELPER_SIGNATURES`). */
export const WAYS_SIGNATURE = 'recordViews(div, "leads", { records: found.apply(leads.all()), list: document.getElementById("items"), by: "stage", date: "followUp" }), after your own list at each redraw: the same records also as a board and a calendar, under a switch it draws, with moves, Undo, opening and adding built in. Leave out by or date where there is none; optional: end: "until", sub: (r) => r.owner, first: "board". Use it, not board or month, for records that also have a list';
