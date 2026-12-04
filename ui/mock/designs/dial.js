/* Mini mock — Dial.

   One round control in the bottom-left corner is the way to everything. At rest it is a circle with the icon of the
   app in focus and a thin ring of tick marks around it: one per open tab or chat, the current one filled. The ring
   turns slowly while the Agent works. Pressing the dial fans the six apps out on a quarter-circle arc, puts New tab,
   New chat, Search everything and the profile on a wider one, and opens a card of tabs, chats and bookmarks beside
   them. Each side keeps one slim line at its top for its field and its few controls, so the page has the window.

   This file draws the chrome only. The model, the pages and the chat are the core's (../core/core.js). */
(() => {
  "use strict";

  const M = window.Mini, { S, esc, icon } = M;
  const $ = (s, r = document) => r.querySelector(s);

  const tip = (label, at = "") => `aria-label="${esc(label)}" data-tip="${esc(label)}"${at ? ` data-tip-at="${at}"` : ""}`;
  const ib = (act, label, at) => `<button type="button" class="ib" data-do="${act}" ${tip(label, at)}>${icon(act)}</button>`;
  /* Write only what changed, so a turning ring is not started again by every redraw. */
  function put(el, html) { if (el._html !== html) { el.innerHTML = html; el._html = html; return true; } return false; }

  /* ───────────── the two sides: built once, then only their labels change ───────────── */
  const pane = (i) => `
    <section class="pane" data-pane="${i}" aria-label="${i ? "Second side" : "First side"}">
      <div class="line">
        <button type="button" class="side" data-do="focus" data-arg="${i}"></button>
        <div class="nav">${ib("back", "Back")}${ib("forward", "Forward")}${ib("reload", "Reload")}</div>
        <div class="well">
          <button type="button" class="in clip" data-do="attach" ${tip("Attach a file")}>${icon("clip")}</button>
          <input data-field autocomplete="off" spellcheck="false">
          <button type="button" class="in star" data-do="mark" ${tip("Bookmark this page", "end")}>${icon("star")}</button>
          <button type="button" class="model" data-do="model" aria-label="Model" data-model></button>
          <button type="button" class="go" data-do="submit" aria-label="Send, or stop the reply">${icon("send")}${icon("stop")}</button>
        </div>
        <div class="tools">
          <button type="button" class="status" data-do="app" data-arg="agent" aria-label="The Agent is working. Open it."><i></i><span>Agent is working</span></button>
          <button type="button" class="ib" data-do="split" data-tip-at="end" data-split>${icon("split")}</button>
          ${ib("more", "More", "end")}
        </div>
      </div>
      <div class="view" data-view></div>
    </section>`;

  function build() {
    $("#app").innerHTML = `
      <main class="stage">
        ${pane(0)}
        <div class="seam" data-seam role="separator" aria-orientation="vertical" aria-label="Resize the two sides" tabindex="0"></div>
        ${pane(1)}
      </main>
      <div class="dial" id="dial">
        <button type="button" class="hub" aria-controls="fan card" aria-expanded="false"><span class="ring" aria-hidden="true"></span><span class="face" aria-hidden="true"></span></button>
        <div class="fan" id="fan" role="group" aria-label="Apps and actions" inert></div>
        <nav class="card" id="card" aria-label="Everything open" inert></nav>
      </div>`;
    dial.watch($("#dial"));
  }

  /* The side's own button: its app's icon, shown only with two sides, and it says which side is in focus. */
  function side(el, app, on) {
    const name = (M.APPS.find((a) => a.id === app) || {}).name || "", b = $(".side", el);
    put(b, icon(app));
    b.setAttribute("aria-label", `${name} side`); b.dataset.tip = `${name} side`; b.setAttribute("aria-current", String(on));
    const sp = $("[data-split]", el), two = S.panes.length === 2;
    const label = two ? "Close the other side" : `Open the ${app === "agent" ? "Browser" : "Agent"} beside`;
    sp.setAttribute("aria-label", label); sp.dataset.tip = label; sp.setAttribute("aria-pressed", String(two));
    put($("[data-model]", el), esc(S.model));
  }

  /* ───────────── the dial: its open or closed state is kept here, and shown by data-open ───────────── */
  const dial = {
    el: null, open: false,
    set(open) {
      dial.open = open;
      dial.el.toggleAttribute("data-open", open);
      for (const part of [$(".fan", dial.el), $(".card", dial.el)]) part.toggleAttribute("inert", !open);
      const hub = $(".hub", dial.el);
      hub.setAttribute("aria-expanded", String(open));
      hub.setAttribute("aria-label", open ? "Close the dial" : `Open the dial. In the ${(M.APPS.find((a) => a.id === M.app()) || {}).name}`);
    },
    watch(el) {
      dial.el = el;
      $(".hub", el).addEventListener("click", () => dial.set(!dial.open));
      /* A press on anything in the dial folds it away, except closing a tab: that leaves the list open. */
      el.addEventListener("click", (e) => {
        const t = e.target.closest("[data-do]");
        if (!t) return;
        if (t.dataset.do === "close-tab") setTimeout(() => $(".card .hit", el) && $(".card .hit", el).focus(), 0);
        else dial.set(false);
      });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && dial.open) { e.stopPropagation(); dial.set(false); $(".hub", el).focus(); } });
      document.addEventListener("pointerdown", (e) => { if (dial.open && !el.contains(e.target)) dial.set(false); });
    },
  };

  /* ───────────── the ring: one tick per tab or chat, the current ones in the accent ───────────── */
  function ring(open) {
    const ticks = [
      ...M.tabs().map((t) => ({ on: t.on && open.includes("browser"), len: 5 })),
      ...M.chats().map((c) => ({ on: c.on && open.includes("agent"), len: 4 })),
    ].slice(0, 36);
    const marks = ticks.map((t, k) => `<line class="tk${t.on ? " on" : ""}" transform="rotate(${((k * 360) / ticks.length).toFixed(2)})" y1="${t.on ? -25 : -33 + t.len}" y2="-33"/>`).join("");
    put($(".ring"), `<svg viewBox="-34 -34 68 68"><circle r="26.5" class="rim"/>${marks}</svg>`);
  }

  /* ───────────── the arcs: each item carries its angle (--a) and its place in the stagger (--i) ───────────── */
  const angle = (k, n, lo, hi) => (n < 2 ? lo : lo + ((hi - lo) * k) / (n - 1)).toFixed(1);
  const item = (k, n, ring, lo, hi, o) => `
    <button type="button" class="it" data-ring="${ring}" data-do="${o.act}"${o.arg ? ` data-arg="${o.arg}"` : ""}${o.on ? ' aria-current="true"' : ""}${o.st ? ` data-st="${o.st}"` : ""}${o.plus ? " data-plus" : ""}
      style="--a: ${angle(k, n, lo, hi)}deg; --i: ${k + (ring === "outer" ? 6 : 0)}" ${tip(o.label)}>${o.icon}</button>`;

  function fan(open) {
    const app = M.app();
    const inner = M.APPS.map((a, k) => item(k, M.APPS.length, "inner", 3, 87, {
      act: "app", arg: a.id, label: a.name, icon: icon(a.id), on: a.id === app, st: a.id !== app && open.includes(a.id) ? "open" : "",
    }));
    const extra = [
      { act: "new-tab", label: "New tab", icon: icon("browser"), plus: true },
      { act: "new-chat", label: "New chat", icon: icon("agent"), plus: true },
      { act: "palette", label: "Search everything", icon: icon("search") },
      { act: "profile", label: `Profile: ${S.profile}`, icon: icon("user") },
    ].map((o, k, all) => item(k, all.length, "outer", 8, 82, o));
    put($(".fan"), `<i class="guide"></i><i class="guide wide"></i>${inner.join("")}${extra.join("")}`);
  }

  /* ───────────── the card: tabs, chats and bookmarks as plain rows ───────────── */
  /* st is what a chat is doing: "working" pulses its dot, "new" fills it. */
  const li = ({ act, arg, label, hint = "", on = false, st = "", extra = "" }) => `
    <li${st ? ` data-st="${st}"` : ""}>
      <button type="button" class="hit" data-do="${act}" data-arg="${esc(arg)}"${on ? ' aria-current="true"' : ""}><i class="pd"></i><span>${esc(label)}</span><em>${esc(hint)}</em></button>${extra}
    </li>`;
  const sect = (h, rows) => `<section><h3>${h}</h3><ul>${rows.join("")}</ul></section>`;

  function card(open) {
    const tabs = M.tabs().map((t) => li({
      act: "tab", arg: t.i, label: t.t, hint: t.d, on: t.on && open.includes("browser"),
      extra: `<button type="button" class="x" data-do="close-tab" data-arg="${t.i}" aria-label="Close ${esc(t.t)}">${icon("close")}</button>`,
    }));
    const chats = M.chats().map((c) => li({ act: "chat", arg: c.i, label: c.t, hint: c.sub, on: c.on && open.includes("agent"), st: c.st }));
    const marks = M.marks().map((p) => li({ act: "go", arg: p.key, label: p.n, hint: p.d }));
    put($(".card"), sect("Tabs", tabs) + sect("Chats", chats) + sect("Bookmarks", marks));
  }

  /* ───────────── the new tab and the empty chat ───────────── */
  /* A site is a round knob with its first letter. Sites keep no colour of their own here. */
  const knob = (n) => `<b class="knob" aria-hidden="true">${esc(String(n).trim().charAt(0).toUpperCase())}</b>`;
  const line = (p) => `<button type="button" class="m-row" data-do="go" data-arg="${esc(p.key)}">${knob(p.t)}<span>${esc(p.t)}</span><em>${esc(p.d)}</em></button>`;
  const start = () => `
    <div class="m-start">
      <h1>${M.greeting()}</h1><p class="m-date">${M.today()}</p>
      <div class="knobs">${Object.keys(M.SITES).map((k) => { const s = M.SITES[k]; return `<button type="button" class="site" data-do="go" data-arg="${k}">${knob(s.n)}<span>${esc(s.n)}</span></button>`; }).join("")}</div>
      <div class="m-cols">
        <section><h2>Bookmarks</h2>${M.marks().map(line).join("")}</section>
        <section><h2>Recent</h2>${M.recent().map(line).join("")}</section>
      </div>
    </div>`;
  const hello = () => `
    <div class="m-hello">
      <i class="gauge" aria-hidden="true"></i>
      <h1>What should the Agent do?</h1>
      <p>It can read the page you have open, your files and your notes.</p>
      <div class="m-chips">${M.CHIPS.map((t) => `<button type="button" class="m-chip" data-do="fill" data-arg="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    </div>`;

  let built = false;
  M.start({
    start, hello,
    draw() {
      if (!built) { build(); built = true; }
      const open = S.panes.map((p) => p.app);
      ring(open); fan(open); card(open);
      put($(".face"), icon(M.app()));
      dial.set(dial.open);
      S.panes.forEach((p, i) => side($(`[data-pane="${i}"]`), p.app, i === S.focus));
    },
  });
})();
