/* Mini — Matte. One state object, small render functions, no dependencies. See DESIGN.md. */
(() => {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const root = document.documentElement;
  const store = {
    get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage is unavailable */ } },
  };

  const [strip, list, under, sheet, edge, panes, bar, pal, scrim, res, toastEl] =
    ["strip", "list", "under", "sheet", "edge", "panes", "bar", "pal", "scrim", "res", "toast"].map((id) => document.getElementById(id));
  const LISTW = 268;

  /* ---------- Icons: 24px grid, 1.7px round line ---------- */
  const IC = {
    browser: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.9 5.2 3.9 8.5s-1.3 6.1-3.9 8.5c-2.6-2.4-3.9-5.2-3.9-8.5s1.3-6.1 3.9-8.5z"/>',
    agent: '<path d="M12 3.5c.6 4.6 3.4 7.4 8 8.5-4.6 1.1-7.4 3.9-8 8.5-.6-4.6-3.4-7.4-8-8.5 4.6-1.1 7.4-3.9 8-8.5z"/>',
    notes: '<path d="M6.5 4.5H15l3.5 3.5v11.5h-12z"/><path d="M9.5 11.5h5M9.5 15h3.5"/>',
    files: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
    terminal: '<rect x="3.5" y="5" width="17" height="14" rx="3.5"/><path d="m7.5 10 3 2.5-3 2.5M13 15h3.5"/>',
    editor: '<path d="m8.5 8-4.5 4 4.5 4M15.5 8l4.5 4-4.5 4M13.5 5.5l-3 13"/>',
    back: '<path d="M14.5 6l-6 6 6 6"/>',
    fwd: '<path d="m9.5 6 6 6-6 6"/>',
    reload: '<path d="M19 12a7 7 0 1 1-2.2-5.1"/><path d="M19.5 4.5v4h-4"/>',
    split: '<rect x="3.5" y="5" width="17" height="14" rx="3.5"/><path d="M12 5.5v13" stroke-dasharray="2 2.7"/>',
    more: '<circle cx="6" cy="12" r=".9"/><circle cx="12" cy="12" r=".9"/><circle cx="18" cy="12" r=".9"/>',
    plus: '<path d="M12 5.5v13M5.5 12h13"/>',
    close: '<path d="m7 7 10 10M17 7 7 17"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="m15.5 15.5 4.5 4.5"/>',
    send: '<path d="M12 19V5.5M6 11l6-6 6 6"/>',
    stop: '<rect x="7.5" y="7.5" width="9" height="9" rx="2"/>',
    clip: '<path d="M19 11.5 12.5 18a4.2 4.2 0 0 1-6-6l7-7a2.8 2.8 0 0 1 4 4l-7 7a1.4 1.4 0 0 1-2-2l6-6"/>',
    gauge: '<path d="M5.2 17a8 8 0 1 1 13.6 0"/><path d="m12 13.5 3.2-4.2"/>',
    panel: '<rect x="3.5" y="5" width="17" height="14" rx="3.5"/><path d="M9.5 5.5v13"/>',
    check: '<path d="m6 12.5 4 4 8-9"/>',
  };
  const ic = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;
  const DOTS = '<i class="dots" aria-hidden="true"></i>';

  /* ---------- Data ---------- */
  const APPS = [["browser", "Browser"], ["agent", "Agent"], ["notes", "Notes"], ["files", "Files"], ["terminal", "Terminal"], ["editor", "Editor"]].map(([id, name]) => ({ id, name }));

  const SITES = {
    github: { t: "mini-platform/mini", n: "GitHub", d: "github.com", l: "GH" },
    mdn: { t: "zoom – CSS | MDN", n: "MDN", d: "developer.mozilla.org", l: "MD" },
    hn: { t: "Hacker News", n: "Hacker News", d: "news.ycombinator.com", l: "HN" },
    slow: { t: "In praise of slow software", n: "Slow software", d: "slow.software", l: "SS" },
    yt: { t: "YouTube", n: "YouTube", d: "youtube.com", l: "YT" },
    osm: { t: "OpenStreetMap", n: "Maps", d: "openstreetmap.org", l: "OS" },
    so: { t: "css zoom vs transform scale", n: "Stack Overflow", d: "stackoverflow.com", l: "SO" },
    ax: { t: "arXiv", n: "arXiv", d: "arxiv.org", l: "AX" },
  };

  const SIDE = {
    notes: { h: "Notes", rows: [["Release checklist", "Edited today", "RC"], ["Ideas for the start page", "Yesterday", "ID"], ["Standup, Monday", "Last week", "SM"]] },
    files: { h: "Places", rows: [["Projects", "14 items", "PR"], ["Downloads", "3 items", "DL"], ["Screenshots", "28 items", "SC"]] },
    terminal: { h: "Sessions", rows: [["mini — zsh", "~/projects/mini", "Z1"], ["server — node", "Running", "N2"]] },
    editor: { h: "Open files", rows: [["memory.ts", "ui/agent", "TS"], ["release-notes.md", "docs", "MD"], ["matte.css", "ui/mock/matte", "CS"]] },
  };

  const BAR = {
    browser: { ph: "Search or type an address", keys: [["back", "Back"], ["fwd", "Forward"], ["reload", "Reload"]] },
    agent: { ph: "Message the Agent", keys: [["newchat", "New chat", "plus"], ["attach", "Attach a file", "clip"], ["model", "Model", "gauge"]] },
    notes: { ph: "Search notes", keys: [["newitem", "New note", "plus"]] },
    files: { ph: "Search files", keys: [["newitem", "New folder", "plus"]] },
    terminal: { ph: "Run a command", keys: [["newitem", "New session", "plus"]] },
    editor: { ph: "Go to file", keys: [["newitem", "New file", "plus"]] },
  };

  const REPLIES = [
    "Got it. I will fold that into what I am doing and carry on from the step I am on.",
    "Noted. That only changes the step in progress, so nothing already done needs redoing.",
    "I can do that. I will show you the result before anything is saved or sent.",
  ];
  const TERM = { ls: "README.md  package.json  server  ui", pwd: "/Users/vinny/projects/mini", "git status": "On branch main\nnothing to commit, working tree clean" };

  let uid = 0;
  const tab = (k) => ({ id: ++uid, h: [k], i: 0 });

  const S = {
    theme: store.get("matte.theme", "dark"),
    pinned: false, peek: false, dock: "bottom", profile: "Personal",
    panes: [{ app: "browser" }], focus: 0, ratio: 0.56,
    tabs: [tab("github"), tab("mdn"), tab("hn"), tab("slow")], tab: 1, marks: ["mdn", "hn", "github"], zoom: 100,
    chat: 0, model: "Balanced", filter: "",
    sel: { notes: 0, files: 0, terminal: 0, editor: 0 },
    term: [["$ npm test", "42 passed in 3.1 s"], ["$ git log --oneline -1", "64033162 Agent memory: one storage read per scope"]],
    chats: [
      { t: "Tidy the release notes", st: "working", w: "Now", n: 0,
        plan: { t: "Plan for 2.3", s: [["Collect the 2.3 entries", "done"], ["Group them by area", "done"], ["Write the 2.3 section", "doing"], ["Open a pull request", "next"]] },
        m: [["me", "Tidy the release notes for 2.4. Group by area and drop anything internal."],
          ["ai", "Done. 32 public entries, grouped under Import, Browser and Editor. I dropped 9 entries marked <code>internal</code>, and the page check passes."],
          ["me", "Do the same for 2.3, but show me the plan first."], ["plan"]] },
      { t: "Why is the nightly import slow?", st: "new", w: "10 min ago", n: 0,
        m: [["me", "Why is the nightly import slow?"], ["ai", "It reads each scope one after another. Run the same reads in parallel and the wait is the slowest read instead of the sum of all of them. Nothing else in the job needs to change."]] },
      { t: "Fix the flaky checkout test", st: "", w: "Yesterday", n: 0,
        m: [["me", "Fix the flaky checkout test."], ["ai", "The test read the cart before the save had finished. It now waits for the save, and it passed 50 runs in a row."]] },
      { t: "Draft the Q3 plan", st: "", w: "Monday", n: 0,
        m: [["me", "Draft the Q3 plan from the notes in the planning folder."], ["ai", "The draft is in <code>docs/q3-plan.md</code>. It has three goals, each with an owner and a date. Two notes disagreed about the import work, so I listed both and left the choice to you."]] },
      { t: "Explain the billing job", st: "", w: "Last week", n: 0,
        m: [["me", "Explain the billing job."], ["ai", "Once a night it totals each account's usage, writes one invoice line per product, and emails the invoice on the first of the month. If a total fails, that account is skipped and retried the next night."]] },
    ],
  };
  const REL = S.chats[0];

  const cur = () => S.panes[S.focus].app;
  const tabNow = () => S.tabs[S.tab];
  const keyNow = () => { const t = tabNow(); return t.h[t.i]; };
  const info = (k) => k === "start" ? { t: "New tab", d: "", l: "NT" }
    : k.startsWith("q:") ? { t: k.slice(2), d: "Search", l: "SE" }
    : k.startsWith("u:") ? { t: k.slice(2), d: k.slice(2), l: k.slice(2, 4).toUpperCase() }
    : SITES[k];
  const url = (k) => k === "start" ? "" : k.startsWith("q:") ? k.slice(2) : "https://" + (k.startsWith("u:") ? k.slice(2) : SITES[k].d);

  /* ---------- Views ---------- */
  const link = (s) => `<button class="r" data-go="${s}"><i class="tile">${SITES[s].l}</i><b>${SITES[s].t}</b><em>${SITES[s].d}</em></button>`;

  function page(k) {
    const z = `style="zoom:${S.zoom / 100}"`;
    if (k === "start") {
      const h = new Date().getHours(), g = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
      const day = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
      return `<article class="page" ${z}><p class="over">${day}</p><h1>${g}, Vinny</h1>
        <div class="tiles">${["mdn", "hn", "yt", "osm", "so", "ax"].map((s) => `<button class="site" data-go="${s}"><i class="tile">${SITES[s].l}</i>${SITES[s].n}</button>`).join("")}</div>
        <h2>Pick up where you left off</h2><div class="rows">${["slow", "github", "mdn"].map(link).join("")}</div></article>`;
    }
    if (k === "github") {
      const files = [["ui", "Agent memory reads each scope once, in parallel", "2 days ago"], ["server", "A tidy pass that can be undone", "4 days ago"], ["docs", "Evidence matrix: a row for the Agent's memory", "Last week"], ["README.md", "Describe the six apps", "Last month"]];
      return `<article class="page" ${z}><p class="crumb">github.com<i>/</i>mini-platform<i>/</i><b>mini</b></p><h1>mini</h1>
        <p class="lede">A small platform of apps that share one window: Browser, Agent, Notes, Files, Terminal and Editor.</p>
        <h2>Files</h2><div class="rows">${files.map((f) => `<div class="r"><b>${f[0]}</b><span>${f[1]}</span><em>${f[2]}</em></div>`).join("")}</div>
        <h2>README</h2><p>Mini keeps the apps you work in next to each other, so the Agent can read the page you have open and the file you are editing. Run <code>npm install</code>, then <code>npm start</code>.</p></article>`;
    }
    if (k === "mdn") {
      return `<article class="page" ${z}><p class="crumb">MDN<i>/</i>CSS<i>/</i><b>zoom</b></p><h1>zoom</h1>
        <p class="lede">The <code>zoom</code> CSS property controls the magnification level of an element. Unlike <code>transform: scale()</code> it affects layout, so the content around the element moves to make room.</p>
        <pre class="code">/* Keyword and number values */\nzoom: normal;\nzoom: 1.1;\nzoom: 125%;</pre>
        <h2>Values</h2><p><code>normal</code> renders the element at its usual size. A number or a percentage scales it, and <code>1</code> and <code>100%</code> are the same as <code>normal</code>.</p>
        <p>See also <button class="a" data-go="so">css zoom vs transform scale</button> on Stack Overflow.</p></article>`;
    }
    if (k === "hn") {
      const st = [["In praise of slow software", "slow.software", "slow"], ["zoom is now in every browser: what changed", "developer.mozilla.org", "mdn"], ["Show HN: A browser and an agent in one window", "github.com", "github"], ["Why nightly jobs get slower every month", "stackoverflow.com", "so"], ["Reading a storage scope once instead of four times", "arxiv.org", "ax"], ["A map of every bench in the city", "openstreetmap.org", "osm"]];
      return `<article class="page" ${z}><p class="crumb">news.ycombinator.com<i>/</i><b>top</b></p><h1>Hacker News</h1>
        <div class="rows" style="margin-top:26px">${st.map((s, i) => `<button class="r" data-go="${s[2]}"><i class="n">${i + 1}</i><span>${s[0]}</span><em>${s[1]}</em></button>`).join("")}</div></article>`;
    }
    if (k === "slow") {
      return `<article class="page essay" ${z}><p class="over">slow.software</p><h1>In praise of slow software</h1>
        <p>Fast software answers before you have finished asking. Slow software waits until you have. The difference is not speed. It is who sets the pace.</p>
        <p>A tool that fills every corner with something to press is telling you it does not know what you came for. A tool that shows one thing, and keeps the rest a reach away, has made a guess, and is polite enough to be wrong quietly.</p>
        <p>The best thing anyone can say about an interface is that they do not remember it. They remember the page they read and the message they sent.</p>
        <h2>What stays on screen</h2>
        <p>Every control that is always visible costs a little attention every time you look past it. Twenty of them cost more than any one of them is worth. So the question for each control is how often it is needed, and by whom, and whether it can wait a reach away until then.</p>
        <p>A back key is needed many times an hour, so it stays. A zoom control is needed twice a month, so it goes in a menu, where it is still one press and one glance away. Nothing is removed. It is only put where its use says it belongs.</p>
        <h2>What moves out of the way</h2>
        <p>When you are reading, the controls are not what you came for. They can fold down to the one thing that tells you where you are, and come back the moment you reach for them. A tool that does this is not hiding anything; it is keeping quiet while you read.</p>
        <p>The test is simple. Scroll a long page and count what is on screen that is not the page. Then ask of each thing whether you would have missed it.</p>
        <p>Most software fails that test by a wide margin, and most of what fails was added one reasonable request at a time. Taking it away again is slower work than adding it was, which is the real reason to call this kind of software slow.</p></article>`;
    }
    if (k.startsWith("q:")) {
      const q = k.slice(2), l = q.toLowerCase();
      const hits = Object.keys(SITES).filter((s) => (SITES[s].t + SITES[s].d + SITES[s].n).toLowerCase().includes(l));
      return `<article class="page" ${z}><p class="over">Search</p><h1>${esc(q)}</h1>
        <div class="rows" style="margin-top:26px">${(hits.length ? hits : ["mdn", "so", "hn"]).map(link).join("")}</div>
        <button class="chip" data-do="askq" data-q="${esc(q)}">Ask the Agent instead</button></article>`;
    }
    if (k.startsWith("u:")) {
      return `<article class="page" ${z}><p class="over">Outside the mock</p><h1>${esc(k.slice(2))}</h1>
        <p class="lede">There is no page to show for this address. Back, forward, the tab and its history all still work.</p></article>`;
    }
    const s = SITES[k];
    return `<article class="page" ${z}><p class="over">${s.d}</p><h1>${s.t}</h1><p class="lede">A stand-in for ${s.n}. The pages with real content in this mock are the repository, the MDN article, Hacker News and the essay.</p>
      <div class="rows">${["github", "mdn", "hn", "slow"].map(link).join("")}</div></article>`;
  }

  const stepWord = { done: "Done", doing: "Working", next: "Next" };
  const plan = (p) => `<div class="plan"><h3>${p.t}</h3>${p.s.map((s) => `<div class="step" data-s="${s[1]}"><i class="mk">${s[1] === "done" ? ic("check") : ""}</i><span>${s[0]}</span><em>${stepWord[s[1]]}</em></div>`).join("")}</div>`;

  function thread(c) {
    if (!c.m.length) {
      return `<div class="hello"><h1>What should the Agent do?</h1><p>It can read the page you have open, your files and your notes.</p>
        <div class="chips">${["Summarise the page I have open", "Find out why the nightly import is slow", "Draft release notes from the merged pull requests"].map((t) => `<button class="chip" data-fill="${t}">${t}</button>`).join("")}</div></div>`;
    }
    const last = c.m[c.m.length - 1], thinking = c.busy && last[0] === "ai" && !last[1];
    return `<div class="thread"><div class="day">Today</div>${c.m.map((m, n) => {
      const fresh = c.fresh && n >= c.m.length - 2 ? " in" : "";
      return m[0] === "me" ? `<div class="me${fresh}">${m[1]}</div>`
        : m[0] === "ai" ? `<div class="ai" data-n="${n}">${m[1]}</div>`
        : m[0] === "note" ? `<div class="note${fresh}">${m[1]}</div>` : plan(c.plan);
    }).join("")}${thinking ? `<div class="live in"><i class="ring"></i>Thinking</div>` : ""}</div>`;
  }

  const VIEW = {
    browser: () => page(keyNow()),
    agent: () => thread(S.chats[S.chat]),
    notes() {
      const r = SIDE.notes.rows[S.sel.notes];
      const body = S.sel.notes ? "<p contenteditable>Nothing written yet.</p>"
        : "<p contenteditable>Before the release goes out: the page check passes, the notes list only public entries, and the pull request has one approval.</p><p contenteditable>After it goes out: post the notes, close the milestone, and thank the people who reported the import bug.</p>";
      return `<article class="page"><p class="over">Note · ${r[1].toLowerCase()}</p><h1 contenteditable spellcheck="false">${r[0]}</h1>${body}</article>`;
    },
    files() {
      const r = SIDE.files.rows[S.sel.files];
      const items = [["mini-platform", "Folder", "Today"], ["release-notes.md", "Markdown", "Today"], ["q3-plan.md", "Markdown", "Monday"], ["import-timings.csv", "Spreadsheet", "Last week"]];
      return `<article class="page"><p class="over">Files · ${r[1]}</p><h1>${r[0]}</h1><div class="rows" style="margin-top:26px">${items.map((f) => `<div class="r"><b>${f[0]}</b><span>${f[1]}</span><em>${f[2]}</em></div>`).join("")}</div></article>`;
    },
    terminal: () => `<article class="page term">${S.term.map((l) => `<b>${esc(l[0])}</b>\n${esc(l[1])}`).join("\n\n")}</article>`,
    editor() {
      const r = SIDE.editor.rows[S.sel.editor];
      const code = ["// One storage read per scope, in parallel.", "export async function readScopes(scopes: Scope[]) {", "  const notes = await Promise.all(scopes.map(readOnce));", "  return notes.flat();", "}"];
      return `<article class="page"><p class="crumb">${r[1]}<i>/</i><b>${r[0]}</b></p><pre class="code" style="margin-top:8px">${code.map((l, i) => `<i>${i + 1}</i>${esc(l)}`).join("\n")}</pre></article>`;
    },
  };

  /* ---------- Rendering ---------- */
  function renderStrip() {
    strip.innerHTML = `<button class="key" data-do="pin" data-tip="Keep the list open" aria-label="Keep the list open" aria-pressed="false">${ic("panel")}</button>
      <div class="apps"><i class="lit"></i>${APPS.map((a) => `<button class="key app" data-app="${a.id}" data-tip="${a.name}" aria-label="${a.name}">${ic(a.id)}</button>`).join("")}</div>
      <span class="grow"></span>
      <button class="key" data-do="palette" data-tip="Search everything" aria-label="Search everything">${ic("search")}</button>
      <button class="me-key" data-do="profile" data-tip="Profile: Personal" aria-label="Switch profile">V</button>`;
  }
  function updateStrip() {
    const i = APPS.findIndex((a) => a.id === cur());
    $(".lit", strip).style.transform = `translateY(${i * 52}px)`;
    $$(".app", strip).forEach((b) => b.setAttribute("aria-current", b.dataset.app === cur()));
    $("[data-do=pin]", strip).setAttribute("aria-pressed", S.pinned);
    $(".me-key", strip).dataset.tip = `Profile: ${S.profile}`;
  }

  const chatSub = (c) => {
    if (c.st === "working" && c.plan) { const k = c.plan.s.findIndex((s) => s[1] === "doing"); return k < 0 ? "Working" : `Working · step ${k + 1} of ${c.plan.s.length}`; }
    return c.st === "working" ? "Working" : c.st === "new" ? "New reply" : c.w || "Now";
  };
  const row = (o) => `<div class="row" role="button" tabindex="0" ${o.attr} aria-current="${!!o.on}">${o.st !== undefined ? `<span class="st" data-s="${o.st}"><i></i></span>` : `<i class="tile">${o.tile}</i>`}<span class="tx"><b>${esc(o.t)}</b><small>${esc(o.s)}</small></span>${o.close ? `<button class="x" ${o.close} aria-label="Close ${esc(o.t)}">${ic("close")}</button>` : ""}</div>`;
  const head = (t, act, tip) => `<h2><span>${t}</span>${act ? `<button class="key" data-do="${act}" aria-label="${tip}">${ic("plus")}</button>` : ""}</h2>`;

  function renderList() {
    const a = cur();
    let h;
    if (a === "browser") {
      h = head("Tabs", "newtab", "New tab") + S.tabs.map((t, i) => { const p = info(t.h[t.i]); return row({ attr: `data-tab="${i}"`, on: i === S.tab, tile: p.l, t: p.t, s: p.d || "Start page", close: `data-closetab="${i}"` }); }).join("")
        + '<i class="perf"></i>' + head("Bookmarks") + S.marks.map((k) => row({ attr: `data-go="${k}"`, tile: SITES[k].l, t: SITES[k].t, s: SITES[k].d })).join("");
    } else if (a === "agent") {
      h = head("Chats", "newchat", "New chat") + S.chats.map((c, i) => row({ attr: `data-chat="${i}"`, on: i === S.chat, st: c.st, t: c.t || "New chat", s: chatSub(c) })).join("");
    } else {
      const f = S.filter.trim().toLowerCase();
      const rows = SIDE[a].rows.map((r, i) => [r, i]).filter(([r]) => !f || (r[0] + r[1]).toLowerCase().includes(f));
      h = head(SIDE[a].h) + (rows.map(([r, i]) => row({ attr: `data-side="${i}"`, on: i === S.sel[a], tile: r[2], t: r[0], s: r[1] })).join("") || `<div class="row"><span class="tx"><small>Nothing matches “${esc(S.filter)}”</small></span></div>`);
    }
    list.innerHTML = h;
  }

  function renderPanes() {
    const two = S.panes.length === 2;
    panes.className = "panes" + (two ? " two" : "");
    panes.innerHTML = S.panes.map((p, i) => `${i ? `<div class="seam" role="separator" aria-orientation="vertical" aria-label="Drag to resize the two sides"><span class="nub">${DOTS}</span></div>` : ""}<section class="pane" data-i="${i}" data-app="${p.app}" data-focus="${i === S.focus}" style="flex-grow:${two ? (i ? 1 - S.ratio : S.ratio) : 1}" aria-label="${APPS.find((a) => a.id === p.app).name}"><div class="view enter" tabindex="-1">${VIEW[p.app]()}</div></section>`).join("");
    $$(".view", panes).forEach((v) => {
      v.addEventListener("scroll", onScroll, { passive: true });
      if (v.parentNode.dataset.app === "agent" || v.parentNode.dataset.app === "terminal") v.scrollTop = v.scrollHeight;
    });
  }

  function renderBar(swap) {
    const a = cur(), b = BAR[a], t = tabNow();
    const off = { back: t.i === 0, fwd: t.i >= t.h.length - 1 };
    const key = ([d, tip, icon]) => `<button class="key" data-do="${d}" data-tip="${tip}" aria-label="${tip}"${a === "browser" && off[d] ? " disabled" : ""}>${ic(icon || d)}</button>`;
    const two = S.panes.length === 2;
    const splitTip = two ? "Close the other side" : a === "agent" ? "Open the Browser beside" : "Open the Agent beside";
    let well;
    if (a === "browser" && keyNow() !== "start") {
      const p = info(keyNow());
      well = `<label class="well has-show"><span class="show"><i class="tile">${p.l}</i><b>${esc(p.t)}</b><em>${esc(p.d)}</em></span><input id="in" placeholder="${b.ph}" aria-label="Address" autocomplete="off" spellcheck="false"></label>`;
    } else {
      well = `<label class="well"><input id="in" placeholder="${b.ph}" aria-label="${b.ph}" autocomplete="off" spellcheck="false">${a === "agent" ? `<button class="go" data-do="send" aria-label="Send">${ic("send")}</button>` : ""}</label>`;
    }
    bar.classList.remove("rest");
    bar.classList.toggle("swap", !!swap);
    bar.innerHTML = `<button class="tray" data-tip="Drag to move the bar" aria-label="Move the bar to the ${S.dock === "top" ? "bottom" : "top"}">${DOTS}</button>
      <div class="body"><div class="keys">${b.keys.map(key).join("")}<button class="key" data-do="split" data-tip="${splitTip}" aria-label="${splitTip}" aria-pressed="${two}">${ic("split")}</button>${key(["more", "More"])}</div><i class="dash"></i>${well}</div>`;
    syncGo();
  }

  function draw(swap) { renderPanes(); renderList(); renderBar(swap); updateStrip(); }

  function applyPull() {
    root.style.setProperty("--pin", S.pinned ? LISTW + "px" : "0px");
    root.style.setProperty("--peek", !S.pinned && S.peek ? LISTW + "px" : "0px");
    document.body.classList.toggle("open", S.pinned || S.peek);
    updateStrip();
  }

  let toastT;
  function toast(m) { toastEl.textContent = m; toastEl.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove("on"), 2400); }
  const stub = (name) => () => toast(`${name} is not part of this mock`);

  /* ---------- Actions ---------- */
  function setApp(id) {
    const o = S.panes.findIndex((p) => p.app === id);
    if (o >= 0) S.focus = o; else S.panes[S.focus].app = id;
    S.filter = "";
    draw(true);
  }
  function focusPane(i) {
    S.focus = i; S.filter = "";
    $$(".pane", panes).forEach((p) => { p.dataset.focus = +p.dataset.i === i; });
    renderList(); renderBar(true); updateStrip();
  }
  function loading() { const w = $(".well", bar); if (w) { w.classList.add("loading"); setTimeout(() => w.classList.remove("loading"), 700); } }
  function navigate(k) { const t = tabNow(); t.h.splice(t.i + 1); t.h.push(k); t.i++; draw(); loading(); }
  function resolve(q) {
    q = q.trim(); if (!q) return null;
    const l = q.toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    const hit = Object.keys(SITES).find((k) => SITES[k].d === l || (l.length > 2 && (SITES[k].d.startsWith(l) || SITES[k].n.toLowerCase() === l)));
    return hit || (/^\S+\.[a-z]{2,}(\/\S*)?$/.test(l) ? "u:" + l.split("/")[0] : "q:" + q);
  }
  function newTab() { if (cur() !== "browser") setApp("browser"); S.tabs.push(tab("start")); S.tab = S.tabs.length - 1; draw(); $("#in").focus(); }
  function closeTab(i) { S.tabs.splice(i, 1); if (!S.tabs.length) S.tabs.push(tab("start")); if (i < S.tab) S.tab--; S.tab = Math.min(S.tab, S.tabs.length - 1); draw(); }
  function newChat() { if (cur() !== "agent") setApp("agent"); S.chats.unshift({ t: "", st: "", w: "Now", n: 0, m: [] }); S.chat = 0; draw(); $("#in").focus(); }
  function split() {
    if (S.panes.length === 2) { S.panes.splice(1 - S.focus, 1); S.focus = 0; }
    else S.panes.push({ app: cur() === "agent" ? "browser" : "agent" });
    draw();
  }
  function bookmark() {
    const k = keyNow();
    if (!SITES[k]) return toast("Only a page can be bookmarked");
    const i = S.marks.indexOf(k);
    if (i >= 0) S.marks.splice(i, 1); else S.marks.unshift(k);
    renderList(); toast(i >= 0 ? "Bookmark removed" : "Bookmarked. It is in the list under the page");
  }
  function zoom(d) { S.zoom = clamp(S.zoom + d, 70, 150); renderPanes(); toast(`Zoom ${S.zoom}%`); }
  function setTheme(t) { S.theme = t; root.dataset.theme = t; store.set("matte.theme", t); }
  const toggleTheme = () => setTheme(S.theme === "dark" ? "light" : "dark");
  /** The theme gallery: ask it to step forward when it is hosting this design, go to it otherwise. */
  function openThemes() {
    if (window.parent !== window) window.parent.postMessage({ mini: "themes" }, location.origin);
    else location.href = "../themes/#pick";
  }

  /* Agent */
  const agentView = () => $('.pane[data-app="agent"] .view');
  function redrawAgent() {
    const v = agentView();
    if (v) { v.classList.remove("enter"); v.innerHTML = thread(S.chats[S.chat]); v.scrollTop = v.scrollHeight; }
    S.chats.forEach((c) => { c.fresh = false; });
    renderList(); syncGo();
  }
  function syncGo() {
    const b = $(".go", bar); if (!b) return;
    const c = S.chats[S.chat], text = $("#in").value.trim(), working = c.busy || c.st === "working", stopIt = !text && working;
    b.classList.toggle("on", !!text || working);
    b.innerHTML = ic(stopIt ? "stop" : "send");
    b.setAttribute("aria-label", stopIt ? "Stop the Agent" : "Send");
    b.dataset.tip = stopIt ? "Stop" : "Send";
  }
  function reply(c) {
    if (c.busy) { clearTimeout(c.timer); const prev = c.m.find((m) => m[0] === "ai" && m[2] && m[1] !== m[2]); if (prev) prev[1] = prev[2]; }
    const full = REPLIES[c.n++ % REPLIES.length], words = full.split(" ");
    const msg = ["ai", "", full], idx = c.m.push(msg) - 1;
    let i = 0;
    c.busy = true; c.fresh = true; if (c.st !== "working") c.st = "working";
    redrawAgent();
    const tick = () => {
      msg[1] = words.slice(0, ++i).join(" ");
      const v = agentView(), el = S.chats[S.chat] === c && v && $(`.ai[data-n="${idx}"]`, v);
      if (el) { el.textContent = msg[1]; $(".live", v)?.remove(); v.scrollTop = v.scrollHeight; }
      if (i < words.length) { c.timer = setTimeout(tick, 48); return; }
      c.busy = false;
      const planLive = c.plan && !c.paused && c.plan.s.some((s) => s[1] === "doing");
      c.st = planLive ? "working" : S.chats[S.chat] === c && agentView() ? "" : "new";
      renderList(); syncGo();
    };
    c.timer = setTimeout(tick, 800);
  }
  function send() {
    const inp = $("#in"), text = inp.value.trim(), c = S.chats[S.chat];
    if (!text) { if (c.busy || c.st === "working") stop(c); return; }
    inp.value = "";
    if (!c.t) c.t = text.slice(0, 42);
    c.m.push(["me", esc(text)]);
    reply(c);
  }
  function stop(c) {
    clearTimeout(c.timer); c.busy = false; c.st = "";
    c.m = c.m.filter((m) => m[0] !== "ai" || m[1]);
    c.m.forEach((m) => { if (m[0] === "ai" && m[2]) m[2] = m[1]; });
    const midStep = !!c.plan && c.plan.s.some((s) => s[1] === "doing");
    if (c.plan) { c.paused = true; c.plan.s.forEach((s) => { if (s[1] === "doing") s[1] = "next"; }); }
    c.m.push(["note", midStep ? "Stopped. The step in progress was left unfinished." : "Stopped."]); c.fresh = true;
    redrawAgent();
  }
  function ask(q) {
    if (!S.panes.some((p) => p.app === "agent")) { if (S.panes.length === 1) S.panes.push({ app: "agent" }); else S.panes[1 - S.focus].app = "agent"; }
    S.focus = S.panes.findIndex((p) => p.app === "agent");
    const c = { t: q.slice(0, 42), st: "", w: "Now", n: 0, m: [["me", esc(q)]] };
    S.chats.unshift(c); S.chat = 0;
    draw(true); reply(c);
  }
  /* The release-notes chat keeps working on its plan while the mock is open. */
  setInterval(() => {
    const p = REL.plan, i = p.s.findIndex((s) => s[1] === "doing");
    if (REL.paused || i < 0) return;
    p.s[i][1] = "done";
    if (p.s[i + 1]) p.s[i + 1][1] = "doing";
    else {
      REL.m.push(["ai", "The 2.3 section is written and the pull request is open. It has 27 public entries under the same three areas."]);
      REL.st = S.chats[S.chat] === REL && agentView() ? "" : "new";
    }
    if (S.chats[S.chat] === REL && agentView()) redrawAgent(); else if (cur() === "agent") renderList();
  }, 9000);

  /* Menus */
  let menuFns = [];
  function closeMenu() { $("#menu")?.remove(); }
  function openMenu(items, anchor) {
    closeMenu(); menuFns = [];
    const checks = items.some((it) => it !== "-" && it[3] !== undefined);
    const m = document.createElement("div");
    m.id = "menu"; m.className = "menu"; m.setAttribute("role", "menu");
    m.innerHTML = items.map((it) => it === "-" ? '<i class="perf"></i>'
      : `<button role="menuitem" data-m="${menuFns.push(it[2]) - 1}">${checks ? `<span class="ck">${it[3] ? ic("check") : ""}</span>` : ""}<span>${it[0]}</span>${it[1] ? `<kbd>${it[1]}</kbd>` : ""}</button>`).join("");
    m.style.left = Math.max(0, anchor.getBoundingClientRect().left - bar.getBoundingClientRect().left - 10) + "px";
    bar.append(m);
  }
  function moreItems() {
    const a = cur();
    const common = ["-", ["Themes", "", openThemes], [`${S.theme === "dark" ? "Light" : "Dark"} theme`, "", toggleTheme], ["Search everything", "Ctrl K", openPal], [`Move the bar to the ${S.dock === "top" ? "bottom" : "top"}`, "", () => dockBar(S.dock === "top" ? "bottom" : "top")], ["Settings", "", stub("Settings")]];
    if (a === "browser") return [["New tab", "", newTab], [S.marks.includes(keyNow()) ? "Remove bookmark" : "Bookmark this page", "", bookmark], ["Zoom in", "", () => zoom(10)], ["Zoom out", "", () => zoom(-10)], ["Find on page", "", stub("Find on page")], ["History", "", stub("History")], ["Downloads", "", stub("Downloads")], ...common];
    if (a === "agent") return [["New chat", "", newChat], ["Memory", "", stub("Memory")], ["Instructions", "", stub("Instructions")], ["What the Agent may use", "", stub("Permissions")], ["Export this chat", "", stub("Export")], ...common];
    return [[BAR[a].keys[0][1], "", stub(BAR[a].keys[0][1])], ...common];
  }

  const DO = {
    pin() { S.pinned = !S.pinned; S.peek = false; applyPull(); },
    palette: () => openPal(),
    profile() { S.profile = S.profile === "Personal" ? "Work" : "Personal"; updateStrip(); toast(`Profile: ${S.profile}`); },
    back() { const t = tabNow(); if (t.i > 0) { t.i--; draw(); loading(); } },
    fwd() { const t = tabNow(); if (t.i < t.h.length - 1) { t.i++; draw(); loading(); } },
    reload(el) { el.classList.add("spin"); setTimeout(() => el.classList.remove("spin"), 650); renderPanes(); loading(); },
    split, newtab: newTab, newchat: newChat, send,
    more(el) { if ($("#menu")) closeMenu(); else openMenu(moreItems(), el); },
    model(el) { if ($("#menu")) closeMenu(); else openMenu(["Fast", "Balanced", "Deep"].map((m) => [m, "", () => { S.model = m; toast(`Model: ${m}`); }, m === S.model]), el); },
    attach: stub("Attaching a file"),
    newitem(el) { toast(`${el.getAttribute("aria-label")} is not part of this mock`); },
    askq(el) { ask(el.dataset.q); },
  };

  document.addEventListener("click", (e) => {
    const t = e.target;
    if ($("#menu") && !t.closest("#menu,[data-do=more],[data-do=model]")) closeMenu();
    if (t === scrim) return closePal();
    const li = t.closest("[data-p]"); if (li) return palRun(+li.dataset.p);
    const mi = t.closest("[data-m]"); if (mi) { const f = menuFns[+mi.dataset.m]; closeMenu(); return f && f(); }
    const pn = t.closest(".pane"); if (pn && +pn.dataset.i !== S.focus) focusPane(+pn.dataset.i);
    const el = t.closest("[data-do],[data-app],[data-tab],[data-closetab],[data-go],[data-chat],[data-side],[data-fill]");
    if (!el) return;
    const d = el.dataset;
    if (d.closetab !== undefined) return closeTab(+d.closetab);
    if (d.do) return DO[d.do] && DO[d.do](el);
    if (d.app) return setApp(d.app);
    if (d.tab !== undefined) { S.tab = +d.tab; return draw(); }
    if (d.go) { if (cur() !== "browser") setApp("browser"); return navigate(d.go); }
    if (d.chat !== undefined) { S.chat = +d.chat; const c = S.chats[S.chat]; if (c.st === "new") c.st = ""; return draw(); }
    if (d.side !== undefined) { S.sel[cur()] = +d.side; return draw(); }
    if (d.fill) { const i = $("#in"); i.value = d.fill; i.focus(); syncGo(); }
  });

  /* The well */
  function submit() {
    const inp = $("#in"), a = cur(), v = inp.value.trim();
    if (a === "browser") { const k = resolve(v); if (k) { inp.blur(); navigate(k); } }
    else if (a === "agent") send();
    else if (a === "terminal" && v) { S.term.push(["$ " + v, TERM[v] ?? `zsh: command not found: ${v.split(" ")[0]}`]); inp.value = ""; renderPanes(); }
  }
  bar.addEventListener("focusin", (e) => { if (e.target.id === "in" && cur() === "browser") { e.target.value = url(keyNow()); e.target.select(); } });
  bar.addEventListener("focusout", (e) => { if (e.target.id === "in" && S.peek && !under.matches(":hover")) { S.peek = false; applyPull(); } });
  bar.addEventListener("input", (e) => {
    if (e.target.id !== "in") return;
    const a = cur();
    if (a === "agent") syncGo();
    else if (a !== "browser" && a !== "terminal") { S.filter = e.target.value; renderList(); if (!S.pinned && !S.peek) { S.peek = true; applyPull(); } }
  });

  /* While a page scrolls down the bar rests; scrolling up brings the keys back. */
  let lastY = 0;
  function onScroll(e) {
    const v = e.currentTarget, y = v.scrollTop;
    if (v.parentNode.dataset.focus !== "true" || cur() !== "browser") { lastY = y; return; }
    if (y > lastY + 4 && y > 80) bar.classList.add("rest"); else if (y < lastY - 4 || y < 40) bar.classList.remove("rest");
    lastY = y;
  }

  /* ---------- Pull the sheet aside ---------- */
  let peekT;
  strip.addEventListener("mouseenter", () => { clearTimeout(peekT); peekT = setTimeout(() => { if (!S.pinned) { S.peek = true; applyPull(); } }, 140); });
  under.addEventListener("mouseleave", () => { clearTimeout(peekT); peekT = setTimeout(() => { if (S.peek) { S.peek = false; applyPull(); } }, 280); });
  list.addEventListener("mouseenter", () => clearTimeout(peekT));

  edge.addEventListener("pointerdown", (e) => {
    edge.setPointerCapture(e.pointerId);
    const x0 = e.clientX, start = S.pinned || S.peek ? LISTW : 0;
    let moved = false, pull = start;
    S.pinned = false; S.peek = false;
    sheet.classList.add("drag");
    root.style.setProperty("--pin", "0px"); root.style.setProperty("--peek", start + "px");
    const move = (ev) => {
      if (Math.abs(ev.clientX - x0) > 3) moved = true;
      pull = clamp(start + ev.clientX - x0, 0, LISTW);
      root.style.setProperty("--peek", pull + "px");
      document.body.classList.toggle("open", pull > 60);
    };
    const up = () => {
      edge.removeEventListener("pointermove", move); edge.removeEventListener("pointerup", up); edge.removeEventListener("pointercancel", up);
      sheet.classList.remove("drag");
      S.pinned = moved ? pull > LISTW / 2 : start === 0;
      applyPull();
    };
    edge.addEventListener("pointermove", move); edge.addEventListener("pointerup", up); edge.addEventListener("pointercancel", up);
  });

  /* Resize the two sides along the seam */
  panes.addEventListener("pointerdown", (e) => {
    const s = e.target.closest(".seam"); if (!s) return;
    s.setPointerCapture(e.pointerId);
    const r = panes.getBoundingClientRect(), ps = $$(".pane", panes);
    const move = (ev) => { S.ratio = clamp((ev.clientX - r.left) / r.width, 0.3, 0.7); ps[0].style.flexGrow = S.ratio; ps[1].style.flexGrow = 1 - S.ratio; };
    const up = () => { s.removeEventListener("pointermove", move); s.removeEventListener("pointerup", up); };
    s.addEventListener("pointermove", move); s.addEventListener("pointerup", up);
  });

  /* Drag the bar by its tray to dock it at the top or the bottom */
  function dockBar(dock, from) {
    const first = from || bar.getBoundingClientRect();
    S.dock = dock; sheet.dataset.dock = dock;
    bar.style.transition = "none"; bar.style.transform = "translate(-50%, 0)";
    const last = bar.getBoundingClientRect();
    bar.style.transform = `translate(-50%, ${first.top - last.top}px)`;
    bar.getBoundingClientRect();
    bar.style.transition = "transform .55s var(--spring)"; bar.style.transform = "translate(-50%, 0)";
    setTimeout(() => { bar.style.transition = ""; bar.style.transform = ""; }, 600);
    $(".tray", bar)?.setAttribute("aria-label", `Move the bar to the ${dock === "top" ? "bottom" : "top"}`);
  }
  bar.addEventListener("pointerdown", (e) => {
    const t = e.target.closest(".tray"); if (!t) return;
    t.setPointerCapture(e.pointerId);
    const y0 = e.clientY; let dy = 0;
    bar.style.transition = "none";
    const move = (ev) => { dy = ev.clientY - y0; bar.style.transform = `translate(-50%, ${dy}px)`; };
    const up = () => {
      t.removeEventListener("pointermove", move); t.removeEventListener("pointerup", up);
      const now = bar.getBoundingClientRect(), sh = sheet.getBoundingClientRect();
      dockBar(Math.abs(dy) < 4 ? S.dock : now.top + 32 < sh.top + sh.height / 2 ? "top" : "bottom", now);
    };
    t.addEventListener("pointermove", move); t.addEventListener("pointerup", up);
  });
  bar.addEventListener("keydown", (e) => { if (e.target.closest(".tray") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); dockBar(S.dock === "top" ? "bottom" : "top"); } });

  /* ---------- Search everything ---------- */
  const P = { items: [], i: 0 };
  function palItems() {
    const toApp = (id, then) => () => { if (cur() !== id) setApp(id); then(); draw(); };
    return [
      ...APPS.map((a) => ({ g: "Apps", t: a.name, icon: a.id, run: () => setApp(a.id) })),
      ...S.tabs.map((t, i) => { const p = info(t.h[t.i]); return { g: "Tabs", t: p.t, s: p.d, tile: p.l, run: toApp("browser", () => { S.tab = i; }) }; }),
      ...S.chats.map((c, i) => ({ g: "Chats", t: c.t || "New chat", s: chatSub(c), icon: "agent", run: toApp("agent", () => { S.chat = i; if (c.st === "new") c.st = ""; }) })),
      { g: "Actions", t: "New tab", icon: "plus", run: newTab },
      { g: "Actions", t: "New chat", icon: "plus", run: newChat },
      { g: "Actions", t: S.panes.length === 2 ? "Close the other side" : "Open the Agent beside", icon: "split", run: split },
      { g: "Actions", t: S.pinned ? "Hide the list" : "Keep the list open", s: "Ctrl B", icon: "panel", run: DO.pin },
      { g: "Actions", t: `${S.theme === "dark" ? "Light" : "Dark"} theme`, icon: "more", run: toggleTheme },
      { g: "Actions", t: "Themes", s: "Choose another design", icon: "more", run: openThemes },
    ];
  }
  function palRender() {
    const raw = $("#q").value.trim(), q = raw.toLowerCase();
    const items = palItems().filter((x) => !q || (x.t + " " + (x.s || "")).toLowerCase().includes(q));
    if (q) {
      items.push({ g: "Web", t: `Search the web for “${raw}”`, icon: "search", run: () => { if (cur() !== "browser") setApp("browser"); navigate(resolve(raw)); } },
        { g: "Agent", t: `Ask the Agent “${raw}”`, icon: "agent", run: () => ask(raw) });
    }
    P.items = items; P.i = clamp(P.i, 0, items.length - 1);
    let g = "";
    res.innerHTML = items.map((x, i) => `${x.g !== g ? `<li class="g" role="presentation">${(g = x.g)}</li>` : ""}<li role="option" data-p="${i}" aria-selected="${i === P.i}">${x.tile ? `<i class="tile">${x.tile}</i>` : ic(x.icon)}<span>${esc(x.t)}</span>${x.s ? `<em>${esc(x.s)}</em>` : ""}</li>`).join("");
    $("[aria-selected=true]", res)?.scrollIntoView({ block: "nearest" });
  }
  function openPal() { closeMenu(); pal.hidden = scrim.hidden = false; $("#q").value = ""; P.i = 0; palRender(); $("#q").focus(); }
  function closePal() { pal.hidden = scrim.hidden = true; }
  function palRun(i) { const x = P.items[i]; closePal(); if (x) x.run(); }
  $("#q").addEventListener("input", () => { P.i = 0; palRender(); });

  /* ---------- Keyboard ---------- */
  document.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase(), typing = /^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (mod && k === "k") { e.preventDefault(); return pal.hidden ? openPal() : closePal(); }
    if (k === "escape") { if (!pal.hidden) closePal(); else if ($("#menu")) closeMenu(); else if (typing) e.target.blur(); return; }
    if (!pal.hidden) {
      if (k === "arrowdown" || k === "arrowup") { e.preventDefault(); P.i = (P.i + (k === "arrowdown" ? 1 : P.items.length - 1)) % P.items.length; palRender(); }
      else if (k === "enter") { e.preventDefault(); palRun(P.i); }
      return;
    }
    if (mod && k === "b") { e.preventDefault(); return DO.pin(); }
    if (e.altKey && /^Digit[1-6]$/.test(e.code)) { e.preventDefault(); return setApp(APPS[+e.code.slice(5) - 1].id); }
    if (k === "enter" && e.target.id === "in") return submit();
    if ((k === "enter" || k === " ") && e.target.getAttribute("role") === "button") { e.preventDefault(); return e.target.click(); }
    if (!typing && k === "/") { e.preventDefault(); $("#in").focus(); }
  });

  /* ---------- Start ---------- */
  root.dataset.theme = S.theme;
  $("#qi").innerHTML = ic("search");
  renderStrip();
  draw();
  applyPull();
})();
