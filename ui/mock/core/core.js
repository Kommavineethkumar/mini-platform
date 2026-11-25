/* Mini mock — the shared core.

   One model of the Browser, the Agent and the four smaller apps, used by every design in ui/mock/designs.
   A design owns its chrome and its CSS. It keeps no state of its own: it reads Mini.S, and it asks for a change
   by putting data-do (and data-arg) on anything that can be pressed.

   What a design provides
     Mini.start({ draw, start, hello })
       draw(Mini)   re-render the chrome. Runs after every change, never while a reply is streaming.
       start(Mini)  optional: the new-tab page, as HTML.
       hello(Mini)  optional: the empty chat, as HTML.

   What the core looks for in the design's markup
     [data-pane="0"], [data-pane="1"]  the two sides. Render them once. The core sets hidden, data-app, data-focus,
                                       data-busy, data-typed and data-loading on them.
     [data-view]                       inside a pane: the scrolling box the core fills with the page or the chat.
     [data-field]                      an input. Inside a pane it belongs to that pane's app; outside, to the app
                                       in focus. Render it once: the core keeps its value and its placeholder.
     [data-seam]                       drag it (or use the arrow keys) to resize the two sides.
     [data-do]                         one of the names in DO below.

   On <html> the core sets data-theme, data-app, data-split, data-working, data-busy and --m-split. */
(() => {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const rich = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const later = (fn) => queueMicrotask(fn);
  const root = document.documentElement;
  const HERE = document.currentScript.src;
  const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const THEME_KEY = "mini.core.theme";
  const isTheme = (t) => t === "light" || t === "dark";
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage is unavailable */ } },
  };

  /* ───────────── Icons: a 24px grid, drawn with the current colour ───────────── */
  const IC = {
    browser: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.8 3 2.8 14 0 17M12 3.5c-2.8 3-2.8 14 0 17"/>',
    agent: '<path d="M12 3.5l2 6.5 6.5 2-6.5 2-2 6.5-2-6.5-6.5-2 6.5-2z"/>',
    notes: '<path d="M6 4h9l3 3v13H6zM9 10.5h6M9 14.5h6"/>',
    files: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
    terminal: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M7.5 10l3 2.5-3 2.5M13 15h3.5"/>',
    editor: '<path d="M9 7.5L4.5 12 9 16.5M15 7.5l4.5 4.5-4.5 4.5"/>',
    back: '<path d="M14.5 6l-6 6 6 6"/>',
    forward: '<path d="M9.5 6l6 6-6 6"/>',
    reload: '<path d="M19 12a7 7 0 1 1-2.2-5.1M19 5v4h-4"/>',
    plus: '<path d="M12 5.5v13M5.5 12h13"/>',
    close: '<path d="M7 7l10 10M17 7L7 17"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20"/>',
    zoomin: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20M11 8.5v5M8.5 11h5"/>',
    zoomout: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20M8.5 11h5"/>',
    send: '<path d="M12 19V5.5M6 11l6-6 6 6"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
    clip: '<path d="M19 11.5l-7 7a4.2 4.2 0 0 1-6-6l7.5-7.5a2.8 2.8 0 0 1 4 4L10 16.5a1.4 1.4 0 0 1-2-2l6.5-6.5"/>',
    gauge: '<path d="M5 17a8 8 0 1 1 14 0M12 14l3.5-4.5"/>',
    split: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M12 5v14"/>',
    more: '<circle cx="6" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/>',
    star: '<path d="M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z"/>',
    sun: '<circle cx="12" cy="12" r="3.5"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6L18 18M6 18l1.4-1.4M16.6 7.4L18 6"/>',
    moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
    check: '<path d="M5.5 12.5l4.5 4.5 8.5-9.5"/>',
    grid: '<rect x="4.5" y="4.5" width="6" height="6" rx="1.5"/><rect x="13.5" y="4.5" width="6" height="6" rx="1.5"/><rect x="4.5" y="13.5" width="6" height="6" rx="1.5"/><rect x="13.5" y="13.5" width="6" height="6" rx="1.5"/>',
    user: '<circle cx="12" cy="9" r="3.5"/><path d="M5 19.5c1-3.5 4-5 7-5s6 1.5 7 5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    settings: '<path d="M4.5 8h8.5M17 8h2.5M4.5 16h2.5M11 16h8.5"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>',
    down: '<path d="M12 4.5v11M7 11l5 5 5-5M5.5 19.5h13"/>',
  };
  const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[n] || ""}</svg>`;

  /* ───────────── What is in the mock ───────────── */
  const APPS = [
    { id: "browser", name: "Browser", field: "Search or type an address" },
    { id: "agent", name: "Agent", field: "Message the Agent" },
    { id: "notes", name: "Notes", field: "Find in this note" },
    { id: "files", name: "Files", field: "Search files" },
    { id: "terminal", name: "Terminal", field: "Run a command" },
    { id: "editor", name: "Editor", field: "Find in this file" },
  ];
  const SITES = {
    repo: { n: "GitHub", t: "mini-platform/mini", d: "github.com", u: "github.com/mini-platform/mini", l: "GH", c: "#24292f" },
    mdn: { n: "MDN", t: "zoom - CSS | MDN", d: "developer.mozilla.org", u: "developer.mozilla.org/docs/Web/CSS/zoom", l: "MD", c: "#1f6feb" },
    hn: { n: "Hacker News", t: "Hacker News", d: "news.ycombinator.com", u: "news.ycombinator.com", l: "HN", c: "#f26522" },
    essay: { n: "Slow software", t: "In praise of slow software", d: "slow.software", u: "slow.software/praise", l: "SS", c: "#7a5af5" },
    so: { n: "Stack Overflow", t: "CSS zoom vs transform: scale()", d: "stackoverflow.com", u: "stackoverflow.com/questions/zoom-vs-scale", l: "SO", c: "#e7700d" },
    map: { n: "Maps", t: "OpenStreetMap", d: "openstreetmap.org", u: "openstreetmap.org", l: "OS", c: "#3e9a3c" },
    yt: { n: "YouTube", t: "YouTube", d: "youtube.com", u: "youtube.com", l: "YT", c: "#e0332e" },
    ax: { n: "arXiv", t: "arXiv", d: "arxiv.org", u: "arxiv.org", l: "AX", c: "#b31b1b" },
  };
  const MODELS = ["Fast", "Balanced", "Deep"];
  const PROFILES = ["Personal", "Work"];
  const LISTS = {
    notes: ["Notes", ["Release checklist", "Ideas for the start page", "Standup, Monday"]],
    files: ["Places", ["Projects", "Downloads", "Screenshots"]],
    terminal: ["Sessions", ["mini, zsh"]],
    editor: ["Open files", ["memory.ts", "release-notes.md"]],
  };
  const FILES = [
    ["mini-platform", "Folder", "Today"], ["release-notes.md", "Markdown", "Today"], ["q3-plan.md", "Markdown", "Monday"],
    ["import-timings.csv", "Spreadsheet", "Last week"], ["checkout.test.ts", "TypeScript", "Last week"],
  ];
  const CODE = [
    "// One storage read per scope, in parallel.",
    "export async function readScopes(scopes: Scope[]) {",
    "  const notes = await Promise.all(scopes.map(readOnce));",
    "  return notes.flat();",
    "}",
  ];
  const OUT = {
    ls: "README.md  docs  package.json  server  ui",
    pwd: "/Users/vinny/projects/mini",
    "git status": "On branch main\nnothing to commit, working tree clean",
    "npm test": "412 passed in 3.1 s",
    help: "Try: ls, pwd, git status, npm test, clear",
  };
  /* What the Agent says back. A chat with a plan under way folds the message into it; a new ask gets an answer. */
  const FOLDS = [
    "Got it. I will fold that into what I am doing and carry on from the step I am on.",
    "Noted. That only changes the step in progress, so nothing already done needs redoing.",
  ];
  const ANSWERS = [
    [/summar/i, () => { const p = info(keyNow()); return p.d && p.key !== "start" ? `The page you have open is “${p.t}” on ${p.d}. I have read it. Tell me who the summary is for and I will keep it to what they need, or say “short” for three lines.` : "There is no page open in the Browser yet. Open one and ask again, or paste the text here."; }],
    [/slow|import/i, () => "Most of the time goes to one step: the import reads every row twice, once to count and once to copy. Counting while it copies should cut the run from about forty minutes to under ten. I can make that change in the Editor for you to check before anything is saved."],
    [/release|notes|draft/i, () => "Eleven pull requests were merged since the last release. I have grouped them into what is new, what is fixed and what changed for people who run their own copy. The draft is in Notes, and nothing is published until you say so."],
  ];
  const DEFAULT = "I can do that. I will show you the result before anything is saved or sent.";
  function answer(c, text) {
    if (c.plan) return FOLDS[replies++ % FOLDS.length];
    const hit = ANSWERS.find(([re]) => re.test(text));
    return hit ? hit[1]() : DEFAULT;
  }
  const CHIPS = ["Summarise the page I have open", "Find out why the nightly import is slow", "Draft release notes from the merged pull requests"];

  /* ───────────── State ───────────── */
  let uid = 0, replies = 0, V = null;
  const tab = (k) => ({ h: [k], i: 0 });
  const mkChat = (t = "", w = "Now", m = [], more = {}) => ({ id: ++uid, t, w, m, v: 0, draft: "", unread: false, live: null, timer: 0, plan: null, ...more });
  const saved = store.get(THEME_KEY);
  const S = {
    theme: isTheme(saved) ? saved : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    panes: [{ app: "browser" }], focus: 0, ratio: 0.5,
    tabs: ["repo", "mdn", "hn", "essay"].map(tab), tab: 0,
    marks: ["mdn", "repo", "hn", "essay"], seen: ["essay", "so", "mdn", "repo"], zoom: 100, finding: false,
    chats: [
      mkChat("Tidy the release notes", "Now", [
        ["me", "Tidy the release notes for 2.4. Group by area and drop anything internal."],
        ["ai", "Done. 32 public entries, grouped under Import, Browser and Editor. I dropped 9 entries marked `internal`, and the page check passes."],
        ["me", "Do the same for 2.3, but show me the plan first."],
      ], { plan: { t: "Plan for 2.3", at: 2, paused: false, end: "The 2.3 section is written and the pull request is open. It has 27 public entries under the same three areas.",
        s: [["Collect the 2.3 entries", "done"], ["Group them by area", "done"], ["Write the 2.3 section", "doing"], ["Open a pull request", "next"]] } }),
      mkChat("Why is the nightly import slow?", "10 min", [
        ["me", "Why is the nightly import slow?"],
        ["ai", "It reads each scope one after another. Reading them in parallel takes the run from 41 seconds to 9. Nothing else in the job needs to change."],
      ], { unread: true }),
      mkChat("Fix the flaky checkout test", "Yesterday", [
        ["me", "Fix the flaky checkout test."],
        ["ai", "The test read the cart before the save had finished. It now waits for the save, and it passed 50 runs in a row."],
      ]),
      mkChat("Draft the Q3 plan", "Monday", [
        ["me", "Draft the Q3 plan from the notes in the planning folder."],
        ["ai", "The draft is in `docs/q3-plan.md`. It has three goals, each with an owner and a date. Two notes disagreed about the import work, so I listed both and left the choice to you."],
      ]),
      mkChat("Explain the billing job", "Last week", [
        ["me", "Explain the billing job."],
        ["ai", "Once a night it totals each account's usage, writes one invoice line per product, and emails the invoice on the first of the month. If a total fails, that account is skipped and retried the next night."],
      ]),
    ],
    chat: 0, model: "Balanced", profile: "Personal",
    text: {},
    lines: [["$", "git log --oneline -3"], ["", "a33b50ef Merge memory-perf\n64033162 Agent memory: one storage read per scope\nac38b989 Merge instinct-memory"]],
  };
  root.dataset.theme = S.theme; // before the first paint: this script is loaded in <head>

  const cur = () => S.panes[S.focus].app;
  const tabNow = () => S.tabs[S.tab];
  const keyNow = () => tabNow().h[tabNow().i];
  const chat = () => S.chats[S.chat];
  const paneOf = (app) => S.panes.findIndex((p) => p.app === app);
  const paneEl = (app) => { const i = paneOf(app); return i < 0 ? null : $(`[data-pane="${i}"]`); };
  const busy = (c) => !!c.live || !!(c.plan && !c.plan.paused && c.plan.s.some((s) => s[1] === "doing"));
  const status = (c) => (busy(c) ? "working" : c.unread ? "new" : "");
  const chatSub = (c) => (busy(c) ? "Working" : c.unread ? "New reply" : c.m.length ? c.w : "Empty");
  const shown = (c) => paneOf("agent") >= 0 && chat() === c;
  const touch = (c) => { c.v++; };

  function info(k) {
    if (k === "start") return { key: k, n: "New tab", t: "New tab", d: "", u: "", l: "", c: "" };
    if (k.startsWith("q:")) return { key: k, n: k.slice(2), t: k.slice(2), d: "Search", u: k.slice(2), l: "", c: "" };
    if (k.startsWith("u:")) return { key: k, n: k.slice(2), t: k.slice(2), d: k.slice(2), u: k.slice(2), l: k.slice(2, 4).toUpperCase(), c: "" };
    return { key: k, ...SITES[k] };
  }
  const greeting = () => { const h = new Date().getHours(); return `Good ${h < 12 ? "morning" : h < 18 ? "afternoon" : "evening"}, Vinny`; };
  const today = () => new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

  /* ───────────── Content: what goes in a pane ───────────── */
  const fav = (p) => (p.l ? `<i class="m-fav" style="--c:${p.c || "var(--m-ink3)"}">${esc(p.l)}</i>` : "");
  const row = (k, note) => { const p = info(k); return `<button type="button" class="m-row" data-do="go" data-arg="${esc(k)}">${fav(p)}<span>${esc(p.t)}</span><em>${esc(note || p.d)}</em></button>`; };

  const startHTML = () => `
    <div class="m-start">
      <h1>${greeting()}</h1><p class="m-date">${today()}</p>
      <div class="m-tiles">${Object.keys(SITES).map((k) => `<button type="button" class="m-tile" data-do="go" data-arg="${k}">${fav(SITES[k])}<span>${esc(SITES[k].n)}</span></button>`).join("")}</div>
      <div class="m-cols">
        <section><h2>Bookmarks</h2>${S.marks.map((k) => row(k)).join("")}</section>
        <section><h2>Recent</h2>${S.seen.slice(0, 5).map((k) => row(k)).join("")}</section>
      </div>
    </div>`;

  function page(k) {
    if (k === "start") return V.start ? V.start(api) : startHTML();
    const p = info(k);
    const wrap = (cls, body) => `<article class="m-page ${cls}" style="zoom:${S.zoom / 100}"><p class="m-crumb">${fav(p)}${esc(p.d)}</p>${body}</article>`;
    if (k === "repo") return wrap("m-repo", `
      <h1>mini-platform/mini</h1>
      <p class="m-lede">Mini keeps the apps you work in next to each other: a browser, an agent, notes, files, a terminal and an editor.</p>
      <div class="m-rows">${[["ui", "Agent memory reads each scope once, in parallel", "2 days ago"], ["server", "A tidy pass that can be undone", "4 days ago"], ["docs", "Evidence matrix: a row for the Agent's memory", "Last week"], ["README.md", "Describe the six apps", "Last month"]]
        .map(([n, m, w]) => `<div class="m-row"><b>${n}</b><span>${esc(m)}</span><em>${w}</em></div>`).join("")}</div>
      <h2>README</h2>
      <p>Each app opens in the same window, and any two of them can sit side by side. The Agent can read the page you have open, your files and your notes, and it asks before it changes anything.</p>
      <pre><code>npm install\nnpm start</code></pre>`);
    if (k === "mdn") return wrap("m-mdn", `
      <h1>zoom</h1>
      <p class="m-lede">The <code>zoom</code> CSS property controls the magnification level of an element. Unlike <code>transform: scale()</code>, it affects layout, so the content around the element moves to make room.</p>
      <pre><code>/* Keyword and number values */\nzoom: normal;\nzoom: 1.1;\nzoom: 125%;</code></pre>
      <h2>Values</h2>
      <p><code>normal</code> renders the element at its usual size. A number or a percentage scales it, and <code>1</code> and <code>100%</code> are the same as <code>normal</code>.</p>
      <h2>See also</h2>
      <div class="m-rows">${row("so")}${row("essay")}</div>`);
    if (k === "hn") return wrap("m-hn", `
      <h1>Hacker News</h1>
      <div class="m-rows">${[["essay", "412 points"], ["mdn", "188 points"], ["so", "97 points"], ["repo", "76 points"], ["ax", "64 points"], ["map", "51 points"]].map(([s, n]) => row(s, n)).join("")}</div>`);
    if (k === "essay") return wrap("m-essay", `
      <h1>In praise of slow software</h1>
      <p>Fast software answers before you have finished asking. Slow software waits until you have. The difference is not speed. It is who sets the pace.</p>
      <p>A tool that fills every corner with something to press is telling you it does not know what you came for. A tool that shows one thing, and keeps the rest a reach away, has made a guess, and is polite enough to be wrong quietly.</p>
      <p>The best thing anyone can say about an interface is that they do not remember it. They remember the page they read and the message they sent.</p>
      <h2>What stays on screen</h2>
      <p>Every control that is always visible costs a little attention every time you look past it. Twenty of them cost more than any one of them is worth. So the question for each control is how often it is needed, and by whom, and whether it can wait a reach away until then.</p>
      <p>A back key is needed many times an hour, so it stays. A zoom control is needed twice a month, so it goes in a menu, where it is still one press and one glance away. Nothing is removed. It is only put where its use says it belongs.</p>
      <h2>What moves out of the way</h2>
      <p>When you are reading, the controls are not what you came for. They can fold down to the one thing that tells you where you are, and come back the moment you reach for them. A tool that does this is not hiding anything. It is keeping quiet while you read.</p>
      <p>The test is simple. Scroll a long page and count what is on screen that is not the page. Then ask of each thing whether you would have missed it.</p>
      <p>Most software fails that test by a wide margin, and most of what fails was added one reasonable request at a time. Taking it away again is slower work than adding it was, which is the real reason to call this kind of software slow.</p>`);
    if (k === "so") return wrap("m-so", `
      <h1>CSS zoom vs transform: scale()</h1>
      <p class="m-lede">Both make an element larger. Which one should I use for a zoom control in a reader?</p>
      <h2>2 answers</h2>
      <p><code>zoom</code> changes the element's size in layout, so the text reflows and nothing overlaps. That is what a reader wants.</p>
      <p><code>transform: scale()</code> only changes how the element is painted. The space it takes up stays the same, so it suits an effect such as a press or a hover, and not a setting.</p>
      <div class="m-rows">${row("mdn")}</div>`);
    if (k.startsWith("q:")) {
      const q = k.slice(2).toLowerCase();
      const hits = Object.keys(SITES).filter((s) => `${SITES[s].t} ${SITES[s].d} ${SITES[s].n}`.toLowerCase().includes(q));
      return wrap("m-search", `
        <h1>${esc(k.slice(2))}</h1>
        <p>${hits.length ? `${hits.length} of the pages in this mock ${hits.length === 1 ? "matches" : "match"}.` : "Nothing in this mock matches, so here is every page it has."}</p>
        <div class="m-rows">${(hits.length ? hits : Object.keys(SITES)).map((s) => row(s)).join("")}</div>`);
    }
    if (k.startsWith("u:")) return wrap("m-none", `
      <h1>${esc(p.t)}</h1>
      <p class="m-lede">There is no page to show for this address. Back, forward, the tab and its history all still work.</p>`);
    return wrap("m-stand", `
      <h1>${esc(p.t)}</h1>
      <p class="m-lede">A stand-in for ${esc(p.d)}. The pages with real content in this mock are these four.</p>
      <div class="m-rows">${["repo", "mdn", "hn", "essay"].map((s) => row(s)).join("")}</div>`);
  }

  const helloHTML = () => `
    <div class="m-hello">
      <h1>What should the Agent do?</h1>
      <p>It can read the page you have open, your files and your notes.</p>
      <div class="m-chips">${CHIPS.map((t) => `<button type="button" class="m-chip" data-do="fill" data-arg="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    </div>`;

  const STEP = { done: "Done", doing: "Working", next: "Next" };
  const planHTML = (p) => `
    <div class="m-plan"><h3>${esc(p.t)}</h3><ol>${p.s.map(([t, s]) =>
      `<li class="m-step" data-s="${s}"><i class="m-mark">${s === "done" ? icon("check") : ""}</i><span>${esc(t)}</span><em>${STEP[s]}</em></li>`).join("")}</ol></div>`;

  function thread(c) {
    if (!c.m.length) return V.hello ? V.hello(api) : helloHTML();
    const rows = c.m.map((m, i) => {
      const body = m[0] === "note" ? `<p class="m-note">${esc(m[1])}</p>` : `<div class="m-msg m-${m[0]}${m === c.live ? " m-live" : ""}">${rich(m[1])}</div>`;
      return body + (c.plan && c.plan.at === i ? planHTML(c.plan) : "");
    }).join("");
    return `<div class="m-thread"><p class="m-day">${c.w === "Now" ? "Today" : esc(c.w)}</p>${rows}</div>`;
  }

  function appHTML(app) {
    if (app === "notes") return `
      <article class="m-page m-notes">
        <p class="m-crumb">Edited today</p>
        <h1 contenteditable="true" spellcheck="false">Release checklist</h1>
        <div contenteditable="true" spellcheck="false">
          <p>Before the release goes out: the page check passes, the notes list only public entries, and the pull request has one approval.</p>
          <p>After it goes out: post the notes, close the milestone, and thank the people who reported the import bug.</p>
        </div>
      </article>`;
    if (app === "files") {
      const q = (S.text.files || "").trim().toLowerCase(), rows = FILES.filter((f) => !q || f[0].toLowerCase().includes(q));
      return `
        <article class="m-page m-files">
          <p class="m-crumb">Projects</p><h1>Files</h1>
          <div class="m-rows">${rows.map(([n, kind, w]) => `<button type="button" class="m-row" data-do="open-file" data-arg="${esc(n)}"><b>${esc(n)}</b><span>${kind}</span><em>${w}</em></button>`).join("")}</div>
          ${rows.length ? "" : `<p>No file is named like that.</p>`}
        </article>`;
    }
    if (app === "terminal") return `<pre class="m-term">${S.lines.map(([p, t]) => (p ? `<b>$</b> ${esc(t)}` : esc(t))).join("\n")}</pre>`;
    return `<article class="m-page m-editor"><p class="m-crumb">ui/src/memory.ts</p><pre class="m-code">${CODE.map((l) => `<span>${esc(l) || " "}</span>`).join("")}</pre></article>`;
  }

  /* What a pane shows: `key` names the thing (a new key resets the scroll), `sig` says whether it has changed. */
  function content(app) {
    if (app === "browser") { const k = keyNow(); return { key: `b:${S.tab}:${tabNow().i}:${k}`, sig: `${S.zoom}:${k === "start" ? `${S.marks}|${S.seen}` : ""}`, html: () => page(k), end: false }; }
    if (app === "agent") { const c = chat(); return { key: `a:${c.id}`, sig: String(c.v), html: () => thread(c), end: true }; }
    return { key: app, sig: app === "files" ? S.text.files || "" : app === "terminal" ? String(S.lines.length) : "", html: () => appHTML(app), end: app === "terminal" };
  }

  /* ───────────── Actions ───────────── */
  /* Bring an app to the front: the side that already shows it, or else the side in focus. */
  function show(app) { const i = paneOf(app); if (i < 0) S.panes[S.focus].app = app; else S.focus = i; }
  function pulse() { const el = paneEl("browser"); if (!el) return; el.setAttribute("data-loading", ""); setTimeout(() => el.removeAttribute("data-loading"), 500); }
  function navigate(k) {
    show("browser");
    const t = tabNow(); t.h.splice(t.i + 1); t.h.push(k); t.i++;
    S.finding = false;
    if (k !== "start") S.seen = [k, ...S.seen.filter((x) => x !== k)].slice(0, 12);
    pulse();
  }
  function resolve(raw) {
    const q = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    const hit = Object.keys(SITES).find((k) => { const s = SITES[k]; return [k, s.u, s.d, s.d.replace(/\.\w+$/, ""), s.t.toLowerCase(), s.n.toLowerCase()].includes(q); });
    return hit || (/^\S+\.[a-z]{2,}(\/\S*)?$/.test(q) ? `u:${q}` : `q:${raw.trim()}`);
  }
  function back() { const t = tabNow(); if (t.i > 0) { t.i--; pulse(); } }
  function forward() { const t = tabNow(); if (t.i < t.h.length - 1) { t.i++; pulse(); } }
  function newTab() { show("browser"); S.tabs.push(tab("start")); S.tab = S.tabs.length - 1; later(focusField); }
  function closeTab(i) {
    if (!S.tabs[i]) return;
    S.tabs.splice(i, 1);
    if (!S.tabs.length) S.tabs.push(tab("start"));
    if (i < S.tab) S.tab--;
    S.tab = clamp(S.tab, 0, S.tabs.length - 1);
  }
  function mark() {
    const k = keyNow();
    if (!SITES[k]) return toast("Only a page can be bookmarked");
    const i = S.marks.indexOf(k);
    if (i < 0) S.marks.push(k); else S.marks.splice(i, 1);
    toast(i < 0 ? "Bookmarked" : "Bookmark removed");
  }
  function zoom(d) { show("browser"); S.zoom = clamp(S.zoom + d, 50, 200); toast(`Zoom ${S.zoom}%`); }

  function newChat() { show("agent"); if (chat().m.length) { S.chats.unshift(mkChat()); S.chat = 0; } later(focusField); }
  function send(text) {
    const c = chat(), p = c.plan;
    if (!c.t) c.t = text.length > 44 ? `${text.slice(0, 43)}…` : text;
    c.w = "Now"; c.draft = ""; c.m.push(["me", text]);
    if (p && p.paused) { p.paused = false; const n = p.s.find((s) => s[1] === "next"); if (n) n[1] = "doing"; }
    reply(c, text);
  }
  function reply(c, text) {
    clearTimeout(c.timer);
    if (c.live && !c.live[1]) c.m.splice(c.m.indexOf(c.live), 1);
    const words = answer(c, text).split(" "), msg = ["ai", ""];
    c.m.push(msg); c.live = msg; touch(c);
    let i = 0;
    const tick = () => {
      if (c.live !== msg) return;
      i = calm.matches ? words.length : i + 1;
      msg[1] = words.slice(0, i).join(" ");
      if (i < words.length) { patchLive(c); c.timer = setTimeout(tick, 40 + Math.random() * 50); return; }
      c.live = null; c.unread = !shown(c); touch(c); changed();
    };
    c.timer = setTimeout(tick, 800);
  }
  function stop(c = chat()) {
    if (!busy(c)) return;
    clearTimeout(c.timer);
    if (c.live) { if (!c.live[1]) c.m.splice(c.m.indexOf(c.live), 1); c.live = null; }
    const p = c.plan, mid = p && !p.paused && p.s.find((s) => s[1] === "doing");
    if (mid) { p.paused = true; mid[1] = "next"; }
    c.m.push(["note", mid ? "Stopped. The step in progress was left unfinished." : "Stopped."]);
    touch(c);
  }
  function ask(q) { show("agent"); if (chat().m.length) { S.chats.unshift(mkChat()); S.chat = 0; } send(q); }
  /* A plan in progress moves on one step at a time while the mock is open. */
  function stepPlans() {
    let any = false;
    S.chats.forEach((c) => {
      const p = c.plan, i = p && !p.paused ? p.s.findIndex((s) => s[1] === "doing") : -1;
      if (i < 0) return;
      p.s[i][1] = "done";
      if (p.s[i + 1]) p.s[i + 1][1] = "doing"; else { c.m.push(["ai", p.end]); c.unread = !shown(c); }
      touch(c); any = true;
    });
    if (any) changed();
  }

  function split() {
    if (S.panes.length === 2) { S.panes = [S.panes[S.focus]]; S.focus = 0; return; }
    S.panes.push({ app: cur() === "agent" ? "browser" : "agent" }); S.focus = 1; later(focusField);
  }
  function setRatio(r) { S.ratio = clamp(r, 0.28, 0.72); root.style.setProperty("--m-split", S.ratio.toFixed(4)); }
  function toggleTheme() { S.theme = S.theme === "dark" ? "light" : "dark"; store.set(THEME_KEY, S.theme); }
  /* The theme gallery: step back out to it when it is hosting this design, go to it otherwise. */
  function openThemes() {
    if (parent !== window) parent.postMessage({ mini: "themes" }, location.origin === "null" ? "*" : location.origin);
    else location.href = new URL("../themes/index.html#pick", HERE).href;
    return false;
  }
  function run(cmd) {
    show("terminal");
    if (cmd === "clear") S.lines = []; else S.lines.push(["$", cmd], ["", OUT[cmd] ?? `zsh: command not found: ${cmd.split(" ")[0]}`]);
  }
  const stub = (name) => toast(`“${name}” is not part of this mock`);

  /* Find: on the page in the Browser (from More), and in the note or the file from their own field. */
  function clearFind() { if (window.CSS && CSS.highlights) CSS.highlights.delete("m-find"); }
  function findMode() {
    show("browser"); S.finding = true;
    later(() => { const f = $$("[data-field]").find((x) => fieldApp(x) === "browser"); if (f) { f.value = ""; f.focus(); } else { S.finding = false; } });
  }
  function find(q, f) {
    clearFind();
    const el = paneEl(fieldApp(f)), view = el && $("[data-view]", el);
    if (!q || !view) return;
    const ranges = [], walk = document.createTreeWalker(view, NodeFilter.SHOW_TEXT), needle = q.toLowerCase();
    for (let n; (n = walk.nextNode()); ) {
      const t = n.data.toLowerCase();
      for (let i = t.indexOf(needle); i >= 0; i = t.indexOf(needle, i + needle.length)) { const r = new Range(); r.setStart(n, i); r.setEnd(n, i + needle.length); ranges.push(r); }
    }
    if (ranges.length && window.Highlight && CSS.highlights) {
      CSS.highlights.set("m-find", new Highlight(...ranges));
      ranges[0].startContainer.parentElement.scrollIntoView({ block: "center" });
    }
    toast(ranges.length ? `${ranges.length} ${ranges.length === 1 ? "match" : "matches"} for “${q}”` : `No matches for “${q}”`);
  }

  /* ───────────── The field ───────────── */
  const fieldApp = (f) => { const el = f.closest("[data-pane]"), p = el && S.panes[+el.dataset.pane]; return f.dataset.field || (p && p.app) || cur(); };
  const mainField = () => $(`[data-pane="${S.focus}"] [data-field]`) || $$("[data-field]").find((f) => !f.closest("[data-pane]") && fieldApp(f) === cur()) || null;
  const fieldNear = (el) => { const pe = el && el.closest("[data-pane]"); return (pe && $("[data-field]", pe)) || mainField(); };
  function focusField() { const f = mainField(); if (f) f.focus(); }
  /* Returns false when nothing changed, so there is nothing to redraw. */
  function submit(f) {
    if (!f) return false;
    const app = fieldApp(f), v = f.value.trim();
    show(app);
    if (app === "browser") {
      if (S.finding) { find(v, f); return false; }
      if (!v) return false;
      f.blur(); navigate(resolve(v)); return true;
    }
    if (app === "agent") {
      if (v) { f.value = ""; send(v); return true; }
      if (busy(chat())) { stop(); return true; }
      return false;
    }
    if (app === "terminal") { if (!v) return false; f.value = ""; S.text.terminal = ""; run(v); return true; }
    if (app !== "files") find(v, f);
    return false;
  }
  function fields() {
    $$("[data-field]").forEach((f) => {
      const app = fieldApp(f), finding = app === "browser" && S.finding;
      const hint = finding ? "Find on this page" : APPS.find((a) => a.id === app).field;
      f.placeholder = hint; f.setAttribute("aria-label", hint);
      /* What the field is about. While it has the focus its text is the person's, until this changes under it
         (another page, another chat, find turned on or off). */
      const about = [app, finding, app === "browser" ? `${S.tab}:${keyNow()}` : app === "agent" ? S.chat : ""].join("|");
      if (document.activeElement !== f || f._about !== about) f.value = finding ? "" : app === "browser" ? info(keyNow()).u : app === "agent" ? chat().draft : S.text[app] || "";
      f._about = about;
    });
    typed();
  }
  function typed() {
    $$("[data-pane]").forEach((el) => {
      const f = $("[data-field]", el), on = !!(f && f.value.trim());
      el.toggleAttribute("data-typed", on);
      $$('[data-do="submit"]', el).forEach((b) => b.setAttribute("aria-label", el.hasAttribute("data-busy") && !on ? "Stop the Agent" : "Send"));
    });
    const f = mainField();
    root.toggleAttribute("data-typed", !!(f && f.value.trim()));
  }

  /* ───────────── Menus ───────────── */
  function closeMenu() { const m = $(".m-menu"); if (m) m.remove(); }
  /* items: { t, icon, k, on, run } for a row, { h } for a heading, "-" for a rule. */
  function menu(items, anchor) {
    closeMenu();
    const m = document.createElement("div");
    m.className = "m-menu"; m.setAttribute("role", "menu"); m._fns = []; m._from = anchor;
    m.innerHTML = items.map((it) => (it === "-" ? "<hr>" : it.h ? `<p>${esc(it.h)}</p>`
      : `<button type="button" role="menuitem" data-m="${m._fns.push(it.run) - 1}">${icon(it.on ? "check" : it.icon)}<span>${esc(it.t)}</span>${it.k ? `<kbd>${esc(it.k)}</kbd>` : ""}</button>`)).join("");
    document.body.append(m);
    const a = anchor.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
    const below = a.bottom + 8 + h <= innerHeight - 8 || a.top - 8 - h < 8;
    m.dataset.side = below ? "below" : "above";
    m.style.left = `${clamp(a.left + a.width / 2 < innerWidth / 2 ? a.left : a.right - w, 8, Math.max(8, innerWidth - w - 8))}px`;
    m.style.top = `${clamp(below ? a.bottom + 8 : a.top - 8 - h, 8, Math.max(8, innerHeight - h - 8))}px`;
    const first = $("button", m); if (first) first.focus();
    return false;
  }
  const anchorOr = (el) => (el && el.isConnected ? el : $(`[data-pane="${S.focus}"] [data-do="more"]`) || $('[data-do="more"]') || document.body);
  const sub = (anchor, items) => () => menu(items(), anchorOr(anchor));
  const modelItems = () => [{ h: "Model" }, ...MODELS.map((m) => ({ t: m, on: m === S.model, run: () => { S.model = m; } }))];
  const profileItems = () => [{ h: "Profile" }, ...PROFILES.map((p) => ({ t: p, on: p === S.profile, run: () => { S.profile = p; toast(`Profile: ${p}`); } }))];
  const historyItems = () => [{ h: "History" }, ...S.seen.map((k) => ({ t: info(k).t, icon: "clock", run: () => navigate(k) }))];
  const downloadItems = () => [{ h: "Downloads" }, ...["release-notes.md", "import-timings.csv"].map((n) => ({ t: n, icon: "down", run: () => toast(`Opened ${n}`) }))];

  /* Everything an app can do beyond what its bar shows. The More menu and the search list both read this. */
  function acts(app, anchor) {
    if (app === "browser") return [
      { t: "New tab", icon: "plus", run: newTab },
      { t: "Close this tab", icon: "close", run: () => closeTab(S.tab) },
      { t: S.marks.includes(keyNow()) ? "Remove bookmark" : "Bookmark this page", icon: "star", run: mark },
      { t: "Zoom in", icon: "zoomin", k: `${S.zoom}%`, run: () => zoom(10) },
      { t: "Zoom out", icon: "zoomout", run: () => zoom(-10) },
      { t: "Find on page", icon: "search", run: findMode },
      { t: "History", icon: "clock", run: sub(anchor, historyItems) },
      { t: "Downloads", icon: "down", run: sub(anchor, downloadItems) },
    ];
    if (app === "agent") return [
      { t: "New chat", icon: "plus", run: newChat },
      { t: `Model: ${S.model}`, icon: "gauge", run: sub(anchor, modelItems) },
      { t: "Attach a file", icon: "clip", run: () => stub("Attach a file") },
      { t: "Memory", icon: "files", run: () => stub("Memory") },
      { t: "Instructions", icon: "notes", run: () => stub("Instructions") },
      { t: "What the Agent may use", icon: "settings", run: () => stub("What the Agent may use") },
      { t: "Export this chat", icon: "down", run: () => stub("Export this chat") },
    ];
    if (app === "notes") return [{ t: "New note", icon: "plus", run: () => stub("New note") }];
    if (app === "files") return [{ t: "New folder", icon: "plus", run: () => stub("New folder") }];
    if (app === "terminal") return [{ t: "Clear", icon: "close", run: () => run("clear") }];
    return [{ t: "Save", icon: "check", run: () => toast("Saved") }];
  }
  function common(anchor) {
    return [
      { t: S.panes.length === 2 ? "Close the other side" : `Open the ${cur() === "agent" ? "Browser" : "Agent"} beside`, icon: "split", run: split },
      { t: `${S.theme === "dark" ? "Light" : "Dark"} theme`, icon: S.theme === "dark" ? "sun" : "moon", run: toggleTheme },
      { t: "Themes", icon: "grid", run: openThemes },
      { t: `Profile: ${S.profile}`, icon: "user", run: sub(anchor, profileItems) },
      { t: "Settings", icon: "settings", run: () => stub("Settings") },
    ];
  }
  const moreItems = (anchor) => [...acts(cur(), anchor), "-", { t: "Search everything", icon: "search", k: `${MOD} K`, run: openPal }, ...common(anchor)];

  /* ───────────── Search everything ───────────── */
  const el = (cls, attrs = {}) => { const d = document.createElement("div"); d.className = cls; Object.entries(attrs).forEach(([k, v]) => d.setAttribute(k, v)); return d; };
  const scrim = el("m-scrim"), toastEl = el("m-toast", { role: "status" });
  const pal = el("m-pal", { role: "dialog", "aria-label": "Search everything" });
  pal.innerHTML = `<label>${icon("search")}<input class="m-q" placeholder="Search apps, tabs, chats and actions" aria-label="Search everything" autocomplete="off" spellcheck="false"></label><ul class="m-res" role="listbox" aria-label="Results"></ul>`;
  pal.hidden = scrim.hidden = true;
  const P = { items: [], i: 0 };

  function palItems() {
    /* An action from another app first brings that app to the front. */
    const from = (app) => acts(app).map((x) => ({ g: "Actions", ...x, run: () => { if (cur() !== app) { show(app); changed(); } return x.run(); } }));
    return [
      ...APPS.map((a, i) => ({ g: "Apps", t: a.name, s: `Alt ${i + 1}`, icon: a.id, run: () => show(a.id) })),
      ...S.tabs.map((t, i) => { const p = info(t.h[t.i]); return { g: "Tabs", t: p.t, s: p.d, fav: p, icon: "browser", run: () => DO.tab(i) }; }),
      ...S.chats.map((c, i) => ({ g: "Chats", t: c.t || "New chat", s: chatSub(c), icon: "agent", run: () => DO.chat(i) })),
      ...S.marks.map((k) => { const p = info(k); return { g: "Bookmarks", t: p.t, s: p.d, fav: p, run: () => navigate(k) }; }),
      ...from("browser"), ...from("agent"), ...common().map((x) => ({ g: "Actions", ...x })),
    ];
  }
  function palRender() {
    const raw = $(".m-q", pal).value.trim(), q = raw.toLowerCase();
    const items = palItems().filter((x) => !q || `${x.t} ${x.s || ""}`.toLowerCase().includes(q));
    if (q) items.push(
      { g: "Web", t: `Search the web for “${raw}”`, icon: "search", run: () => navigate(resolve(raw)) },
      { g: "Agent", t: `Ask the Agent “${raw}”`, icon: "agent", run: () => ask(raw) });
    P.items = items; P.i = clamp(P.i, 0, Math.max(0, items.length - 1));
    let g = "";
    $(".m-res", pal).innerHTML = items.map((x, i) => `${x.g !== g ? `<li class="m-g" role="presentation">${(g = x.g)}</li>` : ""}<li role="option" data-p="${i}" aria-selected="${i === P.i}">${(x.fav && fav(x.fav)) || icon(x.icon)}<span>${esc(x.t)}</span>${x.s ? `<em>${esc(x.s)}</em>` : ""}</li>`).join("");
    const on = $('[aria-selected="true"]', pal); if (on) on.scrollIntoView({ block: "nearest" });
  }
  function openPal() { closeMenu(); pal.hidden = scrim.hidden = false; $(".m-q", pal).value = ""; P.i = 0; palRender(); $(".m-q", pal).focus(); return false; }
  function closePal() { pal.hidden = scrim.hidden = true; }
  function palRun(i) { const x = P.items[i]; closePal(); if (x && x.run() !== false) changed(); }

  let toastT = 0;
  function toast(m) { toastEl.textContent = m; toastEl.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove("on"), 2400); return false; }

  /* ───────────── data-do: every press a design can ask for. Return false when nothing changed. ───────────── */
  const DO = {
    app: (id) => { if (APPS.some((a) => a.id === id)) show(id); },
    tab: (i) => { show("browser"); S.tab = clamp(+i, 0, S.tabs.length - 1); S.finding = false; },
    "close-tab": (i) => closeTab(+i),
    "new-tab": newTab,
    go: (k) => navigate(k),
    back, forward, mark,
    reload: () => { pulse(); return false; },
    chat: (i) => { show("agent"); S.chat = clamp(+i, 0, S.chats.length - 1); },
    "new-chat": newChat,
    submit: (_, from) => submit(fieldNear(from)),
    stop: () => stop(),
    /* Written straight into the field as well: it may have the focus, and then its text is left alone. */
    fill: (text) => { show("agent"); chat().draft = text; $$("[data-field]").forEach((f) => { if (fieldApp(f) === "agent") f.value = text; }); later(focusField); },
    attach: () => stub("Attach a file"),
    model: (_, from) => menu(modelItems(), from),
    profile: (_, from) => menu(profileItems(), from),
    more: (_, from) => menu(moreItems(from), from),
    split,
    focus: (i) => { if (S.panes[+i]) S.focus = +i; },
    palette: openPal,
    theme: toggleTheme,
    themes: openThemes,
    "open-file": (n) => toast(`Opened ${n}`),
    stub: (n) => stub(n),
  };

  /* ───────────── Sync: the one place the page is brought in line with S ───────────── */
  function panes() {
    $$("[data-pane]").forEach((pe) => {
      const i = +pe.dataset.pane, p = S.panes[i];
      pe.hidden = !p;
      if (!p) return;
      pe.dataset.app = p.app;
      pe.toggleAttribute("data-focus", i === S.focus);
      pe.toggleAttribute("data-busy", p.app === "agent" && busy(chat()));
      const v = $("[data-view]", pe), c = content(p.app);
      if (!v || (v._key === c.key && v._sig === c.sig)) return;
      const fresh = v._key !== c.key, stick = v.scrollHeight - v.scrollTop - v.clientHeight < 80;
      v.innerHTML = c.html();
      if (fresh && !c.end) v.scrollTop = 0; else if (c.end && (fresh || stick)) v.scrollTop = v.scrollHeight;
      v._key = c.key; v._sig = c.sig;
    });
    const t = tabNow(), set = (name, fn) => $$(`[data-do="${name}"]`).forEach(fn);
    set("back", (b) => { b.disabled = t.i === 0; });
    set("forward", (b) => { b.disabled = t.i >= t.h.length - 1; });
    set("mark", (b) => b.setAttribute("aria-pressed", String(S.marks.includes(keyNow()))));
  }
  /* A streaming reply is written straight into the message, so nothing else is redrawn while it types. */
  function patchLive(c) {
    if (!shown(c)) return;
    const v = $("[data-view]", paneEl("agent")), live = v && $(".m-live", v);
    if (!live) return;
    const stick = v.scrollHeight - v.scrollTop - v.clientHeight < 80;
    live.textContent = c.live ? c.live[1] : "";
    if (stick) v.scrollTop = v.scrollHeight;
  }
  /* A redraw replaces the button that was pressed. Put the keyboard back on its replacement. */
  const focusKey = () => { const a = document.activeElement; return a && a.dataset && a.dataset.do && !a.closest(".m-menu") ? [a.dataset.do, a.dataset.arg] : null; };
  function refocus([d, arg]) {
    if (document.activeElement && document.activeElement !== document.body) return;
    const to = $$("[data-do]").find((x) => x.dataset.do === d && x.dataset.arg === arg && !x.disabled && x.getClientRects().length);
    if (to) to.focus({ preventScroll: true });
  }
  function changed() {
    if (!V) return;
    const keep = focusKey();
    if (paneOf("agent") >= 0) chat().unread = false;
    root.dataset.theme = S.theme; root.dataset.app = cur();
    root.toggleAttribute("data-split", S.panes.length === 2);
    root.toggleAttribute("data-working", S.chats.some(busy));
    root.toggleAttribute("data-busy", cur() === "agent" && busy(chat()));
    V.draw(api);
    panes(); fields();
    if (keep) refocus(keep);
  }

  /* ───────────── Listening ───────────── */
  const fieldOf = (e) => (e.target.closest ? e.target.closest("[data-field]") : null);
  function listen() {
    document.addEventListener("click", (e) => {
      const t = e.target;
      if (t.closest(".m-scrim")) return closePal();
      const li = t.closest(".m-res [data-p]");
      if (li) return palRun(+li.dataset.p);
      const mi = t.closest(".m-menu [data-m]");
      if (mi) { const fn = mi.parentElement._fns[+mi.dataset.m]; closeMenu(); if (fn() !== false) changed(); return; }
      const from = t.closest("[data-do]"), open = $(".m-menu"), again = open && from && open._from === from;
      if (open && !t.closest(".m-menu")) closeMenu();
      if (again) return; // a second press on the button that opened a menu only closes it
      let dirty = false;
      const pe = t.closest("[data-pane]");
      if (pe && S.panes[+pe.dataset.pane] && +pe.dataset.pane !== S.focus) { S.focus = +pe.dataset.pane; dirty = true; }
      if (from && !from.disabled && DO[from.dataset.do]) dirty = DO[from.dataset.do](from.dataset.arg, from) !== false || dirty;
      if (dirty) changed();
    });

    document.addEventListener("focusin", (e) => {
      const f = fieldOf(e); if (!f) return;
      const pe = f.closest("[data-pane]");
      if (pe && S.panes[+pe.dataset.pane] && +pe.dataset.pane !== S.focus) { S.focus = +pe.dataset.pane; changed(); }
      if (fieldApp(f) === "browser") f.select();
    });
    document.addEventListener("focusout", (e) => {
      const f = fieldOf(e); if (!f) return;
      if (S.finding) { S.finding = false; clearFind(); }
      later(fields); // what was typed and not sent goes back to the address
    });
    document.addEventListener("input", (e) => {
      const f = fieldOf(e); if (!f) return;
      const app = fieldApp(f);
      if (app === "agent") chat().draft = f.value; else if (app !== "browser") S.text[app] = f.value;
      if (app === "files") changed(); else typed();
    });
    $(".m-q", pal).addEventListener("input", () => { P.i = 0; palRender(); });

    document.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase(), t = e.target;
      const typing = /^(INPUT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable;
      if (mod && k === "k") { e.preventDefault(); return pal.hidden ? openPal() : closePal(); }
      if (!pal.hidden) {
        if (k === "escape") closePal();
        else if ((k === "arrowdown" || k === "arrowup") && P.items.length) { e.preventDefault(); P.i = (P.i + (k === "arrowdown" ? 1 : P.items.length - 1)) % P.items.length; palRender(); }
        else if (k === "enter") { e.preventDefault(); palRun(P.i); }
        return;
      }
      const m = $(".m-menu");
      if (m) {
        const items = $$("button", m), i = Math.max(0, items.indexOf(document.activeElement));
        if (k === "escape") { e.preventDefault(); closeMenu(); if (m._from.isConnected && m._from.focus) m._from.focus(); return; }
        if (k === "arrowdown" || k === "arrowup") { e.preventDefault(); items[(i + (k === "arrowdown" ? 1 : items.length - 1)) % items.length].focus(); return; }
        if (k === "tab") closeMenu();
      }
      if (k === "escape") { if (typing) t.blur(); return; }
      if (t.matches && t.matches("[data-seam]") && (k === "arrowleft" || k === "arrowright")) { e.preventDefault(); return setRatio(S.ratio + (k === "arrowleft" ? -0.04 : 0.04)); }
      if (e.altKey && /^Digit[1-6]$/.test(e.code)) { e.preventDefault(); show(APPS[+e.code.slice(5) - 1].id); return changed(); }
      if (k === "enter" && !e.shiftKey && t.matches && t.matches("[data-field]")) { e.preventDefault(); if (submit(t) !== false) changed(); return; }
      if (!typing && !mod && !e.altKey && k === "/") { e.preventDefault(); focusField(); }
    });

    document.addEventListener("pointerdown", (e) => {
      const seam = e.target.closest ? e.target.closest("[data-seam]") : null;
      if (!seam) return;
      e.preventDefault(); seam.setPointerCapture(e.pointerId); root.setAttribute("data-dragging", "");
      const box = seam.parentElement.getBoundingClientRect();
      const move = (ev) => setRatio((ev.clientX - box.left) / box.width);
      const up = () => { root.removeAttribute("data-dragging"); ["pointermove", "pointerup", "pointercancel"].forEach((n, j) => seam.removeEventListener(n, j ? up : move)); };
      seam.addEventListener("pointermove", move); seam.addEventListener("pointerup", up); seam.addEventListener("pointercancel", up);
    });

    // Light or dark changed somewhere else: the gallery's switch, or another design in another frame.
    addEventListener("storage", (e) => { if (e.key === THEME_KEY && isTheme(e.newValue) && e.newValue !== S.theme) { S.theme = e.newValue; changed(); } });
  }

  function start(view) {
    V = view;
    document.body.append(scrim, pal, toastEl);
    setRatio(S.ratio);
    listen();
    setInterval(stepPlans, 8000);
    changed();
  }

  const api = {
    S, APPS, SITES, MODELS, CHIPS, MOD, icon, esc, start, toast, info, busy, greeting, today,
    app: cur, chat,
    tabs: () => S.tabs.map((t, i) => ({ ...info(t.h[t.i]), i, on: i === S.tab })),
    chats: () => S.chats.map((c, i) => ({ i, t: c.t || "New chat", sub: chatSub(c), st: status(c), on: i === S.chat })),
    marks: () => S.marks.map(info),
    recent: () => S.seen.slice(0, 5).map(info),
    list: (app) => { const [h, rows] = LISTS[app] || ["", []]; return { h, rows: rows.map((t, i) => ({ t, on: i === 0 })) }; },
  };
  window.Mini = api;
})();
