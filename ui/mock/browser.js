/* Mini · Browser — the simulated Browser app.
   One view = the address field, one ⋯ menu. Tabs live in the shell sidebar (and in a popover / optional strip),
   everything else appears only while it applies. Pages are simulated DOM: no iframes, no network. */
(() => {
"use strict";
const M = window.Mini;
const { h, icon, iconBtn, btn, ui, menu, contextMenu, popover, dialog, confirm, prompt, toast, commands, settings, activity } = M;

const HOME = "mini://newtab", MIN = 60e3, HOUR = 36e5, DAY = 864e5;
const ENGINES = { builtin: "Built-in (WebKit)", chromium: "Chromium", webkit: "WebKit" };
const SEARCHES = { duckduckgo: ["DuckDuckGo", "https://duckduckgo.com/?q="], google: ["Google", "https://www.google.com/search?q="], bing: ["Bing", "https://www.bing.com/search?q="] };
const SEARCH_WITH = { web: ["Web", null], github: ["GitHub", "https://github.com/search?q="], mdn: ["MDN", "https://developer.mozilla.org/en-US/search?q="], wikipedia: ["Wikipedia", "https://en.wikipedia.org/w/index.php?search="] };
const TILES = [["MDN", "https://developer.mozilla.org/"], ["Hacker News", "https://news.ycombinator.com/"], ["YouTube", "https://www.youtube.com/"], ["OpenStreetMap", "https://www.openstreetmap.org/"], ["Stack Overflow", "https://stackoverflow.com/"], ["arXiv", "https://arxiv.org/"]];
const GROUP_COLORS = ["accent", "ok", "warn", "agent", "danger"];
const PERMS = { camera: "use your camera", microphone: "use your microphone", location: "know your location" };
const IMPORT_FROM = ["Safari", "Chrome", "Arc", "Edge", "Firefox"];
const RECIPES = ["Summarise this page", "Extract every link", "Save as Markdown", "Find the dates"];

const uid = p => p + Math.random().toString(36).slice(2, 8);
const now = () => Date.now();
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const hash = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const copy = (text, what = "Copied") => { try { navigator.clipboard.writeText(text).catch(() => {}); } catch { /* clipboard unavailable */ } toast(what); };

/* ───────── addresses and the fake web ───────── */
function parse(url) {
  if (url.startsWith("mini://")) { const [name, q] = url.slice(7).split("?"); return { kind: name, q: new URLSearchParams(q || "").get("q") || "", host: "" }; }
  if (url.startsWith("file://")) return { kind: "file", host: "", name: decodeURIComponent(url.split("/").pop()) };
  let u; try { u = new URL(url); } catch { return { kind: "error", host: url }; }
  const host = u.host.replace(/^www\./, "");
  const q = u.searchParams.get("q") || u.searchParams.get("search");
  if (q) return { kind: "search", q, host, u };
  if (/blocked/.test(host)) return { kind: "blocked", host, u };
  if (/^\/(essays|blog|articles?|posts?)\//.test(u.pathname)) return { kind: "article", host, u, path: u.pathname };
  return { kind: "site", host, u, path: u.pathname };
}
const hostOf = url => { const p = parse(url); return p.host || (p.kind === "file" ? "Downloads" : p.kind); };
const profName = id => { if (id === "personal") return "Personal"; if (id === "private") return "Private"; if (id === "agent") return "Agent"; const p = S.get().profiles.find(x => x.id === id); return p ? p.name : "Personal"; };
function titleFor(url) {
  const p = parse(url);
  switch (p.kind) {
    case "newtab": return "New tab";
    case "history": return "History";
    case "bookmarks": return "Bookmarks";
    case "search": return `${p.q} – ${p.host}`;
    case "file": return p.name;
    case "blocked": return "Blocked page";
    case "error": return "Page not found";
    default: {
      const name = cap(p.host.split(".").slice(-2, -1)[0] || p.host), last = p.path.split("/").filter(Boolean).pop();
      return !last ? name : `${cap(last.replace(/[-_.]+/g, " "))} – ${name}`;
    }
  }
}
function normalize(input) {
  const q = input.trim();
  if (!q) return HOME;
  if (/^(https?|mini|file):\/\//i.test(q)) return q;
  if (!/\s/.test(q) && (/^localhost(:\d+)?(\/|$)/.test(q) || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(q))) return (/^localhost/.test(q) ? "http://" : "https://") + q;
  return SEARCHES[S.get().settings.engine][1] + encodeURIComponent(q);
}
const looksLikeUrl = q => normalize(q) !== SEARCHES[S.get().settings.engine][1] + encodeURIComponent(q.trim()) || /^(https?|mini|file):/.test(q);
const isArticle = url => { const k = parse(url).kind; return k === "article" || k === "file"; };
const showHost = url => { const p = parse(url); return p.kind === "newtab" ? "" : p.host || (p.kind === "file" ? p.name : cap(p.kind)); };

/* ───────── state ───────── */
function mkTab(o) {
  const url = o.url || HOME, title = o.title || titleFor(url);
  return { pinned: false, group: null, snooze: 0, sleeping: false, profile: "personal", muted: false, muteFailed: false, audible: false, zoom: 100, reader: false, engine: "builtin", agent: null, by: "you", at: now(), rev: 0,
    ...o, id: o.id || uid("t"), url, title, hist: [{ url, title, scroll: 0 }], idx: 0 };
}
function seed() {
  const t = now();
  const tabs = [
    mkTab({ id: "t1", url: "https://github.com/mini-platform/mini", title: "mini-platform/mini", pinned: true }),
    mkTab({ id: "t2", url: "https://developer.mozilla.org/en-US/docs/Web/CSS/zoom", title: "zoom – CSS | MDN", group: "g1" }),
    mkTab({ id: "t3", url: "https://news.ycombinator.com/", title: "Hacker News", group: "g1", sleeping: true, at: t - 3 * HOUR }),
    mkTab({ id: "t4", url: "https://notes.example.com/essays/slow-software", title: "In praise of slow software" }),
    mkTab({ id: "t5", url: "https://www.skyscanner.net/flights/lisbon", title: "Flights to Lisbon", snooze: t + 2 * DAY }),
    mkTab({ id: "t6", url: HOME, title: "New tab" }),
  ];
  const hs = (url, title, ago, by, profile) => ({ id: uid("h"), url, title, t: t - ago, by: by || "you", profile: profile || null });
  const bm = (url, title, folder) => ({ id: uid("b"), url, title, folder: folder || null });
  return {
    v: 1, tabs, active: "t6", closed: [],
    groups: [{ id: "g1", name: "Research", color: "accent", collapsed: false }],
    profiles: [{ id: "p-atlas", name: "Atlas" }],
    folders: [{ id: "f-read", name: "Reading" }, { id: "f-work", name: "Work" }],
    bookmarks: [bm("https://developer.mozilla.org/en-US/docs/Web/CSS/zoom", "zoom – CSS | MDN", "f-work"), bm("https://github.com/mini-platform/mini", "mini-platform/mini", "f-work"), bm("https://news.ycombinator.com/", "Hacker News"), bm("https://notes.example.com/essays/slow-software", "In praise of slow software", "f-read"), bm("https://arxiv.org/abs/1706.03762", "Attention Is All You Need", "f-read"), bm("https://www.openstreetmap.org/", "OpenStreetMap")],
    history: [hs("https://notes.example.com/essays/slow-software", "In praise of slow software", 12 * MIN), hs("https://developer.mozilla.org/en-US/docs/Web/CSS/zoom", "zoom – CSS | MDN", 40 * MIN), hs("https://github.com/mini-platform/mini/pulls", "Pull requests · mini-platform/mini", 90 * MIN), hs("https://atlas.example.com/docs/billing", "Billing – Atlas", 2 * HOUR, "agent", "Atlas"), hs("https://stackoverflow.com/questions/123/css-zoom-vs-transform-scale", "css zoom vs transform scale", 3 * HOUR), hs("https://duckduckgo.com/?q=reader+mode+design", "reader mode design – duckduckgo.com", 5 * HOUR), hs("https://arxiv.org/abs/1706.03762", "Attention Is All You Need", DAY + HOUR), hs("https://www.openstreetmap.org/", "OpenStreetMap", DAY + 3 * HOUR), hs("https://atlas.example.com/changelog", "Changelog – Atlas", 2 * DAY, "agent", "Atlas"), hs("https://news.ycombinator.com/", "Hacker News", 2 * DAY + HOUR)],
    downloads: [{ id: "d1", name: "mini-architecture.pdf", host: "docs.example.com", size: "2.4 MB", p: 100, state: "done", seen: true }],
    engines: { chromium: "none", webkit: "none" }, engFailed: false,
    rules: {}, answers: {}, logins: { "intranet.example.com": ["vineeth"] }, layouts: { "news.ycombinator.com": ["footer"] },
    hideSuggestions: false, reader: { font: "serif", size: 18 }, closedPrivate: 0,
    settings: { engine: "duckduckgo", home: HOME, strip: "auto", sleepMin: 30, blockCookies: true, askEngine: true, newProfile: "personal" },
  };
}
const S = M.persisted("browser", seed());
const R = M.store({ view: {}, owner: {}, loading: {}, prompt: {}, simp: {}, ready: {}, req: null, walk: null, edl: null, dev: null, dl: 0, drag: null });
{ // a reload can't keep things that only make sense while running
  S.set(s => ({ ...s, tabs: s.tabs.map(t => ({ ...t, agent: null, audible: false, starting: false })), downloads: s.downloads.map(d => d.state === "busy" ? { ...d, state: "failed" } : d) }));
}
const views = new Map(), timers = {}, dlTimers = {};
const homeUrl = () => S.get().settings.home || HOME;
const tabs = () => S.get().tabs;
const tab = id => tabs().find(t => t.id === id);
const patch = (id, p) => S.set(s => ({ ...s, tabs: s.tabs.map(t => t.id === id ? { ...t, ...(typeof p === "function" ? p(t) : p) } : t) }));
const setR = (k, id, v) => R.set(s => { const m = { ...s[k] }; if (v == null) delete m[id]; else m[id] = v; return { ...s, [k]: m }; });
const order = () => { // the order the tab list shows, so ⌘1…9 and ⇧⌘[ ] match what you see
  const live = tabs().filter(t => !t.snooze), out = live.filter(t => t.pinned), seen = new Set();
  for (const t of live) {
    if (t.pinned) continue;
    if (!t.group) { out.push(t); continue; }
    if (seen.has(t.group)) continue;
    seen.add(t.group); out.push(...live.filter(x => !x.pinned && x.group === t.group));
  }
  return out;
};
const curView = () => { for (const v of views.values()) if (v.ctx.isFocused()) return v; return views.values().next().value || null; };
const viewTab = v => v && tab(R.get().view[v.id]);
const curTab = () => viewTab(curView());
const isLoading = id => !!R.get().loading[id];
const canBack = t => t.idx > 0, canFwd = t => t.idx < t.hist.length - 1;

function setView(pid, id, own = true) {
  const t = tab(id); if (!t) return;
  if (t.sleeping) patch(id, { sleeping: false });
  R.set(s => ({ ...s, view: { ...s.view, [pid]: id }, owner: own ? { ...s.owner, [id]: pid } : s.owner }));
  patch(id, { at: now() });
  S.set({ active: id });
}
function pickNeighbour(id) {
  const o = order().filter(t => t.id !== id), i = order().findIndex(t => t.id === id);
  return o[Math.min(Math.max(i - 1, 0), o.length - 1)] || null;
}

/* ───────── navigation ───────── */
function cancelLoad(id) { clearTimeout(timers[id]); delete timers[id]; setR("loading", id, null); }
function go(id, input, o = {}) {
  const t = tab(id); if (!t) return;
  const url = normalize(input);
  const rule = S.get().rules[hostOf(url)];
  cancelLoad(id);
  if (rule && rule !== t.engine && !url.startsWith("mini:")) {
    if (S.get().settings.askEngine) return confirm({ title: `Open ${hostOf(url)} in ${ENGINES[rule]}?`, text: "You asked Mini to always open this site there.", confirmLabel: "Open" }).then(ok => { if (ok) { reopenIn(id, rule); commitNow(id, url); } else commitNow(id, url); });
    reopenIn(id, rule);
  }
  commitNow(id, url, o);
}
function commitNow(id, url, o = {}) {
  setR("loading", id, { url });
  const wait = url.startsWith("mini://") ? 70 : 380 + hash(url) % 520;
  timers[id] = setTimeout(() => commit(id, url, o), wait);
}
function commit(id, url, o = {}) {
  delete timers[id]; setR("loading", id, null);
  if (!tab(id)) return;
  const title = titleFor(url);
  S.set(s => {
    const tabs = s.tabs.map(x => {
      if (x.id !== id) return x;
      const hist = o.reload ? x.hist : [...x.hist.slice(0, x.idx + 1), { url, title, scroll: 0 }];
      return { ...x, url, title, hist, idx: o.reload ? x.idx : hist.length - 1, reader: false, audible: false, rev: x.rev + 1, allow: o.reload ? x.allow : false, at: now() };
    });
    const t = tabs.find(x => x.id === id);
    const keep = t.profile === "private" || url.startsWith("mini://") || (o.reload && !o.record) ? s.history : [{ id: uid("h"), url, title, t: now(), by: t.agent ? "agent" : "you", profile: t.profile === "personal" ? null : profName(t.profile) }, ...s.history].slice(0, 300);
    return { ...s, tabs, history: keep };
  });
}
function step(id, d) {
  const t = tab(id); if (!t) return;
  const j = t.idx + d; if (j < 0 || j >= t.hist.length) return;
  cancelLoad(id); setR("loading", id, { url: t.hist[j].url });
  timers[id] = setTimeout(() => { delete timers[id]; setR("loading", id, null); patch(id, x => ({ idx: j, url: x.hist[j].url, title: x.hist[j].title, reader: false, rev: x.rev + 1 })); }, 150);
}
function reload(id) { const t = tab(id); if (t) { cancelLoad(id); commitNow(id, t.url, { reload: true }); } }
const stop = id => { cancelLoad(id); toast("Stopped loading"); };

/* ───────── tabs ───────── */
function newTab(o = {}) {
  const v = curView(), s = S.get().settings;
  const profile = o.profile || (o.private ? "private" : s.newProfile);
  const url = o.url || homeUrl(), t = mkTab({ url, profile, by: o.by || "you", engine: o.engine || "builtin", agent: o.agent || null });
  if (profile.startsWith("p-")) { R.set(r => ({ ...r, ready: { ...r.ready, [profile]: true } })); }
  S.set(st => { const i = o.after ? st.tabs.findIndex(x => x.id === o.after) + 1 : st.tabs.length; const arr = st.tabs.slice(); arr.splice(i, 0, t); return { ...st, tabs: arr }; });
  if (!url.startsWith("mini://")) commitNow(t.id, url, { reload: true, record: true });
  if (!o.background) { if (v) setView(v.id, t.id); if (url === HOME && !o.url) focusOmni(); }
  return t;
}
function focusOmni() { setTimeout(() => { const v = curView(); if (v) v.focusOmni(); }, 30); }
function closeTab(id, o = {}) {
  const t = tab(id); if (!t) return;
  if (t.agent) M.emit("browser:agent", { action: "stop" });
  const next = pickNeighbour(id);
  cancelLoad(id);
  S.set(s => ({ ...s, tabs: s.tabs.filter(x => x.id !== id), closed: t.profile === "private" ? s.closed : [{ ...t, closedAt: now() }, ...s.closed].slice(0, 12), active: s.active === id && next ? next.id : s.active }));
  if (!tabs().length) { const n = mkTab({}); S.set(s => ({ ...s, tabs: [n], active: n.id })); }
  const fall = next && tab(next.id) ? next.id : tabs()[0].id;
  for (const [pid, tid] of Object.entries(R.get().view)) if (tid === id) setView(+pid, fall);
  if (!o.quiet && t.profile !== "private") toast(`Closed “${t.title}”`, { action: { label: "Reopen", run: reopenClosed } });
}
function reopenClosed() {
  const [t, ...rest] = S.get().closed;
  if (!t) return toast("No closed tabs to reopen");
  const back = { ...t, id: uid("t"), snooze: 0 }; delete back.closedAt;
  S.set(s => ({ ...s, tabs: [...s.tabs, back], closed: rest }));
  const v = curView(); if (v) setView(v.id, back.id);
}
const closePrivate = () => {
  const ids = tabs().filter(t => t.profile === "private").map(t => t.id);
  if (!ids.length) return toast("There are no private tabs");
  ids.forEach(id => closeTab(id, { quiet: true })); toast(`Closed ${plural(ids.length, "private tab")}`);
};
function duplicate(id) { const t = tab(id); if (!t) return; const d = { ...t, id: uid("t"), pinned: false, agent: null, hist: t.hist.map(e => ({ ...e })) }; S.set(s => { const i = s.tabs.findIndex(x => x.id === id) + 1, a = s.tabs.slice(); a.splice(i, 0, d); return { ...s, tabs: a }; }); const v = curView(); if (v) setView(v.id, d.id); }
function snooze(id, until, label) { const t = tab(id); if (!t) return; const next = pickNeighbour(id); patch(id, { snooze: until }); for (const [pid, tid] of Object.entries(R.get().view)) if (tid === id && next) setView(+pid, next.id); toast(`“${t.title}” is snoozed until ${label}`, { action: { label: "Undo", run: () => patch(id, { snooze: 0 }) } }); }
const at = (days, hour) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
function moveTab(id, beforeId) {
  if (id === beforeId) return;
  S.set(s => {
    const t = s.tabs.find(x => x.id === id), b = s.tabs.find(x => x.id === beforeId); if (!t || !b) return s;
    const arr = s.tabs.filter(x => x.id !== id), i = arr.findIndex(x => x.id === beforeId);
    arr.splice(i, 0, { ...t, group: b.group, pinned: b.pinned }); return { ...s, tabs: arr };
  });
}
function toggleMute(id) {
  const t = tab(id); if (!t) return;
  if (t.muted) return patch(id, { muted: false, muteFailed: false });
  if (t.engine !== "builtin" && !t.muteFailed) { patch(id, { muteFailed: true }); return toast("This engine didn’t let Mini mute the tab. Try again."); }
  patch(id, { muted: true, muteFailed: false });
}
function setGroup(id, name) {
  const g = { id: uid("g"), name, color: GROUP_COLORS[S.get().groups.length % GROUP_COLORS.length], collapsed: false };
  S.set(s => ({ ...s, groups: [...s.groups, g] })); patch(id, { group: g.id });
}
function sleepTab(id) { const v = curView(); if (viewTab(v) && viewTab(v).id === id) return toast("The tab you’re looking at can’t sleep"); patch(id, { sleeping: true }); toast("Tab put to sleep. It wakes when you open it."); }
function openSplit(id, url) {
  let t = id && tab(id);
  if (!t) t = newTab({ url, background: true });
  const here = curView(), n = M.views.count();
  if (n < 3) M.views.set(n + 1);
  const p = M.open("term", { beside: true });
  if (!p) return;
  R.set(r => ({ ...r, view: { ...r.view, [p.id]: t.id }, owner: { ...r.owner, [t.id]: p.id } }));
  M.open("browser", { pane: p, args: { tab: t.id } });
  if (here && R.get().view[here.id] === t.id) { const o = pickNeighbour(t.id); if (o) setView(here.id, o.id); }
}
function ensureAwake() { const t = curTab(); if (t && t.sleeping) patch(t.id, { sleeping: false }); }
setInterval(() => { // snooze wake-ups and automatic sleep
  const n = now(), s = S.get(), mins = Math.max(1, +s.settings.sleepMin || 30), active = new Set(Object.values(R.get().view));
  const due = s.tabs.filter(t => t.snooze && t.snooze <= n);
  if (due.length) { S.set(x => ({ ...x, tabs: x.tabs.map(t => t.snooze && t.snooze <= n ? { ...t, snooze: 0 } : t) })); toast(`“${due[0].title}” is back`); }
  const sleepy = s.tabs.filter(t => !t.sleeping && !t.snooze && !active.has(t.id) && !t.audible && !t.agent && !t.pinned && n - t.at > mins * MIN);
  if (sleepy.length) S.set(x => ({ ...x, tabs: x.tabs.map(t => sleepy.some(z => z.id === t.id) ? { ...t, sleeping: true } : t) }));
}, 15000);

/* ───────── bookmarks, history, downloads ───────── */
const bookmarkOf = url => S.get().bookmarks.find(b => b.url === url);
function toggleBookmark(t) {
  const b = bookmarkOf(t.url);
  if (b) { S.set(s => ({ ...s, bookmarks: s.bookmarks.filter(x => x.id !== b.id) })); return toast("Bookmark removed", { action: { label: "Undo", run: () => S.set(s => ({ ...s, bookmarks: [b, ...s.bookmarks] })) } }); }
  if (t.url.startsWith("mini://") && t.url !== "mini://bookmarks" && t.url !== "mini://history") return toast("This page can’t be bookmarked");
  S.set(s => ({ ...s, bookmarks: [{ id: uid("b"), url: t.url, title: t.title, folder: null }, ...s.bookmarks] }));
  const v = curView();
  toast("Bookmarked", { action: { label: "Choose folder", run: () => v && menu(v.ctx.field, folderItems(t.url), { align: "center" }) } });
}
const folderItems = url => [{ heading: "Save in" }, { label: "Unfiled", icon: "bookmark", run: () => moveBookmark(url, null) }, ...S.get().folders.map(f => ({ label: f.name, icon: "folder", run: () => moveBookmark(url, f.id) }))];
const moveBookmark = (url, folder) => S.set(s => ({ ...s, bookmarks: s.bookmarks.map(b => b.url === url ? { ...b, folder } : b) }));
function newFolder() { return prompt({ title: "New folder", label: "Folder name", confirmLabel: "Create" }).then(n => { if (n && n.trim()) S.set(s => ({ ...s, folders: [...s.folders, { id: uid("f"), name: n.trim() }] })); return n; }); }
function importBookmarks() {
  let from = "Chrome";
  const list = ui.seg(IMPORT_FROM, from, v => { from = v; }, "Import from");
  dialog({ title: "Import bookmarks", width: 420, body: [h("p", { class: "quiet-text" }, "Choose the browser you exported from, then pick its bookmarks file (HTML)."), list],
    actions: [{ label: "Cancel", kind: "ghost" }, { label: "Choose file…", kind: "primary", run: () => {
      const n = 6 + hash(from) % 9, fid = uid("f");
      S.set(s => ({ ...s, folders: [...s.folders, { id: fid, name: `Imported from ${from}` }], bookmarks: [...Array.from({ length: n }, (_, i) => ({ id: uid("b"), url: `https://imported.example.com/${slug(from)}/${i + 1}`, title: `${from} bookmark ${i + 1}`, folder: fid })), ...s.bookmarks] }));
      toast(`Imported ${plural(n, "bookmark")} from ${from}`);
    } }] });
}
function download(name, host, size = `${(0.4 + hash(name) % 40 / 10).toFixed(1)} MB`) {
  const d = { id: uid("d"), name, host, size, p: 0, state: "busy", seen: false };
  S.set(s => ({ ...s, downloads: [d, ...s.downloads] }));
  dlTimers[d.id] = setInterval(() => {
    const cur = S.get().downloads.find(x => x.id === d.id);
    if (!cur || cur.state !== "busy") return clearInterval(dlTimers[d.id]);
    const p = Math.min(100, cur.p + 8 + Math.random() * 12);
    S.set(s => ({ ...s, downloads: s.downloads.map(x => x.id === d.id ? { ...x, p, state: p >= 100 ? "done" : "busy" } : x) }));
    if (p >= 100) { clearInterval(dlTimers[d.id]); toast(`Downloaded ${name}`); }
  }, 380);
}
S.sub(s => { const busy = s.downloads.find(d => d.state === "busy"); activity("browser-dl", busy ? { label: `Downloading ${busy.name}`, app: "browser", tone: "accent" } : null); });
const dlActive = () => S.get().downloads.some(d => d.state === "busy" || !d.seen);

/* ───────── engines ───────── */
let engTimer = 0;
function downloadEngine(eng, tabId) {
  clearInterval(engTimer); R.set({ edl: { id: eng, p: 0, state: "downloading", tabId } });
  engTimer = setInterval(() => {
    const e = R.get().edl; if (!e) return clearInterval(engTimer);
    const p = Math.min(100, e.p + 6 + Math.random() * 9);
    if (eng === "webkit" && !S.get().engFailed && p > 55) { clearInterval(engTimer); S.set({ engFailed: true }); if (tab(tabId)) patch(tabId, { engine: eng, failed: true }); return R.set({ edl: { ...e, p, state: "failed" } }); }
    if (p < 100) return R.set({ edl: { ...e, p } });
    clearInterval(engTimer); S.set(s => ({ ...s, engines: { ...s.engines, [eng]: "ready" } })); R.set({ edl: null });
    toast(`${ENGINES[eng]} is ready`); if (tab(tabId)) reopenIn(tabId, eng);
  }, 330);
}
function reopenIn(id, eng) {
  if (!tab(id)) return;
  if (eng !== "builtin" && S.get().engines[eng] !== "ready") return downloadEngine(eng, id);
  patch(id, { engine: eng, failed: false, starting: eng !== "builtin", muteFailed: false });
  if (eng !== "builtin") setTimeout(() => patch(id, { starting: false }), 1000);
}
const setRule = (host, eng) => S.set(s => { const rules = { ...s.rules }; if (eng) rules[host] = eng; else delete rules[host]; return { ...s, rules }; });

/* ───────── the simulated pages ───────── */
const ARTICLE = [
  "Most of the software we love is boring in the best way. It opens the moment you reach for it, it keeps your place, and it never asks you to learn a new trick before you can finish your thought.",
  "Speed is not only a number on a benchmark. It is the feeling that the tool is keeping up with you, that nothing is being decided on your behalf, and that every button does what its label says it will.",
  "Slow software, by contrast, is not the kind that takes a long time to start. It is software that takes its time to change: the kind where a menu stays in the same place for ten years because people have built habits around it.",
  "A calm interface hides almost everything. The rest appears when you reach for it, in a tooltip, in a menu, in the command palette. Nothing is lost, and nothing shouts.",
  "When a team protects that calm, features still arrive. They arrive in the place a person would look for them, and they leave the rest of the screen alone.",
  "The test is simple. Hand the tool to someone who has never seen it and watch where their eyes go. If they find the one thing they came for without reading, you are done.",
];
const WORDS = ["calm", "quiet", "habit", "speed", "detail", "craft", "menu", "place", "tool", "page"];
const timeLabel = ts => { const d = now() - ts; return d < HOUR ? `${Math.max(1, Math.round(d / MIN))} min ago` : d < DAY ? `${Math.round(d / HOUR)} h ago` : new Date(ts).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }); };
const dayLabel = ts => { const d = new Date(ts), n = new Date(); const diff = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / DAY); return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }); };

function followLink(id, href, e) {
  if (e && (e.metaKey || e.ctrlKey)) return newTab({ url: href, background: true, after: id });
  if (e && e.altKey) return openSplit(null, href);
  go(id, href);
}
function link(t, href, text, cls) {
  return h("a", { href, class: cls, onclick: e => { e.preventDefault(); followLink(t.id, href, e); }, onauxclick: e => { if (e.button === 1) { e.preventDefault(); newTab({ url: href, background: true, after: t.id }); } } }, text);
}
const tryLink = (t, kind, text) => h("button", { class: "br-try", type: "button", onclick: () => trigger(t, kind) }, text);
const fig = (url, label) => h("div", { class: "br-img", role: "img", "aria-label": label, data: { img: url } }, icon("map", 28));
const hiddenBlocks = host => S.get().layouts[host] || [];
const blk = (host, id, ...kids) => hiddenBlocks(host).includes(id) ? null : h("section", { class: "br-blk", data: { blk: id } }, ...kids);

function trigger(t, kind) {
  const host = hostOf(t.url), ans = S.get().answers[host] || {};
  if (PERMS[kind]) {
    if (ans[kind]) return toast(`${cap(kind)} ${ans[kind] === "allow" ? "allowed" : "blocked"} for ${host}, as you answered before`);
    return setR("prompt", t.id, { kind: "permission", perm: kind, host });
  }
  if (kind === "file") return setR("prompt", t.id, { kind: "file", host });
  if (kind === "audio") { if (t.muted) toast("This tab is muted. Unmute it to hear the audio."); return patch(t.id, { audible: true }); }
  if (kind === "signin") return signIn(t);
  pageDialog(t, kind);
}
function answerPermission(t, allow, remember) {
  const p = R.get().prompt[t.id]; if (!p) return;
  setR("prompt", t.id, null);
  if (remember) S.set(s => ({ ...s, answers: { ...s.answers, [p.host]: { ...(s.answers[p.host] || {}), [p.perm]: allow ? "allow" : "block" } } }));
  toast(`${allow ? "Allowed" : "Blocked"}: ${p.host} ${allow ? "can" : "can’t"} ${PERMS[p.perm]}${remember ? ", and Mini will remember" : ""}`);
}
function signIn(t) {
  const host = hostOf(t.url), saved = S.get().logins[host] || [];
  const user = h("input", { class: "input", "aria-label": "User name", autocomplete: "off" }), pass = h("input", { class: "input", type: "password", "aria-label": "Password" });
  const field = (label, el) => h("label", { class: "br-lab" }, h("span", null, label), el);
  const savedBox = saved.length ? h("div", { class: "br-saved" }, h("small", null, "Saved logins"), saved.map(u => h("button", { class: "item", type: "button", onclick: () => { user.value = u; pass.value = "••••••••"; pass.focus(); } }, icon("key"), h("span", { class: "lbl" }, u)))) : null;
  dialog({ title: `Sign in to ${host}`, width: 380, body: [h("p", null, `${host} asks for a user name and password.`), field("User name", user), field("Password", pass), savedBox],
    actions: [{ label: "Cancel", kind: "ghost" }, { label: "Sign in", kind: "primary", run: () => {
      if (!user.value.trim()) { user.focus(); return false; }
      S.set(s => ({ ...s, logins: { ...s.logins, [host]: [...new Set([...(s.logins[host] || []), user.value.trim()])] } }));
      toast(`Signed in to ${host} as ${user.value.trim()}`);
    } }] });
  setTimeout(() => user.focus(), 30);
}
function pageDialog(t, kind) {
  const host = hostOf(t.url), log = t.id;
  if (kind === "alert") return dialog({ title: "Page message", width: 380, body: [h("small", { class: "quiet-text" }, host), h("p", null, "Your changes were saved.")], actions: [{ label: "OK", kind: "primary" }] });
  if (kind === "confirm") return dialog({ title: "Page message", width: 380, body: [h("small", { class: "quiet-text" }, host), h("p", null, "Leave this page? You have unsaved changes.")], actions: [{ label: "Stay", kind: "ghost", run: () => toast("The page got “false”") }, { label: "Leave", kind: "primary", run: () => toast("The page got “true”") }] });
  const input = h("input", { class: "input", "aria-label": "Your answer", placeholder: "Your answer" });
  dialog({ title: "Page message", width: 380, body: [h("small", { class: "quiet-text" }, host), h("p", null, "What should we call your project?"), input], actions: [{ label: "Cancel", kind: "ghost" }, { label: "OK", kind: "primary", run: () => toast(`The page got “${input.value}”`) }] });
  setTimeout(() => input.focus(), 30); void log;
}

function sitePage(t, p) {
  const base = `https://${p.host}`, L = (path, text) => link(t, base + path, text);
  const name = cap(p.host.split(".").slice(-2, -1)[0] || p.host);
  const last = p.path.split("/").filter(Boolean).pop();
  const topic = last ? cap(last.replace(/[-_.]+/g, " ")) : "Welcome";
  const file = `${slug(name)}-${slug(topic)}.pdf`;
  const b = (id, ...k) => blk(p.host, id, ...k);
  return h("div", { class: "br-site" },
    h("header", { class: "br-sh" }, h("strong", null, name), h("nav", null, L("/docs", "Docs"), L("/blog/hello-world", "Blog"), L("/pricing", "Pricing"), L("/about", "About"))),
    h("main", { class: "br-sm" },
      h("h1", null, topic),
      h("p", { class: "br-lead" }, `${name} is a small corner of the web used to try the browser. Everything here is simulated, but the links, the text and the buttons really work.`),
      b("hero", fig(`${base}/images/hero.png`, `Illustration for ${topic}`)),
      b("text", h("p", null, `You can select this text, find words in it with Find in page, zoom it, or ask the agent about it. ${WORDS.map(cap).join(", ")}: the more words there are, the more there is to find.`), h("p", null, `${name} keeps its pages short on purpose. Short pages are easier to read, easier to simplify, and easier to remember.`)),
      b("links", h("h2", null, "Keep reading"), h("ul", null,
        h("li", null, L(`/docs/${slug(topic)}-guide`, `A guide to ${topic.toLowerCase()}`)), h("li", null, L("/blog/why-we-wrote-this", "Why we wrote this")),
        h("li", null, link(t, "https://developer.mozilla.org/en-US/docs/Web", "MDN Web Docs")), h("li", null, link(t, "https://en.wikipedia.org/wiki/Web_browser", "Web browser on Wikipedia")),
        h("li", null, link(t, "https://notes.example.com/essays/slow-software", "Essay: In praise of slow software")), h("li", null, link(t, "https://tracker.blocked.example/ad", "A link Mini will block")))),
      b("files", h("h2", null, "Files"), h("p", null, "Download the ", h("a", { href: `${base}/files/${file}`, onclick: e => { e.preventDefault(); download(file, p.host); } }, file), " to see downloads work.")),
      b("try", h("h2", null, "Try it"), h("p", { class: "br-tries" }, tryLink(t, "camera", "Ask to use the camera"), tryLink(t, "microphone", "Ask to use the microphone"), tryLink(t, "location", "Ask for my location"), tryLink(t, "signin", "Sign-in required"), tryLink(t, "alert", "Show an alert"), tryLink(t, "confirm", "Ask me to confirm"), tryLink(t, "prompt", "Ask a question"), tryLink(t, "file", "Choose a file"), tryLink(t, "audio", "Play audio")))),
    b("footer", h("footer", { class: "br-sf" }, `© ${name}. Made for trying things out.`)));
}
function articlePage(t, p) {
  const topic = t.hist[t.idx] ? t.hist[t.idx].title : t.title;
  const b = (id, ...k) => blk(p.host, id, ...k);
  return h("div", { class: "br-site" },
    h("header", { class: "br-sh" }, h("strong", null, cap(p.host.split(".")[0])), h("nav", null, link(t, `https://${p.host}/essays`, "Essays"), link(t, `https://${p.host}/about`, "About"))),
    h("div", { class: "br-art" },
      h("main", { class: "br-sm" }, h("h1", null, topic), h("p", { class: "br-by" }, "By Priya Raman · 6 min read"),
        ARTICLE.slice(0, 3).map(x => h("p", null, x)), h("blockquote", null, "A calm interface hides almost everything, and loses nothing."), ARTICLE.slice(3).map(x => h("p", null, x))),
      b("aside", h("aside", { class: "br-aside" }, h("h2", null, "Related"), link(t, "https://notes.example.com/essays/quiet-interfaces", "Quiet interfaces"), link(t, "https://notes.example.com/essays/menus-are-fine", "Menus are fine, actually"), h("h2", null, "Newsletter"), h("p", null, "One essay a month. No tracking.")))),
    b("footer", h("footer", { class: "br-sf" }, "Subscribe · RSS · © Example Notes")));
}
function filePage(t, p) {
  return h("div", { class: "br-site" }, h("main", { class: "br-sm" }, h("h1", null, p.name), h("p", { class: "br-by" }, "~/Downloads · opened as text"), ARTICLE.slice(0, 5).map(x => h("p", null, x))));
}
function readerPage(t, p) {
  const r = S.get().reader, family = { serif: "Georgia, 'Times New Roman', serif", sans: "var(--sans)", mono: "var(--mono)" }[r.font];
  const title = p.kind === "file" ? p.name : (t.hist[t.idx] || t).title;
  return h("div", { class: "br-reader", style: { fontFamily: family, fontSize: r.size + "px" } },
    h("article", null, h("h1", null, title), h("p", { class: "br-by" }, "Simplified for reading · " + hostOf(t.url)), ARTICLE.map(x => h("p", null, x))));
}
function searchPage(t, p) {
  const name = p.host.replace(/\..*/, ""), q = p.q, s = slug(q) || "mini";
  const rows = [
    [`https://developer.mozilla.org/en-US/docs/Web/${s}`, `${cap(q)} | MDN Web Docs`, "Reference documentation, examples and browser support."],
    [`https://en.wikipedia.org/wiki/${encodeURIComponent(cap(q.replace(/\s+/g, "_")))}`, `${cap(q)} – Wikipedia`, `A short, sourced overview of ${q}.`],
    [`https://notes.example.com/essays/${s}`, `In praise of ${q}`, "An essay on calm, careful software. Six minutes."],
    [`https://stackoverflow.com/questions/4821/${s}`, `How do I use ${q}? – Stack Overflow`, "Asked 8 years ago · 214 votes · 12 answers."],
    [`https://github.com/search?q=${encodeURIComponent(q)}`, `Repositories matching “${q}” · GitHub`, "1,204 repository results."],
    [`https://news.ycombinator.com/item?id=${1000 + hash(q) % 8999}`, `${cap(q)} | Hacker News`, "212 points · 94 comments."],
  ];
  return h("div", { class: "br-site" }, h("main", { class: "br-sm" }, h("p", { class: "br-by" }, `${cap(name)} · about ${(hash(q) % 900 + 100) * 1000} results`),
    rows.map(([u, title, snip]) => h("div", { class: "br-res" }, h("small", null, u.replace(/^https:\/\//, "")), h("div", null, link(t, u, title)), h("p", null, snip)))));
}
function blockedPage(t, p, v) {
  return ui.empty("shield", "This page is blocked", `Mini stopped ${p.host} because it is on a list of unsafe or tracking sites.`,
    btn("Go back", { onclick: () => step(t.id, -1), kind: "primary" }), btn("Open anyway", { onclick: () => patch(t.id, { allow: true }) }));
}
function startPage(t, v) {
  const priv = t.profile === "private", el = h("div", { class: "br-start" });
  let withKey = "web", query = "";
  const draw = () => {
    const s = S.get(), tiles = TILES, recent = s.history.filter(x => !x.profile).slice(0, 4), bms = s.bookmarks.slice(0, 5);
    const input = h("input", { class: "input br-big", placeholder: "Search or enter address", "aria-label": "Search or enter address", value: query, oninput: e => { query = e.target.value; },
      onkeydown: e => { if (e.key === "Enter" && query.trim()) { const w = SEARCH_WITH[withKey][1]; go(t.id, w && !looksLikeUrl(query) ? w + encodeURIComponent(query.trim()) : query); } } });
    el.replaceChildren(
      h("div", { class: "br-startin" },
        priv ? h("div", { class: "br-priv" }, icon("eyeoff", 28), h("h1", null, "You’re browsing privately"), h("p", null, "Pages you visit in private tabs are not saved to history, and they are closed with “Close all private tabs”. Your bookmarks and downloads still stay.")) : h("h1", null, "Search or enter address"),
        input,
        priv ? null : h("div", { class: "br-with" }, h("span", null, "Search with"), ui.seg(Object.entries(SEARCH_WITH).map(([k, [n]]) => [k, n]), withKey, k => { withKey = k; }, "Search with")),
        priv ? null : h("section", null,
          h("div", { class: "br-sec" }, h("h2", null, "Suggested sites"), h("button", { class: "br-link", type: "button", onclick: () => S.set({ hideSuggestions: !s.hideSuggestions }) }, s.hideSuggestions ? "Show suggestions" : "Hide")),
          s.hideSuggestions ? null : h("div", { class: "tiles" }, tiles.map(([n, u]) => h("button", { class: "tile", type: "button", onclick: () => go(t.id, u) }, h("span", { class: "glyph" }, n[0]), n)))),
        priv ? null : h("section", { class: "br-cols" },
          h("div", null, h("div", { class: "br-sec" }, h("h2", null, "Bookmarks"), h("button", { class: "br-link", type: "button", onclick: () => go(t.id, "mini://bookmarks") }, "All")),
            bms.length ? bms.map(b => h("button", { class: "item", type: "button", onclick: () => go(t.id, b.url) }, icon("bookmark"), h("span", { class: "lbl" }, b.title))) : h("p", { class: "quiet-text" }, "Bring your bookmarks along."),
            h("button", { class: "item", type: "button", onclick: importBookmarks }, icon("upload"), h("span", { class: "lbl" }, "Bring your bookmarks"))),
          h("div", null, h("div", { class: "br-sec" }, h("h2", null, "Recently visited"), h("button", { class: "br-link", type: "button", onclick: () => go(t.id, "mini://history") }, "History")),
            recent.length ? recent.map(x => h("button", { class: "item", type: "button", onclick: () => go(t.id, x.url) }, icon("clock"), h("span", { class: "lbl" }, x.title))) : h("p", { class: "quiet-text" }, "Nothing yet.")))));
    return input;
  };
  el._draw = () => { const f = el.querySelector(".br-big"); const had = f && document.activeElement === f; draw(); if (had) el.querySelector(".br-big").focus(); };
  draw();
  return el;
}
function historyPage(t) {
  let q = "", who = "all";
  const el = h("div", { class: "br-doc" }), list = h("div", { class: "br-list" });
  const draw = () => {
    const rows = S.get().history.filter(x => (who === "all" || x.by === who) && (!q || (x.title + x.url).toLowerCase().includes(q.toLowerCase())));
    let day = ""; const out = [];
    for (const x of rows) {
      const d = dayLabel(x.t); if (d !== day) { day = d; out.push(h("h2", null, d)); }
      out.push(h("div", { class: "item hover-host br-hrow", role: "link", tabIndex: 0, onclick: () => go(t.id, x.url), onkeydown: e => { if (e.key === "Enter") go(t.id, x.url); } },
        h("small", { class: "br-time" }, new Date(x.t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })), h("span", { class: "lbl" }, x.title, h("small", null, " " + hostOf(x.url))),
        x.by === "agent" ? h("span", { class: "chip agent" }, "Agent") : null, x.profile ? h("span", { class: "chip line" }, x.profile) : null,
        h("button", { class: "icon-btn quiet", type: "button", tip: "Remove from history", onclick: e => { e.stopPropagation(); S.set(s => ({ ...s, history: s.history.filter(z => z.id !== x.id) })); } }, icon("x", 14))));
    }
    list.replaceChildren(...(out.length ? out : [ui.empty("history", "No history", q ? "Nothing matches your search." : "Pages you visit will show up here.")]));
  };
  el.append(h("div", { class: "br-dochead" }, h("h1", null, "History"),
    h("div", { class: "br-tools" }, h("input", { class: "input", placeholder: "Search history", "aria-label": "Search history", oninput: e => { q = e.target.value; draw(); } }),
      ui.seg([["all", "All"], ["you", "You"], ["agent", "Agent"]], who, v => { who = v; draw(); }, "Who opened it"), btn("Clear history", { kind: "danger", onclick: clearHistory }))), list);
  el._draw = draw; draw(); return el;
}
function clearHistory() {
  confirm({ title: "Delete all history?", text: "This removes every page from your history on this computer. Bookmarks and downloads stay.", confirmLabel: "Delete all history", danger: true }).then(ok => { if (ok) { S.set({ history: [] }); toast("History cleared"); } });
}
function bookmarksPage(t) {
  let sel = "all";
  const el = h("div", { class: "br-doc br-bm" }), side = h("nav", { class: "br-bmside", "aria-label": "Folders" }), list = h("div", { class: "br-list" });
  const draw = () => {
    const s = S.get(), inF = f => s.bookmarks.filter(b => f === "all" ? true : f === "none" ? !b.folder : b.folder === f);
    const folder = (id, label, n, ic, del) => h("div", { class: "item hover-host", role: "button", tabIndex: 0, "aria-current": sel === id ? "true" : null, onclick: () => { sel = id; draw(); }, onkeydown: e => { if (e.key === "Enter") { sel = id; draw(); } } },
      icon(ic), h("span", { class: "lbl" }, label), h("small", null, n), del ? h("button", { class: "icon-btn quiet", type: "button", tip: `Delete folder “${label}”`, onclick: e => { e.stopPropagation(); deleteFolder(id, label, () => { sel = "all"; }); } }, icon("trash", 14)) : null);
    side.replaceChildren(folder("all", "All bookmarks", s.bookmarks.length, "bookmark"), folder("none", "Unfiled", inF("none").length, "file"), ...s.folders.map(f => folder(f.id, f.name, inF(f.id).length, "folder", true)),
      h("button", { class: "item", type: "button", onclick: newFolder }, icon("plus"), h("span", { class: "lbl" }, "New folder")));
    const rows = inF(sel);
    list.replaceChildren(...(rows.length ? rows.map(b => h("div", { class: "item hover-host br-hrow", role: "link", tabIndex: 0, onclick: () => go(t.id, b.url), onkeydown: e => { if (e.key === "Enter") go(t.id, b.url); } },
      icon("bookmark"), h("span", { class: "lbl" }, b.title, h("small", null, " " + hostOf(b.url))),
      h("button", { class: "icon-btn quiet", type: "button", tip: "Move to folder", onclick: e => { e.stopPropagation(); menu(e.currentTarget, folderItems(b.url), { align: "end" }); } }, icon("folder", 14)),
      h("button", { class: "icon-btn quiet", type: "button", tip: "Remove bookmark", onclick: e => { e.stopPropagation(); S.set(z => ({ ...z, bookmarks: z.bookmarks.filter(x => x.id !== b.id) })); } }, icon("x", 14)))) : [ui.empty("bookmark", "No bookmarks here", "Press ⌘D on a page to keep it.")]));
  };
  el.append(h("div", { class: "br-dochead" }, h("h1", null, "Bookmarks"), h("div", { class: "br-tools" }, btn("Import bookmarks…", { icon: "upload", onclick: importBookmarks }))), h("div", { class: "br-bmgrid" }, side, list));
  el._draw = draw; draw(); return el;
}
function deleteFolder(id, label, after) {
  const n = S.get().bookmarks.filter(b => b.folder === id).length;
  confirm({ title: `Delete “${label}”?`, text: n ? `Its ${plural(n, "bookmark")} will move to Unfiled.` : "The folder is empty.", confirmLabel: "Delete folder", danger: true }).then(ok => {
    if (!ok) return; S.set(s => ({ ...s, folders: s.folders.filter(f => f.id !== id), bookmarks: s.bookmarks.map(b => b.folder === id ? { ...b, folder: null } : b) })); if (after) after();
  });
}

/* what the page area shows for a tab: a status card, or the page itself */
function pageFor(t, v) {
  const r = R.get(), p = parse(t.url), eng = ENGINES[t.engine];
  if (r.owner[t.id] != null && r.owner[t.id] !== v.id && views.has(r.owner[t.id]) && r.view[r.owner[t.id]] === t.id)
    return ui.empty("columns", "This tab is open in another Browser view", "A tab can only be shown in one view at a time.", btn("Move it here", { kind: "primary", onclick: () => { const o = r.owner[t.id], n = pickNeighbour(t.id); if (n && views.has(o)) setView(o, n.id); setView(v.id, t.id); } }));
  if (t.profile.startsWith("p-") && r.ready[t.profile] === false) return ui.empty("layers", "This tab is waiting for its project profile", `The ${profName(t.profile)} profile is being set up on this computer. This takes a moment.`, h("span", { class: "spin" }, icon("refresh", 16)));
  if (t.failed) return ui.empty("warn", `${eng} couldn’t start`, "The engine didn’t finish downloading. You can try again, or keep using the built-in engine.", btn("Retry", { kind: "primary", onclick: () => reopenIn(t.id, t.engine) }), btn("Use built-in", { onclick: () => reopenIn(t.id, "builtin") }));
  if (t.starting) return ui.empty("cpu", `Starting ${eng}`, "Getting the engine ready for this tab.", h("span", { class: "spin" }, icon("refresh", 16)));
  if (p.kind === "blocked" && !t.allow) return blockedPage(t, p, v);
  if (t.reader && isArticle(t.url)) return readerPage(t, p);
  switch (p.kind) {
    case "newtab": return startPage(t, v);
    case "history": return historyPage(t);
    case "bookmarks": return bookmarksPage(t);
    case "search": return searchPage(t, p);
    case "article": return articlePage(t, p);
    case "file": return filePage(t, p);
    case "error": return ui.empty("cloudoff", "This page can’t be found", `Mini couldn’t reach “${p.host}”.`, btn("Try again", { onclick: () => reload(t.id) }));
    default: return sitePage(t, p);
  }
}

/* ───────── find in page ───────── */
function clearMarks(root) { root.querySelectorAll("mark.br-hit").forEach(m => m.replaceWith(document.createTextNode(m.textContent))); root.normalize(); }
function highlight(root, q) {
  clearMarks(root);
  if (!q) return [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.nodeValue.trim() && !n.parentElement.closest("script,style,button,.br-nofind") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  const marks = [], lq = q.toLowerCase();
  for (const n of nodes) {
    const txt = n.nodeValue, low = txt.toLowerCase(); let i = low.indexOf(lq), last = 0;
    if (i < 0) continue;
    const frag = document.createDocumentFragment();
    while (i >= 0) { frag.append(txt.slice(last, i)); const m = h("mark", { class: "br-hit" }, txt.slice(i, i + q.length)); marks.push(m); frag.append(m); last = i + q.length; i = low.indexOf(lq, last); }
    frag.append(txt.slice(last)); n.replaceWith(frag);
  }
  return marks;
}
function runFind(v, dir = 0) {
  const f = v.find; if (!f || !v.zoomEl) return;
  v.marks = highlight(v.zoomEl, f.q);
  const n = v.marks.length;
  f.i = n ? (f.i + dir + n) % n : 0;
  if (n) { v.marks[f.i].classList.add("cur"); v.marks[f.i].scrollIntoView({ block: "center", behavior: "auto" }); }
  if (v.findCount) v.findCount.textContent = f.q ? (n ? `${f.i + 1} of ${n}` : "No matches") : "";
}

/* ───────── developer tools (a simple docked panel) ───────── */
function elLabel(el) { return `<${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/)[0] : ""}>`; }
function pathOf(el, root) { const out = []; for (let e = el; e && e !== root; e = e.parentElement) out.unshift(elLabel(e).slice(1, -1)); return out.join(" › "); }
function devPanel(v, t) {
  const d = R.get().dev, root = v.zoomEl;
  const tabBtn = (k, label) => h("button", { type: "button", "aria-pressed": String(d.tab === k), onclick: () => R.set({ dev: { ...d, tab: k } }) }, label);
  const body = h("div", { class: "br-devbody scroll" });
  const node = (el, depth) => {
    const kids = [...el.children].filter(c => !c.matches("mark"));
    const label = h("span", { class: "br-dl", onclick: () => select(el) }, elLabel(el), kids.length ? "" : h("em", null, " " + (el.textContent || "").trim().slice(0, 36)));
    if (!kids.length || depth > 5) return h("div", { class: "br-dn" }, label);
    return h("details", { class: "br-dn", open: depth < 2 }, h("summary", null, label), ...kids.slice(0, 24).map(c => node(c, depth + 1)));
  };
  const select = el => { root.querySelectorAll(".br-pick").forEach(x => x.classList.remove("br-pick")); el.classList.add("br-pick"); el.scrollIntoView({ block: "nearest" }); const b = el.getBoundingClientRect(); R.set({ dev: { ...R.get().dev, sel: { path: pathOf(el, root), w: Math.round(b.width), h: Math.round(b.height) } } }); };
  v.devSelect = select;
  if (d.tab === "elements") body.append(...[d.sel ? h("p", { class: "br-dsel" }, h("strong", null, d.sel.path), h("small", null, `  ${d.sel.w} × ${d.sel.h}`)) : null, root ? node(root.firstElementChild || root, 0) : null, d.inspect ? h("p", { class: "quiet-text" }, "Click an element on the page to inspect it.") : null].filter(Boolean));
  if (d.tab === "console") body.append(...["Navigated to " + t.url, `Engine: ${ENGINES[t.engine]}`, `Zoom ${t.zoom}%`].map(l => h("div", { class: "br-cl" }, l)), h("input", { class: "input", placeholder: "Evaluate…", "aria-label": "Console input", onkeydown: e => { if (e.key === "Enter" && e.target.value) { body.insertBefore(h("div", { class: "br-cl" }, "› " + e.target.value, h("em", null, "  not evaluated in this mock")), e.target); e.target.value = ""; } } }));
  if (d.tab === "network") body.append(...[["GET", t.url, 200, "12 kB"], ["GET", "/styles/site.css", 200, "4 kB"], ["GET", "/images/hero.png", 200, "88 kB"], ["GET", "/api/session", 304, "0 kB"]].map(([m, u, c, s]) => h("div", { class: "br-cl" }, `${m}  ${u.replace(/^https?:\/\/[^/]+/, "") || "/"}`, h("em", null, `  ${c} · ${s}`))));
  return h("div", { class: "br-dev", role: "region", "aria-label": "Developer tools" },
    h("div", { class: "br-devbar" }, h("div", { class: "seg", role: "group", "aria-label": "Panel" }, tabBtn("elements", "Elements"), tabBtn("console", "Console"), tabBtn("network", "Network")),
      iconBtn({ icon: "cursor", tip: "Inspect Element", kbd: "mod+shift+c", pressed: d.inspect, onclick: () => R.set({ dev: { ...d, inspect: !d.inspect, tab: "elements" } }) }), h("span", { class: "grow" }),
      iconBtn({ icon: "x", tip: "Close Developer Tools", onclick: () => closeDev() })), body);
}
const closeDev = () => { R.set({ dev: null }); views.forEach(v => v.zoomEl && v.zoomEl.querySelectorAll(".br-pick").forEach(x => x.classList.remove("br-pick"))); };
function openDev(inspect) { const v = curView(); if (!v) return; R.set({ dev: { pid: v.id, tab: "elements", inspect: !!inspect, sel: null } }); }

/* ───────── page actions and menus ───────── */
function askAgent(t, prompt) { M.open("agent", { beside: true, args: { prompt, context: { kind: "page", title: t.title, url: t.url } } }); }
function pageActions(t, sel) {
  const n = hiddenBlocks(hostOf(t.url)).length;
  const base = [
    { label: "Ask Agent about Page", icon: "agent", run: () => askAgent(t, `What is “${t.title}” about?`) },
    { label: "Save Page to Notes", icon: "note", run: () => toast("Saved the page to Notes", { action: { label: "Open", run: () => M.open("notes", { beside: true }) } }) },
    { label: "Run Recipe on Page…", icon: "zap", run: () => runRecipe(t) },
  ];
  const selection = sel ? ["-",
    { label: "Ask Agent about Selection", icon: "agent", run: () => askAgent(t, `Explain this: “${sel}”`) },
    { label: "Save Selection to Notes", icon: "note", run: () => toast("Saved the selection to Notes", { action: { label: "Open", run: () => M.open("notes", { beside: true }) } }) },
    { label: "Open Selection in Editor", icon: "code", run: () => M.open("editor", { beside: true, args: { text: sel } }) },
    { label: "Read Selection Aloud", icon: "speaker", run: () => toast(`Reading ${plural(sel.split(/\s+/).length, "word")} aloud`) }] : [];
  const layout = n ? ["-", { label: `Page layout: ${plural(n, "edit")} on site`, icon: "layers", disabled: true }, { label: "Revert This Site’s Layout", icon: "refresh", run: () => { S.set(s => { const l = { ...s.layouts }; delete l[hostOf(t.url)]; return { ...s, layouts: l }; }); toast("Layout restored for this site"); } }] : [];
  return [...base, ...selection, ...layout];
}
function runRecipe(t) {
  dialog({ title: "Run a recipe on this page", width: 380, body: RECIPES.map(r => h("button", { class: "item", type: "button", onclick: e => { e.currentTarget.closest(".layer").querySelector(".btn.ghost").click(); toast(`Running “${r}” on “${t.title}”…`, { action: { label: "Open Agent", run: () => askAgent(t, r) } }); } }, icon("zap"), h("span", { class: "lbl" }, r))), actions: [{ label: "Cancel", kind: "ghost" }] });
}
function pageMenu(v, t, e) {
  const sel = (window.getSelection().toString() || "").trim();
  const a = e.target.closest("a[href]"), img = e.target.closest("[data-img]"), bl = e.target.closest("[data-blk]");
  const items = [
    { label: "Back", icon: "left", kbd: "mod+[", disabled: !canBack(t), run: () => step(t.id, -1) }, { label: "Forward", icon: "right", kbd: "mod+]", disabled: !canFwd(t), run: () => step(t.id, 1) }, { label: "Reload", icon: "refresh", kbd: "mod+r", run: () => reload(t.id) }];
  if (a) items.push("-", { label: "Open Link in New Tab", icon: "plus", run: () => newTab({ url: a.href, background: true, after: t.id }) }, { label: "Open Link in Split Pane", icon: "split", run: () => openSplit(null, a.href) }, { label: "Copy Link Address", icon: "link", run: () => copy(a.href, "Link address copied") });
  if (img) items.push("-", { label: "Open Image in New Tab", icon: "plus", run: () => newTab({ url: img.dataset.img, background: true, after: t.id }) }, { label: "Copy Image Address", icon: "link", run: () => copy(img.dataset.img, "Image address copied") }, { label: "Copy Image", icon: "copy", run: () => toast("Image copied") });
  if (sel) items.push("-", { label: "Copy", icon: "copy", kbd: "mod+c", run: () => copy(sel, "Copied") });
  items.push("-", ...pageActions(t, sel));
  if (bl && !bl.closest(".br-start,.br-doc")) items.push("-", { label: "Hide This Section", icon: "eyeoff", run: () => { const host = hostOf(t.url); S.set(s => ({ ...s, layouts: { ...s.layouts, [host]: [...new Set([...(s.layouts[host] || []), bl.dataset.blk])] } })); } });
  if (t.engine !== "builtin") items.push("-", { label: "Reopen in Built-in (WebKit)", icon: "globe", run: () => reopenIn(t.id, "builtin") });
  items.push("-", { label: "Developer Tools", icon: "code", kbd: "alt+mod+i", run: () => openDev(false) }, { label: "Inspect Element", icon: "cursor", kbd: "shift+mod+c", run: () => { openDev(true); setTimeout(() => { if (e.target && v.devSelect) { v.devSelect(e.target); } }, 60); } });
  contextMenu(e, items);
}
function groupItems(t) {
  const gs = S.get().groups;
  return [{ label: "Add to new group…", icon: "plus", run: () => prompt({ title: "New group", label: "Group name", confirmLabel: "Create" }).then(n => n && n.trim() && setGroup(t.id, n.trim())) },
    ...gs.filter(g => g.id !== t.group).map(g => ({ label: `Move to ${g.name}`, icon: "tag", run: () => patch(t.id, { group: g.id }) })),
    t.group ? { label: "Remove from group", icon: "x", run: () => patch(t.id, { group: null }) } : null].filter(Boolean);
}
function engineItems(t) {
  const host = hostOf(t.url), rule = S.get().rules[host], out = [];
  for (const e of Object.keys(ENGINES)) if (e !== t.engine) out.push({ label: `Reopen in ${ENGINES[e]}`, icon: "refresh", run: () => reopenIn(t.id, e) });
  if (!host || t.url.startsWith("mini://")) return out;
  for (const e of ["chromium", "webkit"]) if (rule !== e) out.push({ label: `Always open ${host} in ${ENGINES[e]}`, icon: "pin", run: () => { setRule(host, e); toast(`${host} will open in ${ENGINES[e]}`); if (t.engine !== e) reopenIn(t.id, e); } });
  if (rule) out.push({ label: `Stop opening ${host} in ${ENGINES[rule]}`, icon: "x", run: () => { setRule(host, null); toast(`${host} no longer has an engine rule`); } }, { label: "Clear site rule", icon: "trash", run: () => { setRule(host, null); toast("Site rule cleared"); } });
  return out;
}
function tabMenu(t) {
  const snz = [["Until tonight", at(0, 20), "tonight"], ["Until tomorrow", at(1, 8), "tomorrow"], ["Until next week", at(7, 8), "next week"]];
  const items = [];
  if (!t.agent) items.push({ label: t.pinned ? "Unpin tab" : "Pin tab", icon: "pin", run: () => patch(t.id, { pinned: !t.pinned, group: t.pinned ? t.group : null }) });
  items.push(t.snooze ? { label: "Bring back now", icon: "bell", run: () => patch(t.id, { snooze: 0 }) } : { label: "Snooze", icon: "clock", items: snz.map(([label, ts, w]) => ({ label, run: () => snooze(t.id, ts, w) })) },
    { label: "Group", icon: "tag", items: groupItems(t) });
  if (t.agent) items.push("-", t.agent.state === "paused" ? { label: "Resume agent", icon: "play", run: () => agentDo(t.id, "resume") } : { label: "Pause agent", icon: "pause", run: () => agentDo(t.id, "pause") }, t.agent.state === "taken" ? { label: "Hand back to the agent", icon: "agent", run: () => agentDo(t.id, "handback") } : { label: "Take over this tab", icon: "hand", run: () => agentDo(t.id, "takeover") });
  items.push("-", { label: "Copy link", icon: "link", run: () => copy(t.url, "Link copied") }, { label: "Duplicate", icon: "copy", run: () => duplicate(t.id) }, { label: "Inspect page", icon: "code", run: () => { const v = curView(); if (v) { setView(v.id, t.id); openDev(false); } } });
  if (t.audible || t.muted) items.push({ label: t.muted ? "Unmute Tab" : t.muteFailed ? "Try muting again" : "Mute Tab", icon: "speaker", run: () => toggleMute(t.id) });
  items.push(t.sleeping ? { label: "Wake up", icon: "zap", run: () => patch(t.id, { sleeping: false }) } : { label: "Put to sleep", icon: "pause", run: () => sleepTab(t.id) },
    "-", { label: "Open in Split Pane", icon: "split", run: () => openSplit(t.id) }, { label: "Open in New Window", icon: "window", run: () => toast("Opened in a new window") },
    { label: "Engine", icon: "cpu", items: engineItems(t) }, "-", { label: "Close tab", icon: "x", kbd: "mod+w", run: () => closeTab(t.id) });
  if (tabs().some(x => x.profile === "private")) items.push({ label: "Close all private tabs", icon: "eyeoff", run: closePrivate });
  return items;
}

/* ───────── the tab list: sidebar, popover and the optional strip use the same data ───────── */
let dragId = null;
function favicon(t) {
  if (t.profile === "private") return h("span", { class: "br-fav" }, icon("eyeoff", 12));
  if (t.agent || t.profile === "agent") return h("span", { class: "br-fav" }, icon("agent", 12));
  const k = parse(t.url).kind;
  return h("span", { class: "br-fav" }, ["newtab", "history", "bookmarks"].includes(k) ? icon(k === "bookmarks" ? "bookmark" : k === "history" ? "history" : "plus", 12) : cap((showHost(t.url) || "n")[0]));
}
function markers(t) {
  return [t.agent ? h("span", { class: "br-mark agent", tip: "The agent is using this tab" }, icon("agent", 12)) : null,
    t.audible || t.muted ? h("button", { class: "br-mark", type: "button", tip: t.muted ? "Unmute Tab" : "Mute Tab", onclick: e => { e.stopPropagation(); toggleMute(t.id); } }, icon(t.muted ? "cloudoff" : "speaker", 12)) : null,
    isLoading(t.id) ? h("span", { class: "pulse br-pulse" }) : null];
}
function tabList(v) {
  const root = h("div", { class: "br-tabs hover-host" });
  let showSnoozed = false;
  const pick = (t, e) => { if (e && (e.metaKey || e.ctrlKey)) return; setView(v.id, t.id); };
  const rowEvents = t => ({
    draggable: true, onclick: e => pick(t, e), onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(t); } },
    oncontextmenu: e => { e.preventDefault(); contextMenu(e, tabMenu(t)); }, onauxclick: e => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } },
    ondragstart: e => { dragId = t.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.id); }, ondragend: () => { dragId = null; root.querySelectorAll(".drop").forEach(x => x.classList.remove("drop")); },
    ondragover: e => { if (dragId && dragId !== t.id) { e.preventDefault(); e.currentTarget.classList.add("drop"); } }, ondragleave: e => e.currentTarget.classList.remove("drop"),
    ondrop: e => { e.preventDefault(); const id = dragId; dragId = null; if (id) moveTab(id, t.id); },
  });
  const row = t => h("div", { class: `item br-tab hover-host${t.sleeping ? " sleep" : ""}`, role: "button", tabIndex: 0, tip: t.sleeping ? `${t.title} (asleep)` : t.title, "aria-current": R.get().view[v.id] === t.id ? "true" : null, ...rowEvents(t) },
    favicon(t), h("span", { class: "lbl" }, t.title), ...markers(t),
    h("button", { class: "icon-btn quiet", type: "button", tip: "Close tab", onclick: e => { e.stopPropagation(); closeTab(t.id); } }, icon("x", 12)));
  const pin = t => h("div", { class: `br-pin${t.sleeping ? " sleep" : ""}`, role: "button", tabIndex: 0, tip: t.title, "aria-current": R.get().view[v.id] === t.id ? "true" : null, ...rowEvents(t) }, favicon(t));
  const groupHead = g => h("div", { class: "item br-grp", role: "button", tabIndex: 0, "aria-expanded": String(!g.collapsed),
    onclick: () => S.set(s => ({ ...s, groups: s.groups.map(x => x.id === g.id ? { ...x, collapsed: !x.collapsed } : x) })), onkeydown: e => { if (e.key === "Enter") e.currentTarget.click(); },
    oncontextmenu: e => { e.preventDefault(); contextMenu(e, groupMenu(g)); } },
    h("span", { class: "br-dot", style: { background: `var(--${g.color})` } }), h("span", { class: "lbl" }, g.name), icon(g.collapsed ? "right" : "down", 12));
  const draw = () => {
    if (dragId) return;
    const s = S.get(), live = s.tabs.filter(t => !t.snooze), pins = live.filter(t => t.pinned), snoozed = s.tabs.filter(t => t.snooze), out = [], seen = new Set();
    for (const t of live) {
      if (t.pinned) continue;
      if (!t.group) { out.push(row(t)); continue; }
      if (seen.has(t.group)) continue; seen.add(t.group);
      const g = s.groups.find(x => x.id === t.group); if (!g) { out.push(row(t)); continue; }
      out.push(groupHead(g)); if (!g.collapsed) out.push(...live.filter(x => !x.pinned && x.group === g.id).map(x => h("div", { class: "br-ind" }, row(x))));
    }
    root.replaceChildren(
      h("div", { class: "br-th" }, h("span", null, "Tabs"), iconBtn({ icon: "plus", tip: "New tab", kbd: "mod+t", quiet: true, size: 14, onclick: () => newTab() }),
        iconBtn({ icon: "more", tip: "Tab list options", quiet: true, size: 14, onclick: e => menu(e.currentTarget, listMenu, { align: "end" }) })),
      pins.length ? h("div", { class: "br-pins" }, pins.map(pin)) : null, ...out,
      snoozed.length ? h("div", null, h("button", { class: "item br-sn", type: "button", "aria-expanded": String(showSnoozed), onclick: () => { showSnoozed = !showSnoozed; draw(); } }, icon("clock"), h("span", { class: "lbl" }, `Snoozed (${snoozed.length})`), icon(showSnoozed ? "down" : "right", 12)),
        showSnoozed ? snoozed.map(t => h("div", { class: "item br-tab hover-host", tip: `${t.title}: back ${new Date(t.snooze).toLocaleString(undefined, { weekday: "short", hour: "numeric" })}` }, favicon(t), h("span", { class: "lbl" }, t.title),
          h("button", { class: "br-link", type: "button", onclick: () => patch(t.id, { snooze: 0 }) }, "Bring back now"))) : null) : null);
  };
  root._draw = draw; draw(); return root;
}
const listMenu = () => [{ label: "New tab", icon: "plus", kbd: "mod+t", run: () => newTab() }, { label: "New private tab", icon: "eyeoff", kbd: "shift+mod+n", run: () => newTab({ private: true }) }, { label: "Reopen closed tab", icon: "history", kbd: "shift+mod+t", disabled: !S.get().closed.length, run: reopenClosed }, "-",
  { label: "Close all private tabs", icon: "x", run: closePrivate }, { label: "Send research packet…", icon: "send", run: researchPacket }];
function groupMenu(g) {
  return [{ label: "Rename group…", icon: "edit", run: () => prompt({ title: "Rename group", label: "Group name", value: g.name }).then(n => n && n.trim() && S.set(s => ({ ...s, groups: s.groups.map(x => x.id === g.id ? { ...x, name: n.trim() } : x) }))) },
    { label: "Colour", icon: "tag", items: GROUP_COLORS.map(c => ({ label: cap(c), checked: g.color === c, run: () => S.set(s => ({ ...s, groups: s.groups.map(x => x.id === g.id ? { ...x, color: c } : x) })) })) },
    { label: "Ungroup", icon: "x", run: () => S.set(s => ({ ...s, groups: s.groups.filter(x => x.id !== g.id), tabs: s.tabs.map(t => t.group === g.id ? { ...t, group: null } : t) })) },
    { label: "Close group", icon: "trash", danger: true, run: () => tabs().filter(t => t.group === g.id).forEach(t => closeTab(t.id, { quiet: true })) }];
}
function tabsPopover(v, anchor) {
  const list = tabList(v); let un = () => {};
  const p = popover(anchor, list, { width: 300, align: "end", label: "Tabs", onClose: () => un() });
  const subs = [S.sub(list._draw), R.sub(list._draw)]; un = () => subs.forEach(f => f());
  list.addEventListener("click", e => { if (e.target.closest(".br-tab,.br-pin") && !e.target.closest(".icon-btn,.br-mark")) setTimeout(p.close, 0); });
}

/* ───────── panels ───────── */
function agentDo(id, action) {
  M.emit("browser:agent", { action });
  const t = tab(id), req = R.get().req;
  if (action === "allow") { if (req) patch(req.tabId, { agent: { state: "active", task: req.task, granted: true } }); return R.set({ req: null }); }
  if (action === "deny") return R.set({ req: null });
  if (!t || !t.agent) return;
  if (action === "stop") { patch(id, { agent: null }); return toast("The agent stopped using this tab"); }
  patch(id, { agent: { ...t.agent, state: { pause: "paused", resume: "active", takeover: "taken", handback: "active" }[action] } });
}
M.on("agent:browser", ({ state, task } = {}) => {
  const t = curTab(), live = tabs().find(x => x.agent);
  if (state === "request") {
    /* Beside, never in place: the request comes from the Agent's pane, and the person has to see both the ask and the chat. */
    if (!curView()) M.open("browser", { beside: true });
    const ask = curTab() || t;
    if (ask) R.set({ req: { tabId: ask.id, task: task || "the current task" } });
    return;
  }
  if (state === "start") {
    if (live) return;
    const n = newTab({ profile: "agent", by: "agent", url: "https://duckduckgo.com/?q=" + encodeURIComponent(task || "agent research"), agent: { state: "active", task: task || "research" }, background: true });
    toast("The agent opened a tab", { action: { label: "Show", run: () => { const v = curView(); if (v) setView(v.id, n.id); } } });
    ["https://developer.mozilla.org/en-US/docs/Web/CSS/zoom", "https://notes.example.com/essays/slow-software"].forEach((u, i) => setTimeout(() => { const x = tab(n.id); if (x && x.agent && x.agent.state === "active") go(n.id, u); }, 3500 * (i + 1)));
    return;
  }
  if (!live) return;
  if (state === "pause") patch(live.id, { agent: { ...live.agent, state: "paused" } });
  if (state === "stop") patch(live.id, { agent: null });
});

function siteInfo(v, anchor) {
  const t = viewTab(v), host = hostOf(t.url), secure = t.url.startsWith("https://"), internal = t.url.startsWith("mini://") || t.url.startsWith("file://");
  const box = h("div", { class: "br-info" });
  const draw = () => {
    const s = S.get(), ans = Object.entries(s.answers[host] || {}), logins = s.logins[host] || [], cur = tab(t.id) || t;
    box.replaceChildren(
      h("div", { class: "br-ih" }, icon(internal ? "shield" : secure ? "lock" : "warn", 18), h("div", null, h("strong", null, host || "Mini"), h("small", null, internal ? "A page that belongs to Mini" : secure ? "Connection is secure" : "Connection is not secure"))),
      ui.setRow("Third-party cookies", s.settings.blockCookies ? `${hash(host) % 9 + 2} blocked on this page` : "Allowed", ui.toggle(s.settings.blockCookies, v => S.set(z => ({ ...z, settings: { ...z.settings, blockCookies: v } })), "Block third-party cookies")),
      h("h3", null, "Permissions you answered"),
      ...(ans.length ? ans.map(([k, val]) => h("div", { class: "item" }, icon(k === "camera" ? "eye" : k === "microphone" ? "mic" : "map"), h("span", { class: "lbl" }, `${cap(k)}: ${val === "allow" ? "Allowed" : "Blocked"}`),
        h("button", { class: "br-link", type: "button", onclick: () => S.set(z => { const a = { ...(z.answers[host] || {}) }; delete a[k]; return { ...z, answers: { ...z.answers, [host]: a } }; }) }, "Ask again"))) : [h("p", { class: "quiet-text" }, "You haven’t answered any for this site.")]),
      h("h3", null, "Saved logins"), ...(logins.length ? logins.map(u => h("div", { class: "item" }, icon("key"), h("span", { class: "lbl" }, u))) : [h("p", { class: "quiet-text" }, "None saved.")]),
      ui.setRow("Engine", ENGINES[cur.engine], btn("Change", { kind: "sm", onclick: e => menu(e.currentTarget, engineItems(cur), { align: "end" }) })),
      h("div", { class: "br-ifoot" }, btn("Copy link", { icon: "copy", onclick: () => copy(t.url, "Link copied") })));
  };
  let un = () => {};
  popover(anchor, box, { width: 340, align: "center", label: "Site information", onClose: () => un() });
  draw(); un = S.sub(draw);
}
function downloadsPopover(anchor) {
  const root = h("div", { class: "br-dls" });
  const row = d => h("div", { class: "item br-dl hover-host" }, icon(d.state === "done" ? "file" : "download"),
    h("span", { class: "lbl" }, d.name, h("small", null, d.state === "busy" ? ` ${Math.round(d.p)}% of ${d.size}` : d.state === "done" ? ` ${d.size} · ${d.host}` : ` ${d.state === "failed" ? "Failed" : "Cancelled"}`),
      d.state === "busy" ? h("span", { class: "br-bar" }, h("i", { style: { width: d.p + "%" } })) : null),
    d.state === "busy" ? iconBtn({ icon: "stop", tip: "Cancel", quiet: true, size: 14, onclick: () => { clearInterval(dlTimers[d.id]); S.set(s => ({ ...s, downloads: s.downloads.map(x => x.id === d.id ? { ...x, state: "cancelled" } : x) })); } }) : null,
    d.state === "done" ? iconBtn({ icon: "copy", tip: "Copy file location", quiet: true, size: 14, onclick: () => copy(`~/Downloads/${d.name}`, "File location copied") }) : null,
    d.state === "done" && /\.(pdf|txt|md|html?)$/i.test(d.name) ? iconBtn({ icon: "reader", tip: "Open in Reader", quiet: true, size: 14, onclick: () => { const t = newTab({ url: `file:///Users/vineeth/Downloads/${encodeURIComponent(d.name)}` }); setTimeout(() => patch(t.id, { reader: true }), 500); } }) : null,
    iconBtn({ icon: "trash", tip: "Remove from list", quiet: true, size: 14, onclick: () => { clearInterval(dlTimers[d.id]); S.set(s => ({ ...s, downloads: s.downloads.filter(x => x.id !== d.id) })); } }));
  const draw = () => {
    const ds = S.get().downloads;
    root.replaceChildren(h("div", { class: "br-th" }, h("span", null, "Downloads"), ds.length ? h("button", { class: "br-link", type: "button", onclick: () => S.set(s => ({ ...s, downloads: s.downloads.filter(d => d.state === "busy") })) }, "Clear") : null),
      ...(ds.length ? ds.map(row) : [ui.empty("download", "No downloads yet", "Files you download show up here.")]));
  };
  let un = () => {};
  popover(anchor, root, { width: 340, align: "end", label: "Downloads", onClose: () => un() });
  const seen = () => { if (S.get().downloads.some(d => !d.seen)) S.set(s => ({ ...s, downloads: s.downloads.map(d => ({ ...d, seen: true })) })); };
  seen(); draw(); un = S.sub(() => { seen(); draw(); });
}
function readerSettings(anchor, t) {
  const r0 = S.get().reader; let size = r0.size;
  const label = h("span", { class: "br-val" }, size + "px"), set = p => S.set(s => ({ ...s, reader: { ...s.reader, ...p } }));
  const step = d => { size = Math.max(14, Math.min(28, size + d)); label.textContent = size + "px"; set({ size }); };
  popover(anchor, h("div", { class: "br-rs" }, h("h3", null, "Reader settings"),
    ui.setRow("Font", null, ui.seg([["serif", "Serif"], ["sans", "Sans"], ["mono", "Mono"]], r0.font, f => set({ font: f }), "Font")),
    ui.setRow("Text size", null, h("div", { class: "row" }, iconBtn({ icon: "minus", tip: "Smaller text", size: 14, onclick: () => step(-2) }), label, iconBtn({ icon: "plus", tip: "Larger text", size: 14, onclick: () => step(2) }))),
    h("div", { class: "br-ifoot" }, btn("Ask the agent about this article", { icon: "agent", onclick: () => askAgent(t, "Summarise this article in five bullets.") }))), { width: 320, align: "end", label: "Reader settings" });
}
function profilePanel() {
  const body = h("div"), d = dialog({ title: "Profile for new tabs", width: 400, body, actions: [{ label: "Done", kind: "primary" }], onClose: () => un() });
  const draw = () => {
    const s = S.get(), all = [{ id: "personal", name: "Personal" }, ...s.profiles];
    body.replaceChildren(h("p", { class: "quiet-text" }, "New tabs open in"),
      ...all.map(p => h("div", { class: "item hover-host", role: "radio", "aria-checked": String(s.settings.newProfile === p.id), tabIndex: 0, onclick: () => setSetting({ newProfile: p.id }), onkeydown: e => { if (e.key === "Enter") setSetting({ newProfile: p.id }); } },
        h("span", { class: "check" }, s.settings.newProfile === p.id ? icon("check", 14) : null), icon(p.id === "personal" ? "user" : "layers"), h("span", { class: "lbl" }, p.name),
        p.id !== "personal" ? h("button", { class: "br-link quiet", type: "button", onclick: e => { e.stopPropagation(); clearProfile(p); } }, "Clear this project profile…") : null)),
      h("button", { class: "item", type: "button", onclick: addProfile }, icon("plus"), h("span", { class: "lbl" }, "Add a profile for a project…")));
  };
  const un = S.sub(draw); draw(); return d;
}
function addProfile() {
  prompt({ title: "Add a profile for a project", label: "Project name", placeholder: "e.g. Atlas", confirmLabel: "Add profile" }).then(n => {
    if (!n || !n.trim()) return; const id = "p-" + slug(n);
    if (S.get().profiles.some(p => p.id === id)) return toast("That profile already exists");
    S.set(s => ({ ...s, profiles: [...s.profiles, { id, name: n.trim() }] }));
    R.set(r => ({ ...r, ready: { ...r.ready, [id]: false } })); setTimeout(() => R.set(r => ({ ...r, ready: { ...r.ready, [id]: true } })), 1600);
    toast(`Profile “${n.trim()}” added`);
  });
}
function clearProfile(p) {
  const chk = h("input", { type: "checkbox" });
  confirm({ title: `Clear “${p.name}”?`, text: "This forgets the cookies, logins and site data of this project profile.", confirmLabel: "Clear profile", danger: true, extra: h("label", { class: "br-chk" }, chk, "Also remove the profile from this computer") }).then(ok => {
    if (!ok) return;
    if (chk.checked) { S.set(s => ({ ...s, profiles: s.profiles.filter(x => x.id !== p.id), tabs: s.tabs.map(t => t.profile === p.id ? { ...t, profile: "personal" } : t), settings: { ...s.settings, newProfile: s.settings.newProfile === p.id ? "personal" : s.settings.newProfile } })); toast(`Profile “${p.name}” removed from this computer`); }
    else { tabs().filter(t => t.profile === p.id).forEach(t => reload(t.id)); toast(`Cleared the site data of “${p.name}”`); }
  });
}
function linkDialog(url, project) {
  const p = S.get().profiles.find(x => x.name === project) || S.get().profiles[0];
  dialog({ title: `Open a link for ${p.name}?`, width: 400, body: [h("p", null, `This link came from the ${p.name} project.`), h("p", { class: "br-url" }, url)],
    actions: [{ label: "Cancel", kind: "ghost" }, { label: "Open in Personal", run: () => newTab({ url, profile: "personal" }) }, { label: `Open in ${p.name}`, kind: "primary", run: () => newTab({ url, profile: p.id }) }] });
}
function researchPacket() {
  const live = tabs().filter(t => !t.snooze && !t.url.startsWith("mini://")), sendable = live.filter(t => t.profile !== "private"), priv = live.length - sendable.length;
  const picks = new Set(sendable.map(t => t.id)); let project = "Atlas", excerpt = true;
  const title = h("input", { class: "input", value: "Research: " + (sendable[0] ? sendable[0].title : "Untitled"), "aria-label": "Title" }), why = h("textarea", { class: "input", rows: 3, "aria-label": "Why it matters (optional)", placeholder: "Optional" });
  const sum = h("p", { class: "br-sum" });
  const upd = () => { sum.textContent = `${plural(picks.size, "page")} ${excerpt ? "with a short excerpt from each" : "as titles and links only"} go to ${project}.${priv ? ` ${plural(priv, "private page")} left out.` : ""}`; };
  const lab = (t, el) => h("label", { class: "br-lab" }, h("span", null, t), el);
  const d = dialog({ title: "Send research packet", width: 460, body: [
    lab("Project", ui.select(["Atlas", "Mini platform", "Website refresh"], project, v => { project = v; upd(); }, "Project")), lab("Title", title),
    ui.setRow("Save a short excerpt from each page", null, ui.toggle(true, v => { excerpt = v; upd(); }, "Save a short excerpt from each page")),
    h("h3", null, "Pages to include"), ...sendable.map(t => h("label", { class: "br-chk" }, h("input", { type: "checkbox", checked: true, onchange: e => { e.target.checked ? picks.add(t.id) : picks.delete(t.id); upd(); } }), t.title)),
    lab("Why it matters (optional)", why), h("h3", null, "What will be sent"), sum],
    actions: [{ label: "Cancel", kind: "ghost" }, { label: "Send", kind: "primary", run: () => { if (!picks.size) { toast("Pick at least one page"); return false; } M.emit("browser:packet", { project, title: title.value, pages: [...picks] }); toast(`Sent “${title.value}” to ${project}`, { action: { label: "Open Agent", run: () => M.open("agent", { beside: true }) } }); } }] });
  void d; upd();
}
function sharePage(t) {
  const d = dialog({ title: "Share page", width: 400, body: [h("p", { class: "br-url" }, t.url), h("div", { class: "col", style: { gap: "2px" } },
    [["Copy link", "link", () => copy(t.url, "Link copied")], ["Send to the Agent", "agent", () => askAgent(t, "Remember this page for later.")], ["Save to Notes", "note", () => toast("Saved to Notes")], ["Email link", "mail", () => toast("Opened your mail app")]].map(([l, i, f]) => h("button", { class: "item", type: "button", onclick: () => { f(); d.close(); } }, icon(i), h("span", { class: "lbl" }, l))))], actions: [{ label: "Done", kind: "primary" }] });
}
function walkthrough() {
  const body = h("div", { class: "br-walk" }); let mode = "start", code = "", un = () => {};
  const d = dialog({ title: "Live walkthrough", width: 420, body, onClose: () => un() });
  const t0 = curTab(), title = h("input", { class: "input", value: t0 ? t0.title : "Walkthrough", "aria-label": "Start with title" }), codeIn = h("input", { class: "input", placeholder: "MINI-XXXX", "aria-label": "Join with invite code", oninput: e => { code = e.target.value; } });
  let share = true;
  const draw = () => {
    const w = R.get().walk, kids = [];
    if (!w) kids.push(ui.seg([["start", "Start"], ["join", "Join"]], mode, m => { mode = m; draw(); }, "Walkthrough"),
      mode === "start" ? [h("label", { class: "br-lab" }, h("span", null, "Start with title"), title), ui.setRow("Share this page", t0 ? t0.title : null, ui.toggle(share, v => { share = v; }, "Share this page")),
        h("div", { class: "br-ifoot" }, btn("Start", { kind: "primary", onclick: () => R.set({ walk: { role: "presenter", title: title.value, code: "MINI-" + hash(title.value).toString(36).slice(0, 4).toUpperCase(), people: ["Priya"], solo: false } }) }))]
        : [h("label", { class: "br-lab" }, h("span", null, "Join with invite code"), codeIn), h("div", { class: "br-ifoot" }, btn("Join", { kind: "primary", onclick: () => { if (!/^MINI-\w{3,}/i.test(code.trim())) return toast("That invite code doesn’t look right"); R.set({ walk: { role: "follower", title: "Walkthrough by Priya", code: code.trim().toUpperCase(), people: ["Priya"], solo: false } }); } }))]);
    else if (w.role === "presenter") kids.push(h("h3", null, w.title), ui.setRow("Invite code", w.code, btn("Copy invite code", { kind: "sm", onclick: () => copy(w.code, "Invite code copied") })), h("h3", null, "People"),
      ...w.people.map(p => h("div", { class: "item hover-host" }, icon("user"), h("span", { class: "lbl" }, p), h("button", { class: "br-link quiet", type: "button", onclick: () => R.set({ walk: { ...w, people: w.people.filter(x => x !== p) } }) }, "Remove"))),
      h("button", { class: "item", type: "button", onclick: () => prompt({ title: "Invite someone", label: "Name or email", confirmLabel: "Invite" }).then(n => { if (n && n.trim()) { R.set({ walk: { ...R.get().walk, people: [...R.get().walk.people, n.trim()] } }); toast(`Invited ${n.trim()}`); } }) }, icon("plus"), h("span", { class: "lbl" }, "Invite")),
      h("div", { class: "br-ifoot" }, btn("Share this page", { icon: "send", onclick: () => toast("Everyone is now looking at this page") }), btn("End", { kind: "danger", onclick: () => { R.set({ walk: null }); d.close(); toast("Walkthrough ended") } })));
    else kids.push(h("h3", null, w.title), h("p", { class: "quiet-text" }, w.solo ? "You’re exploring on your own." : "You’re following the presenter."), h("div", { class: "br-ifoot" },
      w.solo ? btn("Rejoin presenter", { kind: "primary", onclick: () => R.set({ walk: { ...w, solo: false } }) }) : btn("Explore on my own", { onclick: () => R.set({ walk: { ...w, solo: true } }) }), btn("Leave", { kind: "danger", onclick: () => { R.set({ walk: null }); d.close(); } })));
    body.replaceChildren(...kids.flat());
  };
  un = R.sub(draw); draw();
}
const setSetting = p => S.set(s => ({ ...s, settings: { ...s.settings, ...p } }));

/* ───────── small actions the menus, keys and palette share ───────── */
const ZOOMS = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];
function zoomBy(dir) {
  const t = curTab(); if (!t) return;
  const near = ZOOMS.reduce((b, z, k) => Math.abs(z - t.zoom) < Math.abs(ZOOMS[b] - t.zoom) ? k : b, 0);
  patch(t.id, { zoom: ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, near + dir))] });
}
const zoomReset = () => { const t = curTab(); if (t) patch(t.id, { zoom: 100 }); };
function toggleReader() {
  const t = curTab(); if (!t) return;
  if (!isArticle(t.url)) return toast("Reader isn’t available on this page");
  if (t.reader) return patch(t.id, { reader: false });
  setR("simp", t.id, true); patch(t.id, { reader: true });
  setTimeout(() => setR("simp", t.id, null), 600);
}
const withView = f => () => { const v = curView(); if (v) f(v, viewTab(v)); };
function goTab(n) {
  const v = curView(), list = order(), t = n === 9 ? list[list.length - 1] : list[n - 1];
  if (v && t) setView(v.id, t.id);
}
function cycleTab(d) {
  const v = curView(), list = order(); if (!v || !list.length) return;
  const i = list.findIndex(t => t.id === R.get().view[v.id]);
  setView(v.id, list[(i + d + list.length) % list.length].id);
}
function openPage(url) { const t = curTab(); if (t && parse(t.url).kind === "newtab") go(t.id, url); else newTab({ url }); }
function backForward(d) { const t = curTab(); if (t) step(t.id, d); }

/* ───────── the ⋯ menu ───────── */
function zoomRow() {
  const t = curTab(), btnZ = (ic, tip, f) => iconBtn({ icon: ic, tip, size: 14, onclick: f });
  return { el: h("div", { class: "br-zoomrow" }, h("span", null, "Zoom"), btnZ("minus", "Zoom out", () => zoomBy(-1)), h("button", { class: "br-link", type: "button", tip: "Reset zoom", onclick: zoomReset }, `${t ? t.zoom : 100}%`), btnZ("plus", "Zoom in", () => zoomBy(1))) };
}
function mainMenu(v) {
  const t = viewTab(v); if (!t) return [];
  const bm = bookmarkOf(t.url), ds = S.get().downloads;
  return [
    { label: "New tab", icon: "plus", kbd: "mod+t", run: () => newTab() },
    { label: "New private tab", icon: "eyeoff", kbd: "shift+mod+n", run: () => newTab({ private: true }) },
    { label: "Reopen closed tab", icon: "history", kbd: "shift+mod+t", disabled: !S.get().closed.length, run: reopenClosed },
    "-",
    { label: "Find in page", icon: "search", kbd: "mod+f", run: () => v.openFind() },
    { label: "Zoom", icon: "search", items: [{ label: "Zoom in", kbd: "mod+=", keep: true, run: () => zoomBy(1) }, { label: "Zoom out", kbd: "mod+-", keep: true, run: () => zoomBy(-1) }, { label: "Actual size", kbd: "mod+0", disabled: t.zoom === 100, run: zoomReset }, "-", ...[75, 100, 125, 150, 200].map(z => ({ label: `${z}%`, checked: t.zoom === z, run: () => patch(t.id, { zoom: z }) }))] },
    { label: "Reader mode", icon: "reader", kbd: "alt+mod+r", checked: t.reader, disabled: !isArticle(t.url), run: toggleReader },
    "-",
    { label: "Bookmarks", icon: "bookmark", items: [{ label: bm ? "Remove bookmark" : "Bookmark this page", kbd: "mod+d", run: () => toggleBookmark(t) }, { label: "Show all bookmarks", run: () => openPage("mini://bookmarks") }, "-", { label: "New folder…", icon: "folder", run: newFolder }, { label: "Import bookmarks…", icon: "upload", run: importBookmarks }] },
    { label: "History", icon: "history", run: () => openPage("mini://history") },
    { label: ds.some(d => d.state === "busy") ? "Downloads (in progress)" : "Downloads", icon: "download", run: () => downloadsPopover(v.omni) },
    "-",
    { label: "Page", icon: "doc", items: [...pageActions(t, ""), "-", { label: "Share page…", icon: "send", run: () => sharePage(t) }, { label: "Live walkthrough…", icon: "users", run: walkthrough }, { label: "Send research packet…", icon: "send", run: researchPacket }, "-",
      { label: "Go to home page", icon: "globe", run: () => go(t.id, homeUrl()) }, { label: "Open in system browser", icon: "popout", run: () => toast("Opened in your system browser") }] },
    { label: "Tab", icon: "window", items: tabMenu(t) },
    { label: "Site", icon: "shield", items: [{ label: "Site information…", icon: "info", run: () => siteInfo(v, v.omni) }, { label: "Profile for new tabs…", icon: "user", kbd: "alt+mod+p", run: profilePanel }, "-", ...engineItems(t)] },
    { label: "Developer", icon: "code", items: [{ label: "Developer Tools", icon: "code", kbd: "alt+mod+i", run: () => openDev(false) }, { label: "Inspect Element", icon: "cursor", kbd: "shift+mod+c", run: () => openDev(true) }, { label: "Inspect page", icon: "eye", run: () => openDev(false) }] },
    "-",
    { label: "Browser settings…", icon: "gear", run: () => M.settings.open("Browser") },
  ];
}

/* ───────── the address field's suggestions ───────── */
function suggest(q, t, typed) {
  const s = S.get(), text = q.trim(), low = text.toLowerCase(), out = [], seen = new Set();
  const add = x => { const k = x.kind === "tab" ? "tab" + x.id : x.url || x.q; if (out.length < 8 && !seen.has(k)) { seen.add(k); out.push(x); } };
  const hit = (...f) => !low || f.some(x => (x || "").toLowerCase().includes(low));
  if (typed && text) {
    const go1 = { kind: "go", icon: "globe", title: text, url: normalize(text), hint: "Go" }, se = { kind: "search", icon: "search", title: text, q: text, hint: "Search the web" };
    if (looksLikeUrl(text)) { add(go1); add(se); } else { add(se); }
  }
  s.tabs.filter(x => x.id !== t.id && x.profile !== "private" && hit(x.title, x.url)).slice(0, 3).forEach(x => add({ kind: "tab", id: x.id, icon: "window", title: x.title, sub: hostOf(x.url), hint: x.snooze ? "Snoozed tab" : "Open tab" }));
  if (low) s.bookmarks.filter(b => hit(b.title, b.url)).slice(0, 3).forEach(b => add({ kind: "bookmark", icon: "bookmark", title: b.title, sub: hostOf(b.url), url: b.url, hint: "Bookmark" }));
  s.history.filter(x => hit(x.title, x.url)).slice(0, low ? 4 : 4).forEach(x => add({ kind: "history", icon: "clock", title: x.title, sub: hostOf(x.url), url: x.url, hint: "History" }));
  return out;
}

/* ───────── the view: one per Browser pane ───────── */
const strip = (cls, ...kids) => h("div", { class: `br-s ${cls || ""}`, role: "region" }, ...kids);
const sbtn = (label, onclick, kind = "sm") => btn(label, { kind, onclick });

function mount(ctx) {
  const pid = ctx.pane.id, bar = ctx.pane.bar;
  const v = { id: pid, ctx, find: null, findCount: null, zoomEl: null, marks: [], devSelect: null, omni: null };
  views.set(pid, v);
  const memo = {}, upd = (name, key, draw) => { if (memo[name] !== key) { memo[name] = key; draw(); } };
  const T = () => viewTab(v);

  { // take a tab: the one a split asked for, the pane's own, or a free one
    const r = R.get(); let id = ctx.args.tab && tab(ctx.args.tab) ? ctx.args.tab : r.view[pid];
    if (!tab(id)) {
      const free = order().filter(x => { const o = r.owner[x.id]; return o == null || o === pid || !views.has(o); });
      id = (free.find(x => x.id === S.get().active) || free[0] || newTab({ background: true })).id;
    }
    setView(pid, id);
    if (ctx.args.url) newTab({ url: ctx.args.url });
  }

  /* address field */
  const input = h("input", { type: "text", role: "combobox", class: "br-input", "aria-label": "Address", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": `br-sg-${pid}`, autocomplete: "off", spellcheck: "false", autocapitalize: "off" });
  const lock = iconBtn({ icon: "lock", tip: "Site information", quiet: true, size: 14, cls: "br-lock", onclick: e => siteInfo(v, e.currentTarget) });
  const list = h("div", { class: "br-sugg", id: `br-sg-${pid}`, role: "listbox", "aria-label": "Suggestions", hidden: true, onmousedown: e => e.preventDefault() });
  const omni = h("div", { class: "br-omni" }, h("div", { class: "field br-field" }, lock, input), list);
  const load = h("div", { class: "br-load", "aria-hidden": "true", hidden: true }, h("i"));
  v.omni = omni;
  ctx.field.append(omni); bar.append(load);
  const om = { open: false, q: "", typed: false, sel: -1, items: [] };

  const placeholder = t => t && t.profile === "private" ? "Private: Search or type an address" : "Search or type an address";
  const restText = () => { const t = T(); return t ? showHost(t.url) : ""; };
  const closeSugg = () => { om.open = false; list.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  const mark = () => {
    [...list.querySelectorAll(".br-sg")].forEach((el, i) => { el.setAttribute("aria-selected", String(i === om.sel)); el.classList.toggle("hot", i === om.sel); });
    if (om.sel >= 0) input.setAttribute("aria-activedescendant", `br-sg-${pid}-${om.sel}`); else input.removeAttribute("aria-activedescendant");
  };
  const accept = (it, o = {}) => {
    const t = T(); if (!t) return;
    input.blur();
    if (o.beside) return newTab({ url: it.url || normalize(it.q || it.title), after: t.id });
    if (it.kind === "tab") { patch(it.id, { snooze: 0 }); return setView(pid, it.id); }
    go(t.id, it.url || it.q);
  };
  const drawSugg = () => {
    const t = T(); if (!t) return;
    om.items = suggest(om.q, t, om.typed); om.sel = Math.min(om.sel, om.items.length - 1);
    list.replaceChildren(
      ...om.items.map((it, i) => h("div", { class: "br-sg", role: "option", id: `br-sg-${pid}-${i}`, "aria-selected": "false", onclick: () => accept(it), onmousemove: () => { if (om.sel !== i) { om.sel = i; mark(); } } },
        icon(it.icon, 14), h("span", { class: "lbl" }, it.title, it.sub ? h("small", null, it.sub) : null), h("small", { class: "br-hint" }, it.hint))),
      h("div", { class: "br-hints" }, [["tab", "complete"], ["enter", "go"], ["alt+enter", "open beside"], ["mod+enter", "ask the agent"]].map(([k, l]) => h("span", null, h("span", { class: "kbd" }, M.kbdLabel(k)), l))));
    list.hidden = false; om.open = true; input.setAttribute("aria-expanded", "true"); mark();
  };
  input.addEventListener("focus", () => { const t = T(); input.value = t && parse(t.url).kind !== "newtab" ? t.url : ""; input.select(); om.q = ""; om.typed = false; om.sel = -1; drawSugg(); });
  input.addEventListener("blur", () => { closeSugg(); input.value = restText(); });
  input.addEventListener("input", () => { om.q = input.value; om.typed = true; om.sel = -1; drawSugg(); });
  input.addEventListener("keydown", e => {
    const n = om.items.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!om.open) return drawSugg(); om.sel = (om.sel + (e.key === "ArrowDown" ? 1 : -1) + n + 1) % (n + 1); if (om.sel === n) om.sel = -1; mark(); }
    else if (e.key === "Tab" && om.open && n && !e.shiftKey) { const it = om.items[om.sel >= 0 ? om.sel : om.items.findIndex(x => x.kind !== "search")]; if (!it) return; e.preventDefault(); input.value = it.url || it.title; om.q = input.value; om.typed = true; drawSugg(); }
    else if (e.key === "Enter") {
      e.preventDefault(); const t = T(), val = input.value.trim(), it = om.sel >= 0 ? om.items[om.sel] : null;
      if (e.metaKey || e.ctrlKey) { input.blur(); if (t && val) askAgent(t, val); return; }
      if (!val && !it) return input.blur();
      accept(it || { kind: "go", url: normalize(val), q: val }, { beside: e.altKey });
    } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); input.blur(); }
  });
  v.focusOmni = () => { input.focus(); };

  /* find strip, kept out of the redraw so typing in it is never interrupted */
  const findIn = h("input", { class: "input br-findin", placeholder: "Find in page", "aria-label": "Find in page" });
  v.findCount = h("span", { class: "br-count-text", "aria-live": "polite" });
  const closeFind = () => { if (v.zoomEl) clearMarks(v.zoomEl); v.find = null; v.marks = []; sync(); };
  const findBar = strip("br-find", icon("search", 14), findIn, v.findCount, iconBtn({ icon: "up", tip: "Previous match", size: 14, onclick: () => runFind(v, -1) }), iconBtn({ icon: "down", tip: "Next match", size: 14, onclick: () => runFind(v, 1) }), iconBtn({ icon: "x", tip: "Close find", size: 14, onclick: closeFind }));
  findBar.setAttribute("aria-label", "Find in page");
  findIn.addEventListener("input", () => { v.find.q = findIn.value; v.find.i = 0; runFind(v, 0); });
  findIn.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); runFind(v, e.shiftKey ? -1 : 1); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeFind(); } });
  v.openFind = () => { if (!v.find) { v.find = { q: "", i: 0 }; findIn.value = ""; v.findCount.textContent = ""; sync(); } findIn.focus(); findIn.select(); };
  v.closeFind = closeFind;

  /* page area */
  const zoomEl = h("div", { class: "br-zoom" });
  const scrollEl = h("div", { class: "br-scroll scroll", tabIndex: -1 }, zoomEl);
  v.zoomEl = zoomEl;
  const slots = { strip: h("div", { class: "br-tabstrip", hidden: true }), strips: h("div", { class: "br-strips" }), dev: h("div", { class: "br-devwrap", hidden: true }) };
  ctx.body.append(slots.strip, slots.strips, scrollEl, slots.dev);
  scrollEl.addEventListener("scroll", () => { const t = T(); if (t && t.hist[t.idx]) t.hist[t.idx].scroll = scrollEl.scrollTop; }, { passive: true }); // written in place on purpose: a state update per scroll tick would redraw the page
  zoomEl.addEventListener("contextmenu", e => { const t = T(); if (t) pageMenu(v, t, e); });
  const inspecting = () => { const d = R.get().dev; return d && d.pid === pid && d.inspect; };
  zoomEl.addEventListener("mouseover", e => { if (!inspecting()) return; zoomEl.querySelectorAll(".br-hover").forEach(x => x.classList.remove("br-hover")); e.target.classList.add("br-hover"); });
  zoomEl.addEventListener("mouseleave", () => zoomEl.querySelectorAll(".br-hover").forEach(x => x.classList.remove("br-hover")));
  zoomEl.addEventListener("click", e => { if (!inspecting() || !v.devSelect) return; e.preventDefault(); e.stopPropagation(); v.devSelect(e.target); }, true);

  const drawPage = t => {
    const r = R.get();
    let page;
    if (t.sleeping) page = ui.empty("clock", "This tab is asleep", "It was put to sleep to save memory.", btn("Wake up", { kind: "primary", onclick: () => patch(t.id, { sleeping: false }) }));
    else if (r.simp[t.id]) page = ui.empty("reader", "Simplifying the page", "Taking out everything except the article.", h("span", { class: "spin" }, icon("refresh", 16)));
    else page = pageFor(t, v);
    zoomEl.replaceChildren(page);
    scrollEl.scrollTop = (t.hist[t.idx] || {}).scroll || 0;
    if (v.find && v.find.q) runFind(v, 0);
  };

  /* what each slot shows */
  const navBtn = (ic, tip, kbd, f, off) => iconBtn({ icon: ic, tip, kbd, quiet: true, disabled: off, onclick: f });
  const drawNav = t => {
    const loading = isLoading(t.id), n = tabs().filter(x => !x.snooze).length;
    ctx.nav.replaceChildren(navBtn("left", "Back", "mod+[", () => step(t.id, -1), !canBack(t)), navBtn("right", "Forward", "mod+]", () => step(t.id, 1), !canFwd(t)),
      loading ? navBtn("stop", "Stop loading", "esc", () => cancelLoad(t.id)) : navBtn("refresh", "Reload", "mod+r", () => reload(t.id)),
      h("button", { class: "icon-btn quiet br-count", type: "button", tip: "Tabs", onclick: e => tabsPopover(v, e.currentTarget) }, icon("window", 16), h("b", null, String(n))));
  };
  const chip = (cls, kids, tip, onclick) => h("button", { class: `chip ${cls}`, type: "button", tip, onclick }, ...kids);
  const drawChips = t => {
    const s = S.get(), r = R.get(), out = [];
    if (t.agent) out.push(chip("agent", [icon("agent", 12), { active: "Agent working", paused: "Agent paused", taken: "You have control" }[t.agent.state] || "Agent"], "Open the Agent beside this tab", () => M.open("agent", { beside: true })));
    if (t.zoom !== 100) out.push(chip("", [`${t.zoom}%`], "Reset zoom to 100%", zoomReset));
    if (t.reader) out.push(chip("", [icon("reader", 12), "Reader"], "Reader settings", e => readerSettings(e.currentTarget, t)));
    if (t.profile !== "personal") out.push(chip(t.profile === "agent" ? "agent" : "line", [icon(t.profile === "private" ? "eyeoff" : "layers", 12), profName(t.profile)], "Profile for new tabs", profilePanel));
    if (t.engine !== "builtin") out.push(chip("line", [ENGINES[t.engine]], "Engine for this tab", e => menu(e.currentTarget, engineItems(t), { align: "end" })));
    else if (r.edl && r.edl.state === "downloading" && r.edl.tabId === t.id) out.push(chip("line", [h("span", { class: "spin" }, icon("refresh", 12)), `Getting ${ENGINES[r.edl.id]}`], "Engine download", null));
    const busy = s.downloads.some(d => d.state === "busy");
    if (busy || s.downloads.some(d => !d.seen)) out.push(chip("accent", [busy ? h("span", { class: "spin" }, icon("refresh", 12)) : icon("download", 12), busy ? "Downloading" : "Downloaded"], "Downloads", e => downloadsPopover(e.currentTarget)));
    if (t.audible) out.push(chip("", [icon("speaker", 12), t.muted ? "Muted" : "Playing"], t.muted ? "Unmute tab" : "Mute tab", () => toggleMute(t.id)));
    ctx.chips.replaceChildren(...out);
  };
  const drawActions = t => {
    ctx.actions.replaceChildren(...[iconBtn({ icon: "star", tip: bookmarkOf(t.url) ? "Remove bookmark" : "Bookmark this page", kbd: "mod+d", quiet: true, pressed: !!bookmarkOf(t.url), onclick: () => toggleBookmark(t) }),
      isArticle(t.url) ? iconBtn({ icon: "reader", tip: "Reader mode", kbd: "alt+mod+r", quiet: true, pressed: t.reader, onclick: toggleReader }) : null].filter(Boolean));
  };
  const drawStrips = t => {
    const r = R.get(), pr = r.prompt[t.id], out = [], edl = r.edl;
    if (v.find) out.push(findBar);
    if (r.req && r.req.tabId === t.id) out.push(strip("agent", icon("agent", 14), h("span", { class: "grow" }, h("strong", null, "The agent wants to use your tab"), h("small", null, r.req.task)), sbtn("Allow for this task", () => agentDo(t.id, "allow"), "sm primary"), sbtn("Don’t allow", () => agentDo(t.id, "deny"), "sm ghost")));
    if (t.agent) {
      const st = t.agent.state, say = { active: "The agent is working in this tab", paused: "The agent is paused", taken: "You have control of this tab" }[st];
      out.push(strip("agent", icon("agent", 14), h("span", { class: "grow" }, h("strong", null, say), h("small", null, t.agent.task || "")),
        st === "active" ? sbtn("Pause", () => agentDo(t.id, "pause")) : st === "paused" ? sbtn("Resume", () => agentDo(t.id, "resume")) : sbtn("Hand back", () => agentDo(t.id, "handback")),
        st === "active" ? sbtn("Take over", () => agentDo(t.id, "takeover")) : st === "paused" ? sbtn("Take over", () => agentDo(t.id, "takeover")) : null,
        t.agent.granted ? sbtn("Take back access", () => agentDo(t.id, "stop"), "sm ghost") : sbtn("Stop", () => agentDo(t.id, "stop"), "sm danger")));
    }
    if (pr && pr.kind === "permission") {
      let remember = false;
      out.push(strip("", icon(pr.perm === "camera" ? "eye" : pr.perm === "microphone" ? "mic" : "map", 14), h("span", { class: "grow" }, `${pr.host} wants to ${PERMS[pr.perm]}`),
        h("label", { class: "br-chk" }, h("input", { type: "checkbox", onchange: e => { remember = e.target.checked; } }), "Remember for this site"),
        sbtn("Allow", () => answerPermission(t, true, remember), "sm primary"), sbtn("Block", () => answerPermission(t, false, remember))));
    }
    if (pr && pr.kind === "file") out.push(strip("", icon("file", 14), h("span", { class: "grow" }, `${pr.host} wants you to choose a file`),
      sbtn("Choose file…", () => { setR("prompt", t.id, null); toast("Attached mini-architecture.pdf"); }, "sm primary"), sbtn("Cancel", () => setR("prompt", t.id, null), "sm ghost")));
    if (edl && (edl.tabId === t.id || edl.state === "failed")) {
      const failed = edl.state === "failed";
      out.push(strip(failed ? "bad" : "", icon(failed ? "warn" : "download", 14), h("span", { class: "grow" }, failed ? `${ENGINES[edl.id]} couldn’t finish downloading` : `Getting ${ENGINES[edl.id]}… ${Math.round(edl.p)}%`, failed ? null : h("span", { class: "br-bar" }, h("i", { style: { width: edl.p + "%" } }))),
        failed ? sbtn("Retry", () => downloadEngine(edl.id, edl.tabId)) : sbtn("Cancel", () => { clearInterval(engTimer); R.set({ edl: null }); }), sbtn("Dismiss", () => R.set({ edl: null }), "sm ghost")));
    }
    slots.strips.replaceChildren(...out);
  };
  const drawStrip = () => {
    const show = S.get().settings.strip === "always" || (S.get().settings.strip === "auto" && M.prefs.get().side === "rail");
    slots.strip.hidden = !show; if (!show) return slots.strip.replaceChildren();
    const cur = R.get().view[pid];
    slots.strip.replaceChildren(...order().map(t => h("div", { class: "br-st hover-host", role: "button", tabIndex: 0, "aria-current": String(t.id === cur), title: t.title,
      onclick: () => setView(pid, t.id), onkeydown: e => { if (e.key === "Enter") setView(pid, t.id); }, oncontextmenu: e => { e.preventDefault(); contextMenu(e, tabMenu(t)); }, onauxclick: e => { if (e.button === 1) closeTab(t.id); } },
      favicon(t), h("span", { class: "lbl" }, t.title), iconBtn({ icon: "x", tip: "Close tab", quiet: true, size: 12, onclick: e => { e.stopPropagation(); closeTab(t.id); } }))),
      iconBtn({ icon: "plus", tip: "New tab", kbd: "mod+t", size: 14, onclick: () => newTab() }));
  };
  const drawDev = t => {
    const d = R.get().dev, on = d && d.pid === pid;
    slots.dev.hidden = !on; slots.dev.replaceChildren(...(on ? [devPanel(v, t)] : []));
  };
  const drawBar = t => {
    const loading = isLoading(t.id), p = parse(t.url), secure = t.url.startsWith("https://"), internal = p.kind === "newtab" || p.kind === "history" || p.kind === "bookmarks" || p.kind === "file";
    input.placeholder = placeholder(t);
    if (document.activeElement !== input) input.value = restText();
    lock.replaceChildren(icon(internal ? "shield" : secure ? "lock" : "warn", 14));
    lock.hidden = p.kind === "newtab";
    load.hidden = !loading;
  };

  /* one memoised pass: each slot redraws only when what it shows changed */
  let lastLists = null;
  function sync() {
    const t = T(); if (!t) return;
    const s = S.get(), r = R.get(), host = hostOf(t.url), loading = isLoading(t.id), side = M.prefs.get().side;
    upd("bar", JSON.stringify([t.id, t.url, t.profile, loading, t.sleeping]), () => drawBar(t));
    upd("nav", JSON.stringify([canBack(t), canFwd(t), loading, tabs().filter(x => !x.snooze).length, t.id, t.idx]), () => drawNav(t));
    upd("chips", JSON.stringify([t.id, t.agent && t.agent.state, t.zoom, t.reader, t.profile, t.engine, t.audible, t.muted, s.downloads.map(d => [d.state, d.seen, d.state === "busy" ? 1 : 0]), r.edl && [r.edl.state, r.edl.id, r.edl.tabId === t.id], profName(t.profile)]), () => drawChips(t));
    upd("actions", JSON.stringify([t.id, t.url, !!bookmarkOf(t.url), t.reader]), () => drawActions(t));
    upd("strips", JSON.stringify([t.id, !!v.find, r.req, t.agent, r.prompt[t.id], r.edl && [r.edl.state, Math.round(r.edl.p), r.edl.tabId === t.id]]), () => drawStrips(t));
    upd("strip", JSON.stringify([s.settings.strip, side, R.view, order().map(x => [x.id, x.title, x.profile, x.pinned, x.agent && 1, x.sleeping]), r.view[pid]]), drawStrip);
    upd("page", JSON.stringify([t.id, t.url, t.rev, t.reader, t.engine, t.failed, t.starting, t.allow, t.sleeping, r.simp[t.id], t.profile, r.ready[t.profile], r.owner[t.id], r.view[r.owner[t.id]] === t.id, s.layouts[host], pid]), () => drawPage(t));
    upd("dev", JSON.stringify([r.dev, t.id, t.rev, t.url]), () => drawDev(t));
    if (zoomEl.style.zoom !== String(t.zoom / 100)) zoomEl.style.zoom = String(t.zoom / 100);
    // the history, bookmark and start pages draw themselves, so give them a nudge only when their data changed
    const lists = [s.history, s.bookmarks, s.folders, s.hideSuggestions];
    if (lastLists && lists.some((x, i) => x !== lastLists[i]) && zoomEl.firstElementChild && zoomEl.firstElementChild._draw) zoomEl.firstElementChild._draw();
    lastLists = lists;
    ctx.setTitle(t.title);
  }
  v.sync = sync;

  const side = tabList(v);
  ctx.side.append(side);
  let sideKey = "";
  const syncSide = () => {
    const s = S.get(), r = R.get(), k = JSON.stringify([s.tabs.map(x => [x.id, x.title, x.url, x.pinned, x.group, x.snooze, x.muted, x.audible, x.sleeping, x.profile, x.agent && x.agent.state, x.failed]), s.groups, r.view[pid], r.drag, r.loading]);
    if (k !== sideKey) { sideKey = k; side._draw(); }
  };
  const all = () => { sync(); syncSide(); };
  const unsubs = [S.sub(all), R.sub(all), M.prefs.sub(all)];
  all();

  ctx.setMenu(() => mainMenu(v));
  ctx.onArgs(a => { if (a.tab && tab(a.tab)) setView(pid, a.tab); if (a.url) newTab({ url: a.url }); });
  ctx.onCleanup(() => { unsubs.forEach(f => f()); views.delete(pid); load.remove(); });
}

/* ───────── shortcuts, palette, settings ───────── */
M.commands.add("browser", [
  { id: "new-tab", title: "New tab", group: "Tabs", kbd: "mod+t", icon: "plus", run: () => newTab() },
  { id: "new-private", title: "New private tab", group: "Tabs", kbd: "shift+mod+n", icon: "eyeoff", run: () => newTab({ private: true }) },
  { id: "reopen", title: "Reopen closed tab", group: "Tabs", kbd: "shift+mod+t", icon: "history", run: reopenClosed },
  { id: "close-tab", title: "Close tab", group: "Tabs", kbd: "mod+w", icon: "x", run: () => { const t = curTab(); if (t) closeTab(t.id); } },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ({ id: `tab-${n}`, title: n === 9 ? "Go to last tab" : `Go to tab ${n}`, group: "Tabs", kbd: `mod+${n}`, hidden: n !== 9 && n !== 1, icon: "window", run: () => goTab(n) })),
  { id: "prev-tab", title: "Previous tab", group: "Tabs", kbd: "shift+mod+[", icon: "left", run: () => cycleTab(-1) },
  { id: "next-tab", title: "Next tab", group: "Tabs", kbd: "shift+mod+]", icon: "right", run: () => cycleTab(1) },
  { id: "address", title: "Focus address field", group: "Page", kbd: "mod+l", icon: "search", run: () => { const v = curView(); if (v) v.focusOmni(); } },
  { id: "find", title: "Find in page", group: "Page", kbd: "mod+f", icon: "search", run: withView(v => v.openFind()) },
  { id: "reload", title: "Reload", group: "Page", kbd: "mod+r", icon: "refresh", run: () => { const t = curTab(); if (t) reload(t.id); } },
  { id: "reader", title: "Reader mode", group: "Page", kbd: "alt+mod+r", icon: "reader", run: toggleReader },
  { id: "bookmark", title: "Bookmark this page", group: "Page", kbd: "mod+d", icon: "star", run: () => { const t = curTab(); if (t) toggleBookmark(t); } },
  { id: "profile", title: "Profile for new tabs", group: "Page", kbd: "alt+mod+p", icon: "user", run: profilePanel },
  { id: "back", title: "Back", group: "History", kbd: ["mod+[", "alt+left"], icon: "left", run: () => backForward(-1) },
  { id: "forward", title: "Forward", group: "History", kbd: ["mod+]", "alt+right"], icon: "right", run: () => backForward(1) },
  { id: "zoom-in", title: "Zoom in", group: "Zoom", kbd: "mod+=", icon: "plus", run: () => zoomBy(1) },
  { id: "zoom-out", title: "Zoom out", group: "Zoom", kbd: "mod+-", icon: "minus", run: () => zoomBy(-1) },
  { id: "zoom-reset", title: "Actual size", group: "Zoom", kbd: "mod+0", icon: "search", run: zoomReset },
  { id: "devtools", title: "Developer Tools", group: "Developer", kbd: ["f12", "alt+mod+i"], icon: "code", run: () => openDev(false) },
  { id: "inspect", title: "Inspect Element", group: "Developer", kbd: "shift+mod+c", icon: "cursor", run: () => openDev(true) },
  { id: "downloads", title: "Downloads", group: "Page", icon: "download", run: withView(v => downloadsPopover(v.omni)) },
  { id: "history", title: "Show history", group: "Page", icon: "history", run: () => openPage("mini://history") },
  { id: "bookmarks", title: "Show bookmarks", group: "Page", icon: "bookmark", run: () => openPage("mini://bookmarks") },
  { id: "packet", title: "Send research packet…", group: "Page", icon: "send", run: researchPacket },
  { id: "walk", title: "Live walkthrough…", group: "Page", icon: "users", run: walkthrough },
  { id: "share", title: "Share page…", group: "Page", icon: "send", run: () => { const t = curTab(); if (t) sharePage(t); } },
  { id: "sim-agent", title: "Simulate: the agent uses a tab", group: "Agent", icon: "agent", run: () => M.emit("agent:browser", { state: "request", task: "Compare the three flight options for Lisbon" }) },
]);
M.commands.add("shell", [{ id: "browser-sim-agent", title: "Simulate: the agent uses a tab", icon: "agent", hidden: true, run: () => M.emit("agent:browser", { state: "request", task: "Compare the three flight options for Lisbon" }) }]);

M.commands.provider(q => {
  const low = q.trim().toLowerCase(); if (low.length === 1) return [];
  const s = S.get(), hit = (...f) => f.some(x => (x || "").toLowerCase().includes(low)), open = f => () => { M.open("browser"); f(); };
  const tab = t => ({ icon: "window", title: t.title, hint: "Open tab", run: open(() => { patch(t.id, { snooze: 0 }); const v = curView(); if (v) setView(v.id, t.id); }) });
  // nothing typed yet: the open tabs, so the Tabs scope is a tab switcher
  if (!low) return s.tabs.filter(t => t.profile !== "private").slice(0, 12).map(tab);
  return [
    ...s.tabs.filter(t => t.profile !== "private" && hit(t.title, t.url)).slice(0, 3).map(tab),
    ...s.bookmarks.filter(b => hit(b.title, b.url)).slice(0, 2).map(b => ({ icon: "bookmark", title: b.title, hint: "Bookmark", run: open(() => newTab({ url: b.url })) })),
    ...s.history.filter(x => hit(x.title, x.url)).slice(0, 2).map(x => ({ icon: "clock", title: x.title, hint: "History", run: open(() => newTab({ url: x.url })) })),
  ];
});

M.settings.add("Browser", () => {
  const s = S.get().settings, set = setSetting;
  const home = h("input", { class: "input", style: { width: "210px" }, value: s.home, "aria-label": "Home page", onchange: e => { const v = e.target.value.trim() || HOME; e.target.value = v; set({ home: v }); } });
  const mins = h("input", { class: "input", type: "number", min: "1", max: "240", style: { width: "80px" }, value: String(s.sleepMin), "aria-label": "Sleep tabs after (minutes)", onchange: e => { const n = Math.max(1, Math.min(240, parseInt(e.target.value, 10) || 30)); e.target.value = String(n); set({ sleepMin: n }); } });
  return [
    ui.setRow("Search engine", "Used when you type words in the address field", ui.select([["duckduckgo", "DuckDuckGo"], ["google", "Google"], ["bing", "Bing"]], s.engine, v => set({ engine: v }), "Search engine")),
    ui.setRow("Home page", "Opens for new tabs and Go to home page", home),
    ui.setRow("Tab strip inside the Browser", "Auto shows it only when the sidebar is a rail", ui.seg([["auto", "Auto"], ["always", "Always"], ["never", "Never"]], s.strip, v => set({ strip: v }), "Tab strip inside the Browser")),
    ui.setRow("Sleep tabs after (minutes)", "Tabs you haven’t used wake up when you open them", mins),
    ui.setRow("Block third-party cookies", "Sites can’t follow you from page to page", ui.toggle(s.blockCookies, v => set({ blockCookies: v }), "Block third-party cookies")),
    ui.setRow("Ask before opening a tab in another engine", "When a site rule wants a different engine", ui.toggle(s.askEngine, v => set({ askEngine: v }), "Ask before opening a tab in another engine")),
    ui.setRow("Profile for new tabs", "Where new tabs keep their cookies and logins", ui.select([["personal", "Personal"], ...S.get().profiles.map(p => [p.id, p.name])], s.newProfile, v => set({ newProfile: v }), "Profile for new tabs")),
  ];
});

/* ───────── style ───────── */
const css = `
.br-omni [hidden], .br-load[hidden], .br-tabstrip[hidden], .br-devwrap[hidden], .br-sugg[hidden] { display: none !important; }
.br-omni { position: relative; min-width: 0; }
.br-omni > .field { width: 100%; }
.br-field { position: relative; padding: 0 30px; justify-content: center; }
.br-field .br-input { text-align: center; text-overflow: ellipsis; }
.br-field:focus-within .br-input { text-align: left; }
.br-lock.icon-btn { position: absolute; left: 3px; top: 50%; transform: translateY(-50%); width: 24px; height: 24px; }
.br-field:focus-within .br-lock { opacity: 1; }
.br-sugg { position: absolute; top: calc(100% + 6px); left: 0; right: 0; z-index: 30; display: flex; flex-direction: column; padding: 4px; background: var(--mat-regular); backdrop-filter: var(--blur); -webkit-backdrop-filter: var(--blur); border-radius: var(--r-lg); box-shadow: var(--pop-shadow); animation: pop var(--fast) var(--ease); text-align: left; }
.br-sg { display: flex; align-items: center; gap: 8px; height: var(--row); padding: 0 8px; border-radius: var(--r-sm); color: var(--ink2); cursor: default; }
.br-sg.hot { background: var(--hover); } .br-sg[aria-selected="true"] { background: var(--press); color: var(--ink); }
.br-sg > svg { color: var(--muted); flex: none; }
.br-sg .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.br-sg .lbl small { margin-left: 8px; color: var(--faint); }
.br-hint { color: var(--faint); font-size: var(--fs-meta); flex: none; }
.br-hints { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 4px; padding: 6px 8px 3px; border-top: 1px solid var(--hair); color: var(--faint); font-size: var(--fs-meta); }
.br-hints > span { display: inline-flex; align-items: center; gap: 5px; }
.br-load { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; overflow: hidden; pointer-events: none; }
.br-load i { display: block; width: 38%; height: 100%; background: var(--accent); animation: br-slide 1.1s var(--ease) infinite; }
@keyframes br-slide { from { transform: translateX(-100%); } to { transform: translateX(270%); } }
.br-count.icon-btn { width: auto; min-width: var(--icon-hit); gap: 2px; padding: 0 5px; }
.br-count b { font-size: var(--fs-micro); font-weight: 600; }

.br-strips { flex: none; display: flex; flex-direction: column; }
.br-strips:empty { display: none; }
.br-s { display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 4px 12px; background: var(--wash); border-bottom: 1px solid var(--hair); font-size: var(--fs-sm); }
.br-s .grow small { display: block; color: var(--muted); }
.br-s.agent { background: var(--agent-wash); } .br-s.agent > svg { color: var(--agent); }
.br-s.bad { background: var(--danger-wash); } .br-s.bad > svg { color: var(--danger); }
.br-s > svg { flex: none; color: var(--muted); }
.br-find .input { width: 220px; height: 24px; }
.br-count-text { min-width: 64px; color: var(--muted); }
.br-chk { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); }
.br-bar { display: block; height: 3px; margin-top: 5px; border-radius: 2px; background: var(--hover); overflow: hidden; }
.br-bar i { display: block; height: 100%; background: var(--accent); }

.br-tabstrip { flex: none; display: flex; align-items: center; gap: 2px; height: 30px; padding: 0 6px; border-bottom: 1px solid var(--hair); overflow-x: auto; scrollbar-width: none; }
.br-st { display: flex; align-items: center; gap: 6px; flex: none; min-width: 96px; max-width: 190px; height: 24px; padding: 0 3px 0 8px; border-radius: var(--r-sm); color: var(--muted); font-size: var(--fs-sm); cursor: default; }
.br-st:hover { background: var(--hover); } .br-st[aria-current="true"] { background: var(--press); color: var(--ink); }
.br-st .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.br-st .icon-btn { width: 18px; height: 18px; }

.br-scroll { flex: 1; min-height: 0; overflow: auto; background: var(--raised); }
.br-zoom { min-height: 100%; display: flex; flex-direction: column; }
.br-site { flex: 1; display: flex; flex-direction: column; color: var(--ink); }
.br-sh { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 28px; border-bottom: 1px solid var(--hair); }
.br-sh nav { display: flex; flex-wrap: wrap; gap: 4px 18px; } .br-sh a { color: var(--muted); } .br-sh a:hover { color: var(--ink); }
.br-sm { width: 100%; max-width: 700px; margin: 0 auto; padding: 36px 28px 44px; display: flex; flex-direction: column; gap: 14px; }
.br-sm h1 { font-size: var(--fs-head); }
.br-sm a, .br-aside a, .br-res a { color: var(--link); } .br-sm a:hover, .br-aside a:hover, .br-res a:hover { text-decoration: underline; }
.br-sm ul { padding-left: 18px; list-style: disc; display: flex; flex-direction: column; gap: 6px; }
.br-sm blockquote { margin: 4px 0; padding: 2px 0 2px 14px; border-left: 3px solid var(--accent); color: var(--ink2); font-size: var(--fs-lead); }
.br-lead { font-size: var(--fs-lead); color: var(--ink2); }
.br-by { color: var(--faint); font-size: var(--fs-sm); }
.br-img { height: 180px; border-radius: var(--r-xl); background: var(--hover); display: grid; place-items: center; color: var(--faint); }
.br-tries { display: flex; flex-wrap: wrap; gap: 8px; }
.br-try { height: var(--hit); padding: 0 11px; border-radius: var(--r-md); background: var(--raised); box-shadow: var(--card-shadow); font-weight: 500; color: var(--ink); }
.br-try:hover { background: var(--wash); }
.br-sf { margin-top: auto; padding: 18px 28px; border-top: 1px solid var(--hair); color: var(--faint); font-size: var(--fs-sm); }
.br-art { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 28px; padding: 0 28px; }
.br-art .br-sm { flex: 1 1 420px; padding-left: 0; padding-right: 0; margin: 0; }
.br-aside { flex: 0 1 220px; padding-top: 40px; display: flex; flex-direction: column; gap: 8px; }
.br-aside h2 { font-size: var(--fs-meta); font-weight: 500; color: var(--faint); text-transform: uppercase; letter-spacing: .04em; }
.br-res { padding: 9px 0; display: flex; flex-direction: column; gap: 2px; } .br-res small { color: var(--ok); } .br-res a { font-size: var(--fs-lead); } .br-res p { color: var(--muted); }
.br-reader { flex: 1; padding: 44px 24px 64px; }
.br-reader article { max-width: 640px; margin: 0 auto; line-height: 1.7; display: flex; flex-direction: column; gap: 1em; }
.br-reader h1 { font-size: var(--fs-head); line-height: 1.25; }

.br-start { flex: 1; display: flex; justify-content: center; padding: 8vh 24px 40px; }
.br-startin { width: min(620px, 100%); display: flex; flex-direction: column; gap: 18px; }
.br-startin h1 { text-align: center; }
.br-big { height: 40px; padding: 0 16px; border-radius: var(--r-xl); font-size: var(--fs-lead); }
.br-with { display: flex; align-items: center; justify-content: center; gap: 10px; color: var(--muted); }
.br-sec { display: flex; align-items: center; justify-content: space-between; padding: 0 4px 4px; }
.br-sec h2 { font-size: var(--fs-meta); font-weight: 500; color: var(--faint); text-transform: uppercase; letter-spacing: .04em; }
.br-link { color: var(--link); font-size: var(--fs-sm); } .br-link:hover { text-decoration: underline; }
.br-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 20px; }
.br-priv { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; color: var(--muted); }
.br-priv h1 { color: var(--ink); }
.quiet-text { color: var(--faint); font-size: var(--fs-sm); }

.br-doc { flex: 1; width: 100%; max-width: 880px; margin: 0 auto; padding: 28px 32px 40px; display: flex; flex-direction: column; gap: 14px; }
.br-dochead { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.br-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; } .br-tools .input { width: 220px; }
.br-list { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.br-list h2 { padding: 14px 8px 4px; font-size: var(--fs-meta); font-weight: 500; color: var(--faint); text-transform: uppercase; letter-spacing: .04em; }
.br-hrow small { color: var(--faint); } .br-time { width: 54px; flex: none; font-variant-numeric: tabular-nums; }
.br-bmgrid { display: grid; grid-template-columns: minmax(140px, 210px) minmax(0, 1fr); gap: 20px; }
.br-bmside { display: flex; flex-direction: column; gap: 1px; } .br-bmside small { color: var(--faint); }

.br-devwrap { flex: none; height: 240px; display: flex; flex-direction: column; border-top: 1px solid var(--line); background: var(--raised); }
.br-dev { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.br-devbar { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-bottom: 1px solid var(--hair); }
.br-devbody { flex: 1; min-height: 0; overflow: auto; padding: 6px 10px; font-family: var(--mono); font-size: var(--fs-sm); }
.br-devbody .input { margin-top: 6px; font-family: var(--mono); }
.br-dn { padding-left: 14px; } .br-dn summary { margin-left: -14px; cursor: default; }
span.br-dl { padding: 0 3px; border-radius: var(--r-xs); cursor: default; } span.br-dl:hover { background: var(--hover); } span.br-dl em { color: var(--faint); font-style: normal; }
.br-dsel { padding: 2px 0 6px; } .br-dsel small { color: var(--faint); }
.br-cl { padding: 3px 0; border-bottom: 1px solid var(--hair); } .br-cl em { color: var(--faint); font-style: normal; }
.br-pick { outline: 2px solid var(--accent); outline-offset: 1px; }
.br-hover { outline: 1px dashed var(--accent); outline-offset: 1px; }
mark.br-hit { background: var(--warn); color: var(--ink); border-radius: 2px; }
mark.br-hit.cur { background: var(--accent); color: var(--on-accent); }

.br-tabs { display: flex; flex-direction: column; gap: 1px; padding: 4px 6px; min-height: 0; overflow: auto; }
.br-th { display: flex; align-items: center; gap: 2px; padding: 2px 4px 4px 8px; font-size: var(--fs-meta); font-weight: 500; color: var(--faint); text-transform: uppercase; letter-spacing: .04em; }
.br-th > span { flex: 1; }
.br-pins { display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 2px 6px; }
.br-pin { width: 38px; height: 32px; display: grid; place-items: center; border-radius: var(--r-md); background: var(--hover); cursor: default; }
.br-pin:hover { background: var(--press); } .br-pin[aria-current="true"] { background: var(--press); box-shadow: inset 0 0 0 1px var(--line); }
.br-fav { width: 16px; height: 16px; flex: none; display: grid; place-items: center; color: var(--muted); font-size: var(--fs-meta); font-weight: 600; }
.br-mark { width: 16px; height: 16px; flex: none; display: inline-grid; place-items: center; color: var(--muted); border-radius: var(--r-xs); }
.br-mark.agent { color: var(--agent); } button.br-mark:hover { background: var(--hover); }
.br-pulse { color: var(--accent); }
.br-grp { font-weight: 500; color: var(--muted); }
.br-dot { width: 8px; height: 8px; flex: none; border-radius: 50%; }
.br-ind { margin-left: 10px; padding-left: 6px; border-left: 1px solid var(--hair); }
.br-tab.sleep, .br-pin.sleep { opacity: .6; }
.br-tab.drop, .br-pin.drop { box-shadow: inset 0 2px 0 var(--accent); }
.br-sn { color: var(--muted); }

.br-info, .br-rs, .br-dls { display: flex; flex-direction: column; gap: 6px; }
.br-info h3, .br-rs h3, .br-walk h3, .dialog h3 { font-size: var(--fs-meta); font-weight: 500; color: var(--faint); text-transform: uppercase; letter-spacing: .04em; margin-top: 6px; }
.br-ih { display: flex; align-items: center; gap: 10px; padding: 2px 2px 6px; } .br-ih small { display: block; color: var(--muted); }
.br-ifoot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
.br-dl.item { height: auto; min-height: 44px; padding-top: 4px; padding-bottom: 4px; }
.br-dl.item .lbl { white-space: normal; } .br-dl.item small { color: var(--faint); }
.br-val { min-width: 40px; text-align: center; color: var(--muted); }
.br-lab { display: flex; flex-direction: column; gap: 4px; } .br-lab > span { color: var(--muted); font-size: var(--fs-sm); }
.br-saved { display: flex; flex-direction: column; gap: 2px; } .br-saved small { color: var(--faint); }
.br-url { padding: 6px 8px; border-radius: var(--r-sm); background: var(--wash); color: var(--ink2); font-family: var(--mono); font-size: var(--fs-sm); word-break: break-all; }
.br-sum { color: var(--muted); }
.br-walk { display: flex; flex-direction: column; gap: 8px; }
.br-zoomrow { display: flex; align-items: center; gap: 6px; padding: 2px 8px; color: var(--ink2); } .br-zoomrow > span { flex: 1; }
`;
document.head.append(h("style", { "data-app": "browser" }, css));

M.app({
  id: "browser", name: "Browser", icon: "globe",
  about: "Browse the web in a quiet window. Tabs, bookmarks, history, reader mode and the agent’s help live a click away.",
  mount,
});
})();
