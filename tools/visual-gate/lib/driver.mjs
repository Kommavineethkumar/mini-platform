// Driving the shell safely: a step language for manifest surfaces, a click guard (deny-list of destructive names), a
// network guard (no DELETE, no quit/shutdown/sign-out/uninstall/reset/lock endpoints, no other local hosts), and settling.

/** Accessible names the gate never presses. */
export const DENY = /\b(quit|shut ?down|sign ?out|log ?out|delete|remove|uninstall|erase|wipe|reset|lock( mini| now)?|disconnect|revoke|forget|leave|clear (all|data|history)|factory|restart|relaunch|update now|install update|discard|close window|empty trash|export bots)\b/i;
/** Endpoints the gate never lets through (method + path). */
const BAD_PATH = /(quit|shutdown|shut-down|exit|signout|sign-out|logout|log-out|uninstall|reset|wipe|erase|lock|delete|remove|revoke|forget|restart|relaunch)/i;

export async function guardContext(ctx, { port, log }) {
  await ctx.route("**/*", (route) => {
    const req = route.request(); const url = new URL(req.url()); const m = req.method();
    const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (local && url.port && Number(url.port) !== Number(port)) { log({ blocked: "other-local-host", method: m, url: req.url() }); return route.abort("blockedbyclient"); }
    if (local && m !== "GET" && m !== "HEAD" && m !== "OPTIONS") {
      if (m === "DELETE" || BAD_PATH.test(url.pathname)) { log({ blocked: "destructive", method: m, url: url.pathname }); return route.abort("blockedbyclient"); }
      log({ method: m, url: url.pathname });
    }
    return route.continue();
  });
}

/** Names of commands the gate never runs. */
const DENY_COMMANDS = new Set(["lockMini", "closeWindow", "closeView", "detachPane", "publishKit", "voice", "openWindows"]);

export async function dispatch(page, payload) {
  return page.evaluate((p) => { const s = window.__MINI_SHELL__; if (!s?.paletteDispatch) return false; return s.paletteDispatch(p); }, payload);
}
const PRESET = { 1: "solo", 2: "split-even", 3: "triple-even" };
export async function command(page, name) {
  if (DENY_COMMANDS.has(name)) throw new Error(`command ${name} is on the deny-list`);
  return page.evaluate((n) => window.__MINI_SHELL__?.command?.(n) ?? false, name);
}

async function nameOf(loc) {
  return loc.evaluate((e) => (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "").replace(/\s+/g, " ").trim()).catch(() => "");
}
export async function safeClick(loc, { button = "left", timeout = 3000 } = {}) {
  const n = await nameOf(loc);
  if (DENY.test(n)) throw new Error(`refused to press "${n}" (deny-list)`);
  // A control the product disables at this size/state (e.g. "2 panes" below the multi-pane width, maxPanesFor in
  // state/store.ts) makes the state not applicable here; say so instead of timing out as an unreached state.
  if (await loc.isDisabled({ timeout: 1500 }).catch(() => false)) throw new Error(`n/a: "${n}" is disabled here`);
  try { await loc.click({ button, timeout }); } catch (e) { if (process.env.GATE_DEBUG) console.log("CLICKDBG", n, String(e.message).split("\n").slice(0, 12).join(" | ").slice(0, 900)); throw e; }
  return n;
}

/** A locator for a control by accessible name (aria-label/title/text), first visible match. */
export function byName(page, name, { exact = false, scope } = {}) {
  const root = scope ? page.locator(scope) : page;
  const esc = name.replace(/["\\]/g, "\\$&");
  const css = exact ? `[aria-label="${esc}"]:visible, [title="${esc}"]:visible` : `[aria-label^="${esc}"]:visible, [title^="${esc}"]:visible`;
  return root.locator(`${css}`).or(root.getByRole("button", { name, exact }).or(root.getByRole("tab", { name, exact })).or(root.getByRole("radio", { name, exact })).or(root.getByRole("menuitem", { name, exact })).or(root.getByRole("link", { name, exact }))).first();
}

export async function settle(page, { max = 1500, extra = 250 } = {}) {
  await page.evaluate(async ({ max }) => {
    try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 500))]); } catch {}
    const t0 = performance.now();
    // kit menus stay invisible (data-ready="0") until the shell's occlusion readiness resolves: 700 ms at most without a desktop
    while (performance.now() - t0 < 2000 && document.querySelector('[data-ready="0"]')) await new Promise((r) => setTimeout(r, 50));
    while (performance.now() - t0 < max) {
      const running = document.getAnimations ? document.getAnimations().filter((a) => { if (a.playState !== "running") return false; const t = a.effect?.getTiming?.(); return t && t.iterations !== Infinity && typeof t.duration === "number" && t.duration > 1; }) : [];
      if (!running.length) break;
      await new Promise((r) => setTimeout(r, 60));
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, { max });
  if (extra) await page.waitForTimeout(extra);
}

export async function escapeAll(page, n = 2) {
  for (let i = 0; i < n; i++) { await page.keyboard.press("Escape").catch(() => {}); await page.waitForTimeout(80); }
  await parkMouse(page);
}

/** The names the frames give the control that opens the narrow sidebar card, tried in turn. */
export const SIDEBAR_OPENERS = [["Show sidebar", true], ["Sidebar", true], ["Open the list of everything", false], ["Open the ruler", false], ["Open the lists", false]];

/** Whether a control is inside the window and reachable: has a box, overlaps the viewport, and is not inert. */
export async function onScreen(loc) {
  // `evaluate` waits for the element; a control that is not there at all is simply not on screen (no 30 s wait).
  if (!(await loc.count().catch(() => 0))) return false;
  return loc.evaluate((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && !e.closest("[inert]"); }, undefined, { timeout: 2000 }).catch(() => false);
}

/** Run one manifest step. Returns a short note. */
export async function step(page, s) {
  if (s.route) { const ok = await dispatch(page, { kind: "route", route: s.route }); if (!ok) throw new Error(`route ${s.route} not dispatched`); await page.waitForTimeout(s.wait ?? 700); return `route ${s.route}`; }
  if (s.view) { const ok = await dispatch(page, { kind: "view", appId: s.view, ...(s.viewId ? { viewId: s.viewId } : {}) }); if (!ok) throw new Error(`view ${s.view} not dispatched`); await page.waitForTimeout(s.wait ?? 2500); return `view ${s.view}`; }
  if (s.command) { await command(page, s.command); await page.waitForTimeout(s.wait ?? 600); return `command ${s.command}`; }
  if (s.panes) {
    // Classic has 1/2/3-pane buttons in the top band; the other frames arrange panes through the palette command, so
    // the real control is pressed when the frame has one and the shell's own arrange.* command is dispatched otherwise.
    const lab = s.panes === 1 ? "1 pane" : `${s.panes} panes`;
    const btn = byName(page, lab, { exact: true });
    if (await btn.count()) await safeClick(btn);
    else {
      // mirrors maxPanesFor in ui/shell/src/state/layout.ts (>=1280: 3, >=1100: 2, else 1)
      const max = await page.evaluate(() => (innerWidth >= 1280 ? 3 : innerWidth >= 1100 ? 2 : 1)).catch(() => null);
      if (typeof max === "number" && s.panes > max) throw new Error(`n/a: ${lab} do not fit at this width (max ${max})`);
      if (!(await command(page, `arrange.${PRESET[s.panes]}`))) throw new Error(`n/a: arrange.${PRESET[s.panes]} not available here`);
    }
    await page.waitForTimeout(s.wait ?? 900); return lab;
  }
  if (s.arrange) { if (!(await command(page, `arrange.${s.arrange}`))) throw new Error(`n/a: arrange.${s.arrange} not available here`); await page.waitForTimeout(s.wait ?? 900); return `arrange ${s.arrange}`; }
  if (s.openSidebar) {
    // The narrow sidebar is a closed card, off the window's edge: its controls are drawn but unreachable (and inert) until it is
    // opened. Press the shell's "Show sidebar" when the control this step is for is not on screen; do nothing where it already is
    // (a wide window, a frame whose rail is always there) or where the frame has no such button, and let the click step say n/a.
    const target = byName(page, s.openSidebar, { exact: !!s.exact });
    if (await onScreen(target)) return `${s.openSidebar} is on screen`;
    // The control that opens it is named by the frame (Classic "Show sidebar", Tint "Sidebar", Pencil's list, Spine's ruler, ...).
    for (const [name, exactName] of SIDEBAR_OPENERS) {
      const show = byName(page, name, { exact: exactName });
      if (!(await show.isVisible().catch(() => false)) || !(await onScreen(show))) continue;
      try { await safeClick(show); } catch { continue; }
      await page.waitForTimeout(s.wait ?? 700);
      if (await onScreen(target)) return `opened the sidebar card (${name})`;
      await escapeAll(page, 1);
    }
    return `no sidebar button opened it; ${s.openSidebar} stays off screen`;
  }
  if (s.click && s.optional && !(await byName(page, s.click, { exact: !!s.exact }).isVisible().catch(() => false))) throw new Error(`n/a: no "${s.click}" control in this frame`);
  if (s.click) { const loc = byName(page, s.click, { exact: !!s.exact, scope: s.scope }); await safeClick(loc); await page.waitForTimeout(s.wait ?? 600); return `click ${s.click}`; }
  if (s.clickText) { const loc = (s.scope ? page.locator(s.scope) : page).getByText(s.clickText, { exact: !!s.exact }).locator("visible=true").first(); if (s.scope && await page.locator(s.scope).count() && !(await loc.count())) throw new Error(`n/a: ${s.scope} has no "${s.clickText}" here`); await safeClick(loc); await page.waitForTimeout(s.wait ?? 600); return `clickText ${s.clickText}`; }
  if (s.clickSel) { const loc = page.locator(s.clickSel).locator("visible=true").nth(s.nth || 0); await safeClick(loc); await page.waitForTimeout(s.wait ?? 600); return `clickSel ${s.clickSel}`; }
  if (s.rclick) { const loc = page.locator(s.rclick).locator("visible=true").nth(s.nth || 0); if (s.optional && !(await loc.count())) throw new Error(`n/a: nothing matching ${s.rclick.slice(0, 60)} in this frame/size`); await safeClick(loc, { button: "right" }); await page.waitForTimeout(s.wait ?? 600); return `rclick ${s.rclick}`; }
  if (s.hover) { await page.locator(s.hover).locator("visible=true").first().hover({ timeout: 3000 }); await page.waitForTimeout(s.wait ?? 500); return `hover ${s.hover}`; }
  if (s.key) { await page.keyboard.press(s.key); await page.waitForTimeout(s.wait ?? 400); return `key ${s.key}`; }
  if (s.type !== undefined) { await page.keyboard.type(s.type, { delay: 8 }); await page.waitForTimeout(s.wait ?? 700); return `type ${s.type.slice(0, 20)}`; }
  if (s.wait) { await page.waitForTimeout(s.wait); return `wait ${s.wait}`; }
  if (s.focusPalette) { const ok = await page.evaluate(() => { const a = document.activeElement; return !!a && a.tagName === "INPUT" && !!a.closest('[role=dialog],[class*=palette],[data-palette]'); }); if (!ok) throw new Error("palette input is not focused; refusing to type"); return "palette focused"; }
  if (s.synthetic) { await page.evaluate(SYNTHETIC[s.synthetic], s.arg ?? null); await page.waitForTimeout(s.wait ?? 400); return `synthetic ${s.synthetic}`; }
  if (s.resize) { await page.setViewportSize({ width: s.resize[0], height: s.resize[1] }); await page.waitForTimeout(s.wait ?? 600); return `resize ${s.resize}`; }
  throw new Error(`unknown step ${JSON.stringify(s)}`);
}

/**
 * DOM-level stress content (marked "synthetic" in results): long words/titles written into existing text nodes, so the
 * layout's own truncation rules are what is tested. Nothing is sent to the host.
 */
const LONG = "Quarterly-planning-and-retrospective-notes-for-the-entire-organisation-2026-final-final";
export const SYNTHETIC = {
  longTitles: (word) => {
    const w = word || "Quarterly-planning-and-retrospective-notes-for-the-entire-organisation-2026-final-final";
    const sels = ['[role=tab]', '.shell header *', '[class*=title]', '[class*=crumb] *', '[class*=sidebar] [class*=name]', '[class*=sidebar] button', '[class*=workspace] *', '[aria-label^="Workspace"] *', '.mi .t'];
    let n = 0;
    for (const el of document.querySelectorAll(sels.join(","))) {
      for (const t of el.childNodes) if (t.nodeType === 3 && t.nodeValue.trim().length > 2 && n < 80) { t.nodeValue = `${t.nodeValue.trim()} ${w}`; n++; }
    }
    return n;
  },
  manyTabs: (count) => {
    const strips = [...document.querySelectorAll('[role=tablist]')].filter((s) => s.getBoundingClientRect().width > 100);
    let n = 0;
    for (const s of strips.slice(0, 3)) {
      const tab = s.querySelector('[role=tab]'); if (!tab) continue;
      for (let i = 0; i < (count || 24); i++) { const c = tab.cloneNode(true); c.removeAttribute("id"); c.setAttribute("aria-selected", "false"); c.setAttribute("data-gate-synthetic", ""); for (const t of c.querySelectorAll("*")) if (t.childNodes.length === 1 && t.firstChild.nodeType === 3) t.firstChild.nodeValue = `Synthetic tab ${i + 1} with a longer title`; s.appendChild(c); n++; }
    }
    return n;
  },
};
export { LONG };

/** Park the pointer outside the window so nothing is hovered (a corner inside the window sits on the sidebar or ruler
 *  and opens its hover-reveal panel over the content, which the checks then report as covered text). */
export async function parkMouse(page) {
  const vp = page.viewportSize() || { width: 1440, height: 900 };
  await page.mouse.move(vp.width + 40, vp.height + 40).catch(() => {});
}
