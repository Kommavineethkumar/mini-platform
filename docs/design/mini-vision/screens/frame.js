/* Mini full-screen mocks: the real shell DOM from a small config.
 *
 * Builds the same elements and class names as ui/shell/src/frame/Frame.tsx, TopBand.tsx, Sidebar.tsx (+ sidebar/rows.tsx,
 * Arc.tsx, PinnedLayouts.tsx), Panes.tsx (PaneHeader, ViewActions), Island.tsx and BrowserBand.tsx, so mini-ui.css styles them.
 * The window is 1440×900, scaled to fit the viewport (letterboxed on --side). `position: fixed` parts (.shell, menus, toasts,
 * dialogs) are contained by the scaled stage, so give them stage coordinates (Mini.rect).
 *
 * API (all return DOM elements; html strings are trusted mock content):
 *   const f = Mini.frame({
 *     title, sub,                       // top band title (shown when no browser band); omit for none
 *     theme: "light" | "dark",          // default light (the app's default); ?theme=dark in the URL wins
 *     sidebar: { workspace, user, pins: ["notes", ...], layouts: [{ name, hint, sel, cols }],
 *                sections: [{ title, count, rows: [{ title, app | icon, sel, meta, unread, agent, sub, dim }] }] }
 *              | "rail" | false,
 *     panes: [{ app, title, sub, word, html, width }],   // app = folder name in apps/ (icons/<app>.svg); word = "Working" etc.
 *     focus: 0,                         // index of the focused pane
 *     band: { url, secure: true, agent: false },        // the Browser's bar in the band (replaces the title)
 *     island: null | { text, icon, num, kind: "agent" | "done" | "needs" | "plain" },
 *     overlay: "<html>",                // appended inside .shell (over everything)
 *   })  →  { shell, sidebar, band, main, panes: [section.pane], bodies: [div.pbody], island }
 *   Mini.icon(name, size?, color?, stroke?) → svg string (the kit's 94 icons: Mini.ICONS)
 *   Mini.appIcon(app, size?) → <img> string;  Mini.appName(app) → "Notes"
 *   Mini.esc(text) → escaped string
 *   Mini.toast({ text, sub, kind: "neutral"|"agent"|"warn"|"danger", icon, actions: [{ label, kind, run }], undo: fn, ms })
 *        → the kit's undo toast, bottom right; `undo` adds an Undo button; auto-dismiss after ms (default 6000, 0 = stay)
 *   Mini.popover({ anchor, html, width, label, up, role }) → { el, close }   (.mini-menu at the anchor; Esc/backdrop close)
 *   Mini.menu(anchor, [{ icon, label, sub, shortcut, check, danger, agent, onClick } | "-"], { width, label })
 *   Mini.sheet({ title, sub, html, footer, width, scrim, into }) → { el, close }   (.mini-sheet, in .main or `into`)
 *   Mini.dialog({ title, sub, html, footer, width }) → { el, close }  (.mini-dialog with scrim)
 *   Mini.island.set(cfg | null); Mini.island.card(html | null)  (the activity card under the island)
 *   Mini.rect(el) → { left, top, right, bottom, width, height } in window (1440×900) coordinates
 *   Mini.reduced → true when the viewer prefers reduced motion
 *   Mini.SCREENS → ordered file names for the screen nav (prev/next); press H to hide the nav.
 */
(function () {
  "use strict";
  const W = 1440, H = 900;
  const Mini = (window.Mini = window.Mini || {});
  Mini.W = W; Mini.H = H;
  Mini.SCREENS = Mini.SCREENS || [
    "01-home.html",
    "02-rooms.html",
    "03-approval.html",
    "04-trust-ledger.html",
    "05-visible-hands.html",
    "06-agent-chat.html",
    "07-palette.html",
    "08-look-again.html",
    "09-stain.html",
    "10-browser.html",
    "11-reader.html",
    "12-premended.html",
    "13-point.html",
    "14-touch.html",
    "15-dryrun.html",
    "16-shutter.html",
    "17-settings-look.html",
    "18-notes.html",
    "19-files.html",
    "20-terminal.html",
    "21-teamboard.html",
    "22-schedule.html",
    "23-dashboard.html",
    "24-sysmon.html",
    "25-capital.html",
    "26-editor.html",
    "27-first-run.html",
    "28-lock.html",
    "29-launcher.html",
    "30-cairn.html",
    "31-activity.html",
    "32-inbox.html",
    "33-quick-style.html",
    "34-portal-store.html",
    "35-vault.html",
    "36-voice.html",
    "37-recipes.html",
    "38-builder.html",
    "39-canvas.html",
    "40-checkin.html",
    "41-settings-general.html",
    "42-history.html",
    "43-moldable.html",
    "44-layout-picker.html",
    "45-share-layout.html",
    "46-library.html",
    "47-install-flow.html",
    "48-map.html",
    "49-relay.html",
    "50-requests.html",
    "51-onboarding.html",
    "52-widgets.html",
    "53-menubar.html",
    "54-rewind-desk.html",
    "55-zoom-desk.html",
    "56-living-seams.html",
    "57-gravity.html",
    "58-journal-tape.html",
    "59-seasons.html",
    "60-door.html",
    "61-glance-lock.html",
    "62-chrome-on-demand.html",
    "63-demo-nobody.html",
    "64-leash.html",
    "65-replay.html",
    "66-recipes-by-doing.html",
    "67-guests.html",
    "68-notebook.html",
    "69-channels.html",
    "70-tide.html",
    "71-recall.html",
    "72-copy-as-call.html",
    "73-customs.html",
    "74-engine-lens.html",
    "75-xray.html",
    "76-extensions.html",
    "77-copilot-terminal.html",
    "78-river.html",
    "79-cue-sheet.html",
    "80-grow.html",
    "81-floor.html",
    "82-receipt.html",
    "83-hyper.html",
    "84-lanes.html",
    "85-ambient-rim.html",
    "86-one-glance.html",
    "87-one-surface.html",
    "88-materials.html",
    "89-access.html",
    "90-bait.html",
    "91-leave-it-out.html",
    "92-passing-paper.html",
    "93-night-crew.html",
    "94-fork-moment.html",
    "95-quiet-hour.html",
    "96-commons.html",
    "97-patch-cables.html",
    "98-rehearsed-update.html",
    "99-web-rewritten.html",
  ];
  Mini.reduced = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  Mini.esc = esc;
  let uid = 0;
  const id = (p) => `mk-${p}-${++uid}`;
  const el = (html) => { const t = document.createElement("div"); t.innerHTML = html.trim(); return t.firstElementChild; };

  Mini.icon = (name, size = 16, color = "currentColor", stroke = 1.4) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">${(Mini.ICONS || {})[name] || (Mini.ICONS || {}).box || ""}</svg>`;
  const I = Mini.icon;

  const NAMES = { agent: "Agent", browser: "Browser", "browser-chromium": "Browser", builder: "Builder", canvas: "Canvas", capital: "Capital", checkin: "Check-in", creative: "Creative", dashboard: "Dashboard", editor: "Editor", files: "Files", focus: "Focus", island: "Island", moldable: "Moldable", notes: "Notes", portal: "Portal", reader: "Reader", recipes: "Recipes", remote: "Remote", schedule: "Schedule", sysmon: "System", teamboard: "Teamboard", terminal: "Terminal", vault: "Vault", voice: "Voice", "voice-island": "Voice" };
  Mini.appName = (app) => NAMES[app] || (app ? app[0].toUpperCase() + app.slice(1) : "");
  Mini.appIcon = (app, size = 16) =>
    `<img src="icons/${esc(app)}.svg" alt="" aria-hidden="true" draggable="false" width="${size}" height="${size}" class="mini-app-icon" style="width:${size}px;height:${size}px;flex:none;display:block;object-fit:contain">`;

  const AV = ["#5b6cf0", "#d9822b", "#2c9f6b", "#c2477d", "#2b8fbd", "#8a5cd6", "#6d7a86"];
  Mini.avatar = (name, size = 24, color) => {
    const ini = name.split(/\s+|@/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "?";
    const c = color || AV[[...name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % AV.length];
    return `<span aria-hidden="true" style="width:${size}px;height:${size}px;flex:none;border-radius:50%;background:${c};color:#fff;font-size:${Math.round(size * 0.42)}px;font-weight:600;display:inline-flex;align-items:center;justify-content:center">${esc(ini)}</span>`;
  };
  const ib = (icon, label, extra = "") => `<button type="button" class="ib" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${I(icon, 16)}</button>`;

  // ------------------------------------------------------------------ stage + scaling
  let stage;
  function mountStage() {
    if (stage) return stage;
    document.documentElement.classList.add("mini");
    const qTheme = new URLSearchParams(location.search).get("theme");
    stage = el(`<div class="mk-stage" style="width:${W}px;height:${H}px"></div>`);
    document.body.classList.add("mk-body");
    document.body.prepend(stage);
    const fit = () => {
      const s = Math.min(innerWidth / W, innerHeight / H);
      stage.style.transform = `translate(${(innerWidth - W * s) / 2}px, ${(innerHeight - H * s) / 2}px) scale(${s})`;
      Mini.scale = s;
    };
    addEventListener("resize", fit); fit();
    if (qTheme) Mini._theme = qTheme;
    return stage;
  }
  Mini.rect = (node) => {
    const r = node.getBoundingClientRect(), s = stage.getBoundingClientRect(), k = Mini.scale || 1;
    const left = (r.left - s.left) / k, top = (r.top - s.top) / k, width = r.width / k, height = r.height / k;
    return { left, top, width, height, right: left + width, bottom: top + height };
  };

  // ------------------------------------------------------------------ sidebar (Sidebar.tsx, l-browser layout)
  function sidebarHtml(sb) {
    if (sb === "rail") {
      return `<aside class="sidebar l-browser rail" aria-label="Sidebar" data-tint="">
  <div class="drag"></div>
  <div class="sb-top">${ib("search", "Search, open or ask")}<div class="app-row" role="toolbar" aria-label="Apps">${["browser", "notes", "files", "terminal"].map((a) => `<span class="app-wrap"><button type="button" class="app-btn" aria-label="${Mini.appName(a)}" title="${Mini.appName(a)}">${Mini.appIcon(a, 18)}</button></span>`).join("")}</div>${ib("sidebar", "Show sidebar")}</div>
  <nav class="sb-scroll" aria-label="Tabs and items"></nav>
  <div class="sb-foot">${ib("agent", "Agent")}${ib("grid", "Library")}${ib("gear", "Settings")}<button type="button" class="acct-btn" aria-label="Account">${Mini.avatar("Sam Rivera", 20)}</button></div>
</aside>`;
    }
    const ws = sb.workspace || "Personal", user = sb.user || "Sam Rivera";
    const pins = (sb.pins || ["browser", "notes", "files", "terminal", "schedule"]).map((a) =>
      `<span class="app-wrap"><button type="button" class="app-btn sb-pin" aria-label="${esc(Mini.appName(a))}" title="${esc(Mini.appName(a))}">${Mini.appIcon(a, 22)}</button></span>`).join("");
    const lays = (sb.layouts || []).length ? `<div class="sb-lays" role="group" aria-label="Pinned layouts"><div class="sb-lays-h">Layouts</div><ul class="sb-lays-list">${sb.layouts.map((l) => {
      const n = l.cols || 2, w = 22, h = 15;
      const lines = Array.from({ length: n - 1 }, (_, i) => `<path d="M${(w / n) * (i + 1)} 1.5V${h - 1.5}"/>`).join("");
      return `<li class="sb-lay${l.sel ? " sel" : ""}"><button type="button" class="sb-lay-go" aria-label="Apply layout ${esc(l.name)}"${l.sel ? ' aria-current="true"' : ""}><svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x=".6" y=".6" width="${w - 1.2}" height="${h - 1.2}" rx="2.5"/>${lines}</svg><span class="t">${esc(l.name)}</span><span class="sb-meta">${esc(l.hint || n + " panes")}</span></button><button type="button" class="sb-x sb-lay-more" aria-label="More for ${esc(l.name)}" aria-haspopup="menu">${I("more", 13)}</button></li>`;
    }).join("")}</ul></div>` : "";
    const row = (r) => {
      const icon = r.app ? Mini.appIcon(r.app, 16) : I(r.icon || "globe", 16, "var(--sb-label2)");
      const meta = (r.meta ? `<span class="sb-meta num">${esc(r.meta)}</span>` : "") + (r.unread ? `<span class="sb-dot" role="img" aria-label="Unread"></span>` : "");
      return `<div class="sb-item${r.sel ? " sel" : ""}${r.dim ? " dim" : ""}" style="--l:${r.level || 0}"><button type="button" class="sb-r"${r.sel ? ' aria-current="true"' : ""} aria-label="${esc(r.title)}" title="${esc(r.sub ? r.title + "\n" + r.sub : r.title)}"><span class="sb-fw" style="width:16px;height:16px">${icon}${r.agent ? `<i class="sb-fb" aria-hidden="true">${I("zap", 7, "var(--on-badge)", 2)}</i>` : ""}</span><span class="t">${esc(r.title)}</span><span class="sb-right">${meta}</span></button><span class="sb-hov"><button type="button" class="sb-x" aria-label="Close ${esc(r.title)}" title="Close">${I("x", 11, "currentColor", 1.7)}</button></span></div>`;
    };
    const secs = (sb.sections || []).map((s) => `<div class="sb-secrow"><button type="button" class="sb-sechead" aria-expanded="true"><span class="grow">${esc(s.title)}</span>${I("right", 9, "currentColor", 2).replace('style="flex:none"', 'style="flex:none;transform:rotate(90deg)"')}${s.count != null ? `<span class="sb-meta num">${esc(s.count)}</span>` : ""}</button></div>${(s.rows || []).map(row).join("")}`).join("");
    return `<aside class="sidebar l-browser" aria-label="Sidebar" data-tint="">
  <div class="drag"><button type="button" class="ctx-btn" aria-haspopup="menu" aria-label="Workspace: ${esc(ws)}. Switch workspace"><span class="ws-mosaic fb" aria-hidden="true" style="background:linear-gradient(135deg,#f0a35e,#d8607a,#7a6ff0)"></span><span class="t">${esc(ws)}</span>${I("down", 11, "var(--sb-label3)")}</button><span class="grow window-drag-space"></span><button type="button" class="sb-ib" aria-haspopup="menu" aria-label="Sidebar menu: layout" title="Sidebar layout">${I("more", 15)}</button></div>
  <div class="sb-top"><button type="button" class="search-pill" aria-label="Search, open or ask (⌘K)">${I("search", 13)}<span class="t">Search, open or ask</span><span class="kbd">⌘K</span></button>
    <div class="sb-pins" role="toolbar" aria-label="Favourites and apps">${pins}</div>
    <button type="button" class="sb-allapps" aria-haspopup="dialog" aria-label="All apps">${I("grid", 14)}<span class="t">All apps</span></button></div>
  ${lays}
  <nav class="sb-scroll" aria-label="Tabs and items">${secs}</nav>
  <div class="sb-foot">${ib("agent", "Agent")}${ib("grid", "Library")}${ib("gear", "Settings")}<span class="grow"></span><button type="button" class="acct-btn" aria-haspopup="menu" aria-label="Account and organisation: ${esc(user)}">${Mini.avatar(user, 20)}<span class="t">${esc(user)}</span>${I("down", 11, "var(--sb-label3)")}</button></div>
</aside>`;
  }

  // ------------------------------------------------------------------ island (Island.tsx)
  function islandFace(c) {
    if (!c) return `<button type="button" class="island rest" aria-label="Start voice" title="Start voice">${I("mic", 13)}<span class="rest-label">Voice</span></button>`;
    const k = c.kind || "plain";
    const lead = k === "agent" ? `<span class="mini-breath" aria-hidden="true" style="width:7px;height:7px;--c:var(--agent)"></span>`
      : k === "needs" ? `<span class="mini-breath still" aria-hidden="true" style="width:7px;height:7px;--c:var(--agent)"></span>`
      : `<span style="color:${k === "done" ? "var(--ok-ink)" : "var(--ink2)"};display:flex">${I(c.icon || (k === "done" ? "check" : "zap"), 13)}</span>`;
    const tail = k === "needs" ? `<span style="color:var(--agent-ink);font-weight:500">Review</span>` : k === "done" ? `<span style="color:var(--link)">Open</span>` : c.num ? `<span class="num" style="color:var(--muted);flex:none">${esc(c.num)}</span>` : "";
    const text = k === "agent" ? `<span class="mini-shimmer" style="font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis">${esc(c.text)}</span>` : `<span class="tx">${esc(c.text)}</span>`;
    return `<button type="button" class="island" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(c.text)}. Open activity">${lead}${text}${tail}</button><button type="button" class="voice" aria-label="Start voice" title="Start voice">${I("mic", 13)}</button>`;
  }

  // ------------------------------------------------------------------ band
  function bandHtml(cfg, panes) {
    const sbFull = cfg.sidebar && cfg.sidebar !== "rail";
    let lead = ib("sidebar", sbFull ? "Hide sidebar" : "Show sidebar", 'data-mk="sidebar"');
    if (cfg.band) {
      const b = cfg.band, sec = b.secure !== false;
      lead += `<div class="bb-left nodrag" role="group" aria-label="Navigation">${ib("left", "Back")}${ib("right", "Forward")}${ib("refresh", "Reload")}<div class="bb-pill${b.agent ? " agent" : ""}" style="width:${b.width || 340}px">${sec ? `<button type="button" class="bb-lock sec-secure" aria-label="Connection is secure. Site information" title="Site information">${I("lock", 13)}</button>` : ""}<button type="button" class="bb-text" aria-label="Address: ${esc(b.url)}. Search or type an address" aria-haspopup="dialog">${sec ? "" : `<span class="bb-ic" aria-hidden="true">${I("globe", 13)}</span>`}<span class="bb-t">${esc(b.url)}</span>${b.agent ? `<span class="bb-tag agent">${I("agent", 10)}Agent</span>` : ""}</button></div></div>`;
    } else if (cfg.title) {
      lead += `<div class="tb-title" aria-live="off"><div class="a">${esc(cfg.title)}</div>${cfg.sub ? `<div class="b">${esc(cfg.sub)}</div>` : ""}</div>`;
    }
    const n = Math.max(1, Math.min(3, panes.length));
    const lay = [1, 2, 3].map((m) => `<button type="button" class="ib" aria-label="${m} pane${m > 1 ? "s" : ""}" aria-pressed="${m === n}" title="${m} pane${m > 1 ? "s" : ""} (⌘${m})"${m === n ? ' data-on="1"' : ""}><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.6"/>${m >= 2 ? '<path d="M8 3v10"/>' : ""}${m === 3 ? '<path d="M5 3v10M11 3v10"/>' : ""}</svg></button>`).join("");
    return `<header class="topband" aria-label="Window">
  <div class="tb-lead">${lead}</div>
  <div class="tb-center nodrag${cfg.island ? "" : " idle"}"><div class="island-wrap" role="group" aria-label="Activity island" data-presenter="builtin">${islandFace(cfg.island)}</div></div>
  <span class="window-drag-space" style="flex:1"></span>
  <div class="tb-right">${cfg.bandRight || ""}<div class="tb-layouts" role="group" aria-label="Layout">${lay}</div><button type="button" class="ib tb-edit nodrag" aria-label="Edit layout" title="Edit layout (⇧⌘E)">${I("lay4", 15)}</button><span class="tb-ctl nodrag"><button type="button" class="ib tb-controls" aria-label="Controls" aria-haspopup="menu" title="Controls: presenting, Do Not Disturb, windows">${I("more", 15)}</button></span>${ib("agent", "Open agent panel", 'style="color:var(--agent)" data-mk="agent"')}</div>
</header>`;
  }

  // ------------------------------------------------------------------ panes (Panes.tsx)
  function paneHtml(p, i, multi, focus) {
    const name = p.appName || Mini.appName(p.app);
    const t = p.title && p.title !== name ? `<span class="sep" aria-hidden="true">/</span><span class="ttl">${esc(p.title)}</span>` : "";
    const word = p.word ? `<span style="font-size:calc(11.5px * var(--text-scale));color:${p.word === "Needs you" ? "var(--agent-ink)" : "var(--muted)"};white-space:nowrap">${esc(p.word)}</span>` : "";
    const ico = p.icon ? I(p.icon, 14) : Mini.appIcon(p.app, 16);
    return `<section id="${p.id || id("pane")}" class="pane" data-pane="${i}" data-pos="${i}"${multi && i === focus ? ' data-focus="1"' : ""}${p.working ? ' data-working=""' : ""} aria-label="${esc(name + (p.title ? " · " + p.title : ""))}" style="grid-column:${2 * i + 1};grid-row:1 / -1">
  ${p.bare ? "" : `<div class="phead"><span class="ico" aria-hidden="true">${ico}</span><span class="app">${esc(name)}</span>${t}${p.sub ? `<span class="sub">${esc(p.sub)}</span>` : ""}${word}<span style="flex:1"></span>${p.actions || ""}${ib("popout", "Pop out")}${ib("more", "View options", 'aria-haspopup="menu" data-mk="viewmenu"')}</div>`}
  <div class="pbody">${p.html || ""}</div>
</section>`;
  }

  // ------------------------------------------------------------------ frame
  Mini.frame = function (cfg) {
    cfg = cfg || {};
    const st = mountStage();
    const theme = Mini._theme || cfg.theme || "light";
    document.documentElement.classList.toggle("dark", theme === "dark");
    const sb = cfg.sidebar === undefined ? {} : cfg.sidebar;
    const panes = cfg.panes || [];
    const focus = cfg.focus || 0;
    const multi = panes.length > 1;
    const mode = !sb ? "nosb" : sb === "rail" ? "rail" : "";
    const sbw = !sb ? 0 : sb === "rail" ? 68 : (sb.width || 252);
    const widths = panes.map((p) => p.width || 1);
    const cols = widths.map((w) => `minmax(0, ${w}fr)`).join(" 1px ");
    const grips = panes.slice(1).map((_, i) => `<div class="grip v" role="separator" aria-orientation="vertical" aria-label="Resize ${esc(Mini.appName(panes[i].app))} and ${esc(Mini.appName(panes[i + 1].app))}" tabindex="0" style="grid-column:${2 * i + 2};grid-row:1 / -1"></div>`).join("");
    const focusCol = !panes.length ? "none" : focus === 0 ? "first" : "other";
    const shell = el(`<div class="shell${mode ? " " + mode : ""}" data-tint="" data-layout-mode="shell" data-stage="normal" data-focus-col="${focusCol}" style="--sbw:${sbw}px">
  <a class="skip" href="#main">Skip to content</a>
  ${sb ? sidebarHtml(sb) : ""}
  ${bandHtml(cfg, panes)}
  <main id="main" class="main">${panes.length ? `<div class="panes" role="group" aria-label="Workspace" data-cols="${panes.length}" style="grid-template-columns:${cols};grid-template-rows:minmax(0, 1fr)">${panes.map((p, i) => paneHtml(p, i, multi, focus)).join("")}${grips}</div>` : ""}</main>
  <div class="toasts"></div>
  ${cfg.overlay || ""}
</div>`);
    st.innerHTML = "";
    st.appendChild(shell);
    const out = {
      shell, sidebar: shell.querySelector(".sidebar"), band: shell.querySelector(".topband"), main: shell.querySelector(".main"),
      panes: [...shell.querySelectorAll(".pane")], bodies: [...shell.querySelectorAll(".pane > .pbody")],
      island: shell.querySelector(".island-wrap"),
    };
    Mini.current = out;
    // Focus follows a press in a pane, as in the app (focusView on pointerdown).
    out.panes.forEach((p, i) => p.addEventListener("pointerdown", () => { if (!multi) return; out.panes.forEach((q) => q.removeAttribute("data-focus")); p.setAttribute("data-focus", "1"); shell.dataset.focusCol = i === 0 ? "first" : "other"; }, true));
    // The view menu each pane head carries (ViewActions.tsx).
    shell.addEventListener("click", (e) => {
      const b = e.target.closest('[data-mk="viewmenu"]');
      if (!b) return;
      Mini.menu(b, [{ icon: "popout", label: "Pop out" }, { icon: "columns", label: "Move to another pane" }, "-", { icon: "x", label: "Close view", shortcut: "⌘W" }], { label: "View options", width: 240 });
    });
    nav();
    return out;
  };

  // ------------------------------------------------------------------ toast (kit toasts.tsx, the undo look)
  Mini.toast = function (o) {
    o = typeof o === "string" ? { text: o } : o || {};
    const host = (Mini.current && Mini.current.shell.querySelector(".toasts")) || stage;
    let sec = host.querySelector(".mini-toasts");
    if (!sec) { sec = el(`<section class="mini-toasts" aria-label="Notifications" aria-live="polite" style="height:0;pointer-events:none"></section>`); host.appendChild(sec); }
    const kind = o.kind || "neutral";
    const icon = o.icon || (kind === "warn" || kind === "danger" ? "warn" : kind === "agent" || kind === "needs" ? "agent" : "check");
    const acts = (o.actions || []).slice();
    if (o.undo) acts.unshift({ label: "Undo", run: o.undo });
    const t = el(`<div class="mini-toast ${kind}${acts.length ? " acts" : ""}" role="status" tabindex="-1" style="--i:0;--y:0;z-index:100"><span class="ti">${I(icon, 15)}</span><span class="tt">${esc(o.text)}${o.sub ? `<span class="ts">${esc(o.sub)}</span>` : ""}</span>${acts.length ? `<span class="ta">${acts.map((a, n) => `<button type="button" class="btn sm${a.kind ? " " + a.kind : ""}" data-n="${n}">${esc(a.label)}</button>`).join("")}</span>` : ""}<button type="button" class="ib tx" aria-label="Dismiss" title="Dismiss">${I("x", 13)}</button></div>`);
    // Older toasts step back (--i), the newest is in front.
    [...sec.children].forEach((c, i) => { c.style.setProperty("--i", String(i + 1)); c.classList.add("behind"); if (i >= 2) c.classList.add("hidden"); });
    sec.prepend(t);
    let timer;
    const close = () => { clearTimeout(timer); t.classList.add("leaving"); t.style.transform = "translate(110%, 0)"; setTimeout(() => { t.remove(); [...sec.children].forEach((c, i) => { c.style.setProperty("--i", String(i)); c.classList.toggle("behind", i > 0); c.classList.toggle("hidden", i > 2); }); }, Mini.reduced ? 0 : 150); };
    t.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.classList.contains("tx")) return close();
      const a = acts[+b.dataset.n]; if (a && a.run) a.run(); close();
    });
    t.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    const ms = o.ms === undefined ? 6000 : o.ms;
    if (ms) timer = setTimeout(close, ms);
    return { el: t, close };
  };

  // ------------------------------------------------------------------ popover / menu (components.tsx Popover, MenuItem)
  const overlays = [];
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && overlays.length) { e.preventDefault(); overlays[overlays.length - 1](); } });
  function track(close) { overlays.push(close); return () => { const i = overlays.indexOf(close); if (i >= 0) overlays.splice(i, 1); }; }

  Mini.popover = function (o) {
    const host = (Mini.current && Mini.current.shell) || stage;
    const width = o.width || 260;
    let x = o.x, y = o.y;
    if (o.anchor) { const r = Mini.rect(o.anchor); x = Math.min(Math.max(8, r.right - width), W - width - 8); y = o.up ? r.top - 6 : r.bottom + 6; if (o.alignLeft) x = Math.max(8, r.left); }
    const back = el(`<div class="mini-menu-backdrop" data-mini-backdrop="" aria-hidden="true"></div>`);
    const m = el(`<div role="${o.role || "menu"}" aria-label="${esc(o.label || "Menu")}" class="mini-menu${o.up ? " up" : ""}" data-ready="1" style="left:${x}px;top:${y}px;width:${width}px">${o.html || ""}</div>`);
    host.append(back, m);
    if (o.up) m.style.top = `${Math.max(8, y - m.offsetHeight)}px`;
    if (o.anchor) o.anchor.setAttribute("aria-expanded", "true");
    let untrack;
    const close = () => { back.remove(); m.remove(); untrack(); if (o.anchor) { o.anchor.setAttribute("aria-expanded", "false"); o.anchor.focus && o.anchor.focus(); } o.onClose && o.onClose(); };
    untrack = track(close);
    back.addEventListener("mousedown", close);
    m.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const items = [...m.querySelectorAll(".mi:not([disabled])")]; if (!items.length) return;
      e.preventDefault(); const i = items.indexOf(document.activeElement);
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
    });
    const first = m.querySelector(".mi, button, input"); first && first.focus && first.focus();
    return { el: m, close };
  };
  Mini.menuItem = (it) => `<button type="button" role="menuitem" class="mi${it.danger ? " danger" : ""}${it.agent ? " agent" : ""}${it.selected ? " sel" : ""}"${it.check ? ' aria-current="true"' : ""}${it.disabled ? " disabled" : ""}><span class="mi-ic"${it.danger ? ' style="color:var(--danger)"' : it.agent ? ' style="color:var(--agent)"' : ""}>${it.icon ? I(it.icon, 14) : ""}</span><span class="t">${esc(it.label)}${it.sub ? `<span class="mi-sub">${esc(it.sub)}</span>` : ""}</span>${it.check ? `<span class="mi-ic">${I("check", 13)}</span>` : ""}${it.shortcut ? `<span class="mi-k">${esc(it.shortcut)}</span>` : ""}</button>`;
  Mini.menu = function (anchor, items, opt) {
    opt = opt || {};
    const html = items.map((it) => it === "-" ? `<div role="separator" class="mi-sep"></div>` : it.head ? `<div class="sb-mh">${esc(it.head)}</div>` : Mini.menuItem(it)).join("");
    const p = Mini.popover(Object.assign({ anchor, html, width: opt.width || 248, label: opt.label || "Menu" }, opt));
    const real = items.filter((it) => it !== "-" && !it.head);
    [...p.el.querySelectorAll(".mi")].forEach((b, i) => b.addEventListener("click", () => { p.close(); real[i].onClick && real[i].onClick(); }));
    return p;
  };

  // ------------------------------------------------------------------ sheet / dialog (components.tsx Sheet, Dialog)
  const head = (o, tid) => o.title ? `<div class="dh"><div style="flex:1;min-width:0;padding-top:1px"><div class="tt" id="${tid}">${esc(o.title)}</div>${o.sub ? `<div class="st">${esc(o.sub)}</div>` : ""}</div>${ib("x", "Close", 'data-mk="close"')}</div>` : "";
  Mini.sheet = function (o) {
    const host = o.into || (Mini.current && Mini.current.main) || stage;
    const tid = id("sheet");
    const scrim = o.scrim ? el(`<div class="mini-sheet-scrim" aria-hidden="true"></div>`) : null;
    const s = el(`<aside tabindex="-1" role="dialog" aria-modal="${o.scrim ? "true" : "false"}" aria-labelledby="${tid}" class="mini-sheet" style="width:${o.width || 440}px">${head(o, tid)}<div class="db">${o.html || ""}</div>${o.footer ? `<div class="df">${o.footer}</div>` : ""}</aside>`);
    if (scrim) host.appendChild(scrim);
    host.appendChild(s);
    let untrack;
    const close = () => { s.remove(); scrim && scrim.remove(); untrack(); o.onClose && o.onClose(); };
    untrack = track(close);
    s.querySelector('[data-mk="close"]') && s.querySelector('[data-mk="close"]').addEventListener("click", close);
    scrim && scrim.addEventListener("click", close);
    s.focus();
    return { el: s, close };
  };
  Mini.dialog = function (o) {
    const host = (Mini.current && Mini.current.shell) || stage;
    const tid = id("dlg");
    const scrim = el(`<div class="mini-scrim" aria-hidden="true"></div>`);
    const d = el(`<div tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="${tid}" class="mini-dialog" style="width:${o.width || 560}px">${head(o, tid)}<div class="db">${o.html || ""}</div>${o.footer ? `<div class="df">${o.footer}</div>` : ""}</div>`);
    host.append(scrim, d);
    let untrack;
    const close = () => { d.remove(); scrim.remove(); untrack(); o.onClose && o.onClose(); };
    untrack = track(close);
    d.querySelector('[data-mk="close"]') && d.querySelector('[data-mk="close"]').addEventListener("click", close);
    scrim.addEventListener("click", close);
    d.focus();
    return { el: d, close };
  };

  // ------------------------------------------------------------------ island state + card
  Mini.island = {
    set(c) {
      const w = Mini.current && Mini.current.island; if (!w) return;
      w.innerHTML = islandFace(c);
      w.parentElement.classList.toggle("idle", !c);
    },
    card(html) {
      const band = Mini.current && Mini.current.band; if (!band) return null;
      band.querySelectorAll(".isl-scrim, .island-card").forEach((n) => n.remove());
      if (!html) return null;
      const scrim = el(`<div class="isl-scrim" aria-hidden="true"></div>`);
      const card = el(`<div tabindex="-1" class="island-card" role="dialog" aria-label="Activity">${html}</div>`);
      band.append(scrim, card);
      let untrack;
      const close = () => { scrim.remove(); card.remove(); untrack(); };
      untrack = track(close);
      scrim.addEventListener("click", close);
      card.focus();
      return { el: card, close };
    },
  };

  // ------------------------------------------------------------------ screen nav (mock chrome, not part of Mini)
  function nav() {
    if (document.querySelector(".mk-nav")) return;
    const here = location.pathname.split("/").pop() || "";
    const list = Mini.SCREENS, i = list.indexOf(here);
    const prev = i > 0 ? list[i - 1] : null, next = i >= 0 && i < list.length - 1 ? list[i + 1] : null;
    const n = el(`<nav class="mk-nav" aria-label="Screens"><a href="screens.html" title="All screens">${I("grid", 13)}<span>Screens</span></a>${prev ? `<a href="${esc(prev)}" title="Previous: ${esc(prev)}" aria-label="Previous screen">${I("left", 13)}</a>` : ""}<span class="mk-nav-n">${i >= 0 ? `${i + 1} / ${list.length}` : esc(here)}</span>${next ? `<a href="${esc(next)}" title="Next: ${esc(next)}" aria-label="Next screen">${I("right", 13)}</a>` : ""}<span class="mk-nav-k">H hides</span></nav>`);
    document.body.appendChild(n);
    document.addEventListener("keydown", (e) => {
      const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "h" || e.key === "H") n.hidden = !n.hidden;
      else if (e.key === "[" && prev) location.href = prev;
      else if (e.key === "]" && next) location.href = next;
    });
  }
})();
Mini.ICONS = {"globe":"<circle cx=\"8\" cy=\"8\" r=\"6.2\"></circle><path d=\"M1.8 8h12.4M8 1.8c1.9 1.8 2.8 3.9 2.8 6.2S9.9 12.4 8 14.2C6.1 12.4 5.2 10.3 5.2 8S6.1 3.6 8 1.8z\"></path>","agent":"<path d=\"M8 1.8l1.5 4.2 4.3 1.6-4.3 1.6L8 13.4l-1.5-4.2L2.2 7.6l4.3-1.6z\"></path>","term":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><path d=\"M4.6 6.3l2 1.7-2 1.7M8.2 10.2h3.2\"></path>","code":"<path d=\"M5.6 4.6L2.4 8l3.2 3.4M10.4 4.6L13.6 8l-3.2 3.4M9 3.4l-2 9.2\"></path>","mic":"<rect x=\"5.8\" y=\"1.8\" width=\"4.4\" height=\"7.6\" rx=\"2.2\"></rect><path d=\"M3.4 7.6a4.6 4.6 0 0 0 9.2 0M8 12.2v2\"></path>","grid":"<rect x=\"2.2\" y=\"2.2\" width=\"4.6\" height=\"4.6\" rx=\"1.2\"></rect><rect x=\"9.2\" y=\"2.2\" width=\"4.6\" height=\"4.6\" rx=\"1.2\"></rect><rect x=\"2.2\" y=\"9.2\" width=\"4.6\" height=\"4.6\" rx=\"1.2\"></rect><rect x=\"9.2\" y=\"9.2\" width=\"4.6\" height=\"4.6\" rx=\"1.2\"></rect>","gear":"<circle cx=\"8\" cy=\"8\" r=\"2.2\"></circle><path d=\"M6.8 1.6h2.4l.4 1.5c.4.1.8.3 1.1.5l1.4-.7 1.7 1.7-.7 1.4c.2.3.4.7.5 1.1l1.5.4v2.4l-1.5.4c-.1.4-.3.8-.5 1.1l.7 1.4-1.7 1.7-1.4-.7c-.3.2-.7.4-1.1.5l-.4 1.5H6.8l-.4-1.5c-.4-.1-.8-.3-1.1-.5l-1.4.7-1.7-1.7.7-1.4c-.2-.3-.4-.7-.5-1.1L.9 9.2V6.8l1.5-.4c.1-.4.3-.8.5-1.1l-.7-1.4 1.7-1.7 1.4.7c.3-.2.7-.4 1.1-.5z\"></path>","plus":"<path d=\"M8 3v10M3 8h10\"></path>","minus":"<path d=\"M3 8h10\"></path>","x":"<path d=\"M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6\"></path>","left":"<path d=\"M9.8 3.4L5.2 8l4.6 4.6\"></path>","right":"<path d=\"M6.2 3.4L10.8 8l-4.6 4.6\"></path>","down":"<path d=\"M3.8 6l4.2 4.2L12.2 6\"></path>","up":"<path d=\"M3.8 10.2L8 6l4.2 4.2\"></path>","sidebar":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><path d=\"M6 2.8v10.4\"></path>","popout":"<path d=\"M9.2 2.4h4.4v4.4M13.6 2.4L8 8M11.8 9.6v3a1 1 0 0 1-1 1H3.4a1 1 0 0 1-1-1V5.2a1 1 0 0 1 1-1h3\"></path>","more":"<circle cx=\"3.6\" cy=\"8\" r=\".9\"></circle><circle cx=\"8\" cy=\"8\" r=\".9\"></circle><circle cx=\"12.4\" cy=\"8\" r=\".9\"></circle>","doc":"<path d=\"M4 1.8h5.2L12.4 5v8.2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1z\"></path><path d=\"M9 1.8V5.2h3.4M5.4 8.4h5.2M5.4 11h3.6\"></path>","search":"<circle cx=\"7\" cy=\"7\" r=\"4.6\"></circle><path d=\"M10.4 10.4l3.6 3.6\"></path>","check":"<path d=\"M3.2 8.4l3 3 6.6-6.8\"></path>","lay1":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect>","lay2":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M8.6 3v10\"></path>","lay3":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M9.4 3v6.2M2 9.2h12\"></path>","lay4":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M8 3v10M2 8h12\"></path>","send":"<path d=\"M8 13V3.4M4 7.2L8 3.2l4 4\"></path>","lock":"<rect x=\"3.4\" y=\"7\" width=\"9.2\" height=\"6.8\" rx=\"1.6\"></rect><path d=\"M5.4 7V5.2a2.6 2.6 0 0 1 5.2 0V7\"></path>","shield":"<path d=\"M8 1.8l5.2 2v4c0 3-2.2 5.4-5.2 6.4C5 13.2 2.8 10.8 2.8 7.8v-4z\"></path>","book":"<path d=\"M3 2.6h4.2a1.6 1.6 0 0 1 1.6 1.6v9.4a1.4 1.4 0 0 0-1.4-1.4H3zM13 2.6H8.8\"></path><path d=\"M13 2.6v9.6H9.2a1.4 1.4 0 0 0-1.4 1.4\"></path>","pin":"<path d=\"M6 2h4l-.6 4 2.4 2.4H4.2L6.6 6zM8 8.4v5.4\"></path>","clock":"<circle cx=\"8\" cy=\"8\" r=\"6\"></circle><path d=\"M8 4.6V8l2.2 1.4\"></path>","bookmark":"<path d=\"M4.4 2.4h7.2v11.2L8 10.8l-3.6 2.8z\"></path>","window":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><path d=\"M1.8 5.6h12.4\"></path>","cursor":"<path d=\"M3.4 2.6l9 4.2-3.8 1.2-1.6 3.8z\"></path>","link":"<path d=\"M6.6 9.4l2.8-2.8M5.4 7.4L4 8.8a2.6 2.6 0 0 0 3.7 3.7l1.4-1.4M10.6 8.6L12 7.2a2.6 2.6 0 0 0-3.7-3.7L6.9 4.9\"></path>","pause":"<path d=\"M5.6 3.6v8.8M10.4 3.6v8.8\"></path>","stop":"<rect x=\"3.8\" y=\"3.8\" width=\"8.4\" height=\"8.4\" rx=\"1.4\"></rect>","play":"<path d=\"M5 3.2l7.4 4.8L5 12.8z\"></path>","user":"<circle cx=\"8\" cy=\"5.6\" r=\"2.6\"></circle><path d=\"M2.8 13.6c.8-2.4 2.8-3.6 5.2-3.6s4.4 1.2 5.2 3.6\"></path>","users":"<circle cx=\"6\" cy=\"5.8\" r=\"2.3\"></circle><path d=\"M1.8 13.4c.6-2.1 2.2-3.2 4.2-3.2s3.6 1.1 4.2 3.2\"></path><path d=\"M10.4 3.6a2.3 2.3 0 0 1 0 4.4M11.6 10.4c1.3.4 2.2 1.4 2.6 3\"></path>","org":"<rect x=\"2.6\" y=\"2.6\" width=\"6.4\" height=\"10.8\" rx=\"1\"></rect><path d=\"M9 6.4h3.4a1 1 0 0 1 1 1v6H9M4.8 5h2M4.8 7.6h2M4.8 10.2h2\"></path>","note":"<path d=\"M3 2.8h10v7.4L10 13.2H3z\"></path><path d=\"M10 13.2v-3h3\"></path>","box":"<path d=\"M8 1.8l5.6 3v6.4L8 14.2 2.4 11.2V4.8z\"></path><path d=\"M2.4 4.8L8 7.8l5.6-3M8 7.8v6.4\"></path>","download":"<path d=\"M8 2.4v8M4.6 7.4L8 10.8l3.4-3.4M2.8 13.4h10.4\"></path>","upload":"<path d=\"M8 10.8v-8M4.6 5.8L8 2.4l3.4 3.4M2.8 13.4h10.4\"></path>","history":"<path d=\"M2.6 8a5.4 5.4 0 1 0 1.6-3.8M2.4 2.6v2.6H5\"></path><path d=\"M8 5v3.2l2 1.2\"></path>","puzzle":"<path d=\"M3 5.4h2.4a1.4 1.4 0 1 1 2.8 0H11v2.4a1.4 1.4 0 1 1 0 2.8V13H3z\"></path>","eye":"<path d=\"M1.6 8s2.4-4.4 6.4-4.4S14.4 8 14.4 8 12 12.4 8 12.4 1.6 8 1.6 8z\"></path><circle cx=\"8\" cy=\"8\" r=\"1.9\"></circle>","key":"<circle cx=\"5.2\" cy=\"10.8\" r=\"2.6\"></circle><path d=\"M7.1 9l5.5-5.5M10.8 5.2l1.6 1.6M9.4 6.6l1.2 1.2\"></path>","star":"<path d=\"M8 2.2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.4l-3.6 1.9.7-4-2.9-2.8 4-.6z\"></path>","folder":"<path d=\"M2 4.2a1 1 0 0 1 1-1h3.2l1.4 1.6H13a1 1 0 0 1 1 1v6.8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z\"></path>","file":"<path d=\"M4 1.8h5.2L12.4 5v8.2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1z\"></path><path d=\"M9 1.8V5.2h3.4\"></path>","branch":"<circle cx=\"4.4\" cy=\"3.6\" r=\"1.5\"></circle><circle cx=\"4.4\" cy=\"12.4\" r=\"1.5\"></circle><circle cx=\"11.6\" cy=\"5.6\" r=\"1.5\"></circle><path d=\"M4.4 5.1v5.8M11.6 7.1c0 2.4-2 3-4.4 3.6-1.4.3-2.4.9-2.8 1.7\"></path>","bell":"<path d=\"M4 11V7.4a4 4 0 0 1 8 0V11l1.2 1.4H2.8z\"></path><path d=\"M6.6 13.6a1.5 1.5 0 0 0 2.8 0\"></path>","filter":"<path d=\"M2.4 3.2h11.2L9.2 8.6v4.2l-2.4 1V8.6z\"></path>","update":"<circle cx=\"8\" cy=\"8\" r=\"5.8\"></circle><path d=\"M8 11.2V5.2M5.4 7.8L8 5.2l2.6 2.6\"></path>","refresh":"<path d=\"M13 4.6V2.4M13 4.6h-2.2M13 4.6A5.4 5.4 0 1 0 13.4 9\"></path>","sync":"<path d=\"M2.8 6.4A5.4 5.4 0 0 1 12.6 5M13.2 9.6A5.4 5.4 0 0 1 3.4 11M12.8 2.6V5h-2.4M3.2 13.4V11h2.4\"></path>","trash":"<path d=\"M2.8 4.4h10.4M6.2 4.4V2.8h3.6v1.6M4 4.4l.7 9h6.6l.7-9\"></path>","edit":"<path d=\"M10.6 2.6l2.8 2.8-7.8 7.8H2.8v-2.8z\"></path>","copy":"<rect x=\"5\" y=\"5\" width=\"8.6\" height=\"8.6\" rx=\"1.6\"></rect><path d=\"M11 5V3.4a1 1 0 0 0-1-1H3.4a1 1 0 0 0-1 1V10a1 1 0 0 0 1 1H5\"></path>","warn":"<path d=\"M8 2l6.4 11.2H1.6z\"></path><path d=\"M8 6.4v3M8 11.2v.2\"></path>","info":"<circle cx=\"8\" cy=\"8\" r=\"6\"></circle><path d=\"M8 7.2v4M8 5v.2\"></path>","server":"<rect x=\"2.2\" y=\"2.4\" width=\"11.6\" height=\"4.6\" rx=\"1.2\"></rect><rect x=\"2.2\" y=\"9\" width=\"11.6\" height=\"4.6\" rx=\"1.2\"></rect><path d=\"M4.6 4.7h.2M4.6 11.3h.2\"></path>","laptop":"<rect x=\"3\" y=\"3\" width=\"10\" height=\"7.4\" rx=\"1.2\"></rect><path d=\"M1.4 12.8h13.2\"></path>","cloud":"<path d=\"M4.6 12.4a3 3 0 0 1-.4-6A4 4 0 0 1 12 6.6a2.9 2.9 0 0 1-.4 5.8z\"></path>","chart":"<path d=\"M2.4 13.4h11.2M4.4 11V7.6M7.2 11V4.4M10 11V8.6M12.8 11V6\"></path>","mail":"<rect x=\"2\" y=\"3.4\" width=\"12\" height=\"9.2\" rx=\"1.6\"></rect><path d=\"M2.4 4.2L8 8.6l5.6-4.4\"></path>","cal":"<rect x=\"2.2\" y=\"3\" width=\"11.6\" height=\"10.6\" rx=\"1.6\"></rect><path d=\"M2.2 6.4h11.6M5.4 1.8v2.4M10.6 1.8v2.4\"></path>","speaker":"<path d=\"M2.4 6h2.4L8.4 3v10L4.8 10H2.4z\"></path><path d=\"M10.6 5.6a3.4 3.4 0 0 1 0 4.8M12.4 3.8a6 6 0 0 1 0 8.4\"></path>","reader":"<rect x=\"2.6\" y=\"2\" width=\"10.8\" height=\"12\" rx=\"1.6\"></rect><path d=\"M5 5h6M5 7.6h6M5 10.2h4\"></path>","pip":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><rect x=\"8\" y=\"7.8\" width=\"4.4\" height=\"3.6\" rx=\".8\"></rect>","split":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><path d=\"M8 2.8v10.4\"></path>","tag":"<path d=\"M2.4 2.4h5.4l5.8 5.8-5.4 5.4-5.8-5.8z\"></path><circle cx=\"5.2\" cy=\"5.2\" r=\".9\"></circle>","db":"<ellipse cx=\"8\" cy=\"3.8\" rx=\"5\" ry=\"1.8\"></ellipse><path d=\"M3 3.8v8.4c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V3.8M3 8c0 1 2.2 1.8 5 1.8S13 9 13 8\"></path>","cpu":"<rect x=\"4\" y=\"4\" width=\"8\" height=\"8\" rx=\"1.4\"></rect><path d=\"M6.4 1.8V4M9.6 1.8V4M6.4 12v2.2M9.6 12v2.2M1.8 6.4H4M1.8 9.6H4M12 6.4h2.2M12 9.6h2.2\"></path>","map":"<path d=\"M1.8 3.8l4-1.6 4.4 1.6 4-1.6v10l-4 1.6-4.4-1.6-4 1.6z\"></path><path d=\"M5.8 2.2v10M10.2 3.8v10\"></path>","flag":"<path d=\"M3.4 14V2.6M3.4 2.8h8.4l-1.6 3 1.6 3H3.4\"></path>","zap":"<path d=\"M8.8 1.8L3.4 9h4l-.8 5.2L12 7H8z\"></path>","layers":"<path d=\"M8 2l6 3.2-6 3.2-6-3.2z\"></path><path d=\"M2 8.4l6 3.2 6-3.2\"></path>","move":"<path d=\"M8 2v12M2 8h12M5.8 4.2L8 2l2.2 2.2M5.8 11.8L8 14l2.2-2.2M4.2 5.8L2 8l2.2 2.2M11.8 5.8L14 8l-2.2 2.2\"></path>","columns":"<rect x=\"2\" y=\"2.6\" width=\"12\" height=\"10.8\" rx=\"1.6\"></rect><path d=\"M6 2.6v10.8M10 2.6v10.8\"></path>","list":"<path d=\"M5.4 4h8.2M5.4 8h8.2M5.4 12h8.2M2.6 4h.2M2.6 8h.2M2.6 12h.2\"></path>","kanban":"<rect x=\"2\" y=\"2.6\" width=\"3.4\" height=\"10.8\" rx=\"1\"></rect><rect x=\"6.3\" y=\"2.6\" width=\"3.4\" height=\"7\" rx=\"1\"></rect><rect x=\"10.6\" y=\"2.6\" width=\"3.4\" height=\"9\" rx=\"1\"></rect>","logout":"<path d=\"M9.6 2.6H12a1 1 0 0 1 1 1v8.8a1 1 0 0 1-1 1H9.6M6.6 5L3.6 8l3 3M3.6 8h7\"></path>","qr":"<rect x=\"2.4\" y=\"2.4\" width=\"4.2\" height=\"4.2\" rx=\".6\"></rect><rect x=\"9.4\" y=\"2.4\" width=\"4.2\" height=\"4.2\" rx=\".6\"></rect><rect x=\"2.4\" y=\"9.4\" width=\"4.2\" height=\"4.2\" rx=\".6\"></rect><path d=\"M9.4 9.4h1.6v1.6M13.6 9.4v4.2H9.4\"></path>","wand":"<path d=\"M2.6 13.4l8-8M9.4 4.2l2.4 2.4M12 1.8v1.6M14.2 4h-1.6M13.6 6.8l-1-1\"></path>","eyeoff":"<path d=\"M2 2l12 12M6.4 3.8A6.7 6.7 0 0 1 8 3.6c4 0 6.4 4.4 6.4 4.4a11 11 0 0 1-1.8 2.4M4.2 5.2A10.7 10.7 0 0 0 1.6 8S4 12.4 8 12.4a6.4 6.4 0 0 0 2.8-.6\"></path>","hand":"<path d=\"M5.6 8V3.6a1.1 1.1 0 0 1 2.2 0V7.4M7.8 3a1.1 1.1 0 0 1 2.2 0v4.4M10 4a1.1 1.1 0 0 1 2.2 0V9.6c0 2.4-1.6 4.4-4.2 4.4-2 0-3-1-4.2-2.6L2.6 9.8a1.1 1.1 0 0 1 1.8-1.2l1.2 1.2\"></path>","keyboard":"<rect x=\"1.6\" y=\"3.8\" width=\"12.8\" height=\"8.4\" rx=\"1.8\"></rect><path d=\"M4.2 6.6h.01M6.8 6.6h.01M9.4 6.6h.01M11.8 6.6h.01M4.8 9.4h6.4\"></path>","dock":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M2 9.4h12\"></path>","sidepanel":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M6 3v10\"></path>","beside":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M8 3v10M10.4 8h2\"></path>","cloudoff":"<path d=\"M4.6 12.4a3 3 0 0 1-.4-6A4 4 0 0 1 12 6.6a2.9 2.9 0 0 1-.4 5.8z\"></path><path d=\"M2.4 2.2l11.2 11.6\"></path>","usercopy":"<circle cx=\"8\" cy=\"4.4\" r=\"2.1\"></circle><path d=\"M4.6 9.8c.6-1.6 1.8-2.4 3.4-2.4s2.8.8 3.4 2.4\"></path><circle cx=\"3.8\" cy=\"11.2\" r=\"1.2\"></circle><circle cx=\"12.2\" cy=\"11.2\" r=\"1.2\"></circle><path d=\"M1.6 14.4c.4-.8 1.1-1.2 2.2-1.2M14.4 14.4c-.4-.8-1.1-1.2-2.2-1.2\"></path>"};
