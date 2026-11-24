/* Mini mock — Pencil.

   A notebook page. The list of everything open is written on the left of a red margin line, one plain line each:
   a dash for a tab, a circle for a chat, a dot for a bookmark, a small box for an app. The pencil is the only
   colour and it means "this, now": the current line is underlined, the side in focus has a tick by its title, and
   the Agent at work is a mark that draws itself.

   This file draws the chrome only. The model, the pages and the chat are the core's (../core/core.js). */
(() => {
  "use strict";

  const M = window.Mini, { S, esc, icon } = M;
  const $ = (s, r = document) => r.querySelector(s);

  const tip = (label, at = "") => `aria-label="${esc(label)}" data-tip="${esc(label)}"${at ? ` data-tip-at="${at}"` : ""}`;
  const ib = (act, label, at, cls = "") => `<button type="button" class="ib ${cls}" data-do="${act}" ${tip(label, at)}>${icon(act)}</button>`;
  /* Write only what changed, so a mark that draws itself is not started again by every redraw. A list that is
     rewritten while one of its buttons has the keyboard gives the focus back to the same button. */
  function put(el, html) {
    if (el._html === html) return false;
    const a = document.activeElement, own = el.contains(a) && a.dataset.do;
    const key = own ? `[data-do="${a.dataset.do}"]${a.dataset.arg == null ? "" : `[data-arg="${CSS.escape(a.dataset.arg)}"]`}` : "";
    el.innerHTML = html; el._html = html;
    const back = key && $(key, el);
    if (back) back.focus({ preventScroll: true });
    return true;
  }

  /* ───────────── the marks: drawn by hand, a little off the straight ───────────── */
  const MARKS = {
    tab: '<path d="M2 8.2 L12 6.8"/>',
    chat: '<path d="M7.3 2.1 C10.5 1.7 12.6 4.3 12.2 7.2 C11.8 10.4 9 12.3 6.2 11.9 C3.2 11.4 1.6 8.8 2.1 5.9 C2.5 3.7 4.4 2.3 6.9 2"/>',
    mark: '<circle cx="7" cy="7" r="1.6" fill="currentColor"/>',
    app: '<path d="M2.3 2.6 L11.7 2 L12 11.5 L2 12 Z"/>',
  };
  const mk = (kind, ticked) => `<svg class="mk" viewBox="0 0 14 14" aria-hidden="true">${MARKS[kind]}${ticked ? '<path d="M4 7.4 L6.4 10.2 L12.8 2.4"/>' : ""}</svg>`;

  /* ───────────── the two sides: built once, then only their labels change ───────────── */
  const pane = (i) => `
    <section class="pane" data-pane="${i}" aria-label="${i ? "Second side" : "First side"}">
      <header class="head">
        <h2 class="ttl"><span class="crumb" data-crumb></span><span data-ttl></span></h2>
        <div class="tools">
          <button type="button" class="status" data-do="app" data-arg="agent" aria-label="The Agent is working. Open it."><i class="scr" aria-hidden="true"></i><span>Agent is working</span></button>
          <button type="button" class="ib" data-do="split" data-tip-at="end" aria-label="Open the other side">${icon("split")}</button>
          ${ib("more", "More", "end")}
        </div>
      </header>
      <div class="bar">
        <div class="nav">${ib("back", "Back")}${ib("forward", "Forward")}${ib("reload", "Reload")}</div>
        <div class="rule">
          <button type="button" class="ib clip" data-do="attach" ${tip("Attach a file", "top")}>${icon("clip")}</button>
          <input data-field autocomplete="off" spellcheck="false">
          <button type="button" class="ib star" data-do="mark" ${tip("Bookmark this page", "end")}>${icon("star")}</button>
          <button type="button" class="model" data-do="model" aria-label="Model" data-model></button>
          <button type="button" class="ib go" data-do="submit" aria-label="Send">${icon("send")}${icon("stop")}</button>
        </div>
      </div>
      <div class="view" data-view></div>
    </section>`;

  /* The drawer is only for a narrow window, where the list folds away behind its margin line. */
  function drawer(shell) {
    const btn = $(".strip", shell), set = (on) => { shell.toggleAttribute("data-open", on); btn.setAttribute("aria-expanded", String(on)); };
    btn.addEventListener("click", () => set(!shell.hasAttribute("data-open")));
    $(".leaf", shell).addEventListener("click", (e) => { if (e.target.closest("[data-do]")) set(false); });
    $(".stage", shell).addEventListener("pointerdown", () => set(false));
    shell.addEventListener("keydown", (e) => { if (e.key === "Escape" && shell.hasAttribute("data-open")) { set(false); btn.focus(); } });
  }

  function build() {
    $("#app").innerHTML = `
      <div class="shell">
        <button type="button" class="strip" aria-expanded="false" aria-controls="leaf" aria-label="Tabs, chats and apps">${icon("grid")}<i class="scr" aria-hidden="true"></i></button>
        <nav class="leaf" id="leaf" aria-label="Everything open"></nav>
        <main class="stage">
          ${pane(0)}
          <div class="seam" data-seam role="separator" aria-orientation="vertical" aria-label="Resize the two sides" tabindex="0"></div>
          ${pane(1)}
        </main>
      </div>`;
    drawer($(".shell"));
  }

  function bar(el, app) {
    const here = M.tabs().find((t) => t.on), chat = M.chats()[S.chat];
    const title = app === "browser" ? (here ? here.t : "") : app === "agent" ? chat.t : (M.list(app).rows[0] || {}).t || "";
    put($("[data-crumb]", el), esc((M.APPS.find((a) => a.id === app) || {}).name || ""));
    put($("[data-ttl]", el), esc(title));
    put($("[data-model]", el), esc(S.model));
    const sp = $('[data-do="split"]', el), two = S.panes.length === 2;
    const label = two ? "Close the other side" : `Open the ${app === "agent" ? "Browser" : "Agent"} beside`;
    sp.setAttribute("aria-label", label); sp.dataset.tip = label; sp.setAttribute("aria-pressed", String(two));
  }

  /* ───────────── the list on the left of the margin line ───────────── */
  const head = (t, add) => `<h3><span>${t}</span>${add ? `<button type="button" class="add" data-do="${add[0]}" aria-label="${add[1]}" title="${add[1]}">${icon("plus")}</button>` : ""}</h3>`;
  /* One ruled line. A hint is written small at the right; a close button, if there is one, follows the line. */
  const line = ({ act, arg, label, hint = "", kind, on = false, st = "", ticked = false, extra = "" }) => `
    <li class="row"${st ? ` data-st="${st}"` : ""}>
      <button type="button" class="hit" data-do="${act}" data-arg="${esc(arg)}" title="${esc(hint ? `${label}, ${hint}` : label)}"${on ? ' aria-current="true"' : ""}>${mk(kind, ticked)}<span class="lbl">${esc(label)}</span>${hint ? `<em>${esc(hint)}</em>` : ""}</button>${extra}
    </li>`;
  const list = (h, add, rows) => `<section>${head(h, add)}<ul>${rows.join("")}</ul></section>`;

  function leaf() {
    const app = M.app(), open = S.panes.map((p) => p.app), own = app === "browser" || app === "agent" ? null : M.list(app);
    const tabs = M.tabs().map((t) => line({
      act: "tab", arg: t.i, label: t.t, kind: "tab", on: t.on && open.includes("browser"),
      extra: `<button type="button" class="x" data-do="close-tab" data-arg="${t.i}" aria-label="Close ${esc(t.t)}" title="Close tab">${icon("close")}</button>`,
    }));
    const chats = M.chats().map((c) => line({ act: "chat", arg: c.i, label: c.t, hint: c.sub, kind: "chat", on: c.on && open.includes("agent"), st: c.st }));
    const apps = M.APPS.map((a) => line({ act: "app", arg: a.id, label: a.name, kind: "app", on: a.id === app, ticked: open.includes(a.id) }));
    const marks = M.marks().map((p) => line({ act: "go", arg: p.key, label: p.n, kind: "mark" }));
    put($(".leaf"), `
      <button type="button" class="key" data-do="palette" aria-label="Search everything">${icon("search")}<span>Search everything</span><kbd>${M.MOD} K</kbd></button>
      <div class="run">
        ${list("Tabs", ["new-tab", "New tab"], tabs)}
        ${list("Chats", ["new-chat", "New chat"], chats)}
        ${list("Apps", null, apps)}
        ${own ? list(esc(own.h), null, own.rows.map((r) => line({ act: "stub", arg: r.t, label: r.t, kind: "mark", on: r.on }))) : ""}
        ${list("Bookmarks", null, marks)}
      </div>
      <button type="button" class="me" data-do="profile" aria-label="Vinny. Profile: ${esc(S.profile)}">${icon("user")}<span>Vinny<small>${esc(S.profile)}</small></span></button>`);
  }

  /* ───────────── the new tab and the empty chat ───────────── */
  const row = (p) => `<button type="button" class="m-row" data-do="go" data-arg="${esc(p.key)}">${mk("mark")}<span>${esc(p.t)}</span><em>${esc(p.d)}</em></button>`;
  const start = () => `
    <div class="m-start">
      <h1>${M.greeting()}</h1><p class="m-date">${M.today()}</p>
      <div class="words">${Object.keys(M.SITES).map((k) => `<button type="button" class="word" data-do="go" data-arg="${k}">${mk("tab")}${esc(M.SITES[k].n)}</button>`).join("")}</div>
      <div class="m-cols">
        <section><h2>Bookmarks</h2>${M.marks().map(row).join("")}</section>
        <section><h2>Recent</h2>${M.recent().map(row).join("")}</section>
      </div>
    </div>`;
  const hello = () => `
    <div class="m-hello">
      <h1>What should the Agent do?</h1>
      <p>It can read the page you have open, your files and your notes.</p>
      <div class="m-chips">${M.CHIPS.map((t) => `<button type="button" class="m-chip" data-do="fill" data-arg="${esc(t)}">${mk("app")}<span>${esc(t)}</span></button>`).join("")}</div>
    </div>`;

  let built = false;
  M.start({
    start, hello,
    draw() {
      if (!built) { build(); built = true; }
      leaf();
      S.panes.forEach((p, i) => bar($(`[data-pane="${i}"]`), p.app));
    },
  });
})();
