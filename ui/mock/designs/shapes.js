/* Mini mock — Shapes.

   Every app has a shape, and a site takes the shape of the app it is most like.
   An outline is resting, a filled shape is where you are, and a turning shape is working.
   The clover is the Agent's alone, so a turning clover anywhere means the Agent is busy.

   This file draws the chrome only. The model, the pages and the chat are the core's (../core/core.js). */
(() => {
  "use strict";

  const M = window.Mini, { S, esc, icon } = M;
  const $ = (s, r = document) => r.querySelector(s);

  const SH = {
    circle: '<circle cx="12" cy="12" r="8.5"/>',
    clover: '<path d="M8 8a4 4 0 0 1 8 0 4 4 0 0 1 0 8 4 4 0 0 1-8 0 4 4 0 0 1 0-8z"/>',
    squircle: '<rect x="4" y="4" width="16" height="16" rx="5.5"/>',
    arch: '<path d="M4.5 20v-8.5a7.5 7.5 0 0 1 15 0V20z"/>',
    pill: '<rect x="2.5" y="6" width="19" height="12" rx="6"/>',
    diamond: '<path d="M12 2.8l9.2 9.2-9.2 9.2L2.8 12z"/>',
  };
  const APP = { browser: "circle", agent: "clover", notes: "squircle", files: "arch", terminal: "pill", editor: "diamond" };
  /* code is a diamond like the Editor, something to read is a squircle like Notes, a place is an arch like Files */
  const SITE = { repo: "diamond", so: "diamond", mdn: "squircle", essay: "squircle", map: "arch", ax: "arch", yt: "pill", hn: "circle" };

  const shape = (name, c = "") => `<svg class="sh" viewBox="0 0 24 24" aria-hidden="true"${c ? ` style="--c:${c}"` : ""}>${SH[name]}</svg>`;
  const mark = (p) => shape(SITE[p.key] || "circle", p.c);
  const tip = (label, at = "") => `aria-label="${esc(label)}" data-tip="${esc(label)}"${at ? ` data-tip-at="${at}"` : ""}`;
  const ib = (act, label, at) => `<button type="button" class="ib" data-do="${act}" ${tip(label, at)}>${icon(act)}</button>`;
  /* Write only what changed, so a turning shape is not started again by every redraw. */
  function put(el, html) { if (el._html !== html) { el.innerHTML = html; el._html = html; } }

  /* ───────────── the two sides: built once, then only their labels change ───────────── */
  const pane = (i) => `
    <section class="pane" data-pane="${i}" aria-label="${i ? "Second side" : "First side"}">
      <div class="nav">${ib("back", "Back")}${ib("forward", "Forward")}${ib("reload", "Reload")}</div>
      <h2 class="ttl"><span class="tm" data-mark></span><span data-ttl></span></h2>
      <div class="well">
        <span class="lead" data-lead></span>
        <button type="button" class="in clip" data-do="attach" ${tip("Attach a file", "top")}>${icon("clip")}</button>
        <input data-field autocomplete="off" spellcheck="false">
        <button type="button" class="in star" data-do="mark" ${tip("Bookmark this page")}>${icon("star")}</button>
        <button type="button" class="model" data-do="model" aria-label="Model" data-model></button>
        <button type="button" class="go" data-do="submit">${icon("send")}${icon("stop")}</button>
      </div>
      <div class="tools">
        <button type="button" class="status" data-do="app" data-arg="agent" aria-label="The Agent is working. Open it.">${shape("clover")}<span>Agent is working</span></button>
        <button type="button" class="ib" data-do="split" data-tip-at="end" data-split>${icon("split")}</button>
        ${ib("more", "More", "end")}
      </div>
      <div class="view" data-view></div>
    </section>`;

  function build() {
    $("#app").innerHTML = `
      <div class="shell">
        <aside class="side" aria-label="Apps, tabs and chats"></aside>
        <main class="stage">
          ${pane(0)}
          <div class="seam" data-seam role="separator" aria-orientation="vertical" aria-label="Resize the two sides" tabindex="0"></div>
          ${pane(1)}
        </main>
      </div>`;
  }

  function bar(el, app) {
    const here = M.tabs().find((t) => t.on), chat = M.chats()[S.chat];
    const title = app === "browser" ? "" : app === "agent" ? chat.t : (M.list(app).rows[0] || {}).t || "";
    const tm = $("[data-mark]", el);
    tm.dataset.st = app === "agent" ? chat.st : "";
    put(tm, app === "browser" ? "" : shape(APP[app]));
    put($("[data-ttl]", el), esc(title));
    put($("[data-lead]", el), app === "browser" ? mark(here) : "");
    put($("[data-model]", el), esc(S.model));
    const sp = $("[data-split]", el), two = S.panes.length === 2;
    const label = two ? "Close the other side" : `Open the ${app === "agent" ? "Browser" : "Agent"} beside`;
    sp.setAttribute("aria-label", label); sp.dataset.tip = label; sp.setAttribute("aria-pressed", String(two));
  }

  /* ───────────── the sidebar ───────────── */
  const head = (t, add) => `<header><h2>${t}</h2>${add ? `<button type="button" class="add" data-do="${add[0]}" ${tip(add[1], "end")}>${icon("plus")}</button>` : ""}</header>`;
  const hit = (act, arg, on, inner, title) => `<button type="button" class="hit" data-do="${act}" data-arg="${esc(arg)}" title="${esc(title)}"${on ? ' aria-current="true"' : ""}>${inner}</button>`;
  const item = (on, body, st = "") => `<li class="row"${on ? " data-on" : ""}${st ? ` data-st="${st}"` : ""}>${body}</li>`;

  function lists(app) {
    if (app === "browser") return `
      <section class="sec">${head("Tabs", ["new-tab", "New tab"])}<ul>${M.tabs().map((t) => item(t.on,
        hit("tab", t.i, t.on, `${mark(t)}<span>${esc(t.t)}</span>`, t.t)
        + `<button type="button" class="x" data-do="close-tab" data-arg="${t.i}" aria-label="Close ${esc(t.t)}">${icon("close")}</button>`)).join("")}</ul></section>
      <section class="sec">${head("Bookmarks")}<ul>${M.marks().map((p) => item(false, hit("go", p.key, false, `${mark(p)}<span>${esc(p.n)}</span>`, p.t))).join("")}</ul></section>`;
    if (app === "agent") return `
      <section class="sec">${head("Chats", ["new-chat", "New chat"])}<ul>${M.chats().map((c) => item(c.on,
        hit("chat", c.i, c.on, `${shape("clover")}<span>${esc(c.t)}</span>${c.st ? `<em>${c.sub}</em>` : ""}`, `${c.t}, ${c.sub}`), c.st)).join("")}</ul></section>`;
    const l = M.list(app);
    return `<section class="sec">${head(l.h)}<ul>${l.rows.map((r) => item(r.on, hit("stub", r.t, r.on, `${shape(APP[app])}<span>${esc(r.t)}</span>`, r.t))).join("")}</ul></section>`;
  }

  function side() {
    const app = M.app(), open = S.panes.map((p) => p.app);
    put($(".side"), `
      <nav class="apps" aria-label="Apps">${M.APPS.map((a) => `<button type="button" class="app" data-do="app" data-arg="${a.id}" ${tip(a.name)}${a.id === app ? ' aria-current="true"' : open.includes(a.id) ? " data-open" : ""}>${shape(APP[a.id])}${icon(a.id)}</button>`).join("")}</nav>
      <div class="scroll">${lists(app)}</div>
      <footer class="foot">
        <button type="button" class="me" data-do="profile" aria-label="Vinny. Profile: ${esc(S.profile)}"><i class="av">V</i><span>Vinny<small>${esc(S.profile)}</small></span></button>
        <button type="button" class="key" data-do="palette" ${tip("Search everything", "top")}>${M.MOD} K</button>
      </footer>`);
  }

  /* ───────────── the new tab and the empty chat ───────────── */
  const row = (p) => `<button type="button" class="m-row" data-do="go" data-arg="${esc(p.key)}">${mark(p)}<span>${esc(p.t)}</span><em>${esc(p.d)}</em></button>`;
  const start = () => `
    <div class="m-start">
      <h1>${M.greeting()}</h1><p class="m-date">${M.today()}</p>
      <div class="sites">${Object.keys(M.SITES).map((k) => { const s = M.SITES[k]; return `<button type="button" class="site" data-do="go" data-arg="${k}"><span class="big">${shape(SITE[k], s.c)}<i>${s.l}</i></span>${esc(s.n)}</button>`; }).join("")}</div>
      <div class="m-cols">
        <section><h2>Bookmarks</h2>${M.marks().map(row).join("")}</section>
        <section><h2>Recent</h2>${M.recent().map(row).join("")}</section>
      </div>
    </div>`;
  const hello = () => `
    <div class="m-hello">
      <span class="hi">${shape("clover")}</span>
      <h1>What should the Agent do?</h1>
      <p>It can read the page you have open, your files and your notes.</p>
      <div class="m-chips">${M.CHIPS.map((t) => `<button type="button" class="m-chip" data-do="fill" data-arg="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    </div>`;

  let built = false;
  M.start({
    start, hello,
    draw() {
      if (!built) { build(); built = true; }
      side();
      S.panes.forEach((p, i) => bar($(`[data-pane="${i}"]`), p.app));
    },
  });
})();
