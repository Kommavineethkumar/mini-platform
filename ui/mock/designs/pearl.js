/* Mini mock — Pearl.

   The page has the whole window. One glass island floats at the bottom and holds everything you press or type:
   one field for whichever side is in focus, and a pearl that opens the shelf of tabs, chats and apps above it.
   Everything is grey glass until something is alive: the pearl turns while the Agent works, and the island's
   rim lights while a page loads or a reply is written.

   This file draws the chrome only. The model, the pages and the chat are the core's (../core/core.js). */
(() => {
  "use strict";

  const M = window.Mini, { S, esc, icon } = M;
  const $ = (s, r = document) => r.querySelector(s);

  const tip = (label, at = "") => `aria-label="${esc(label)}" data-tip="${esc(label)}"${at ? ` data-tip-at="${at}"` : ""}`;
  const ib = (act, label) => `<button type="button" class="ib" data-do="${act}" ${tip(label)}>${icon(act)}</button>`;
  /* Write only what changed, so a turning pearl is not started again by every redraw. */
  function put(el, html) { if (el._html !== html) { el.innerHTML = html; el._html = html; return true; } return false; }

  /* ───────────── the two sides: a page each, and a small tag that says what it is ───────────── */
  const pane = (i) => `
    <section class="pane" data-pane="${i}" aria-label="${i ? "Second side" : "First side"}">
      <button type="button" class="tag" data-do="focus" data-arg="${i}"><i></i><span data-crumb></span><span data-ttl></span></button>
      <div class="view" data-view></div>
    </section>`;

  function build() {
    $("#app").innerHTML = `
      <div class="shell">
        <main class="stage">
          ${pane(0)}
          <div class="seam" data-seam role="separator" aria-orientation="vertical" aria-label="Resize the two sides" tabindex="0"></div>
          ${pane(1)}
        </main>
        <div class="isle" role="region" aria-label="Controls">
          <div class="shelf" id="shelf"><nav class="rows" aria-label="Everything open"></nav></div>
          <div class="bar">
            <button type="button" class="orb" aria-controls="shelf" aria-expanded="false" ${tip("Everything open")}><i></i></button>
            <div class="nav">${ib("back", "Back")}${ib("forward", "Forward")}${ib("reload", "Reload")}</div>
            <div class="well">
              <button type="button" class="in clip" data-do="attach" ${tip("Attach a file")}>${icon("clip")}</button>
              <input data-field autocomplete="off" spellcheck="false">
              <button type="button" class="in star" data-do="mark" ${tip("Bookmark this page", "end")}>${icon("star")}</button>
              <button type="button" class="model" data-do="model" aria-label="Model" data-model></button>
              <button type="button" class="go" data-do="submit" aria-label="Send, or stop the reply">${icon("send")}${icon("stop")}</button>
            </div>
            <div class="tools">
              <button type="button" class="ib" data-do="split" data-tip-at="end" data-split>${icon("split")}</button>
              <button type="button" class="ib" data-do="more" ${tip("More", "end")}>${icon("more")}</button>
            </div>
          </div>
        </div>
      </div>`;
    shelf.watch($(".isle"));
  }

  /* With two sides open, a press on a side's tag brings the island's field to that side. */
  function tag(el, app, on) {
    $(".tag", el).setAttribute("aria-current", String(on));
    const title = app === "browser" ? (M.tabs().find((t) => t.on) || {}).t : app === "agent" ? M.chats()[S.chat].t : (M.list(app).rows[0] || {}).t;
    put($("[data-crumb]", el), esc((M.APPS.find((a) => a.id === app) || {}).name || ""));
    put($("[data-ttl]", el), esc(title || ""));
  }

  function bar() {
    const app = M.app(), two = S.panes.length === 2;
    put($("[data-model]"), esc(S.model));
    const sp = $("button[data-split]"), label = two ? "Close the other side" : `Open the ${app === "agent" ? "Browser" : "Agent"} beside`;
    sp.setAttribute("aria-label", label); sp.dataset.tip = label; sp.setAttribute("aria-pressed", String(two));
  }

  /* ───────────── the shelf: the pearl opens it, a press on anything in it folds it away ───────────── */
  const shelf = {
    el: null, open: false,
    set(open) {
      shelf.open = open;
      shelf.el.toggleAttribute("data-open", open);
      $(".orb", shelf.el).setAttribute("aria-expanded", String(open));
    },
    watch(el) {
      shelf.el = el;
      $(".orb", el).addEventListener("click", () => shelf.set(!shelf.open));
      /* The pointer can open the shelf by resting on the pearl. After a press it stays shut until the pointer leaves. */
      $(".shelf", el).addEventListener("click", (e) => { if (e.target.closest("[data-do]")) { shelf.set(false); el.setAttribute("data-shut", ""); } });
      el.addEventListener("pointerleave", () => el.removeAttribute("data-shut"));
      el.addEventListener("keydown", (e) => { if (e.key === "Escape" && shelf.open) { e.stopPropagation(); shelf.set(false); $(".orb", el).focus(); } });
      document.addEventListener("pointerdown", (e) => { if (shelf.open && !el.contains(e.target)) shelf.set(false); });
    },
  };

  /* st is what a chat is doing: "working" turns its dot into a pearl, "new" fills it */
  const pill = ({ act, arg, label, hint = "", on = false, st = "", mark = "<i class=\"pd\"></i>", extra = "" }) => `
    <li class="pl"${on ? " data-on" : ""}${st ? ` data-st="${st}"` : ""}>
      <button type="button" class="hit" data-do="${act}" data-arg="${esc(arg)}" title="${esc(hint ? `${label}, ${hint}` : label)}"${on ? ' aria-current="true"' : ""}>${mark}<span>${esc(label)}</span></button>${extra}
    </li>`;
  const row = (h, add, pills) => `
    <section class="row">
      <h3>${h}</h3>
      <ul>${pills.join("")}</ul>
      ${add ? `<button type="button" class="add" data-do="${add[0]}" aria-label="${add[1]}" title="${add[1]}">${icon("plus")}</button>` : ""}
    </section>`;

  function rows() {
    const app = M.app(), open = S.panes.map((p) => p.app);
    const tabs = M.tabs().map((t) => pill({
      act: "tab", arg: t.i, label: t.t, hint: t.d, on: t.on && open.includes("browser"),
      extra: `<button type="button" class="x" data-do="close-tab" data-arg="${t.i}" aria-label="Close ${esc(t.t)}" title="Close tab">${icon("close")}</button>`,
    }));
    const chats = M.chats().map((c) => pill({ act: "chat", arg: c.i, label: c.t, hint: c.sub, on: c.on && open.includes("agent"), st: c.st }));
    const marks = M.marks().map((p) => pill({ act: "go", arg: p.key, label: p.n, hint: p.d }));
    const apps = M.APPS.map((a) => pill({ act: "app", arg: a.id, label: a.name, on: a.id === app, st: a.id !== app && open.includes(a.id) ? "open" : "", mark: icon(a.id) }));
    const own = app === "browser" || app === "agent" ? null : M.list(app);
    put($(".rows"), `
      ${row("Tabs", ["new-tab", "New tab"], tabs)}
      ${row("Chats", ["new-chat", "New chat"], chats)}
      ${own ? row(esc(own.h), null, own.rows.map((r) => pill({ act: "stub", arg: r.t, label: r.t, on: r.on }))) : ""}
      ${app === "browser" ? row("Bookmarks", null, marks) : ""}
      ${row("Apps", null, apps)}
      <div class="foot">
        <button type="button" class="me" data-do="profile" aria-label="Vinny. Profile: ${esc(S.profile)}"><i class="av">V</i><span>Vinny<small>${esc(S.profile)}</small></span></button>
        <button type="button" class="key" data-do="palette" aria-label="Search everything">${icon("search")}Search <kbd>${M.MOD} K</kbd></button>
      </div>`);
  }

  /* ───────────── the new tab and the empty chat ───────────── */
  /* A site is a pearl with its first letter. Sites keep no colour of their own here. */
  const bead = (n) => `<b class="bead" aria-hidden="true">${esc(String(n).trim().charAt(0).toUpperCase())}</b>`;
  const line = (p) => `<button type="button" class="m-row" data-do="go" data-arg="${esc(p.key)}">${bead(p.t)}<span>${esc(p.t)}</span><em>${esc(p.d)}</em></button>`;
  const start = () => `
    <div class="m-start">
      <h1>${M.greeting()}</h1><p class="m-date">${M.today()}</p>
      <div class="beads">${Object.keys(M.SITES).map((k) => { const s = M.SITES[k]; return `<button type="button" class="site" data-do="go" data-arg="${k}">${bead(s.n)}<span>${esc(s.n)}</span></button>`; }).join("")}</div>
      <div class="m-cols">
        <section><h2>Bookmarks</h2>${M.marks().map(line).join("")}</section>
        <section><h2>Recent</h2>${M.recent().map(line).join("")}</section>
      </div>
    </div>`;
  const hello = () => `
    <div class="m-hello">
      <i class="big-orb" aria-hidden="true"></i>
      <h1>What should the Agent do?</h1>
      <p>It can read the page you have open, your files and your notes.</p>
      <div class="m-chips">${M.CHIPS.map((t) => `<button type="button" class="m-chip" data-do="fill" data-arg="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    </div>`;

  let built = false;
  M.start({
    start, hello,
    draw() {
      if (!built) { build(); built = true; }
      rows(); bar();
      S.panes.forEach((p, i) => tag($(`[data-pane="${i}"]`), p.app, i === S.focus));
    },
  });
})();
