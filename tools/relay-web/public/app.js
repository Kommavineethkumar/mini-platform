// Mini Relay launcher. A persistent link (#/k/<secret>) names one computer; this page finds where it is right now and hands you
// to it. The registry only holds ciphertext: the link's secret (never sent anywhere) derives both the record id and the key. It never auto-redirects, never proxies, and never sees a pairing code: the code travels in the URL fragment of the
// navigation to your computer. All registry data is untrusted, so it is only ever written with textContent.
import { ago, connectUrl, isStale, lookup, parseDeviceParam, parseTarget, QUICK_SUFFIX } from "./model.js";

const CFG = window.MINI_RELAY_CONFIG || {};
const DEV = ["localhost", "127.0.0.1"].includes(location.hostname);
const REGISTRY = (DEV && new URLSearchParams(location.search).get("registry")) || CFG.registry || "";
const STORE = "mini-relay:v1";

// ---- tiny DOM helpers -------------------------------------------------------------------------------------------------
const ICON = (name, size = 16) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": 1.4, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
  s.innerHTML = (window.MINI_ICONS || {})[name] || ""; // our own constants from the kit, never data
  return s;
};
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const btn = (label, { icon, kind = "", onclick, type = "button", ...rest } = {}) => h("button", { type, class: `btn ${kind}`.trim(), onclick, ...rest }, icon && ICON(icon, 14), label);
const ib = (icon, label, onclick, extra = "") => h("button", { type: "button", class: `ib ${extra}`.trim(), "aria-label": label, title: label, onclick }, ICON(icon));

// ---- the on-device book of computers ------------------------------------------------------------------------------------
function readBook() {
  try { const v = JSON.parse(localStorage.getItem(STORE) || "{}"); return v && typeof v === "object" && v.items ? v : { items: {} }; } catch { return { items: {} }; }
}
function writeBook(book) { try { localStorage.setItem(STORE, JSON.stringify(book)); } catch { /* private mode: the page still works, it just forgets */ } }
const keyOf = (t) => (t.kind === "k" ? `k:${t.secret}` : `h:${t.host}`);
const hashOf = (t) => (t.kind === "k" ? `#/k/${t.secret}` : `#/h/${t.host}`);
function remember(t, patch) {
  const book = readBook(); const k = keyOf(t);
  book.items[k] = { ...(book.items[k] || { kind: t.kind, secret: t.secret, host: t.host, addedAt: Date.now() }), ...patch };
  writeBook(book);
}
function forget(t) { const book = readBook(); delete book.items[keyOf(t)]; writeBook(book); }
const saved = () => Object.values(readBook().items).sort((a, b) => (b.lastUsedAt || b.addedAt || 0) - (a.lastUsedAt || a.addedAt || 0));
const asTarget = (it) => (it.kind === "k" ? { kind: "k", secret: it.secret } : { kind: "h", host: it.host });

// ---- routing ------------------------------------------------------------------------------------------------------------
const app = document.getElementById("app"), side = document.getElementById("side"), pane = document.getElementById("pane");
let route = { view: "home" }, token = 0, pendingPair = null, live = new Map(); // live: key -> last registry result this visit

function parseRoute() {
  const hash = location.hash || "#/";
  if (hash === "#/" || hash === "#" || hash === "") return { view: "home" };
  if (hash.startsWith("#/add")) return { view: "add" };
  const t = parseTarget(location.href.slice(location.href.indexOf("#")));
  return t ? { view: "detail", t } : { view: "notfound" };
}
const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };
addEventListener("hashchange", render);

// ---- sidebar ------------------------------------------------------------------------------------------------------------
function renderSide() {
  const items = saved();
  const cur = route.view === "detail" ? keyOf(route.t) : "";
  side.replaceChildren(
    h("div", { class: "sec" }, "Your computers"),
    ...(items.length ? items.map((it) => {
      const t = asTarget(it); const state = live.get(keyOf(t));
      const dot = state === "online" ? "online" : state === "offline" ? "offline" : state === "error" ? "warn" : "";
      return h("button", { type: "button", class: "row", "aria-current": keyOf(t) === cur ? "page" : null, onclick: () => go(hashOf(t)) },
        h("span", { class: "dot", "data-s": dot, "aria-hidden": "true" }),
        h("span", { class: "nm" }, h("b", {}, it.name || it.host || "Mini"), h("span", {}, it.host || (it.kind === "k" ? "Persistent link" : ""))));
    }) : [h("div", { class: "side-empty" }, "Nothing here yet. Computers you connect to are remembered on this device only.")]),
    h("button", { type: "button", class: "row add", "aria-current": route.view === "add" ? "page" : null, onclick: () => go("#/add") }, ICON("plus"), h("span", { class: "t" }, "Add a computer")),
    h("div", { class: "side-foot" }, "Computers are remembered on this device only. Mini Relay keeps no account."),
  );
}

// ---- views --------------------------------------------------------------------------------------------------------------
function head(title, sub, ...right) {
  return h("div", { class: "phead" }, ib("left", "Back to your computers", () => go("#/"), "back"), h("span", { class: "ttl" }, title), sub && h("span", { class: "sub" }, sub), h("span", { class: "sp" }), ...right);
}
function setPane(...nodes) { pane.replaceChildren(...nodes); }

function viewHome() {
  setPane(head("Welcome"), h("div", { class: "pbody" }, h("div", { class: "stack" }, welcome(), addCard())));
}
function viewAdd() {
  setPane(head("Add a computer"), h("div", { class: "pbody" }, h("div", { class: "stack" }, addCard(true), welcome(true))));
}
function viewNotFound() {
  setPane(head("Link not recognised"), h("div", { class: "pbody" }, h("div", { class: "stack" },
    h("div", { class: "note", "data-k": "warn" }, ICON("warn"), h("div", {}, h("b", {}, "This link doesn’t look right"), h("p", {}, "Open Mini on your computer, go to Relay, and copy the persistent link again."))),
    addCard())));
}

function welcome(compact) {
  return h("section", { class: "intro" },
    !compact && h("h1", { class: "h-big" }, "Reach your Mini from anywhere."),
    h("p", { class: "lead" }, "Have a pairing link? Open it directly on this device to connect now. To find your computer again after its tunnel address changes, set up a bookmark."),
    h("ol", { class: "steps" },
      h("li", {}, h("div", {}, h("b", {}, "On your computer"), h("span", {}, "In Mini → Relay, select Start tunnel and wait for Running. Enable Persistent link and choose Copy persistent link."))),
      h("li", {}, h("div", {}, h("b", {}, "On this device"), h("span", {}, "Open the full persistent link and bookmark it. From this page, you can also paste it under Add a computer and select Add."))),
      h("li", {}, h("div", {}, h("b", {}, "Pair this browser"), h("span", {}, "On your computer, select Create pairing link, then Copy pairing link. Send it to this device. Within five minutes, paste the whole link into Pairing code on the bookmarked page and select Connect (or Reconnect on a remembered browser).")))));
}

function addCard(focus) {
  const input = h("input", { class: "inp", id: "add-in", type: "text", inputmode: "url", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: "Paste a link or hostname", "aria-describedby": "add-hint", autofocus: focus || null });
  const err = h("p", { class: "err", role: "alert", hidden: true });
  const form = h("form", { class: "card", onsubmit: (e) => {
    e.preventDefault();
    const t = parseTarget(input.value);
    if (!t || t.host === location.hostname) {
      err.textContent = "Paste the full link from Copy persistent link in Mini, including #/k/…, or the hostname of your tunnel.";
      err.hidden = false;
      return;
    }
    pendingPair = t.pair ? t : null;
    remember(t, { name: t.name, host: t.host });
    go(hashOf(t));
  } },
    h("h2", {}, "Add a computer"),
    h("div", { class: "field" }, input, btn("Add", { kind: "primary", type: "submit", icon: "plus" })),
    h("p", { class: "hint", id: "add-hint" }, "Paste your full persistent link, including #/k/…, to save this computer. A named hostname or a pairing link for the current tunnel also works."),
    err);
  return form;
}

async function viewDetail(t, mine) {
  const k = keyOf(t); const local = readBook().items[k] || {};
  let rec = null, status = "checking", reason = "";
  const paint = () => {
    if (mine !== token) return;
    let availability = status === "error" ? "error" : "";
    if (status === "ok" && rec.online !== null) availability = rec.online && !isStale(rec) ? "online" : "offline";
    live.set(k, availability);
    renderSide();
    pane.replaceChildren(...detailNodes(t, rec, status, reason, local, retry));
  };
  const retry = async () => {
    status = "checking"; paint();
    if (t.kind === "h") { rec = { name: t.name || local.name || t.host, mode: t.host.endsWith(QUICK_SUFFIX) ? "quick" : "named", host: t.host, online: null, updatedAt: null }; status = "ok"; }
    else {
      const r = await lookup(REGISTRY, t.secret);
      status = r.status; reason = r.reason || ""; rec = r.record || null;
      if (status === "error" && local.host) { rec = { name: local.name || local.host, mode: local.mode || "quick", host: local.host, online: null, updatedAt: local.seenAt || null, stale: true }; }
      if (status === "ok") remember(t, { name: rec.name, host: rec.host, mode: rec.mode, seenAt: Date.now() });
    }
    paint();
  };
  paint();
  await retry();
}

function detailNodes(t, rec, status, reason, local, retry) {
  const title = (rec && rec.name) || local.name || (t.kind === "h" ? t.host : status === "missing" ? "Unknown computer" : "Your computer");
  const linkLabel = t.kind === "k" ? "Persistent link" : "Tunnel address";
  const nodes = [head(title, linkLabel, ib("copy", t.kind === "k" ? "Copy persistent link" : "Copy link to this tunnel", copyLink(t)), ib("trash", "Forget this computer", () => { forget(t); live.delete(keyOf(t)); go("#/"); }, "danger"))];
  const body = h("div", { class: "stack" });
  nodes.push(h("div", { class: "pbody" }, body));

  const pill = status === "checking" ? ["Looking up…", "busy"]
    : status === "missing" ? ["Not found", "danger"]
    : status === "error" && !rec ? ["Can’t reach registry", "warn"]
    : rec && rec.stale ? ["Last known address", "warn"]
    : isStale(rec) ? ["Not responding", "warn"]
    : rec && rec.online === true ? ["Online", "ok"] : rec && rec.online === false ? ["Offline", ""] : ["Status unknown", ""];
  body.append(h("div", { class: "hero" }, h("span", { class: "glyph" }, ICON("laptop", 24)),
    h("div", { class: "grow" }, h("h1", {}, title), h("div", { class: "meta" },
      h("span", { class: "pill", "data-k": pill[1] }, h("i"), pill[0]),
      rec && h("span", {}, rec.mode === "quick" ? "Quick tunnel" : "Named tunnel"),
      rec && rec.updatedAt && h("span", {}, `· updated ${ago(rec.updatedAt)}`)))));

  if (status === "missing") {
    body.append(h("div", { class: "note", "data-k": "danger" }, ICON("cloudoff"), h("div", {}, h("b", {}, "No computer is registered for this link"), h("p", {}, "It may have been revoked, or the link was copied incompletely. Copy it again from Mini → Relay."))),
      h("div", { class: "actions" }, btn("Try again", { icon: "refresh", onclick: retry }), btn("Add another", { kind: "ghost", onclick: () => go("#/add") })));
    return nodes;
  }
  if (status === "error" && !rec) {
    const why = reason === "no-registry" ? "This build has no registry configured, so persistent links can’t be resolved. Named-hostname links still work." : "Check your connection and try again.";
    body.append(h("div", { class: "note", "data-k": "warn" }, ICON("warn"), h("div", {}, h("b", {}, "Couldn’t look up this computer"), h("p", {}, why))),
      h("div", { class: "actions" }, btn("Try again", { icon: "refresh", onclick: retry })));
    return nodes;
  }
  if (status === "checking" && !rec) return nodes;

  if (rec.stale) body.append(h("div", { class: "note", "data-k": "warn" }, ICON("warn"), h("div", {}, h("b", {}, "Showing the address from your last visit"), h("p", {}, "The registry didn’t answer. If Relay restarted since, this address may no longer work."))));
  else if (isStale(rec)) body.append(h("div", { class: "note", "data-k": "warn" }, ICON("clock"), h("div", {}, h("b", {}, `Last heard from ${ago(rec.updatedAt)}`), h("p", {}, "Mini may have quit or lost its connection without saying so. You can still try the address below."))));
  else if (rec.online === false) body.append(h("div", { class: "note" }, ICON("clock"), h("div", {}, h("b", {}, "This computer stopped Relay"), h("p", {}, "Start Relay in Mini on that computer, then check again. You can still try the address below."))));
  if (local.host && local.host !== rec.host && rec.mode === "named") body.append(h("div", { class: "note", "data-k": "danger" }, ICON("shield"), h("div", {}, h("b", {}, "This computer moved to a different address"), h("p", {}, "It used to be ", h("span", { class: "mono" }, local.host), ". Only continue if you changed the hostname in Mini."))));
  else if (!local.seenBefore && t.kind === "k") body.append(h("div", { class: "note" }, ICON("shield"), h("div", {}, h("b", {}, "First time on this device"), h("p", {}, "Check the address below is your computer before you connect."))));

  if (justSaved) { justSaved = false; body.append(h("div", { class: "note", "data-k": "ok" }, ICON("check"), h("div", {}, h("b", {}, "This device is remembered"), h("p", {}, `It can reconnect to ${rec.name} without a pairing code. You can forget it here at any time, or from Relay on your computer.`)))); }
  body.append(connectCard(rec, t, retry), facts(rec, t));
  return nodes;
}

function connectCard(rec, t, retry) {
  const device = (readBook().items[keyOf(t)] || {}).device || "";
  const input = h("input", { class: "inp", id: "code", type: "text", autocomplete: "one-time-code", autocapitalize: "off", spellcheck: "false", placeholder: device ? "Optional: this device is remembered" : "Paste pairing link or code", "aria-describedby": "code-hint", value: pendingPair?.host === rec.host ? pendingPair.pair : null });
  const err = h("p", { class: "err", role: "alert", hidden: true });
  const fail = (m) => { err.textContent = m; err.hidden = false; };
  const go_ = (code, { open } = {}) => {
    let c = code.trim();
    if (c.includes("#pair=") || c.startsWith("http")) {
      const p = parseTarget(c);
      if (p?.kind === "k") return fail("Open the persistent link as a bookmark. Paste a fresh link from Create pairing link here.");
      if (!p?.pair) return fail("Copy the whole pairing link from Mini, including #pair= and the code.");
      if (p.host !== rec.host) return fail(`That pairing link is for ${p.host}, not this computer.`);
      c = p.pair;
    }
    if (!c && !open && !device) return fail("Enter a pairing code from Mini → Relay → Pair another device.");
    // The persistent link rides along only for a code: it lets the pair page offer to remember this device. It goes to
    // your own computer's address, in the fragment, never to a server.
    const ret = c && t.kind === "k" ? `${location.origin}/${hashOf(t)}` : "";
    const dest = open ? connectUrl(rec.host, "") : connectUrl(rec.host, c, { device, ret });
    if (!dest) return;
    pendingPair = null; remember(t, { lastUsedAt: Date.now(), seenBefore: true, host: rec.host, name: rec.name });
    location.assign(dest);
  };
  return h("form", { class: "card", onsubmit: (e) => { e.preventDefault(); go_(input.value); } },
    h("h2", {}, "Connect"),
    h("div", {}, h("label", { class: "lbl", for: "code" }, "Pairing code"), input,
      h("p", { class: "hint", id: "code-hint" }, device ? "This device is remembered, so you can connect without a code. Paste a new one to pair again." : "In Mini → Relay, choose Create pairing link. Paste the whole tunnel link here, including #pair= and the code.")),
    err,
    h("div", { class: "actions" },
      btn(device ? "Reconnect" : "Connect", { kind: "primary lg", type: "submit", icon: "link" }),
      btn("Already paired? Open Mini", { kind: "lg", onclick: () => go_("", { open: true }) }),
      btn("Check again", { kind: "ghost lg", icon: "refresh", onclick: retry })),
    h("p", { class: "fine" }, ICON("lock", 14), "Your code stays in this browser and goes only to your computer’s address. This page never receives it."));
}

function facts(rec, t) {
  const rows = [["Address", rec.host, "mono"], ["Tunnel", rec.mode === "quick" ? "Quick tunnel · address changes when Relay restarts" : "Named tunnel · fixed address"]];
  if (t.kind === "k") rows.push(["Registry", "End-to-end encrypted · only this link can open it"]);
  return h("dl", { class: "facts" }, ...rows.flatMap(([k, v, c]) => [h("dt", {}, k), h("dd", { class: c || "" }, v)]));
}

function copyLink(t) {
  return async (e) => {
    const link = `${location.origin}/${hashOf(t)}`; const b = e.currentTarget;
    try { await navigator.clipboard.writeText(link); b.replaceChildren(ICON("check")); setTimeout(() => b.replaceChildren(ICON("copy")), 1400); } catch { prompt("Copy this link", link); }
  };
}

// ---- render -------------------------------------------------------------------------------------------------------------
/** The pair page returns `#/k/<secret>?d=<key>` when this device was allowed to be remembered: keep the key, drop it from the URL. */
function takeDevice() {
  const key = parseDeviceParam(location.hash);
  if (!key) return false;
  const t = parseTarget(location.href.slice(location.href.indexOf("#")));
  if (!t || t.kind !== "k") return false;
  remember(t, { device: key, deviceAt: Date.now(), lastUsedAt: Date.now() });
  history.replaceState(null, "", location.pathname + location.search + hashOf(t));
  return true;
}
let justSaved = false;

function render() {
  if (takeDevice()) justSaved = true;
  const mine = ++token; route = parseRoute();
  app.dataset.view = route.view === "home" ? "home" : "pane";
  document.title = "Mini Relay";
  renderSide();
  if (route.view === "home") viewHome();
  else if (route.view === "add") viewAdd();
  else if (route.view === "notfound") viewNotFound();
  else viewDetail(route.t, mine);
  if (route.view !== "home") pane.focus({ preventScroll: true });
}
render();
