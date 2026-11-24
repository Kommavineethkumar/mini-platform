/* Mini mock — Poster.

   Large flat colour fields and Swiss type. Each app owns a colour. A tall field on the left, in the colour of
   the app you are in, carries the app's name set very large, the numbered lists under it, and the six apps as
   six solid blocks. Each side has a thin top band in its own app's colour that holds its controls and its field
   (a heavy underline, not a box). With two sides open, two colour fields meet at the seam. While the Agent
   works, a block slides along the band.

   This file draws the chrome only. The model, the pages and the chat are the core's (../core/core.js). */
(() => {
  "use strict";

  const M = window.Mini, { S, esc, icon } = M;
  const $ = (s, r = document) => r.querySelector(s);

  const tip = (label, at = "") => `aria-label="${esc(label)}" data-tip="${esc(label)}"${at ? ` data-tip-at="${at}"` : ""}`;
  const ib = (act, label, at) => `<button type="button" class="ib" data-do="${act}" ${tip(label, at)}>${icon(act)}</button>`;
  const num = (n) => String(n + 1).padStart(2, "0");
  /* Write only what changed, so a list that has not changed keeps its scroll and its focus. */
  function put(el, html) { if (el._html !== html) { el.innerHTML = html; el._html = html; return true; } return false; }

  /* ───────────── the two sides: built once, then only their labels change ───────────── */
  const pane = (i) => `
    <section class="pane" data-pane="${i}" aria-label="${i ? "Second side" : "First side"}">
      <header class="band">
        <div class="nav"><span class="tag" data-tag></span>${ib("back", "Back")}${ib("forward", "Forward")}${ib("reload", "Reload")}</div>
        <div class="line">
          <button type="button" class="ib clip" data-do="attach" ${tip("Attach a file", "top")}>${icon("clip")}</button>
          <input data-field autocomplete="off" spellcheck="false">
          <button type="button" class="ib star" data-do="mark" ${tip("Bookmark this page", "end")}>${icon("star")}</button>
          <button type="button" class="model" data-do="model" aria-label="Model" data-model></button>
          <button type="button" class="ib go" data-do="submit" aria-label="Send, or stop the reply">${icon("send")}${icon("stop")}</button>
        </div>
        <div class="tools">
          <button type="button" class="ib" data-do="split" aria-label="Open the other side" data-tip-at="end" data-split>${icon("split")}</button>
          ${ib("more", "More", "end")}
        </div>
      </header>
      <div class="view" data-view></div>
    </section>`;

  function build() {
    $("#app").innerHTML = `
      <div class="shell">
        <nav class="field" aria-label="Everything open">
          <div class="head">
            <h1 class="name" data-name></h1>
            <button type="button" class="lbtn" data-lists aria-expanded="false" aria-controls="lists">Lists</button>
          </div>
          <div class="dock" data-dock></div>
          <div class="fbody" id="lists">
            <div class="lists" data-listbox></div>
            <button type="button" class="work" data-do="app" data-arg="agent" aria-label="The Agent is working. Open it."><i></i><span>Agent is working</span></button>
            <div class="foot" data-foot></div>
          </div>
        </nav>
        <main class="stage">
          ${pane(0)}
          <div class="seam" data-seam role="separator" aria-orientation="vertical" aria-label="Resize the two sides" tabindex="0"></div>
          ${pane(1)}
        </main>
      </div>`;
    wire($(".field"));
  }

  /* On a narrow window the field is a short band, and the lists open from a button in it. */
  function wire(field) {
    const btn = $("[data-lists]", field);
    const set = (on) => { field.toggleAttribute("data-open", on); btn.setAttribute("aria-expanded", String(on)); btn.textContent = on ? "Close" : "Lists"; };
    btn.addEventListener("click", () => set(!field.hasAttribute("data-open")));
    $(".fbody", field).addEventListener("click", (e) => { if (e.target.closest("[data-do]")) set(false); });
    field.addEventListener("keydown", (e) => { if (e.key === "Escape" && field.hasAttribute("data-open")) { set(false); btn.focus(); } });
  }

  /* Patch the labels of one side: its app's name, the model, and what the split button will do. */
  function bar(el, app) {
    const sp = $("[data-split]", el), two = S.panes.length === 2;
    const label = two ? "Close the other side" : `Open the ${app === "agent" ? "Browser" : "Agent"} beside`;
    put($("[data-tag]", el), esc(appName(app)));
    put($("[data-model]", el), esc(S.model));
    sp.setAttribute("aria-label", label); sp.dataset.tip = label; sp.setAttribute("aria-pressed", String(two));
  }
  const appName = (id) => (M.APPS.find((a) => a.id === id) || {}).name || "";

  /* ───────────── the field: name, numbered lists, six colour blocks, profile ───────────── */
  const row = ({ act, arg, label, hint, on, st = "", extra = "" }, n) => `
    <li class="row"${st ? ` data-st="${st}"` : ""}>
      <button type="button" class="pick" data-do="${act}" data-arg="${esc(arg)}" title="${esc(hint ? `${label}, ${hint}` : label)}"${on ? ' aria-current="true"' : ""}><b>${num(n)}</b><span>${esc(label)}</span></button>${extra}
    </li>`;
  const add = (act, label) => `<li class="row"><button type="button" class="pick new" data-do="${act}"><b>+</b><span>${label}</span></button></li>`;
  const group = (h, rows, more = "") => `<section class="grp"><h2>${h}</h2><ul>${rows.map((r, n) => row(r, n)).join("")}${more}</ul></section>`;

  function field() {
    const app = M.app(), open = S.panes.map((p) => p.app);
    put($("[data-name]"), esc(appName(app)));
    $(".field").dataset.n = num(M.APPS.findIndex((a) => a.id === app));
    const tabs = group("Tabs", M.tabs().map((t) => ({
      act: "tab", arg: t.i, label: t.t, hint: t.d, on: t.on && open.includes("browser"),
      extra: `<button type="button" class="x" data-do="close-tab" data-arg="${t.i}" aria-label="Close ${esc(t.t)}" title="Close tab">${icon("close")}</button>`,
    })), add("new-tab", "New tab"));
    const chats = group("Chats", M.chats().map((c) => ({ act: "chat", arg: c.i, label: c.t, hint: c.sub, on: c.on && open.includes("agent"), st: c.st })), add("new-chat", "New chat"));
    const marks = group("Bookmarks", M.marks().map((p) => ({ act: "go", arg: p.key, label: p.n, hint: p.d })));
    const own = app === "browser" || app === "agent" ? null : M.list(app);
    const mine = own ? group(esc(own.h), own.rows.map((r) => ({ act: "stub", arg: r.t, label: r.t, on: r.on }))) : "";
    const order = app === "agent" ? [chats, tabs, marks] : app === "browser" ? [tabs, marks, chats] : [mine, tabs, chats, marks];
    put($("[data-listbox]"), order.join(""));
    put($("[data-dock]"), M.APPS.map((a, i) => `
      <button type="button" class="blk" data-app="${a.id}" data-do="app" data-arg="${a.id}" aria-label="${esc(a.name)}"${a.id === app ? ' aria-current="true"' : ""}${a.id !== app && open.includes(a.id) ? " data-st=\"open\"" : ""}><b>${num(i)}</b><span>${esc(a.name)}</span></button>`).join(""));
    put($("[data-foot]"), `
      <button type="button" class="me" data-do="profile" aria-label="Vinny. Profile: ${esc(S.profile)}"><b>V</b><span>Vinny<small>${esc(S.profile)}</small></span></button>
      <button type="button" class="key" data-do="palette" aria-label="Search everything">Search ${M.MOD} K</button>`);
  }

  /* ───────────── the new tab and the empty chat ───────────── */
  const swatch = (c) => `<i class="sw"${c ? ` style="background:${esc(c)}"` : ""}></i>`;
  const link = (p, n) => `<button type="button" class="lnk" data-do="go" data-arg="${esc(p.key)}"><b>${num(n)}</b>${swatch(p.c)}<span>${esc(p.t)}</span><em>${esc(p.d)}</em></button>`;
  const start = () => `
    <div class="po-start m-start">
      <h1>${M.greeting()}</h1><p class="po-date">${M.today()}</p>
      <div class="po-sites">${Object.keys(M.SITES).map((k, n) => { const s = M.SITES[k]; return `<button type="button" class="site" data-do="go" data-arg="${k}"><b>${num(n)}</b>${swatch(s.c)}<span>${esc(s.n)}</span></button>`; }).join("")}</div>
      <div class="po-cols">
        <section><h2>Bookmarks</h2>${M.marks().map(link).join("")}</section>
        <section><h2>Recent</h2>${M.recent().map(link).join("")}</section>
      </div>
    </div>`;
  const hello = () => `
    <div class="po-start m-hello">
      <h1>What next?</h1>
      <p class="po-date">The Agent can read the page you have open, your files and your notes.</p>
      <div class="po-chips">${M.CHIPS.map((t, n) => `<button type="button" class="lnk" data-do="fill" data-arg="${esc(t)}"><b>${num(n)}</b><span>${esc(t)}</span></button>`).join("")}</div>
    </div>`;

  let built = false;
  M.start({
    start, hello,
    draw() {
      if (!built) { build(); built = true; }
      field();
      S.panes.forEach((p, i) => bar($(`[data-pane="${i}"]`), p.app));
    },
  });
})();
