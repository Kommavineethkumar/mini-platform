/* A design-agnostic run through the core's controls. Paste into the page, or evaluate it from the preview tool.
   It presses every control the core knows and reports what failed, what is missing, and whether the page scrolls sideways. */
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const root = document.documentElement, out = {}, errs = [];
  addEventListener("error", (e) => errs.push(e.message));
  const press = async (sel) => {
    const el = $(sel);
    if (!el) { (out.missing = out.missing || []).push(sel); return false; }
    el.click(); await wait(120); return true;
  };
  const wide = () => root.scrollWidth > innerWidth || document.body.scrollWidth > innerWidth;
  const clipped = (e) => {
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) return true;
    }
    return false;
  };
  const off = () => $$("body *").filter((e) => {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (!r.width || cs.visibility === "hidden" || cs.opacity === "0") return false;
    return !clipped(e) && (r.right > innerWidth + 1 || r.left < -1);
  }).slice(0, 5).map((e) => {
    const r = e.getBoundingClientRect();
    return (typeof e.className === "string" && e.className ? e.className : e.tagName) + ":" + Math.round(r.left) + "-" + Math.round(r.right);
  });
  const names = new Set($$("[data-do]").map((e) => e.dataset.do));
  const wanted = ["back", "forward", "reload", "mark", "split", "more", "attach", "model", "submit", "new-tab", "new-chat", "palette", "profile", "app", "tab", "chat", "go", "close-tab"];

  out.w = innerWidth;
  out.built = [$$("[data-pane]").length, $$("[data-view]").length, $$("[data-field]").length, $$("[data-seam]").length].join("/");
  out.lacks = wanted.filter((n) => !names.has(n));
  out.apps = new Set($$('[data-do="app"]').map((e) => e.dataset.arg)).size;
  /* A button that is not drawn (the tag of a side that is not open) is not offered to anyone, so it is not counted. */
  out.unlabelled = $$("button").filter((b) => b.getClientRects().length && !b.getAttribute("aria-label") && !b.textContent.trim() && !b.title).length;

  if (root.hasAttribute("data-split")) await press('[data-do="split"]');
  await press('[data-do="app"][data-arg="browser"]');
  const tabs0 = $$('[data-do="tab"]').length;
  await press('[data-do="new-tab"]');
  out.newTab = $(".m-start") && $$('[data-do="tab"]').length > tabs0 ? "ok" : "FAIL";
  await press('[data-do="close-tab"]');
  await press('[data-do="tab"]');
  out.current = $$("[aria-current]").length;

  await press('[data-do="app"][data-arg="agent"]');
  out.agent = root.dataset.app;
  await press('[data-do="new-chat"]');
  out.hello = $(".m-hello") ? "ok" : "FAIL";
  const live = (e) => !e.closest("[hidden]") && e.getClientRects().length;
  const f = $$("[data-field]").find(live) || $("[data-field]");
  if (f) {
    f.focus(); f.value = "Summarise the page I have open";
    f.dispatchEvent(new Event("input", { bubbles: true })); await wait(80);
    out.typed = root.hasAttribute("data-typed") ? "ok" : "FAIL";
  }
  const send = () => $$('[data-do="submit"]').find(live);
  if (send()) { send().click(); await wait(300); }
  out.busy = root.hasAttribute("data-busy") ? "ok" : "FAIL";
  out.wideBusy = wide();
  /* a design may stop with the same button that sends, or with one of its own */
  const halt = () => $$('[data-do="stop"]').find(live) || send();
  if (halt()) { halt().click(); await wait(250); }
  out.stopped = root.hasAttribute("data-busy") ? "FAIL" : "ok";

  for (const n of ["notes", "files", "terminal", "editor"]) {
    await press('[data-do="app"][data-arg="' + n + '"]');
    if (root.dataset.app !== n) out["app_" + n] = "FAIL";
  }
  await press('[data-do="app"][data-arg="browser"]');
  await press('[data-do="tab"]');
  out.single = { wide: wide(), off: off() };

  await press('[data-do="split"]'); await wait(300);
  out.split = {
    on: root.hasAttribute("data-split"), wide: wide(), off: off(),
    panes: $$("[data-pane]").map((p) => {
      const r = p.getBoundingClientRect();
      return p.hidden ? "-" : p.dataset.app + (p.hasAttribute("data-focus") ? "*" : "") + " " + [r.x, r.y, r.width, r.height].map(Math.round).join(",");
    }),
    views: $$("[data-view]").map((v) => { const r = v.getBoundingClientRect(); return Math.round(r.width) + "x" + Math.round(r.height); })
  };

  const esc = async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await wait(120); };
  await press('[data-do="palette"]');
  out.palette = $(".m-pal") && $(".m-pal").getClientRects().length ? "ok" : "FAIL";
  await esc();
  await press('[data-do="profile"]');
  out.menu = $(".m-menu") ? "ok" : "FAIL";
  await esc();
  await press('[data-do="split"]');
  out.theme = root.dataset.theme;
  out.errs = errs;
  return out;
})()
