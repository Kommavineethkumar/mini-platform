// Saved views of a made app's lists (docs/design/builder-app-views.md): what is searched, filtered and sorted, kept under a name, for
// the person alone or for everyone who uses the shared records. A view never holds a record or a number from one.
//
// Two parts. `viewKeeper` is the page side behind `mini.views(table)`: the person's own views in the app's own storage, the
// workspace's in a room beside the shared records (sdk/js/src/teamKept.ts). `VIEWS_BLOCK` is what a person sees: the finder
// (everyday.ts) and the ready-made pages (core/ready/app.txt) put it on the search and filters they already have.
//
// What a new record starts from (starts.ts) is kept the same way: `viewKeeper` keeps both, and `NAMED_BLOCK` asks for the name of both.

/** What a list shows: words searched, values picked by field, the order, and what a filter of the app's own is set to. */
export interface ViewState {
  q?: string;
  by?: Record<string, string>;
  sort?: string;
  also?: unknown;
  /** List, board or calendar (ways.ts); "first" is the way the app opens with. */
  as?: string;
  /** Of a template (starts.ts), and nothing else of these: what it fills in, by field. */
  set?: Record<string, unknown>;
  /** Which list of the page it is for, where a page has more than one of the same table. */
  at?: string;
}
export interface AppView {
  id: string;
  name: string;
  state: ViewState;
  /** For everyone who uses the shared records. */
  team: boolean;
  /** This person may change and remove it. */
  may: boolean;
  /** Who made a view of the team's; nothing for the person's own. */
  by?: string;
  /** Which version of a team's view this is: given back when it is changed, so that nobody's change is written over unseen. */
  rev?: number;
}
/** The team's views as the store gives them (sdk/js/src/teamKept.ts `TeamKept`). */
export interface TeamViews {
  list(): Promise<{ id: string; value: unknown; by: string; mine: boolean; rev: number }[]>;
  save(id: string, value: object, rev?: number): Promise<void>;
  remove(id: string, rev?: number): Promise<void>;
  may(id?: string): boolean;
  onChange(cb: () => void): () => void;
}
/** `mini.views("leads")`. */
export interface Views {
  /** The person's own first, then the team's. What is known now: `onChange` tells of more. */
  list(): AppView[];
  /** The team's are here, or there are none to wait for. */
  ready(): boolean;
  /** The workspace this person may make one for. */
  team(): string | null;
  save(view: { id?: string; name: string; state: ViewState; team?: boolean; rev?: number }): Promise<string>;
  remove(id: string): Promise<void>;
  onChange(fn: () => void): void;
  /** Every name a field of the table has had, today's first, and the words of its choice that are called something else today. */
  field?(name: string): { names: string[]; was: Record<string, string> };
}
/** A field of the table as far as a view goes by it (records.ts `TableField`). */
export interface ViewField { name: string; moved?: readonly { name: string }[]; was?: Record<string, string> }

export const VIEW_LIMITS = { own: 30, name: 40, state: 4000 } as const;

/** Serialised into the page (records.ts): nothing here may come from outside. */
export function viewKeeper(win: { addEventListener(type: "storage", fn: (e: { key?: string | null }) => void): void }, local: { getItem(key: string): string | null; setItem(key: string, value: string): void }, limits: { own: number; name: number; state: number }, shared: () => TeamViews | null, workspace: () => string | null, fields: (table: string) => readonly ViewField[] = () => [], word: "view" | "template" = "view"): (table: string) => Views {
  type Kept = { id: string; name: string; state: ViewState };
  type Theirs = Kept & { table: string; by: string; rev: number };
  const subs = new Set<() => void>();
  const tell = () => {
    for (const fn of Array.from(subs)) fn();
  };
  /** One view as it can be trusted: a teammate's device, or a newer Mini, may have written anything. */
  const read = (id: unknown, v: unknown): Kept | null => {
    const x = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    const name = typeof x.name === "string" ? x.name.trim().slice(0, limits.name) : "";
    const s = (x.state && typeof x.state === "object" ? x.state : {}) as Record<string, unknown>;
    if (typeof id !== "string" || !id || !name) return null;
    if (word === "template") {
      // As a field holds it: text, yes or no, a day counted from today, a record of another app.
      const fits = (x: unknown) => (typeof x === "string" ? x !== "" : typeof x === "boolean" || (!!x && typeof x === "object" && (Number.isInteger((x as { in?: unknown }).in) || typeof (x as { name?: unknown }).name === "string")));
      return { id, name, state: { set: Object.fromEntries(Object.entries(s.set && typeof s.set === "object" ? s.set : {}).filter((e) => fits(e[1]))) } };
    }
    const by = Object.entries(s.by && typeof s.by === "object" ? s.by : {}).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "");
    return { id, name, state: { ...(typeof s.q === "string" && s.q ? { q: s.q } : {}), ...(by.length ? { by: Object.fromEntries(by) } : {}), ...(typeof s.sort === "string" ? { sort: s.sort } : {}), ...(s.also !== undefined && s.also !== null ? { also: s.also } : {}), ...(typeof s.as === "string" && /^(first|list|board|month)$/.test(s.as) ? { as: s.as } : {}), ...(typeof s.at === "string" && s.at ? { at: s.at } : {}) } };
  };

  const kind = word === "view" ? "app:views:" : "app:starts:";
  const at = (table: string) => kind + table;
  const own = (table: string): Kept[] => {
    try {
      const all: unknown = JSON.parse(local.getItem(at(table)) ?? "[]");
      return Array.isArray(all) ? all.flatMap((v) => read(v?.id, v) ?? []) : [];
    } catch {
      return [];
    }
  };
  const keep = (table: string, all: Kept[]) => local.setItem(at(table), JSON.stringify(all));
  // The app open twice: a view made in the other window is here too.
  win.addEventListener("storage", (e) => {
    if (!e.key || e.key.startsWith(kind)) tell();
  });

  let from: TeamViews | null = null;
  let off: (() => void) | null = null;
  let theirs: Theirs[] | null = null;
  let asking = false;
  let again = false;
  /** Not asked again at every redraw when the workspace did not answer. */
  let rest = 0;
  const ask = async (team: TeamViews) => {
    if (asking) {
      again = true;
      return;
    }
    asking = true;
    try {
      const got = await team.list();
      if (from === team) theirs = got.flatMap((r) => { const v = read(r.id, r.value), table = (r.value as { table?: unknown } | null)?.table; return v && typeof table === "string" ? [{ ...v, table, by: r.by, rev: r.rev }] : []; });
    } catch {
      rest = Date.now() + 5000;
    }
    asking = false;
    if (again) {
      again = false;
      if (from) void ask(from);
      return;
    }
    tell();
  };
  /** The workspace's views, asked for the first time somebody looks. */
  const team = (): TeamViews | null => {
    const now = shared();
    if (now !== from) {
      off?.();
      from = now;
      theirs = null;
      rest = 0;
      off = now ? now.onChange(() => { if (from) void ask(from); }) : null;
    }
    if (now && !theirs && !asking && Date.now() > rest) void ask(now);
    return now;
  };
  const free = (name: string, id: string, list: string | undefined, among: readonly Kept[]) => {
    if (among.some((v) => v.id !== id && v.state.at === list && v.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is a ${word} called "${name}" already.`);
  };

  return (table) => ({
    list() {
      const all = team();
      return [...own(table).map((v) => ({ ...v, team: false, may: true })), ...(all ? (theirs ?? []) : []).filter((v) => v.table === table).map((v) => ({ id: v.id, name: v.name, state: v.state, team: true, may: all?.may(v.id) ?? false, by: v.by, rev: v.rev }))];
    },
    ready: () => !team() || theirs !== null,
    team: () => (team()?.may() ? workspace() : null),
    async save(view) {
      const name = String(view.name ?? "").replace(/\s+/g, " ").trim().slice(0, limits.name);
      if (!name) throw new Error(`Give the ${word} a name.`);
      const state = read("x", { name, state: view.state })?.state ?? {};
      if (JSON.stringify(state).length > limits.state) throw new Error(`This ${word} holds too much to keep.`);
      const mine = own(table), had = mine.find((v) => v.id === view.id), old = theirs?.find((v) => v.id === view.id);
      const id = had || old ? String(view.id) : `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      if (view.team) {
        const all = team();
        if (!all) throw new Error("These records are not shared.");
        free(name, id, state.at, (theirs ?? []).filter((v) => v.table === table));
        await all.save(id, { name, table, state }, old ? (view.rev ?? old.rev) : 0);
        if (theirs) theirs = [...theirs.filter((v) => v.id !== id), { id, name, state, table, by: old?.by ?? "", rev: old?.rev ?? 0 }];
        if (had) keep(table, own(table).filter((v) => v.id !== id));
        await ask(all);
      } else {
        free(name, id, state.at, mine);
        if (!had && mine.length >= limits.own) throw new Error(`There is room for ${limits.own} ${word}s of your own. Remove one you do not need.`);
        const now = { id, name, state };
        keep(table, had ? mine.map((v) => (v.id === id ? now : v)) : [...mine, now]);
        const all = team();
        if (old && all) {
          try {
            await all.remove(id, view.rev ?? old.rev);
            if (theirs) theirs = theirs.filter((v) => v.id !== id);
          } catch (err) {
            keep(table, mine);
            throw err;
          }
          await ask(all);
        }
      }
      tell();
      return id;
    },
    async remove(id) {
      const mine = own(table), old = theirs?.find((v) => v.id === id), all = team();
      if (mine.some((v) => v.id === id)) keep(table, mine.filter((v) => v.id !== id));
      else if (old && all) {
        await all.remove(id, old.rev);
        if (theirs) theirs = theirs.filter((v) => v.id !== id);
        await ask(all);
      }
      tell();
    },
    onChange(fn) {
      subs.add(fn);
    },
    field(name) {
      const all = fields(table), low = name.toLowerCase();
      const f = all.find((x) => x.name === name) ?? all.find((x) => x.moved?.some((o) => o.name === name)) ?? all.find((x) => x.name.toLowerCase() === low);
      return { names: f ? [f.name, ...(f.moved ?? []).map((o) => o.name)] : [], was: { ...f?.was } };
    },
  });
}

const r = String.raw;
const css = JSON.stringify(
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mk-views{flex:0 1 auto;width:auto;max-width:100%}.mk-order[aria-pressed=true]{background:var(--accent-soft);color:var(--accent)}.mk-order[hidden],.mk-few>:not(.mk-order){display:none!important}.mk-few{justify-content:flex-end}.mk-view-keys{gap:8px}.mk-view-keys:empty{display:none}.mk-views[hidden],[data-k=several][hidden]{display:none}.mk-old ul{display:grid;gap:4px;max-height:50vh;margin:0;padding:0;overflow:auto;list-style:none}.mk-old li .button{justify-content:flex-start;width:100%;text-align:start}.mk-old .toolbar{justify-content:flex-end}",
);
const named = JSON.stringify(
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mk-view form{display:grid;gap:16px}.mk-view .mk-end{justify-content:flex-end}.mk-view .mk-end>.danger{margin-inline-end:auto}.mk-view p{margin:0}.mk-view [role=alert]{color:var(--danger)}",
);

/**
 * `miniNamed(o)`: the window that gives a view or a template its name and says who it is for. `one`: the one at hand, which can be removed
 * there too. `state` is what is kept, or a function that says it when Save is pressed. `words`: what stands under Everyone, under Only me
 * for one of the team's, and under Only me. `body`: more to choose. `tell(text, undo)`: says what was removed where a message at the foot
 * of the page would be behind the form. Then `done(id)`, `gone()` and, after Undo, `back(id)`.
 */
export const NAMED_BLOCK = r`function miniNamed(o) {
  miniCss("named", ${named});
  const { api, one: v } = o, state = () => (typeof o.state === "function" ? o.state() : o.state), n = miniNamed.count = (miniNamed.count || 0) + 1;
  const d = miniEl("dialog", "dialog mk-view", null, { "aria-labelledby": "mini-named-" + n }), f = miniEl("form"), bar = miniEl("div", "toolbar mk-end"), team = api.team();
  const name = miniEl("input", "field", null, { required: "", maxlength: 40, autocomplete: "off", "aria-label": "Name" }), label = miniEl("label", "label", "Name"), wrong = miniEl("p", "sub", "", { role: "alert" }), said = [o.said, v && v.by ? "Made by " + v.by : ""].filter(Boolean).join(" · ");
  const press = (words, run) => {
    const b = miniEl("button", "button quiet", words, { type: "button" });
    b.addEventListener("click", run);
    bar.append(b);
    return b;
  };
  let open = Boolean(v && v.team);
  name.value = v ? v.name : o.name;
  label.append(name);
  f.append(miniEl("h2", "", o.title, { id: "mini-named-" + n }), label);
  if (o.body) f.append(o.body);
  if (team) {
    const who = miniEl("div"), words = ["Only me", "Everyone in " + team], note = miniEl("p", "sub", "", { "aria-live": "polite" });
    const tell = () => { note.textContent = o.words[open ? 0 : v && v.team ? 1 : 2]; };
    picker(who, { options: words, value: words[open ? 1 : 0], label: "Who it is for", onPick: (x) => { open = x === words[1]; tell(); } });
    tell();
    f.append(who, note);
  }
  if (said) f.append(miniEl("p", "sub", said));
  f.append(wrong, bar);
  if (v) press("Remove", () => api.remove(v.id).then(() => {
    d.close();
    o.gone();
    const tell = o.tell || undoToast;
    tell(v.name + " removed", () => api.save({ name: v.name, state: o.was || state(), team: v.team }).then(o.back, (e) => tell(e.message)));
  }, (e) => { wrong.textContent = e.message; })).classList.add("danger");
  press("Cancel", () => d.close());
  const save = miniEl("button", "button primary", "Save", { type: "submit" });
  bar.append(save);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const now = state();
    if (typeof now === "string") { wrong.textContent = now; return; }
    save.disabled = true;
    api.save({ id: v ? v.id : undefined, name: name.value, state: now, team: open, rev: v ? v.rev : undefined }).then((id) => {
      d.close();
      o.done(id);
    }, (e) => { save.disabled = false; wrong.textContent = e.message; name.focus(); });
  });
  d.append(f);
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  name.focus();
  name.select();
}`;
export const NAMED_NEEDS: readonly string[] = ["miniEl", "miniCss", "picker", "undoToast"];

/**
 * `savedViews(o)`: `select` picks a view, `keys` are the buttons for the one at hand. `now()` says what the list shows, `show(state)`
 * makes it so without drawing, `keys()` names the filters there are, `words(state)` says it for a person, `draw()` draws the app again, `clear()` takes the search and
 * filters off. A ready-made page gives its `list` and `bar` in their place. Call `sync()` before the list is worked out and `look(on)` after; `on`: something is searched or picked.
 * `order`, `group` and `dress` are for the order by hand (hand.ts) of a ready-made page; the finder does its own.
 * `shown(records)` tells what the list shows, for "Select several" (`more`), which opens Mini's window with just those, and for a meeting about them.
 */
export const VIEWS_BLOCK = r`function savedViews(o) {
  miniCss("views", ${css});
  const api = typeof mini !== "undefined" && mini.views ? mini.views(o.table) : null, where = "app:view:" + (o.at || o.table), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const several = typeof mini !== "undefined" && mini.several ? mini.several(o.table) : null, more = several ? [several.key] : [];
  let tags = null;
  const select = miniEl("select", "field mk-views", null, { "aria-label": "View", "data-k": "view", hidden: "" }), keys = miniEl("span", "cluster mk-view-keys");
  // Finished work that was put away is not among the records of the page. A search says that it has some, and opens it from here.
  const old = miniEl("button", "button quiet", "", { type: "button", "aria-haspopup": "dialog", hidden: "" });
  let put = [];
  old.addEventListener("click", () => {
    const open = (x) => mini.showRecord(o.table, x.id), title = miniSpec(o.table).title;
    if (put.length === 1) return open(put[0]);
    const d = miniEl("dialog", "dialog mk-old", null, { "aria-labelledby": "mini-old-title" }), list = miniEl("ul"), end = miniEl("div", "toolbar"), off = miniEl("button", "button", "Cancel", { type: "button" });
    for (const x of put.slice(0, 100)) {
      const li = miniEl("li"), b = miniEl("button", "button quiet", String(miniPlain(x[title]) || "Untitled"), { type: "button" });
      b.addEventListener("click", () => { d.close(); open(x); });
      li.append(b);
      list.append(li);
    }
    off.addEventListener("click", () => d.close());
    d.addEventListener("close", () => { d.remove(); old.focus(); });
    end.append(off);
    d.append(miniEl("h2", "", "Archived", { id: "mini-old-title" }), list, end);
    document.body.append(d);
    d.showModal();
  });
  const gone = () => {
    const table = typeof mini !== "undefined" && mini.showRecord && mini.table(o.table);
    return table && table.archived ? table.archived() : [];
  };
  const away = (on, fits) => {
    put = on ? gone().filter(fits) : [];
    old.hidden = !put.length;
    old.textContent = "Archived" + ": " + put.length;
    return put;
  };
  const hand = o.list && typeof mini !== "undefined" && mini.hand ? mini.hand(o.table) : null, order = hand ? [miniEl("button", "button quiet mk-order", "By hand", { type: "button", hidden: "", "data-key": "order " + o.at })] : [], spot = "app:order:" + o.at;
  // The team's order where there is one, until this person says otherwise. A page that does not ask for its order (made before) has no button.
  let picked = null;
  try { picked = JSON.parse(localStorage.getItem(spot)); } catch {}
  const byHand = () => Boolean(hand) && (picked === null ? hand.any() : picked === true);
  if (hand) {
    miniPin.used = { ...miniPin.used, [o.table]: true };
    // On a record's own page, after the choices people change most.
    savedViews.pin = (table, id) => { const at = (x) => document.getElementById("record-" + x), of = [table, id, at("name").textContent], pin = String(of) === String((o.pin || {}).miniOf) ? o.pin : miniPin(...of); if (o.pin = pin) { pin.miniOf = of; pin.miniSay(); at("quick").append(pin); } };
    order[0].addEventListener("click", () => {
      picked = !byHand();
      try { localStorage.setItem(spot, JSON.stringify(picked)); } catch {}
      o.draw();
    });
  }
  if (o.list) {
    // A page's own search and filters: list has text, picks by name and what a view holds; bar has their controls.
    const { list, bar } = o, box = bar.querySelector("input"), said = (s) => Object.values(s.by || {});
    const some = () => Object.fromEntries([...Object.entries(list.picks), ["~labels", list.label]].filter((x) => x[1]));
    // The labels people put on the records (labels.ts): the page's own filters go by its fields.
    tags = typeof mini !== "undefined" && mini.labels ? miniEl("select", "field", null, { "aria-label": "Labels", "data-key": "labels", hidden: "" }) : null;
    o = {
      ...o,
      keys: () => [...bar.querySelectorAll("[data-filter]")].map((f) => f.dataset.filter).concat(tags ? "~labels" : []),
      show: (s) => { list.text = box.value = s.q || ""; list.held = { ...s.by }; list.label = list.held["~labels"] || ""; delete list.held["~labels"]; list.picks = { ...list.held }; },
      now: () => { const q = list.text.trim(), by = some(); return { ...(q ? { q } : {}), ...(Object.keys(by).length ? { by } : {}) }; },
      name: (s) => [...said(s), s.q].filter(Boolean).join(", ").slice(0, 40),
      words: (s) => [...Object.entries(s.by || {}).map(([k, v]) => (k === "~labels" ? "Labels" : k) + ": " + v), s.q ? '"' + s.q + '"' : ""].filter(Boolean).join(" · "),
    };
    o.clear = () => o.show({});
    list.held = {};
    bar.addEventListener("change", () => { list.held = {}; }, true);
    box.addEventListener("input", () => { list.text = box.value; o.draw(); });
    if (tags) {
      tags.addEventListener("change", () => { list.label = tags.value; o.draw(); });
      bar.append(tags);
    }
    bar.prepend(select);
    bar.append(...order, ...more, old, keys);
  }
  let at = "", took = "", stood = null, first = null, drawn = "", newer = false;
  try { at = String(JSON.parse(localStorage.getItem(where)) || ""); } catch {}
  // A view may come from another version of the app: it is kept under the first name of a field, and read under today's. One that
  // goes by a filter this list does not have would show too much, so it is told apart and cannot be picked.
  const names = (k) => (api && api.field ? api.field(k).names : []), oldest = (k) => (names(k)[0] === k ? names(k).filter((n) => names(n)[0] === k).at(-1) : k), today = (k) => (o.keys().includes(k) ? k : names(k).find((n) => o.keys().includes(n)));
  const turn = (s, name, word) => ({ ...s, ...(s.by ? { by: Object.fromEntries(Object.entries(s.by).map(([k, x]) => [name(k) || k, word(k, x)])) } : {}), ...(s.sort ? { sort: s.sort.replace(/[^-].*/, (k) => name(k) || k) } : {}) });
  const out = (s) => turn(s, oldest, (k, x) => x);
  const fit = (v) => ({ ...v, odd: Object.keys(v.state.by || {}).some((k) => !today(k)), state: turn(v.state, (k) => today(k) || names(k)[0], (k, x) => { const was = api.field ? api.field(k).was : {}; return Object.hasOwn(was, x) ? was[x] : x; }) });
  const all = () => (api ? api.list() : []).filter((v) => (v.state.at || "") === (o.at || "")).map(fit), one = () => all().find((v) => v.id === at && !v.odd) || null;
  const hold = (id) => {
    at = id;
    took = "";
    stood = null;
    newer = false;
    try { localStorage.setItem(where, JSON.stringify(id)); } catch {}
  };
  const now = () => {
    const s = o.now();
    if (o.at) s.at = o.at;
    return s;
  };
  const take = (v, late) => {
    const was = now().also;
    o.show(v.state);
    took = JSON.stringify(v.state);
    stood = now();
    newer = false;
    // A filter of the app's own is read before the list comes here.
    if (late && !same(was, stood.also)) setTimeout(o.draw, 0);
  };
  const press = (words, run) => {
    const b = miniEl("button", "button quiet", words, { type: "button" });
    b.addEventListener("click", run);
    return b;
  };
  const keep = (v, state) => api.save({ id: v.id, name: v.name, state: out(state), team: v.team, rev: v.rev }).then(() => { took = JSON.stringify(state); stood = now(); newer = false; o.draw(); select.focus(); }, (e) => undoToast(e.message));
  const ask = (v) => {
    const state = v ? v.state : now();
    miniNamed({
      api, one: v, title: v ? "Edit view" : "Save view", name: o.name ? o.name(state) : "", state: out(state),
      words: ["Everyone who can see these records can use this view.", "It goes away for everyone else.", "Nobody else sees this view."],
      said: o.words(state),
      done: (id) => { hold(id); took = JSON.stringify(state); stood = now(); o.draw(); select.focus(); },
      gone: () => { o.clear(); hold(""); o.draw(); },
      back: (id) => {
        hold(id);
        const back = one();
        if (back) take(back);
        o.draw();
      },
    });
  };
  select.addEventListener("change", () => {
    const v = all().find((x) => x.id === select.value && !x.odd);
    o.clear();
    hold(v ? v.id : "");
    if (v) take(v);
    o.draw();
  });
  if (api) api.onChange(() => o.draw());
  // Whether a record has the label that is picked above a ready-made page's list.
  const tagged = (id) => !tags || !o.list.label || mini.labels.of(id).some((w) => w.toLowerCase() === o.list.label.toLowerCase());
  return {
    select, keys, more, old, away,
    fresh: () => { first = null; },
    // For a ready-made page: its records with the pinned ones first and in the order by hand, the groups they fall in, and its rows once they are drawn.
    order: (records, of) => {
      records = records.filter((r) => tagged(r.id));
      if (!hand) return records;
      // Too few to search in: then only the order is offered, from three on.
      const few = o.bar.hidden && records.length > 2;
      o.bar.classList.toggle("mk-few", few);
      if (few) o.bar.hidden = false;
      order[0].hidden = records.length < 2 || !(hand.any() || records.some((x) => hand.may(x.id)));
      order[0].setAttribute("aria-pressed", String(byHand()));
      return miniInOrder(records, hand, byHand(), of);
    },
    group: (of) => of && hand ? (x) => (hand.pinned(x.id) ? "Pinned" : of(x)) : of,
    dress: (el) => {
      if (!hand) return;
      for (const ul of el.querySelectorAll("ul")) {
        const some = [...ul.children].flatMap((n) => { const b = n.querySelector('[data-key^="open "]'); return b ? [[n, { id: b.dataset.key.slice(5), name: (b.querySelector(".name") || b).textContent }]] : []; });
        miniDress(ul, some, { hand, name: (x) => x.name, on: byHand() && some.length > 1 }, some.map((x) => x[1]));
      }
    },
    shown: (records) => {
      if (o.list) {
        const asked = o.list.text.toLowerCase().split(/\s+/).filter(Boolean);
        away(asked.length, (x) => { const text = Object.entries(x).map(([k, v]) => /^(id|createdAt|updatedAt)$/.test(k) ? "" : Array.isArray(v) ? v.join(" ") : miniPlain(v) ?? "").join(" ").toLowerCase(); return asked.every((w) => text.includes(w)); });
      }
      if (several) several.look(records); if (typeof mini !== "undefined" && mini.listing) mini.listing(o.table, records, (o.bar || select.parentElement)?.parentElement);
    },
    leave: () => { o.clear(); hold(""); },
    sync: () => {
      if (!first) first = now();
      const v = at ? one() : null;
      if (v && JSON.stringify(v.state) !== took) {
        if (same(now(), stood || first)) take(v, true);
        else if (stood) {
          // Changed by someone else under what this person picked since: they look at it before they change it for everyone.
          took = JSON.stringify(v.state);
          newer = true;
        }
        else hold("");
      }
      if (at && !v && api && api.ready()) hold("");
      if (!tags) return;
      const list = mini.labels.used(), want = o.list.label || "";
      if (want && !list.includes(want)) list.push(want);
      tags.hidden = !list.length;
      tags.replaceChildren(...["", ...list].map((w) => miniEl("option", "", w || "Any label", { value: w })));
      tags.value = want;
    },
    look: (is) => {
      if (o.list) for (const f of o.bar.querySelectorAll("[data-filter]")) {
        // What a view asks for stays picked, also while no record has it.
        const x = o.list.held[f.dataset.filter];
        if (!x || f.value === x) continue;
        f.append(miniEl("option", "", x, { value: x }));
        f.value = o.list.picks[f.dataset.filter] = x;
        f.hidden = false;
      }
      const on = o.list ? Boolean(o.now().q || o.now().by) : is, list = all(), v = one(), moved = v ? !same(now(), stood) : on || (first && !same(now().sort, first.sort));
      const key = JSON.stringify([list.map((x) => [x.id, x.name, x.team, x.odd]), at, v && v.may, moved, newer, Boolean(api)]);
      if (key !== drawn) {
        drawn = key;
        const group = (label, rows) => { const g = miniEl("optgroup", "", null, { label }); g.append(...rows.map((x) => miniEl("option", "", (x.id === at ? "View: " : "") + x.name + (x.odd ? " (not for this list)" : ""), { value: x.id, ...(x.odd ? { disabled: "" } : {}) }))); return rows.length ? [g] : []; };
        select.replaceChildren(miniEl("option", "", v ? "Everything" : "Views", { value: "" }), ...group("Yours", list.filter((x) => !x.team)), ...group("The team's", list.filter((x) => x.team)));
        select.value = v ? v.id : "";
        select.hidden = !list.length;
        keys.replaceChildren(...(!api ? [] : !v ? (moved ? [press("Save view", () => ask())] : []) : !moved ? (v.may ? [press("Edit view", () => ask(one()))] : []) : [...(newer ? [press("Show the new version", () => { const x = one(); o.clear(); if (x) take(x); o.draw(); select.focus(); })] : v.may ? [press(v.team ? "Save for everyone" : "Save changes", () => keep(one(), now()))] : []), press("Save as new view", () => ask())]));
      }
      // Of the page's own list: a short one shows its search as well while some are archived, since that is where they are found.
      return Boolean(v || moved || (o.list && gone().length));
    },
  };
}`;
export const VIEWS_NEEDS: readonly string[] = ["miniEl", "miniSpec", "miniPlain", "miniCss", "miniNamed", "undoToast", "miniInOrder", "miniDress", "miniPin"];
