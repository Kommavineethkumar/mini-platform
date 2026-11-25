/* Mini mock — Night.

   Designed dark first. The chrome is nearly invisible: dim icons and quiet titles that brighten only when you
   point at them or tab to them. One thin line of light says where you are. It sits under the current tab (or chat)
   in the strip at the top and slides to the one you choose, it runs along the top edge of the side in focus when two
   are open, and it runs under the field you are typing in. While the Agent works, the line under its title pulses.
   The light theme is called Dawn: the same idea turned over, with the line as a darker stroke and no glow.

   This file draws the chrome only. The model, the pages and the chat are the core's (../core/core.js). */
(() => {
  "use strict";

  const M = window.Mini, { S, esc, icon } = M;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;

  const tip = (label, at = "") => `aria-label="${esc(label)}" data-tip="${esc(label)}"${at ? ` data-tip-at="${at}"` : ""}`;
  const ib = (act, label, at = "") => `<button type="button" class="ib" data-do="${act}" ${tip(label, at)}>${icon(act)}</button>`;
  /* Write only what changed, so a redraw never disturbs a list that is already right. A list that is rewritten
     while one of its buttons has the keyboard gives the focus back to the same button. */
  function put(el, html) {
    if (el._html === html) return false;
    const a = document.activeElement, own = el.contains(a) && a.dataset.do;
    const key = own ? `[data-do="${a.dataset.do}"]${a.dataset.arg == null ? "" : `[data-arg="${CSS.escape(a.dataset.arg)}"]`}` : "";
    el.innerHTML = html; el._html = html;
    const back = key && $(key, el);
    if (back) back.focus({ preventScroll: true });
    return true;
  }

  /* ───────────── the two sides: a small tag, one bar (address or message), and the page or chat ───────────── */
  const pane = (i) => `
    <section class="pane" data-pane="${i}" aria-label="${i ? "Second side" : "First side"}">
      <button type="button" class="tag" data-do="focus" data-arg="${i}"><span data-crumb></span><span data-ttl></span></button>
      <div class="bar">
        <div class="nav">${ib("back", "Back")}${ib("forward", "Forward")}${ib("reload", "Reload")}</div>
        <button type="button" class="ib clip" data-do="attach" ${tip("Attach a file")}>${icon("clip")}</button>
        <div class="well"><input data-field autocomplete="off" spellcheck="false"></div>
        <button type="button" class="ib star" data-do="mark" ${tip("Bookmark this page", "end")}>${icon("star")}</button>
        <button type="button" class="model" data-do="model" aria-label="Model" data-model></button>
        <button type="button" class="go" data-do="submit" aria-label="Send">${icon("send")}${icon("stop")}</button>
      </div>
      <div class="view" data-view></div>
    </section>`;

  /* The rail holds the apps (redrawn), then the bookmarks, the search key and the profile (built once). */
  function build() {
    $("#app").innerHTML = `
      <nav class="rail" aria-label="Apps">
        <div class="apps"></div>
        <div class="bmw">
          <button type="button" class="rb bmb" aria-expanded="false" aria-controls="bm-list" ${tip("Bookmarks")}>${icon("star")}</button>
          <div class="bm-list" id="bm-list" role="region" aria-label="Bookmarks" hidden></div>
        </div>
        <button type="button" class="rb pal" data-do="palette" ${tip("Search everything")}>${icon("search")}</button>
        <button type="button" class="rb me" data-do="profile"><i class="av">V</i></button>
      </nav>
      <div class="main">
        <header class="strip">
          <div class="tabs"><ul class="tl"></ul><i class="lamp" aria-hidden="true"></i></div>
          <div class="plus"></div>
          <div class="tools">${ib("split", "Open beside", "end")}${ib("more", "More", "end")}</div>
        </header>
        <main class="stage">${pane(0)}<div class="seam" data-seam role="separator" aria-orientation="vertical" aria-label="Resize the two sides" tabindex="0"></div>${pane(1)}</main>
      </div>`;
    bookmarks.watch($(".bmw"));
  }

  /* ───────────── bookmarks: a quiet list that opens on a press and closes on anything else ───────────── */
  const bookmarks = {
    set(el, open) {
      $(".bm-list", el).hidden = !open;
      $(".bmb", el).setAttribute("aria-expanded", String(open));
    },
    watch(el) {
      const isOpen = () => !$(".bm-list", el).hidden;
      $(".bmb", el).addEventListener("click", () => bookmarks.set(el, !isOpen()));
      $(".bm-list", el).addEventListener("click", (e) => { if (e.target.closest("[data-do]")) bookmarks.set(el, false); });
      el.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) { e.stopPropagation(); bookmarks.set(el, false); $(".bmb", el).focus(); } });
      document.addEventListener("pointerdown", (e) => { if (isOpen() && !el.contains(e.target)) bookmarks.set(el, false); });
    },
  };

  function rail() {
    const app = M.app(), open = S.panes.map((p) => p.app), working = root.hasAttribute("data-working");
    put($(".apps"), M.APPS.map((a) => {
      const busy = a.id === "agent" && working, label = busy ? `${a.name}, working` : a.name;
      return `<button type="button" class="rb" data-do="app" data-arg="${a.id}" ${tip(label)}${a.id === app ? ' aria-current="true"' : ""}${a.id !== app && open.includes(a.id) ? " data-open" : ""}${busy ? " data-busy" : ""}>${icon(a.id)}${busy ? '<i class="bz" aria-hidden="true"></i>' : ""}</button>`;
    }).join(""));
    put($(".bm-list"), `<h3>Bookmarks</h3>` + (M.marks().map((p) => `<button type="button" data-do="go" data-arg="${esc(p.key)}"><span>${esc(p.n)}</span><em>${esc(p.d)}</em></button>`).join("") || "<p>Nothing here yet.</p>"));
    $(".me").setAttribute("aria-label", `Vinny. Profile: ${S.profile}`);
    $(".me").dataset.tip = `Vinny, ${S.profile}`;
  }

  /* ───────────── the strip: quiet titles for the app in focus, and the one line that slides between them ───────────── */
  const title = (act, i, label, hint, on, st = "", close = "") => `
    <li class="tb"${st ? ` data-st="${st}"` : ""}>
      <button type="button" class="hit" data-do="${act}" data-arg="${esc(i)}" title="${esc(hint ? `${label}, ${hint}` : label)}"${on ? ' aria-current="true"' : ""}><span>${esc(label)}</span></button>${close}
    </li>`;
  const add = (act, label) => `<button type="button" class="ib" data-do="${act}" ${tip(label)}>${icon("plus")}</button>`;

  function strip() {
    const app = M.app(), two = S.panes.length === 2;
    let items = [], plus = "";
    if (app === "browser") {
      items = M.tabs().map((t) => title("tab", t.i, t.t, t.d, t.on, "", `<button type="button" class="x" data-do="close-tab" data-arg="${t.i}" aria-label="Close ${esc(t.t)}" title="Close tab">${icon("close")}</button>`));
      plus = add("new-tab", "New tab");
    } else if (app === "agent") {
      items = M.chats().map((c) => title("chat", c.i, c.t, c.sub, c.on, c.st));
      plus = add("new-chat", "New chat");
    } else {
      items = M.list(app).rows.map((r) => title("stub", r.t, r.t, "", r.on));
    }
    put($(".tl"), items.join(""));
    put($(".plus"), plus);
    const sp = $('[data-do="split"]'), label = two ? "Close the other side" : `Open the ${app === "agent" ? "Browser" : "Agent"} beside`;
    sp.setAttribute("aria-label", label); sp.dataset.tip = label; sp.setAttribute("aria-pressed", String(two));
  }

  /* The line is measured under the current title, then moved there with custom properties so it can glide. */
  function light() {
    const l = $(".lamp"), cur = $(".tl [aria-current] span");
    l.style.setProperty("--lw", cur ? `${cur.offsetWidth}px` : "0px");
    if (cur) {
      l.style.setProperty("--lx", `${cur.offsetLeft}px`);
      const box = $(".tabs"), a = cur.offsetLeft - 24, b = cur.offsetLeft + cur.offsetWidth + 24;
      if (a < box.scrollLeft) box.scrollLeft = a; else if (b > box.scrollLeft + box.clientWidth) box.scrollLeft = b - box.clientWidth;
    }
    /* The first placement is not animated, so the line does not fly in from the corner. */
    if (!l.hasAttribute("data-ready")) requestAnimationFrame(() => requestAnimationFrame(() => l.setAttribute("data-ready", "")));
  }

  /* ───────────── the sides: patch the tag, the model and the bookmark state ───────────── */
  function tag(el, app) {
    const title = app === "browser" ? (M.tabs().find((t) => t.on) || {}).t : app === "agent" ? M.chats()[S.chat].t : (M.list(app).rows[0] || {}).t;
    put($("[data-crumb]", el), esc((M.APPS.find((a) => a.id === app) || {}).name || ""));
    put($("[data-ttl]", el), esc(title || ""));
  }

  /* ───────────── the new tab and the empty chat ───────────── */
  /* A site is its first letter on a faint disc. Sites keep no colour of their own here. */
  const bead = (n) => `<b class="bead" aria-hidden="true">${esc(String(n).trim().charAt(0).toUpperCase())}</b>`;
  const line = (p) => `<button type="button" class="m-row" data-do="go" data-arg="${esc(p.key)}">${bead(p.t)}<span>${esc(p.t)}</span><em>${esc(p.d)}</em></button>`;
  const start = () => `
    <div class="m-start">
      <h1>${M.greeting()}</h1><p class="m-date">${M.today()}</p>
      <div class="sites">${Object.keys(M.SITES).map((k) => { const s = M.SITES[k]; return `<button type="button" class="site" data-do="go" data-arg="${k}">${bead(s.n)}<span>${esc(s.n)}</span></button>`; }).join("")}</div>
      <div class="m-cols">
        <section><h2>Bookmarks</h2>${M.marks().map(line).join("")}</section>
        <section><h2>Recent</h2>${M.recent().map(line).join("")}</section>
      </div>
    </div>`;
  const hello = () => `
    <div class="m-hello">
      <i class="halo" aria-hidden="true"></i>
      <h1>What should the Agent do?</h1>
      <p>It can read the page you have open, your files and your notes.</p>
      <div class="m-chips">${M.CHIPS.map((t) => `<button type="button" class="m-chip" data-do="fill" data-arg="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    </div>`;

  let built = false;
  M.start({
    start, hello,
    draw() {
      if (!built) { build(); built = true; window.addEventListener("resize", light); if (document.fonts) document.fonts.ready.then(light); }
      rail(); strip(); light();
      $$("[data-model]").forEach((el) => put(el, esc(S.model)));
      S.panes.forEach((p, i) => tag($(`[data-pane="${i}"]`), p.app));
    },
  });
})();
