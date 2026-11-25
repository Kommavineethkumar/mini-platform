/* Mini mock — Spine.

   No sidebar and no boxes. Everything open is a mark on a ruler down the left edge: a long mark is a tab or a
   chat, a short one is a bookmark or an app. The ruler opens under the pointer, and the marks nearest the
   pointer grow. One blue says where you are; a blinking mark says the Agent is working.

   This file draws the chrome only. The model, the pages and the chat are the core's (../core/core.js). */
(() => {
  "use strict";

  const M = window.Mini, { S, esc, icon } = M;
  const $ = (s, r = document) => r.querySelector(s);

  const tip = (label, at = "") => `aria-label="${esc(label)}" data-tip="${esc(label)}"${at ? ` data-tip-at="${at}"` : ""}`;
  const ib = (act, label, at) => `<button type="button" class="ib" data-do="${act}" ${tip(label, at)}>${icon(act)}</button>`;
  /* Write only what changed, so a blinking mark is not started again by every redraw. */
  function put(el, html) { if (el._html !== html) { el.innerHTML = html; el._html = html; return true; } return false; }

  /* ───────────── the two sides: built once, then only their labels change ───────────── */
  const pane = (i) => `
    <section class="pane" data-pane="${i}" aria-label="${i ? "Second side" : "First side"}">
      <div class="nav">${ib("back", "Back")}${ib("forward", "Forward")}${ib("reload", "Reload")}</div>
      <h2 class="ttl"><span class="crumb" data-crumb></span><span class="sl" aria-hidden="true">/</span><span data-ttl></span></h2>
      <div class="line">
        <i class="dot" data-dot></i>
        <button type="button" class="in clip" data-do="attach" ${tip("Attach a file", "top")}>${icon("clip")}</button>
        <input data-field autocomplete="off" spellcheck="false">
        <button type="button" class="in star" data-do="mark" ${tip("Bookmark this page", "end")}>${icon("star")}</button>
        <button type="button" class="model" data-do="model" aria-label="Model" data-model></button>
        <button type="button" class="go" data-do="submit" aria-label="Send, or stop the reply">${icon("send")}${icon("stop")}</button>
      </div>
      <div class="tools">
        <button type="button" class="status" data-do="app" data-arg="agent" aria-label="The Agent is working. Open it."><i class="caret"></i><span>Agent is working</span></button>
        <button type="button" class="ib" data-do="split" data-tip-at="end" data-split>${icon("split")}</button>
        ${ib("more", "More", "end")}
      </div>
      <div class="view" data-view></div>
    </section>`;

  function build() {
    $("#app").innerHTML = `
      <div class="shell">
        <nav class="spine" aria-label="Everything open"></nav>
        <main class="stage">
          ${pane(0)}
          <div class="seam" data-seam role="separator" aria-orientation="vertical" aria-label="Resize the two sides" tabindex="0"></div>
          ${pane(1)}
        </main>
      </div>`;
    lens.watch($(".spine"));
  }

  function bar(el, app) {
    const here = M.tabs().find((t) => t.on), chat = M.chats()[S.chat];
    const title = app === "browser" ? "" : app === "agent" ? chat.t : (M.list(app).rows[0] || {}).t || "";
    put($("[data-crumb]", el), esc((M.APPS.find((a) => a.id === app) || {}).name || ""));
    put($("[data-ttl]", el), esc(title));
    $("[data-dot]", el).style.setProperty("--c", app === "browser" && here && here.c ? here.c : "");
    put($("[data-model]", el), esc(S.model));
    const sp = $("[data-split]", el), two = S.panes.length === 2;
    const label = two ? "Close the other side" : `Open the ${app === "agent" ? "Browser" : "Agent"} beside`;
    sp.setAttribute("aria-label", label); sp.dataset.tip = label; sp.setAttribute("aria-pressed", String(two));
  }

  /* ───────────── the lens: marks near the pointer (or the keyboard) grow ───────────── */
  const lens = {
    el: null, y: null, due: false,
    run() {
      lens.due = false;
      if (!lens.el) return;
      lens.el.querySelectorAll(".tk").forEach((t) => {
        let m = 0;
        if (lens.y != null) { const r = t.getBoundingClientRect(), d = Math.abs(r.top + r.height / 2 - lens.y) / 64; m = Math.max(0, 1 - d * d); }
        t.style.setProperty("--m", m.toFixed(3));
      });
    },
    at(y) { lens.y = y; if (!lens.due) { lens.due = true; requestAnimationFrame(lens.run); } },
    watch(el) {
      lens.el = el;
      el.addEventListener("pointermove", (e) => lens.at(e.clientY));
      el.addEventListener("pointerleave", () => lens.at(null));
      el.addEventListener("focusin", (e) => {
        const t = e.target.closest(".tk");
        if (t && e.target.matches(":focus-visible")) { const r = t.getBoundingClientRect(); lens.at(r.top + r.height / 2); }
      });
      el.addEventListener("focusout", (e) => { if (!el.contains(e.relatedTarget) && !el.matches(":hover")) lens.at(null); });
    },
  };

  /* ───────────── the ruler ───────────── */
  const head = (t, add) => `<h3><span>${t}</span>${add ? `<button type="button" class="add" data-do="${add[0]}" aria-label="${add[1]}" title="${add[1]}">${icon("plus")}</button>` : ""}</h3>`;
  /* w is the length of the mark: 16 for something open, 9 for somewhere you could go */
  const tk = ({ act, arg, label, hint = "", w = 16, on = false, st = "", app = "", extra = "" }) => `
    <li class="tk" style="--w:${w}px"${on ? " data-on" : ""}${st ? ` data-st="${st}"` : ""}${app ? ` data-app="${app}"` : ""}>
      <button type="button" class="hit" data-do="${act}" data-arg="${esc(arg)}" title="${esc(hint ? `${label}, ${hint}` : label)}"${on ? ' aria-current="true"' : ""}><i></i><span>${esc(label)}</span>${hint ? `<em>${esc(hint)}</em>` : ""}</button>${extra}
    </li>`;
  const list = (h, add, rows) => `<section>${head(h, add)}<ul>${rows.join("")}</ul></section>`;

  function spine() {
    const app = M.app(), open = S.panes.map((p) => p.app);
    const tabs = M.tabs().map((t) => tk({
      act: "tab", arg: t.i, label: t.t, hint: t.d, on: t.on && open.includes("browser"),
      extra: `<button type="button" class="x" data-do="close-tab" data-arg="${t.i}" aria-label="Close ${esc(t.t)}" title="Close tab">${icon("close")}</button>`,
    }));
    const chats = M.chats().map((c) => tk({ act: "chat", arg: c.i, label: c.t, hint: c.sub, on: c.on && open.includes("agent"), st: c.st }));
    const marks = M.marks().map((p) => tk({ act: "go", arg: p.key, label: p.n, hint: p.d, w: 9 }));
    const own = app === "browser" || app === "agent" ? null : M.list(app);
    const fresh = put($(".spine"), `
      <div class="run">
        ${list("Tabs", ["new-tab", "New tab"], tabs)}
        ${list("Chats", ["new-chat", "New chat"], chats)}
        ${own ? list(esc(own.h), null, own.rows.map((r) => tk({ act: "stub", arg: r.t, label: r.t, on: r.on }))) : ""}
        ${app === "browser" ? list("Bookmarks", null, marks) : ""}
      </div>
      <div class="base">
        ${list("Apps", null, M.APPS.map((a) => tk({ act: "app", arg: a.id, label: a.name, w: 9, on: a.id === app, st: a.id !== app && open.includes(a.id) ? "open" : "", app: a.id })))}
        <div class="foot">
          <button type="button" class="me" data-do="profile" aria-label="Vinny. Profile: ${esc(S.profile)}"><i class="av">V</i><span>Vinny<small>${esc(S.profile)}</small></span></button>
          <button type="button" class="key" data-do="palette" aria-label="Search everything">Search ${M.MOD} K</button>
        </div>
      </div>`);
    if (fresh) lens.run();
  }

  /* ───────────── the new tab and the empty chat ───────────── */
  const dot = (c) => `<i class="dot"${c ? ` style="--c:${esc(c)}"` : ""}></i>`;
  const row = (p) => `<button type="button" class="m-row" data-do="go" data-arg="${esc(p.key)}">${dot(p.c)}<span>${esc(p.t)}</span><em>${esc(p.d)}</em></button>`;
  const start = () => `
    <div class="m-start">
      <h1>${M.greeting()}</h1><p class="m-date">${M.today()}</p>
      <div class="words">${Object.keys(M.SITES).map((k) => { const s = M.SITES[k]; return `<button type="button" class="word" data-do="go" data-arg="${k}">${dot(s.c)}${esc(s.n)}</button>`; }).join("")}</div>
      <div class="m-cols">
        <section><h2>Bookmarks</h2>${M.marks().map(row).join("")}</section>
        <section><h2>Recent</h2>${M.recent().map(row).join("")}</section>
      </div>
    </div>`;
  const hello = () => `
    <div class="m-hello">
      <h1>What next?</h1>
      <p>The Agent can read the page you have open, your files and your notes.</p>
      <div class="m-chips">${M.CHIPS.map((t) => `<button type="button" class="m-chip" data-do="fill" data-arg="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    </div>`;

  let built = false;
  M.start({
    start, hello,
    draw() {
      if (!built) { build(); built = true; }
      spine();
      S.panes.forEach((p, i) => bar($(`[data-pane="${i}"]`), p.app));
    },
  });
})();
