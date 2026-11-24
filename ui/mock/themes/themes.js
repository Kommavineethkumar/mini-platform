/* Mini — theme gallery.

   A theme here is a whole design, not a colour. Each one is loaded in its own frame at the size of the window.
   In the gallery the frames stand in a row, scaled down, one in the middle. Using a theme lets the middle frame
   grow until it is the window; the grip on the right edge (or Alt+T) steps back out.

   Light or dark is one setting shared by every theme that has both. It is written to each design's own storage,
   and read back from it, so the switch here and the theme toggle inside a design never disagree. */
(() => {
  "use strict";

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage is unavailable */ } },
  };
  const sys = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const isMode = (m) => m === "light" || m === "dark";
  const parse = (v) => { try { const o = JSON.parse(v); return o && typeof o === "object" && !Array.isArray(o) ? o : null; } catch { return null; } };

  /* Where each design keeps light or dark: `put` writes it, `take` reads a stored value back. */
  const matteMode = { key: "matte.theme", put: (m) => store.set("matte.theme", m), take: (v) => v };
  /* Every design built on ../core/core.js shares this one key. */
  const coreMode = { key: "mini.core.theme", put: (m) => store.set("mini.core.theme", m), take: (v) => v };
  const tintMode = {
    key: "mini-mock:prefs",
    put: (m) => store.set("mini-mock:prefs", JSON.stringify({ ...parse(store.get("mini-mock:prefs")), theme: m })),
    take: (v) => { const t = (parse(v) || {}).theme; return t === "auto" ? sys() : t; },
  };

  const THEMES = [
    { id: "tint", name: "Tint", src: "../index.html", state: "Working mock", mode: tintMode,
      idea: "A softly tinted window with white cards on it. Tabs and chats are plain rows on the tint." },
    { id: "shapes", name: "Shapes", src: "../designs/shapes.html", state: "Working mock", mode: coreMode,
      idea: "Every kind of thing has its own shape. Outline is resting, filled is where you are, moving is working." },
    { id: "spine", name: "Spine", src: "../designs/spine.html", state: "Working mock", mode: coreMode,
      idea: "No sidebar and no boxes. Tabs and chats are marks on a ruler that grow under the pointer." },
    { id: "pearl", name: "Pearl", src: "../designs/pearl.html", state: "Working mock", mode: coreMode,
      idea: "One glass island holds everything you press or type. Colour appears only where something is alive." },
    { id: "dial", name: "Dial", src: "../designs/dial.html", state: "Working mock", mode: coreMode,
      idea: "One round control in the corner leads to everything. Its ring has a tick for each open tab or chat." },
    { id: "pencil", name: "Pencil", src: "../designs/pencil.html", state: "Working mock", mode: coreMode,
      idea: "A notebook page with a red margin line. Pencil is the only colour and it marks where you are." },
    { id: "night", name: "Night", src: "../designs/night.html", state: "Working mock", mode: coreMode,
      idea: "Designed dark first. The chrome stays dim, and one thin line of light says where you are." },
    { id: "poster", name: "Poster", src: "../designs/poster.html", state: "Working mock", mode: coreMode,
      idea: "Large flat colour fields and Swiss type. Each app owns a colour, and its name is set very large." },
    { id: "matte", name: "Matte", src: "../matte/index.html", state: "Working mock", mode: matteMode,
      idea: "The page is one raised sheet. One floating bar holds every control and the field you type in." },
  ];

  const $ = (s) => document.querySelector(s);
  const root = document.documentElement, body = document.body;
  const savedMode = store.get("mini.themes.mode");
  const S = {
    mode: isMode(savedMode) ? savedMode : sys(),
    used: THEMES.findIndex((t) => t.id === store.get("mini.theme")), // -1 until one is chosen
    at: 0,          // the theme in the middle
    inside: false,  // true once the middle window is the window
  };
  S.at = S.used >= 0 ? S.used : THEMES.length - 1;
  S.inside = S.used >= 0 && location.hash !== "#pick";

  // Before any frame loads, so every design starts in the shared mode.
  root.dataset.mode = S.mode;
  THEMES.forEach((t) => t.mode && t.mode.put(S.mode));

  /* ───────────── build ───────────── */
  const wins = THEMES.map((t, i) => {
    const w = document.createElement("div"); w.className = "win";
    const f = document.createElement("iframe"); f.title = `${t.name} theme`; f.src = t.src;
    // Pointer only: the tabs below are the keyboard's way to the same thing.
    const hit = document.createElement("button"); hit.className = "hit"; hit.type = "button"; hit.tabIndex = -1; hit.setAttribute("aria-hidden", "true");
    hit.addEventListener("click", () => pick(i));
    f.addEventListener("load", () => { try { f.contentWindow.addEventListener("keydown", toggleKey, true); } catch { /* not ours to listen to */ } });
    w.append(f, hit); $("#row").append(w);
    return { w, f };
  });
  const tabs = THEMES.map((t, i) => {
    const b = document.createElement("button"); b.className = "tab"; b.type = "button"; b.id = `tab-${t.id}`;
    b.setAttribute("role", "tab"); b.setAttribute("aria-controls", "panel"); b.textContent = t.name;
    b.addEventListener("click", () => pick(i));
    $("#tabs").append(b);
    return b;
  });

  /* ───────────── draw ───────────── */
  function layout() {
    const H = innerHeight, W = innerWidth;
    // Room for the header above and the names, idea and button below; never wider than leaves the neighbours a peek.
    const s = Math.max(.3, Math.min(.64, (H - 318) / H, (W - 200) / W));
    root.style.setProperty("--s", s.toFixed(4));
    root.style.setProperty("--y", `${(72 - (H * (1 - s)) / 2).toFixed(1)}px`);
    root.style.setProperty("--below", `${(72 + H * s + 20).toFixed(1)}px`);
  }

  function draw() {
    const t = THEMES[S.at], used = THEMES[S.used];
    root.dataset.mode = S.mode;
    body.toggleAttribute("data-in", S.inside);
    wins.forEach(({ w, f }, i) => {
      w.style.setProperty("--d", String(i - S.at));
      w.toggleAttribute("data-on", i === S.at);
      f.inert = !(S.inside && i === S.at);
    });
    $("#gal").inert = S.inside;
    $("#handle").hidden = !S.inside;
    tabs.forEach((b, i) => {
      b.setAttribute("aria-selected", String(i === S.at));
      b.tabIndex = i === S.at ? 0 : -1;
      b.toggleAttribute("data-used", i === S.used);
      b.setAttribute("aria-label", i === S.used ? `${THEMES[i].name}, in use` : THEMES[i].name);
    });
    $("#panel").setAttribute("aria-labelledby", tabs[S.at].id);
    $("#idea").textContent = t.idea;
    $("#meta").textContent = [t.state, t.mode ? "Light and dark" : "One look", S.at === S.used && "In use"].filter(Boolean).join(" · ");
    $("#use").textContent = S.at === S.used ? `Back to ${t.name}` : `Use ${t.name}`;
    $("#keep").hidden = !used || S.at === S.used;
    if (used) $("#keep").textContent = `Keep ${used.name}`;
    document.querySelectorAll("#mode button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.set === S.mode)));
    document.title = S.inside ? `Mini — ${t.name}` : "Mini — Themes";
  }

  /* ───────────── do ───────────── */
  /** Bring a theme to the middle. */
  function show(i) {
    const n = Math.max(0, Math.min(THEMES.length - 1, i));
    if (n === S.at) return;
    const follow = tabs.includes(document.activeElement);
    S.at = n; draw();
    if (follow) tabs[n].focus();
  }
  /** Use a theme: it becomes the window, and is remembered. */
  function use(i) {
    S.at = S.used = i; S.inside = true;
    store.set("mini.theme", THEMES[i].id);
    draw();
    wins[i].f.focus();
  }
  /** A press on a window or a name: bring it to the middle, or step into it when it is already there. */
  function pick(i) { if (i === S.at) use(i); else show(i); }
  function openGallery() {
    S.inside = false; if (S.used >= 0) S.at = S.used;
    draw();
    tabs[S.at].focus();
  }
  function setMode(m, from) {
    if (!isMode(m) || m === S.mode) return;
    S.mode = m; store.set("mini.themes.mode", m);
    // Every other design that has both modes takes it from its own storage on its next load.
    THEMES.forEach((t, i) => {
      if (!t.mode || t.id === from) return;
      t.mode.put(m);
      try { wins[i].f.contentWindow.location.reload(); } catch { /* the frame has not loaded yet */ }
    });
    draw();
  }

  /* ───────────── listen ───────────── */
  /** Alt+T, from the gallery or from inside any theme. */
  function toggleKey(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== "KeyT") return false;
    e.preventDefault();
    if (S.inside) openGallery(); else if (S.used >= 0) use(S.used);
    return true;
  }
  addEventListener("keydown", (e) => {
    if (toggleKey(e) || S.inside || e.altKey || e.ctrlKey || e.metaKey) return;
    const move = { ArrowRight: S.at + 1, ArrowLeft: S.at - 1, Home: 0, End: THEMES.length - 1 }[e.key];
    if (move !== undefined) { e.preventDefault(); show(move); }
    else if (e.key === "Escape" && S.used >= 0) use(S.used);
  });
  $("#use").addEventListener("click", () => use(S.at));
  $("#keep").addEventListener("click", () => use(S.used));
  $("#handle").addEventListener("click", openGallery);
  $("#mode").addEventListener("click", (e) => { const b = e.target.closest("[data-set]"); if (b) setMode(b.dataset.set); });
  // A design asks for the gallery from its own menu.
  addEventListener("message", (e) => { if (e.origin === location.origin && e.data && e.data.mini === "themes") openGallery(); });
  // A design changed light or dark itself: the others follow.
  addEventListener("storage", (e) => {
    const t = THEMES.find((x) => x.mode && x.mode.key === e.key);
    if (t && e.newValue != null) setMode(t.mode.take(e.newValue), t.id);
  });
  addEventListener("resize", layout);

  layout(); draw();
  if (S.inside) wins[S.at].f.focus(); else tabs[S.at].focus({ focusVisible: false });
  requestAnimationFrame(() => requestAnimationFrame(() => body.removeAttribute("data-boot")));
})();
