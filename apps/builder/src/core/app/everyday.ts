// Everyday use of an app that keeps records: adding, changing and removing one in a dialog with Undo, and finding one again in a long
// list. People expect both of every such app and seldom ask for them, so Mini supplies tested blocks (`editor`, `finder`; the rules
// for blocks are in blocks.ts) and tells the model once when to use them (`EVERYDAY_TEXT`). What the finished app really does is
// tried out by flows.ts. Pure: no DOM at module level, no Preact.

const r = String.raw;

/** Pieces the two blocks share. */
export const EVERYDAY_PARTS: Readonly<Record<string, string>> = {
  miniSpec: r`function miniSpec(name) {
  const said = document.querySelector("script[data-mini-tables]"), text = said ? said.textContent : "{}", kept = miniSpec.kept = miniSpec.kept && miniSpec.kept.text === text ? miniSpec.kept : { text, all: Object.create(null) };
  if (kept.all[name]) return kept.all[name];
  const spec = kept.spec = kept.spec || JSON.parse(text), key = Object.keys(spec).find((k) => k.toLowerCase() === String(name).trim().toLowerCase());
  if (!key) throw new Error('This app has no table called "' + name + '".');
  const t = spec[key], words = (n) => n.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
  const fields = Object.keys(t.fields).map((n) => {
    const m = /^([a-z]+)\s*(!?)[^:]*(?::\s*([\s\S]*?))?\s*(!?)$/i.exec(String(t.fields[n]).trim()) || [], label = t.labels && t.labels[n] ? String(t.labels[n]) : words(n);
    return { name: n, type: String(m[1]).toLowerCase(), more: m[3] || "", need: Boolean(m[2] || m[4]), label: label.charAt(0).toUpperCase() + label.slice(1), shown: !(t.hidden && t.hidden.includes(n)) };
  });
  return kept.all[name] = { all: spec, key, one: t.one || words(key), title: t.fields[t.title] ? t.title : fields[0].name, fields };
}`,
  // A file and a record of another app are kept as `{ ref, name }`; people read, search and sort by the name.
  miniPlain: r`function miniPlain(v) {
  return v && typeof v === "object" && !Array.isArray(v) ? v.name || "" : v;
}`,
};

const css = {
  // Save stays in sight under a form that is taller than the window.
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  editor: JSON.stringify(".mk-edit form{display:grid;gap:16px}.mk-edit{scroll-padding-bottom:84px}.mk-edit .mk-end{justify-content:flex-end;position:sticky;bottom:-24px;z-index:1;margin-bottom:-24px;padding-bottom:24px;background:var(--card)}.mk-edit .mk-end::before{content:'';position:absolute;inset:-16px 0 100%;background:linear-gradient(transparent,var(--card));pointer-events:none}.mk-edit .mk-end>.danger{margin-inline-end:auto}"),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  finder: JSON.stringify(".mk-find{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}.mk-find[hidden]{display:none}.mk-find>input{flex:999 1 180px;width:auto;min-width:0}.mk-find>select{flex:1 1 auto;width:auto;max-width:100%}.mk-find>.mk-found{flex:1 0 100%;display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-height:32px;color:var(--muted);font-size:12px}.mk-find>.mk-found[hidden]{display:none}.mk-find>.mk-sum{flex:1 0 100%;margin:0;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}.mk-find>.mk-sum[hidden]{display:none}.mk-found .button{min-height:32px;padding:0 8px;font-size:12px}.mk-found.none{gap:8px 12px;padding:8px 0;color:var(--text);font-size:14px}.mk-found.none .button{padding:0 12px;font-size:14px}"),
};

export const EVERYDAY_BLOCKS: Readonly<Record<string, string>> = {
  editor: r`function editor(tableName, record, options) {
  miniCss("editor", ${css.editor});
  const s = miniSpec(tableName), o = options || {}, table = mini.table(s.key), id = record && record.id;
  let opened = id ? table.get(id) : null;
  if (id && !opened) return null;
  const had = id && document.querySelector("dialog[data-mini-editor][data-mini-beside][open]");
  if (had && had.miniId === s.key + "/" + id) { had.querySelector("input, select, textarea, button").focus(); return had; }
  const d = miniEl("dialog", "dialog mk-edit", null, { "data-mini-editor": "", "aria-labelledby": "mini-editor-title" }), f = miniEl("form"), body = miniEl("div"), bar = miniEl("div", "toolbar mk-end");
  const cap = s.one.charAt(0).toUpperCase() + s.one.slice(1), name = (x) => String((x && miniPlain(x[s.title])) || cap);
  const cancel = miniEl("button", "button quiet", "Cancel", { type: "button" }), save = miniEl("button", "button primary", "Save", { type: "submit" });
  const head = miniEl("h2", "", o.title || (opened ? "Edit " : "New ") + s.one, { id: "mini-editor-title" }), pin = opened && miniPin(s.key, id, name(opened));
  if (pin) {
    const top = miniEl("div", "mk-head");
    top.append(head, pin);
    f.append(top, body, bar);
  } else f.append(head, body, bar);
  d.append(f);
  document.body.append(d);
  let form = fields(body, s.key, opened || record || {}, o.skip);
  const show = () => {
    if (!d.isConnected) document.body.append(d);
    // Beside the list a person can go on there, so a form they have not typed in follows its record.
    const by = id && mini.beside && mini.beside(d, String(id));
    for (const x of document.querySelectorAll("dialog[data-mini-editor]")) if (x !== d) {
      if (x.open) x.dispatchEvent(new Event("cancel", { cancelable: true }));
      x.remove();
    }
    if (by) {
      d.miniId = s.key + "/" + id;
      const off = table.onChange(() => {
        if (!d.open || !d.isConnected) return off();
        if (form.dirty()) return;
        const now = table.get(id);
        if (!now) return d.close();
        if (JSON.stringify(now) !== JSON.stringify(opened)) form = fields(body, s.key, opened = now, o.skip);
      });
    } else d.showModal();
    form.focus();
  };
  const leave = (keep) => {
    const typed = form.dirty();
    d.close();
    if (!typed) return;
    if (keep && form.drafts) { undoToast("Your draft is kept until you come back"); return; }
    if (form.drop) form.drop();
    undoToast("Closed without saving", () => { show(); if (form.keep) form.keep(); });
  };
  if (opened) {
    const off = miniEl("button", "button quiet danger", "Remove", { type: "button" });
    off.addEventListener("click", () => {
      try {
        mini.removeRecord(s.key, id, (undo, gone) => {
          d.close();
          undoToast(name(gone) + " removed", () => { undo(); if (o.onDone) o.onDone(gone); });
          if (o.onRemove) o.onRemove(gone);
        });
      } catch (err) { form.error(err.message); }
    });
    bar.append(off);
    if (table.archive) {
      const was = table.archivedAt(id), away = miniEl("button", "button quiet", was ? "Bring back" : "Archive", { type: "button" });
      away.addEventListener("click", () => {
        try {
          const r = was ? table.unarchive(id) : table.archive(id);
          d.close();
          if (!was) undoToast("Archived" + ": " + name(r), () => { table.unarchive(id); if (o.onDone) o.onDone(table.get(id)); });
          if (!was && o.onRemove) o.onRemove(r);
          else if (o.onDone) o.onDone(r);
        } catch (err) { form.error(err.message); }
      });
      bar.append(away);
    }
  }
  bar.append(cancel, save);
  cancel.addEventListener("click", () => leave(false));
  d.addEventListener("cancel", (e) => { e.preventDefault(); leave(true); });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    try {
      const values = form.read(), wrong = o.check ? o.check(values, opened) : "";
      if (wrong) return form.error(String(wrong));
      const kept = opened ? table.update(id, values, opened) : table.add({ ...(record || {}), ...values });
      d.close();
      if (o.onDone) o.onDone(kept || table.get(id));
    } catch (err) { if (err.shown) return d.close(); form.error(err.message); }
  });
  show();
  return d;
}`,
  finder: r`function finder(el, tableName, options) {
  if (el.miniFinder) return el.miniFinder;
  miniCss("finder", ${css.finder});
  const s = miniSpec(tableName), o = options || {}, table = mini.table(s.key), known = (n) => s.fields.find((f) => f.name === n), changed = () => { if (o.onChange) o.onChange(); };
  const own = o.also, base = own ? own.get() : undefined, title = known(s.title), box = miniEl("input", "field", null, { type: "search", placeholder: "Search", "aria-label": "Search " + (o.label || s.key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase()), autocomplete: "off", "data-k": "q" });
  const flat = (v) => /^[\x00-\x7f]*$/.test(v) ? String(v).toLowerCase() : String(v).normalize("NFKD").replace(/[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670\u0640]/g, "").toLowerCase().replace(/ı/g, "i").normalize("NFC"), where = "app:find:" + s.key;
  const by = (o.by || s.fields.filter((f) => f.shown && f.type === "choice").slice(0, 2).map((f) => f.name)).map(known).filter((f) => f && /^(choice|link|yesno)$/.test(f.type));
  const sorts = [["", "Newest first"], [s.title, title.label + ", A to Z"]];
  if (o.skip && o.skip.includes(String(o.sort || "").replace(/^-/, ""))) sorts.unshift([o.sort, "In order"]);
  const dated = (f) => /^date/.test(f.type) || (f.type === "worked" && /(day|month)s (after|before) /.test(f.more));
  for (const f of s.fields) if (f.shown && f !== title && !(o.skip && o.skip.includes(f.name)) && /^(date|datetime|number|.*ed)$/.test(f.type)) sorts.push([f.name, f.label + (dated(f) ? ", soonest first" : ", lowest first")], ["-" + f.name, f.label + (dated(f) ? ", latest first" : ", highest first")]);
  // An order the app asks for and nobody could pick: text by the alphabet, a choice as its options go.
  const optionsOf = (f) => f.more.split("|").map((x) => x.trim()), first = o.sort || "", asked = known(first.replace(/^-/, ""));
  if (first === "createdAt") sorts.push([first, "Oldest first"]);
  else if (asked && !/^(files?|list|long|yesno)$/.test(asked.type) && !sorts.some((x) => x[0] === first)) {
    const down = first[0] === "-", a = asked.type === "choice" ? optionsOf(asked)[0] : "A", z = asked.type === "choice" ? optionsOf(asked).pop() : "Z";
    sorts.push([first, asked.label + (dated(asked) ? down ? ", latest first" : ", soonest first" : /^(number|.*ed)$/.test(asked.type) ? down ? ", highest first" : ", lowest first" : asked.type === "choice" || down ? ": " + (down ? z : a) + " → " + (down ? a : z) : ", A to Z")]);
  }
  const hand = mini.hand ? mini.hand(s.key) : null;
  if (hand) {
    sorts.push(["~hand", "By hand"]);
    miniPin.used = { ...miniPin.used, [s.key]: true };
  }
  const inOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  let typing = false, names = null;
  // Looked up once for each redraw: many records link to the same few, and a full table asks for thousands.
  const titleOf = (f, id) => {
    if (!id) return "";
    const key = f.more + ":" + id, had = names && names.get(key);
    if (had !== undefined && had !== null) return had;
    const to = miniSpec(f.more), x = mini.table(to.key).get(id), text = x ? String(miniPlain(x[to.title]) || "") : "";
    if (names) names.set(key, text);
    return text;
  };
  const kept = () => {
    let x = hand && hand.any() ? "~hand" : o.sort || "";
    try { x = JSON.parse(localStorage.getItem(where)) ?? x; } catch {}
    return sorts.some((s) => s[0] === x) ? x : "";
  };
  let sort = kept(), chosen = false;
  const picks = by.map((f) => {
    const e = miniEl("select", "field", null, { "aria-label": f.label, "data-k": "by:" + f.name }), p = { f, e, want: "" };
    p.fill = () => {
      let was = p.want || e.value;
      const to = f.type === "link" ? miniSpec(f.more) : null, list = to ? mini.table(to.key).all().map((x) => [String(x.id), String(miniPlain(x[to.title]) || "")]).sort((a, b) => inOrder.compare(a[1], b[1])) : f.type === "yesno" ? [["true", f.label], ["false", "Not " + f.label.toLowerCase()]] : f.more.split("|").map((x) => x.trim()).filter(Boolean).map((x) => [x, x]);
      const all = [["", f.type === "yesno" ? "All" : f.label + ": all"], ...list], home = to && was && !list.some((x) => x[0] === was) ? mini.table(to.key).get(was) : null;
      // Joined into another record while it was picked: that one is picked now.
      if (home) was = String(home.id);
      if (home && p.want) p.want = was;
      if (p.want && !all.some((x) => x[0] === p.want)) all.push([p.want, f.type === "link" ? titleOf(f, p.want) || f.label + ": not here any more" : p.want]);
      const key = JSON.stringify(all);
      if (e.miniKey === key) {
        if (p.want) e.value = p.want;
        return;
      }
      e.miniKey = key;
      e.replaceChildren(...all.map((x) => miniEl("option", "", x[1], { value: x[0] })));
      e.value = all.some((x) => x[0] === was) ? was : "";
    };
    e.addEventListener("change", () => { p.want = ""; changed(); });
    return p;
  });
  const order = miniEl("select", "field", null, { "aria-label": "Sort", "data-k": "sort" });
  order.append(...sorts.map((x) => miniEl("option", "", x[1], { value: x[0] })));
  order.value = sort;
  order.addEventListener("change", () => {
    sort = order.value;
    chosen = true;
    if (!views.select.value) try { localStorage.setItem(where, JSON.stringify(sort)); } catch {}
    changed();
  });
  const line = miniEl("div", "mk-found"), says = miniEl("span", "", "", { role: "status" }), clear = miniEl("button", "button quiet", "Clear", { type: "button" });
  const switched = typeof recordViews === "function", ways = (as) => { if (switched) miniWay(s.key, as, true); };
  if (switched) document.addEventListener("mini-way", () => { if (el.isConnected) changed(); });
  const show = (s) => {
    box.value = s.q || "";
    for (const p of picks) {
      p.want = (s.by || {})[p.f.name] || "";
      p.e.value = "";
      p.fill();
    }
    chosen = false;
    sort = order.value = sorts.some((x) => x[0] === s.sort) ? s.sort : kept();
    if (own) own.set(s.also ?? base);
    ways(s.as);
  };
  const words = () => picks.filter((p) => p.e.value).map((p) => p.e.selectedOptions[0].textContent), typed = () => box.value.trim();
  const views = savedViews({
    table: s.key, show, keys: () => picks.map((p) => p.f.name), draw: changed, clear: () => show({}),
    now: () => {
      const by = picks.filter((p) => p.e.value).map((p) => [p.f.name, p.e.value]), also = own ? own.get() : undefined;
      return JSON.parse(JSON.stringify({ q: typed() || undefined, by: by.length ? Object.fromEntries(by) : undefined, sort, also: also ?? undefined, as: switched ? miniWay(s.key) || "first" : undefined }));
    },
    name: () => [...words(), typed()].filter(Boolean).join(", ").slice(0, 40),
    words: (x) => [...picks.filter((p) => (x.by || {})[p.f.name]).map((p) => p.f.label + ": " + ([...p.e.options].find((n) => n.value === x.by[p.f.name]) || { textContent: x.by[p.f.name] }).textContent), x.q ? '"' + x.q + '"' : "", (sorts.find((n) => n[0] === x.sort) || [])[1], { board: "Board", month: "Calendar" }[x.as]].filter(Boolean).join(" · "),
  });
  clear.addEventListener("click", () => {
    views.leave();
    changed();
    box.focus();
  });
  line.append(says, views.old, views.keys, clear);
  line.hidden = true;
  const sum = o.total ? miniEl("p", "mk-sum") : null;
  box.addEventListener("input", () => {
    typing = true;
    try { changed(); } finally { typing = false; }
  });
  el.classList.add("mk-find");
  el.setAttribute("role", "search");
  el.replaceChildren(views.select, box, ...picks.map((p) => p.e), order, ...views.more, line, ...(sum ? [sum] : []));
  const value = (x, options) => {
    const n = sort.replace(/^-/, ""), f = known(n), v = f && f.type === "link" ? titleOf(f, x[n]) : miniPlain(x[n]);
    if (v === null || v === undefined || v === "") return null;
    return options ? options.indexOf(v) + 1 || null : v;
  };
  const api = {
    active: false,
    apply: (records) => {
      // A letter typed changes no record, so what there is to pick from is as it was.
      for (const p of picks) if (!typing || !p.e.miniKey) p.fill();
      // The team got an order of its own just now, or lost it: a list whose order this person did not pick goes along.
      if (hand && !chosen && !views.select.value && sort !== kept()) {
        sort = order.value = kept();
        views.fresh();
      }
      views.sync();
      names = new Map();
      const asked = flat(box.value).split(/\s+/).filter(Boolean), fits = (x) => {
        if (picks.some((p) => p.e.value && String(x[p.f.name] ?? (p.f.type === "yesno" ? false : "")) !== p.e.value)) return false;
        if (!asked.length) return true;
        const text = flat(s.fields.map((f) => f.type === "link" ? titleOf(f, x[f.name]) : /^(files?|yesno)$/.test(f.type) ? "" : Array.isArray(x[f.name]) ? x[f.name].join(" ") : miniPlain(x[f.name]) ?? "").join(" ") + " " + (o.words ? o.words(x) : ""));
        return asked.every((w) => text.includes(w));
      }, out = records.filter(fits);
      api.active = asked.length > 0 || picks.some((p) => p.e.value !== "");
      views.away(api.active, fits);
      const down = sort.startsWith("-") ? -1 : 1, f = known(sort.replace(/^-/, "")), options = f && f.type === "choice" ? optionsOf(f) : null;
      if (sort !== "~hand") out.sort((a, b) => {
        if (!sort) return (b.createdAt || 0) - (a.createdAt || 0);
        const x = value(a, options), y = value(b, options);
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
        return down * (typeof x === "number" && typeof y === "number" ? x - y : inOrder.compare(String(x), String(y)));
      });
      names = null;
      if (hand) {
        out.splice(0, out.length, ...miniInOrder(out, hand, sort === "~hand"));
        miniHand(out, { hand, on: sort === "~hand" && out.length > 1, name: (x) => String(miniPlain(x[s.title]) || "") });
      }
      const on = api.active || Boolean(own) && JSON.stringify(own.get() ?? null) !== JSON.stringify(base ?? null), saved = views.look(on);
      views.shown(out);
      el.hidden = records.length < 2 && !on && !saved && !(table.archived && table.archived().length);
      line.hidden = !on && !saved;
      const text = !api.active ? "" : out.length ? out.length + " of " + records.length : "Nothing matches" + (box.value.trim() ? ' "' + box.value.trim() + '"' : "") + ".";
      if (says.textContent !== text) says.textContent = text;
      // Nothing to see: the words are what the page says now, and the way back is a real button with what it brings.
      const none = api.active && !out.length, way = none && records.length > 1 && !own ? "Show all " + records.length : none ? "Show all" : "Clear";
      line.classList.toggle("none", none);
      clear.classList.toggle("quiet", !none);
      if (clear.textContent !== way) clear.textContent = way;
      if (sum) {
        // What was put away is in no total, so it stands beside it: as much of it as fits what was asked for.
        const put = table.archived ? table.archived().filter(fits) : [], amount = (g) => g.sum === null ? g.text : g.sum.toLocaleString();
        const say = "Total ", english = /^(en|$)/i.test(document.documentElement.lang);
        sum.textContent = [].concat(o.total).flatMap((n) => {
          // A name that is no number says nothing here: the list goes on as it was.
          try {
            const got = table.total(n, out), name = known(n).label;
            if (!got.count) return [];
            // "Total price" is a total by its own name already.
            const head = name.toLowerCase().startsWith(say.trim().toLowerCase()) ? name : say + (english ? name.toLowerCase() : name);
            const old = put.length ? table.total(n, put) : { count: 0 };
            return [head + ": " + amount(got) + (got.sum !== null && got.missing ? " (" + got.missing + " empty" + ")" : "") + (old.count ? " · " + "Archived" + ": " + amount(old) : "")];
          } catch { return []; }
        }).join(" · ");
        sum.hidden = !sum.textContent;
      }
      return out;
    },
  };
  return el.miniFinder = api;
}`,
  // A list of records drawn a part at a time, so that one with thousands opens and changes as fast as a short one.
  longList: r`function longList(el, records, row) {
  const first = !el.miniList, s = el.miniList = el.miniList || { most: 100, more: miniEl("button", "button", "", { type: "button" }) };
  const can = "button, a[href], input, select, textarea, [tabindex]", held = document.activeElement, at = [...el.children].find((n) => n.contains(held));
  const back = at ? { id: at.miniId, n: at === held ? -1 : [...at.querySelectorAll(can)].indexOf(held) } : null;
  const draw = (x) => { const n = row(x); n.miniId = x.id; return n; };
  // The pins and the handles of an order by hand, where the finder says so.
  const dress = (some, more) => { const how = some[0] && miniHand.all && miniHand.all.get(some[0]); if (how) miniDress(el, some.map((x, i) => [el.children[i + (more || 0)], x]), how, s.records, more); };
  s.add = () => {
    const some = s.records.slice(s.most, s.most + 100), had = el.children.length;
    el.append(...some.map(s.draw));
    dress(some, had);
    s.most += 100;
    s.say();
  };
  s.say = () => {
    const left = s.records.length - s.most;
    // An older app's page has no rule for hidden, so its .button class would show this one all the same.
    s.more.hidden = left <= 0;
    s.more.style.display = left > 0 ? "" : "none";
    s.more.textContent = "Show " + Math.min(left, 100) + " more of " + left;
  };
  s.records = records;
  s.draw = draw;
  el.replaceChildren(...records.slice(0, s.most).map(draw));
  dress(records.slice(0, s.most));
  s.say();
  if (first) {
    s.more.style.marginTop = "12px";
    s.more.addEventListener("click", () => {
      const last = el.lastElementChild;
      s.add();
      const next = last && last.nextElementSibling, to = next && (next.matches(can) ? next : next.querySelector(can));
      if (s.more.hidden && to) to.focus({ preventScroll: true });
    });
    // Scrolling near the end draws the next part before a person gets there.
    if (typeof IntersectionObserver !== "undefined") new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting) && !s.more.hidden) s.add(); }, { rootMargin: "800px" }).observe(s.more);
  }
  if (!s.more.isConnected) (el.closest("table") || el).after(s.more);
  if (!back || el.contains(document.activeElement)) return;
  const same = [...el.children].find((n) => n.miniId === back.id), to = same && (back.n < 0 ? same : same.querySelectorAll(can)[back.n]);
  if (to) to.focus({ preventScroll: true });
}`,
};

export const EVERYDAY_NEEDS: Readonly<Record<string, readonly string[]>> = {
  editor: ["miniEl", "miniCss", "miniSpec", "miniPlain", "fields", "undoToast", "miniPin"],
  finder: ["miniEl", "miniCss", "miniSpec", "miniPlain", "miniWay", "savedViews", "miniHand", "miniInOrder", "miniPin"],
  longList: ["miniEl", "miniHand", "miniDress"],
};

/** How the model calls them (look.ts `HELPER_SIGNATURES`). */
export const EVERYDAY_SIGNATURES: readonly string[] = [
  'editor("leads", lead) opens the dialog to change a record; editor("leads") or editor("leads", { stage: "New" }) adds one, with those filled in. It has the form, checks, Save, Cancel and Remove with Undo, and onChange redraws. A third argument: { title: "Log a call", skip: ["position"] for what the app sets itself, check: (values) => "The room is taken then" or "", onDone: (lead) => ... }. Use it for every table and write no such dialog',
  'const found = finder(div, "leads", { by: ["stage"], sort: "followUp" or "-value", onChange: draw }): search, filters and sorting over one table, made once at the start (words: (lead) => more text to search, such as linked records; skip: ["position"]); each redraw then does longList(ul or tbody, found.apply(leads.all()), (lead) => li), which draws 100 at a time; to join tables, group one into a Map by its link first. It says when nothing matches: hide your empty state while found.active. total: "value" adds a line with its total. It also has named views, an order by hand and pins, for one person or the team, and a button to change or delete several: write none, and give a filter of your own (only mine) as also: { get: () => who, set: (x) => { who = x || ""; } }',
];

/** What every app that keeps records does, whether or not the person asked. Goes in the build prompt under RECORDS. */
export const EVERYDAY_TEXT = `EVERYDAY USE (of every app with records, seldom asked for)
- Every record can be added, changed, removed: editor("leads") from the view's button, editor("leads", lead) from the row or card, whose name is the button.
- A list that can pass ten has a finder and longList(), its filters and first sort for the job: due, open or largest first.
- Records with a stage or a day: recordViews beside the list, no second view.
- End each row, card and record with li.append(mini.quick("leads", lead)): next stage, done, take it, tomorrow, Undo. Any other press can be pressed back.
- Work not in a table (a text, a drawing): save() after each change, with its own Undo.
- Opened again, the app is as it was left: records, settings, view.`;
