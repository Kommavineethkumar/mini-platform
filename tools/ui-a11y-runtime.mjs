#!/usr/bin/env node
// Can everyone use every app? Opens each app's main view and the shell's own pages in the real shell (real host, packed apps,
// WebKitGTK through WebKitWebDriver, real keys) and records what a static check cannot see:
//   names   controls with no name, state or label; groups that break what their role promises
//   walk    Tab from the first stop to the last: no ring, lost or trapped focus, stops off screen or covered
//   open    every control that says it opens something: Enter opens it, focus goes in, Tab stays or closes it, Escape gives focus back
//   narrow  320 and 400 px wide panes, and text  the largest size Mini offers (130 %) and 200 %: cut, covered or unreachable controls
//   colour  text under 4.5:1 (3:1 large), light and dark;  motion  what still moves with Reduce motion on
// Findings are leads to look at, grouped by cause, most widespread first. Layout checks are the visual gate's (visual-gate/checks/inpage.js).
//
//   node tools/build-js.mjs && node tools/ui-a11y-runtime.mjs --binary target/release/mini [--only notes,settings,agent:run] [--pass walk,open] [--out dir]
//   (--packages dir and MINI_DEV_UI=dir look at another build, for a before and an after)
//
// Linux only: needs WebKitWebDriver, MiniBrowser (webkit2gtk-4.1) and Xvfb. STRICT=1 exits 1 on any finding.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, "..");
const arg = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? or : process.argv[i + 1]; };
const only = arg("only")?.split(","), passes = arg("pass", "names,walk,open,narrow,text,colour,motion").split(","), out = arg("out");
const STEPS = Number(arg("steps", 80));
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const TAB = "\uE004", ENTER = "\uE007", ESC = "\uE00C", CTRL = "\uE009";
const PAGES = ["home", "palette", "settings", "library", "requests", "activity"];

// ---------------------------------------------------------------- a small W3C WebDriver client
const EL = "element-6066-11e4-a52e-4f735466cecf";
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
async function browser() {
  let screen = 100 + Math.floor(Math.random() * 800);
  while (existsSync(`/tmp/.X${screen}-lock`)) screen++;
  const xvfb = spawn("Xvfb", [`:${screen}`, "-screen", "0", "2000x1400x24", "-nolisten", "tcp"], { stdio: "ignore" });
  for (let i = 0; i < 50 && !existsSync(`/tmp/.X${screen}-lock`); i++) await sleep(100);
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DISPLAY: `:${screen}`, LIBGL_ALWAYS_SOFTWARE: "1" };
  for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) delete env[k];
  const driver = spawn("WebKitWebDriver", [`--port=${port}`], { env, stdio: "ignore" });
  const raw = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body ?? {}) : undefined });
    const { value } = await r.json();
    if (value?.error) throw new Error(`${path}: ${value.error}: ${value.message}`);
    return value;
  };
  for (let i = 0; i < 50; i++) { try { await fetch(`${base}/status`); break; } catch { await sleep(100); } }
  const binary = process.env.MINIBROWSER ?? `/usr/lib/${process.arch === "arm64" ? "aarch64" : "x86_64"}-linux-gnu/webkit2gtk-4.1/MiniBrowser`;
  const { sessionId } = await raw("POST", "/session", { capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary, args: ["--automation"] } } } });
  const cmd = (method, path, body) => raw(method, `/session/${sessionId}${path}`, body);
  await cmd("POST", "/timeouts", { script: 60000, pageLoad: 60000, implicit: 0 });
  const key = (type, value) => ({ type, value });
  const press = (actions) => cmd("POST", "/actions", { actions: [{ type: "key", id: "kb", actions }] });
  const b = {
    goto: (url) => cmd("POST", "/url", { url }),
    size: (width, height = 860) => cmd("POST", "/window/rect", { x: 0, y: 0, width, height }),
    run: (script) => cmd("POST", "/execute/sync", { script, args: [] }),
    eval: async (fn, ...args) => {
      const r = await cmd("POST", "/execute/async", { script: `const cb = arguments[arguments.length - 1]; Promise.resolve().then(() => (${fn})(...[...arguments].slice(0, -1))).then((v) => cb({ v }), (e) => cb({ e: String(e) }));`, args });
      if (r?.e) throw new Error(r.e);
      return r?.v;
    },
    find: (selector) => cmd("POST", "/elements", { using: "css selector", value: selector }),
    until: async (what, fn, ms = 20000) => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}`); await sleep(80); } },
    top: () => cmd("POST", "/frame", { id: null }),
    /** Go into the app's frame on screen, once it has drawn. */
    app: async (id, view) => {
      await b.top();
      const frame = await b.until(`${id} on screen`, async () => { for (const f of await b.find("iframe")) if ((await cmd("GET", `/element/${f[EL]}/property/src`).catch(() => ""))?.match(`/apps/${id}/.*[?&]view=${view}(&|$)`) && await cmd("GET", `/element/${f[EL]}/displayed`).catch(() => false)) return f; });
      await cmd("POST", "/frame", { id: frame });
      await b.until(`${id} drawn`, () => b.eval(() => !!document.querySelector("#app > *")));
    },
    keys: (text) => press([...text].flatMap((c) => [key("keyDown", c), key("keyUp", c)])),
    chord: (mod, k) => press([key("keyDown", mod), key("keyDown", k), key("keyUp", k), key("keyUp", mod)]),
    shot: async (file) => { writeFileSync(file, Buffer.from(await cmd("GET", "/screenshot"), "base64")); },
    close: async () => { await cmd("DELETE", "").catch(() => {}); driver.kill(); xvfb.kill(); },
  };
  return b;
}

// ---------------------------------------------------------------- what is asked inside a page (runs there; uses the visual gate's helpers)
function probe() {
  const g = window.__gate, POP = "[role=dialog],[role=alertdialog],[role=menu],[role=listbox]:not(select)";
  const ROLES = ["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "slider", "combobox", "textbox", "spinbutton", "treeitem"];
  const CTL = `a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=true],[tabindex='0'],${ROLES.map((r) => `[role=${r}]`).join()}`;
  const css = (e, p) => getComputedStyle(e, p), gone = (e) => !!e.closest("[aria-hidden=true],[inert]");
  const shown = (e) => (!e.checkVisibility || e.checkVisibility({ visibilityProperty: true })) && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
  const role = (e) => e.getAttribute("role") || { A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", SUMMARY: "button", INPUT: e.type }[e.tagName] || "";
  const words = (n) => {
    if (n.nodeType === 3) return n.nodeValue;
    if (n.nodeType !== 1 || n.getAttribute("aria-hidden") === "true" || css(n).display === "none") return "";
    return n.getAttribute("aria-label") || (n.tagName === "IMG" ? n.alt : n.tagName === "svg" ? n.querySelector("title")?.textContent ?? "" : [...n.childNodes].map(words).join(" "));
  };
  const name = (e) => {
    const by = (e.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((i) => document.getElementById(i)?.textContent ?? "").join(" ");
    const field = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || e.isContentEditable || /^(textbox|combobox|dialog|alertdialog|listbox|menu|tablist|radiogroup|toolbar|tree|grid)$/.test(e.getAttribute("role") ?? "");
    return [by, e.getAttribute("aria-label"), [...(e.labels ?? [])].map((l) => l.textContent).join(" "), field ? "" : words(e), e.title, e.placeholder].map((t) => (t ?? "").replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  };
  const found = [], add = (rule, e, msg = "") => found.push({ rule, sig: g.sig(e), name: name(e).slice(0, 60), msg });
  const take = () => found.splice(0);
  function names() {
    for (const e of document.querySelectorAll(CTL)) {
      if (!shown(e)) continue;
      const r = role(e);
      if (gone(e)) { if (e.tabIndex >= 0 && !e.disabled && !e.closest("[inert]")) add("hidden from screen readers, but Tab stops there", e); continue; }
      if (!name(e)) add("no name", e, r);
      if (/^(switch|checkbox|radio|menuitemcheckbox|menuitemradio)$/.test(r) && e.tagName !== "INPUT" && !e.hasAttribute("aria-checked")) add("no checked state", e, r);
      if (r === "tab" && !(e.hasAttribute("aria-selected") && e.closest("[role=tablist]"))) add("tab without a selected state or a tab list", e);
      if (r === "slider" && e.tagName !== "INPUT" && !e.hasAttribute("aria-valuenow")) add("slider without a value", e);
      if (/^(menu|listbox|true)$/.test(e.getAttribute("aria-haspopup") ?? "") && !e.hasAttribute("aria-expanded")) add("opens a menu, never says whether it is open", e);
      if (e.matches("button,a[href],[role=button],[role=option],[role=menuitem]") && [...e.querySelectorAll("a[href],button,input,select,textarea")].some(shown)) add("a control inside a control", e);
    }
    for (const e of document.querySelectorAll(`${POP},[role=tablist],[role=radiogroup],[role=toolbar],[role=tree]`)) if (shown(e) && !gone(e) && !name(e)) add("group without a name", e, role(e));
    for (const group of document.querySelectorAll("[role=tablist],[role=radiogroup]")) {
      const own = [...group.querySelectorAll("[role=tab],[role=radio]")].filter((x) => x.closest("[role=tablist],[role=radiogroup]") === group), stops = own.filter((x) => x.tabIndex >= 0).length;
      if (shown(group) && own.length > 1 && stops !== 1) add("one group, not one Tab stop", group, `${stops} of ${own.length}`);
    }
    for (const at of ["aria-labelledby", "aria-describedby", "aria-activedescendant"]) for (const e of document.querySelectorAll(`[${at}]`)) for (const id of e.getAttribute(at).split(/\s+/)) if (id && shown(e) && !document.getElementById(id)) add(`${at} points at nothing`, e, id);
    for (const e of document.querySelectorAll("body *")) if (e instanceof HTMLElement && shown(e) && !gone(e) && css(e).cursor === "pointer" && css(e.parentElement).cursor !== "pointer" && !e.closest(`${CTL},label,[tabindex],[role=row]`) && !e.querySelector(CTL)) add("looks like a button, is not a control", e);
    return take();
  }
  let steps = 0;
  function focus() {
    const e = document.activeElement;
    if (!e || e === document.body || !document.hasFocus()) return null;
    if (e.tagName === "IFRAME") return { frame: true };
    e.__walk ??= ++steps;
    const r = e.getBoundingClientRect(), s = css(e), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    // A field inside a drawn box, or an invisible input beside one, may show its ring there.
    const ring = !!g.focusState().hasRing || [e.nextElementSibling, e.parentElement, e.parentElement?.parentElement, e.firstElementChild].some((n) => n && (css(n).outlineStyle !== "none" && parseFloat(css(n).outlineWidth) > 0 || n.matches(":focus-within") && css(n).boxShadow !== "none"));
    return { id: e.__walk, role: role(e), name: name(e).slice(0, 50), sig: g.sig(e), ring, off: r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth, under: hit && s.opacity !== "0" && !e.contains(hit) && !hit.contains(e) ? g.sig(hit) : "",
      ownTab: /^(date|time|datetime-local|month)$/.test(e.type) || /xterm/.test(e.className) || /Escape/.test(e.getAttribute("aria-description") ?? "") };
  }
  /** Controls on screen that Tab passed over, and that no neighbour of the same kind stands for (a list with one stop). */
  function passed() {
    const all = [...document.querySelectorAll(CTL)].filter((e) => shown(e) && !gone(e) && !e.disabled), kind = (e) => g.sig(e).replace(/ ".*"$/, "").split(">").pop();
    const reached = new Set(all.filter((e) => e.__walk || e.tabIndex >= 0).map(kind));
    for (const e of all) if (!e.__walk && e.tabIndex < 0 && !reached.has(kind(e)) && !e.closest(`[role=tablist],[role=radiogroup],[role=toolbar],[role=tree],[role=grid],${POP}`)) add("Tab passes it by", e);
    return take();
  }
  function layout() {
    const seen = g.run({ checks: [1, 2, 5] }).violations.filter((v) => !/^(info|S3)$/.test(v.sev) && !/\.skip/.test(v.sig)).map((v) => ({ rule: v.rule, sig: v.sig, name: "", msg: v.msg.slice(0, 160) }));
    if (document.scrollingElement.scrollWidth > innerWidth + 1) seen.push({ rule: "page scrolls sideways", sig: "document", name: "", msg: `${document.scrollingElement.scrollWidth} > ${innerWidth}` });
    return seen;
  }
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = c; paint.fillRect(0, 0, 1, 1); const [r, gg, b, a] = paint.getImageData(0, 0, 1, 1).data; return [r, gg, b, a / 255]; };
  const light = (c) => c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
  function colour() {
    for (const it of g.collectText({ max: 500 })) {
      const el = document.elementFromPoint(it.rect.x + it.rect.w / 2, it.rect.y + it.rect.h / 2);
      if (!el || it.disabled || it.kind !== "text" || !it.color || el.closest(".textLayer")) continue;
      const layers = []; let sure = true;
      for (let e = el; e; e = e.parentElement) { const s = css(e), c = rgba(s.backgroundColor); if (s.backgroundImage !== "none" || s.opacity !== "1") { sure = false; break; } if (c[3]) layers.unshift(c); if (c[3] > 0.99) break; }
      if (!sure || !layers.length) continue; // a picture, a gradient or a fade: only pixels can tell (visual-gate)
      const bg = layers.reduce((b, l) => over(l, b), [255, 255, 255]), a = light(over(it.color, bg)), b = light(bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < (it.large ? 2.95 : 4.45)) found.push({ rule: "text too faint", sig: it.sig, name: it.text, msg: `${ratio.toFixed(2)}:1` });
    }
    return take();
  }
  function motion() {
    for (const a of document.getAnimations()) { const t = a.effect?.getTiming(), e = a.effect?.target; if (a.playState === "running" && a.timeline === document.timeline && e && shown(e) && (t.duration > 200 || t.iterations === Infinity)) add("still moves with Reduce motion", e, `${a.animationName ?? a.transitionProperty ?? ""} ${t.duration} ms${t.iterations === Infinity ? ", for ever" : ""}`); }
    for (const e of document.querySelectorAll("*")) if (css(e).scrollBehavior === "smooth") add("scrolls smoothly with Reduce motion", e);
    return take();
  }
  /** Marks what says it opens something, one of each kind in a list, and returns how many. */
  function openers() {
    const seen = new Set(); let n = 0;
    for (const e of document.querySelectorAll("[aria-haspopup]:not([aria-haspopup=false])")) { const k = g.sig(e).replace(/ ".*"$/, "") + (e.closest("ul,[role=list],tbody") ? "" : name(e)); if (e.disabled || /^(INPUT|TEXTAREA)$/.test(e.tagName) || !shown(e) || gone(e) || e.closest(POP) || seen.has(k)) continue; seen.add(k); e.setAttribute("data-a11y-op", n++); }
    return n;
  }
  const pops = () => [...document.querySelectorAll(POP)].filter((e) => shown(e) && !e.closest("[inert]"));
  let before = [];
  const opened = () => pops().filter((p) => !before.includes(p));
  const op = (i) => document.querySelector(`[data-a11y-op="${i}"]`);
  const start = (i) => { const e = op(i); if (!e || !shown(e)) return null; before = pops(); e.focus(); return { sig: g.sig(e), name: name(e).slice(0, 50) }; };
  const state = (i) => { const a = document.activeElement, p = opened(); return { pop: p[0] ? g.sig(p[0]) : "", inside: document.hasFocus() && p.some((x) => x.contains(a) || a?.matches("[role=combobox]") && a.getAttribute("aria-controls") === x.id), lost: !a || a === document.body, back: a === op(i), at: a ? g.sig(a) : "" }; };
  window.__a11y = { names, focus, passed, layout, colour, motion, openers, start, state };
}

// ---------------------------------------------------------------- the run
const { startRealHost } = await (async () => { process.env.MINI_DEV_UI ??= join(repo, "ui/shell/dist"); process.env.CHROME ??= "/bin/true"; return import("./e2e/lib.mjs"); })();
const host = await startRealHost(resolve(arg("binary", join(repo, "target/release/mini"))), resolve(arg("packages", join(repo, "packages/.local"))));
const b = await browser();
const findings = [], day = new Date().toISOString().slice(0, 10);
const api = async (path, body) => { const r = await fetch(host.url + path, { method: "POST", headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${path} ${r.status} ${(await r.text()).slice(0, 200)}`); };
const kitCss = ["tokens", "tactile", "keyboard", "flow", "linux"].map((n) => readFileSync(join(repo, `ui/kit/src/${n}.css`), "utf8")).join("\n").replaceAll('url("./fonts/', 'url("/shared/v1/fonts/');
const inpage = `if (!window.__a11y) { ${readFileSync(join(here, "visual-gate/checks/inpage.js"), "utf8")};\n(${probe})(); }`;
const ask = (what, ...args) => b.eval((what, args) => window.__a11y[what](...args), what, args);
const root = (fn, ...args) => b.eval(fn, ...args);
const APPS = readdirSync(join(repo, "apps")).flatMap((dir) => { const file = join(repo, "apps", dir, "manifest.json"); if (!existsSync(file)) return []; const m = JSON.parse(readFileSync(file, "utf8")); const views = (m.views ?? []).filter((v) => v.slots.includes("full-page")).map((v) => ({ app: m.id, view: v.id, label: v.id === "main" ? dir : `${dir}:${v.id}` })); return views.filter((v, i) => i === 0 || v.view === "main" || only?.includes(v.label)); });
const SEED = [["notes.create.v1", { text: "# Meeting with Ada\n\n- [ ] send the notes" }], ["notes.create.v1", { text: "# مساحة العمل\nمرحبا" }], ["notes.create.v1", { text: "# Pneumonoultramicroscopicsilicovolcanoconiosis\nlong word" }], ["files.create.v1", { path: "README.md", content: "# Harbour project\n" }],
  ["teamboard.task.create.v1", { title: "Send the contract to Priya", due: day }], ["schedule.event.create.v1", { title: "Design review with Ada and the extended team", date: day, time: "10:30" }], ["checkin.post.v1", { done: "Shipped the form", next: "Write the test", health: "at_risk" }], ["moldable.page.write.v1", { title: "Budget", markdown: "# Budget\nSome words." }],
  ["agent.bot.create.v1", { title: "Morning helper", role: "Reads the notes" }], ["capital.backlog.add.v1", { title: "Tidy the inbox", category: "Learning", energy: "Low", minutes: 30 }], ["spending.add.v1", { text: "12.50 lunch" }], ["habits.add.v1", { name: "Walk" }], ["chores.add.v1", { name: "Water the plants", rhythm: "every week" }],
  ["bills.add.v1", { name: "Rent", amount: 499, howOften: "1 month", next: day }], ["keepintouch.person.add.v1", { name: "Ada Lovelace", circles: ["Friends"], birthday: "12-10" }], ["keepintouch.person.add.v1", { name: "नीला शर्मा" }], ["belongings.add.v1", { name: "Washing machine", place: "Kitchen", bought: day, price: 420 }],
  ["sharedcosts.group.add.v1", { name: "Weekend in Goa", people: ["Ada", "Priya"] }], ["sharedcosts.cost.add.v1", { what: "Dinner", amount: 42 }], ["trips.add.v1", { name: "Tuscany", from: day, to: day }], ["trips.plan.add.v1", { text: "09:30 train to Pisa", day }], ["cookbook.dish.add.v1", { name: "Paneer curry", ingredients: ["200 g paneer, cubed", "2 onions"], steps: ["Fry the onions.", "Add the paneer."] }],
  ["cookbook.shopping.add.v1", { text: "2 onions\nmilk" }], ["flashcards.cards.add.v1", { deck: "Spanish", cards: [{ front: "la casa", back: "the house" }, { front: "el agua", back: "the water" }] }]];

async function walk(record) {
  const seen = new Map(), list = [];
  await root(() => { document.activeElement?.blur?.(); });
  for (let i = 0, lost = 0; i < STEPS; i++) {
    await b.keys(TAB);
    const f = await ask("focus");
    if (f?.frame) break;
    if (!f) { if (++lost > 1) break; continue; }
    lost = 0;
    if (seen.has(f.id)) { const round = seen.size - seen.get(f.id); if (round < 3 && seen.get(f.id) > 0 && !f.ownTab) list.push({ rule: "Tab is trapped", ...f, msg: `goes round ${round}` }); break; }
    seen.set(f.id, seen.size);
    for (const [bad, rule] of [[!f.ring, "no focus ring"], [f.off, "focus off screen"], [f.under, "focus is covered"]]) if (bad) list.push({ rule, sig: f.sig, name: f.name, msg: f.under || f.role });
  }
  record("walk", [...list, ...await ask("passed")]);
}
async function openAll(record) {
  const list = [];
  await b.keys(TAB); // a frame takes focus from a script only once a key or a click has reached it
  for (let i = 0, n = Math.min(await ask("openers"), 40); i < n; i++) {
    const at = await ask("start", i); if (!at) continue;
    const add = (rule, msg = "") => list.push({ rule, ...at, msg });
    await b.keys(ENTER); await sleep(450);
    const s = await ask("state", i).catch(() => null);
    if (!s) break; // it left the page
    if (!s.pop) { add("opens nothing with Enter"); continue; }
    if (!s.inside) add("focus does not go in", `${s.pop}, focus on ${s.at}`);
    let t = s; for (let k = 0; k < 25 && t.inside; k++) { await b.keys(TAB); t = await ask("state", i); }
    if (s.inside && !t.inside && t.pop) { await sleep(200); if ((await ask("state", i)).pop) add("Tab leaves it open behind", `focus on ${t.at}`); }
    if (!(await ask("state", i)).pop) continue;
    await b.keys(ESC); await sleep(400);
    const e = await ask("state", i);
    if (e.pop) { add("Escape does not close it", e.pop); await b.keys(ESC); } else if (e.lost) add("focus is lost when it closes"); else if (!e.back) add("focus is not given back", e.at);
  }
  record("open", list);
}
/** Every pass over one surface. `enter` goes into its document; `width` sets its width (null: back to full). */
async function sweep(label, enter, width) {
  const record = (pass, list) => { for (const f of list) findings.push({ surface: label, pass, rule: f.rule, sig: f.sig, name: f.name, msg: f.msg }); process.stdout.write(` ${pass} ${list.length}`); };
  const has = (p) => passes.includes(p), scale = (v) => root((v) => { document.documentElement.style.setProperty("--text-scale", v); }, v);
  process.stdout.write(`${label}:`);
  await enter(); await sleep(600);
  // The host serves the kit's CSS from its binary: the checkout's takes its place, so a CSS change needs no Rust build.
  await root((css) => { const l = document.querySelector('link[href*="/shared/v1/kit.css"]'); if (l) { const s = document.createElement("style"); s.textContent = css; l.replaceWith(s); } }, kitCss);
  await b.run(inpage);
  if (has("names")) record("names", await ask("names"));
  if (has("colour")) for (const dark of [false, true]) { await root((d) => { document.documentElement.classList.toggle("dark", d); }, dark); await sleep(900); record(dark ? "colour, dark" : "colour", await ask("colour")); }
  await root(() => { document.documentElement.classList.remove("dark"); });
  if (has("motion")) { await root(() => { document.documentElement.dataset.motion = "reduced"; }); await sleep(150); record("motion", await ask("motion")); await root(() => { delete document.documentElement.dataset.motion; }); }
  for (const [w, k] of [...(has("narrow") ? [[400, 1], [320, 1]] : []), ...(has("text") ? [[400, 1.3], [640, 2]] : [])]) {
    await width(w); await enter(); await scale(String(k)); await sleep(500);
    record(k === 1 ? `${w} px` : `text ${k * 100} % at ${w} px`, await ask("layout"));
    if (out) { await b.top(); await b.shot(join(out, `${label.replace(":", "-")}-${w}-${k}.png`)); await enter(); }
    await scale("1");
  }
  await width(null); await enter(); await sleep(300);
  if (has("walk")) await walk(record);
  if (has("open")) await openAll(record);
  process.stdout.write("\n");
}

const wanted = (label) => !only || only.includes(label) || only.includes(label.split(":")[0]);
let failed = 0;
const missing = new Set();
try {
  if (out) mkdirSync(out, { recursive: true });
  const apps = APPS.filter((a) => wanted(a.label));
  for (const id of new Set(["dev.mini.notes", ...apps.map((a) => a.app)])) await host.install(id).catch((e) => { failed++; missing.add(id); console.log(`${id} could not be installed: ${String(e).slice(0, 200)}`); });
  for (const [action, input] of SEED) await api("/api/v1/actions/invoke", { action, input }).catch(() => {}); // an app that is not installed has nothing to seed
  await b.size(1280);
  const shell = async () => { await b.top(); await b.goto(`${host.url}/`); await b.until("the shell", async () => (await b.find("aside.sidebar"))[0], 30000); await sleep(1200); };
  const tried = async (label, fn) => { try { await fn(); } catch (e) { failed++; console.log(`\n${label} could not be checked: ${String(e).slice(0, 200)}`); } };
  for (const page of PAGES.filter(wanted)) await tried(page, async () => {
    await shell();
    if (page === "settings") await b.chord(CTRL, ","); else if (page !== "home") { await b.chord(CTRL, "k"); await sleep(400); }
    if (!/^(home|palette|settings)$/.test(page)) { await b.keys(page); await sleep(700); await b.keys(ENTER); }
    await sleep(1400);
    await sweep(page, () => b.top(), (w) => b.size(w ?? 1280));
  });
  await shell();
  for (const { app, view, label } of apps.filter((a) => !missing.has(a.app))) await tried(label, async () => {
    await api("/api/v1/views/open", { appId: app, viewId: view, slot: "full-page" });
    const width = async (w) => { await b.top(); await root((app, w) => { for (const f of document.querySelectorAll("iframe")) if (f.src.includes(`/apps/${app}/`)) { f.style.setProperty("min-width", w ? "0px" : "", "important"); f.style.setProperty("width", w ? `${w}px` : "", "important"); } }, app, w); };
    await sweep(label, () => b.app(app, view), width);
  });
} finally { await b.close(); await host.close(); }

const causes = new Map();
for (const f of findings) { const key = `${f.pass}|${f.rule}|${f.sig.replace(/ ".*"$/, "")}`, c = causes.get(key) ?? { ...f, on: new Set(), count: 0 }; c.on.add(f.surface); c.count++; causes.set(key, c); }
const lines = [...causes.values()].sort((x, y) => y.on.size - x.on.size || x.pass.localeCompare(y.pass) || y.count - x.count).map((c) => `${c.pass} | ${c.rule} | ${c.count}x on ${[...c.on].slice(0, 6).join(", ")} | ${c.sig.slice(0, 160)} | ${`${c.name} ${c.msg}`.trim().slice(0, 160)}`);
console.log(`\n${findings.length} findings, ${causes.size} causes${failed ? `, ${failed} not checked` : ""}\n${lines.join("\n")}`);
if (out) writeFileSync(join(out, "findings.json"), JSON.stringify(findings, null, 1));
process.exit(failed || (process.env.STRICT && findings.length) ? 1 : 0);
