// The look, end to end, in Chrome (plan X1, spec 9.2 A1 to A9 and section 10 items 15 and 16).
//
// The theme's look is applied the way the shell does it (`applyThemePack`) on a gallery of kit components, and what Chrome
// computes is asserted: the shapes and fills the theme file asks for, the same cells under `data-contrast="more"` equal the
// default look's, forced colours switch the additive rules off while the radius hooks stay, and the check and radio boxes
// keep their size in every state, and the floating surfaces (a menu, a collaborator popover, a metric popover, a dialog and a side sheet)
// take the popover fill, radius and elevation and the dialog radius, while a toast, which is not a popover, does not. The gallery page is written to a temporary directory under `ui/shell/` and removed after.
// The theme is named by id only: everything it draws comes from its theme file.
//
// Run through the shared harness: `pnpm --filter @mini/shell test:browser` (needs Chrome, CHROME_PATH).
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const BASE = process.env.TEST_BASE_URL;
const SHELL = fileURLToPath(new URL("../", import.meta.url)); // ui/shell/
const DIR = ".look-gallery-e2e";
const THEME = "mist";

let failures = 0;
const check = (name, ok, why) => {
  if (ok) console.log(`ok   ${name}`);
  else { failures++; console.log(`FAIL ${name}: ${why}`); }
};
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const SCENARIOS = [
  { id: "normal", attrs: {}, media: [] },
  { id: "coarse", attrs: { "data-pointer": "coarse" }, media: [{ name: "pointer", value: "coarse" }] },
  { id: "forced-colors", attrs: {}, media: [{ name: "forced-colors", value: "active" }] },
  { id: "forced-colors, coarse", attrs: { "data-pointer": "coarse" }, media: [{ name: "forced-colors", value: "active" }, { name: "pointer", value: "coarse" }] },
  { id: "contrast-more", attrs: { "data-contrast": "more" }, media: [{ name: "prefers-contrast", value: "more" }] },
  { id: "contrast-more, coarse", attrs: { "data-contrast": "more", "data-pointer": "coarse" }, media: [{ name: "prefers-contrast", value: "more" }, { name: "pointer", value: "coarse" }] },
];
const MODES = ["light", "dark"];

/** What the theme file asks for, in computed form (colours as Chrome writes them). */
const WANT = {
  light: { pop: "rgb(255, 255, 255)", popRing: "rgba(0, 0, 0, 0.06) 0px 0px 0px 1px", thumb: "rgb(255, 255, 255)", rowSel: "rgb(238, 238, 238)", rowSelTile: "rgb(255, 255, 255)", rowHover: "rgb(242, 242, 242)", ring: "rgba(0, 0, 0, 0.06) 0px 0px 0px 1px" },
  dark: { pop: "rgb(20, 20, 20)", popRing: "rgba(255, 255, 255, 0.1) 0px 0px 0px 1px", thumb: "rgb(46, 46, 46)", rowSel: "rgb(40, 40, 40)", rowSelTile: "rgb(46, 46, 46)", rowHover: "rgb(34, 34, 34)", ring: "rgba(255, 255, 255, 0.1) 0px 0px 0px 1px" },
};
const SIZE = { fine: "16x16", coarse: "20x20" };

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>look gallery</title></head><body><div id="g" style="width:420px;padding:8px"></div><script type="module" src="./entry.js"></script></body></html>\n`;

const ENTRY = `import { h, render } from "preact";
import * as kit from "@mini/kit";
import { BUILTIN_PACKS, applyThemePack, parseThemePack } from "../src/state/themePack.ts";
import themeFile from "../src/themes/${THEME}/theme.json";

const noop = () => {};
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const theme = BUILTIN_PACKS.find((p) => p.id === ${JSON.stringify(THEME)});
if (!theme) throw new Error("the theme is not a built-in pack");

// A look that sets the field radius and no mark at all: data-look is present and empty.
const bare = structuredClone(themeFile);
bare.theme.id = "bare";
bare.theme.name = "Bare";
bare.theme.scales = { radii: { field: 34 } };
bare.theme.components = { field: { rest: { radius: "$field" } } };
const parsed = parseThemePack(bare);
if (!parsed.ok) throw new Error("the field-only look does not parse: " + parsed.errors.join("; "));

const seg = { items: [{ value: "a", label: "One" }, { value: "b", label: "Two" }, { value: "c", label: "Three" }], value: "b", onChange: noop };
const FIXTURES = [
  ["seg", () => h(kit.Segmented, seg)],
  ["tabs", () => h(kit.Tabs, { items: [{ value: "a", label: "One" }, { value: "b", label: "Two" }], value: "a", onChange: noop })],
  ["check-off", () => h(kit.Checkbox, { checked: false, label: "Unchecked", onChange: noop })],
  ["check-on", () => h(kit.Checkbox, { checked: true, label: "Checked", onChange: noop })],
  ["radio-off", () => h(kit.Radio, { checked: false, label: "Off", name: "r", onChange: noop })],
  ["radio-on", () => h(kit.Radio, { checked: true, label: "On", name: "r", onChange: noop })],
  ["field", () => h(kit.Field, { ariaLabel: "Name", value: "", placeholder: "Placeholder", onInput: noop })],
  ["row", () => h(kit.ListRow, { title: "Row", sub: "Sub line", role: "option", onClick: noop })],
  ["row-sel", () => h(kit.ListRow, { title: "Row", sub: "Sub line", role: "option", selected: true, onClick: noop, lead: h(kit.Tile, { icon: "star" }) })],
  ["chip", () => h(kit.Chip, { children: "Chip" })],
  ["tile", () => h(kit.Tile, { icon: "star" })],
  ["tile-accent", () => h(kit.Tile, { icon: "star", tone: "accent" })],
  ["group", () => h(kit.Group, { children: "Group" })],
];

window.__e2e = {
  async mount() {
    const host = document.getElementById("g");
    for (const [fx, make] of FIXTURES) {
      const wrapper = document.createElement("div");
      wrapper.dataset.fx = fx;
      wrapper.style.cssText = "margin:6px 0";
      host.appendChild(wrapper);
      render(make(), wrapper);
    }
    const raw = document.createElement("div");
    raw.innerHTML = [
      '<style>.consumer { border-radius: 40px; }</style>',
      '<div data-fx="inert-tone"><div data-tone="accent" style="width:28px;height:28px">x</div></div>',
      '<div data-fx="inert-group"><div style="background:var(--fill);border-radius:var(--r-xl);box-shadow:none;padding:6px">Plain</div></div>',
      '<div data-fx="menu"><div class="mini-menu" data-ready="1" style="position:static;animation:none"><div class="mini-menu-rows"><button type="button" class="mi">Item</button></div></div></div>',
      '<div data-fx="collab"><div class="collab-pop" style="position:static;animation:none">Who</div></div>',
      '<div data-fx="metric"><div class="mk-metric-pop" style="position:static;animation:none">Breakdown</div></div>',
      '<div data-fx="dialog"><div class="mini-dialog" style="position:static;transform:none;animation:none;width:240px">Dialog</div></div>',
      '<div data-fx="sheet"><aside class="mini-sheet" style="position:static;animation:none;width:240px">Sheet</aside></div>',
      '<div data-fx="toast"><div class="mini-toast" style="animation:none">Toast</div></div>',
      '<div data-fx="single"><input class="inp" aria-label="Single line"></div>',
      '<div data-fx="area"><textarea class="inp consumer" aria-label="Notes" rows="3"></textarea></div>',
    ].join("");
    host.appendChild(raw);
    await frames();
    return true;
  },
  draw(look, dark, attrs) {
    const root = document.documentElement;
    for (const a of ["data-material", "data-contrast", "data-pointer"]) root.removeAttribute(a);
    for (const [k, v] of Object.entries(attrs)) root.setAttribute(k, v);
    applyThemePack(look === "theme" ? theme : look === "nolook" ? { ...theme, look: undefined } : look === "bare" ? parsed.pack : null);
    root.classList.toggle("dark", dark);
  },
  read() {
    const el = (fx, sel) => document.querySelector('[data-fx="' + fx + '"] ' + sel);
    const st = (fx, sel) => getComputedStyle(el(fx, sel));
    const box = (fx) => { const r = el(fx, ".box").getBoundingClientRect(); return Math.round(r.width * 100) / 100 + "x" + Math.round(r.height * 100) / 100; };
    const o = {};
    o.lookAttr = document.documentElement.getAttribute("data-look");
    o.segTrack = st("seg", ".mini-seg").borderRadius;
    o.segThumb = st("seg", ".mini-seg .thumb").borderRadius;
    o.segThumbBg = st("seg", ".mini-seg .thumb").backgroundColor;
    o.tab = st("tabs", '.mini-tabs > button[aria-selected="true"]').borderRadius;
    for (const k of ["check-off", "check-on", "radio-off", "radio-on"]) {
      const s = st(k, ".box");
      o[k] = { radius: s.borderTopLeftRadius, style: s.borderTopStyle, width: s.borderTopWidth, size: box(k) };
    }
    o.field = { radius: st("field", "input").borderRadius, shadow: st("field", "input").boxShadow };
    o.single = st("single", "input").borderRadius;
    o.area = st("area", "textarea").borderRadius;
    o.rowSel = st("row-sel", ".mini-lr").backgroundColor;
    o.rowSelTile = st("row-sel", ".mini-tile").backgroundColor;
    o.rowRest = st("row", ".mini-lr").backgroundColor;
    o.chip = st("chip", ".mini-chip").boxShadow;
    o.tile = { bg: st("tile", ".mini-tile").backgroundColor, radius: st("tile", ".mini-tile").borderRadius };
    o.tileAccent = { bg: st("tile-accent", ".mini-tile").backgroundColor, shadow: st("tile-accent", ".mini-tile").boxShadow };
    o.group = { bg: st("group", ".mini-group").backgroundColor, radius: st("group", ".mini-group").borderRadius };
    const pop = (fx, sel, withFill = true) => { const c = st(fx, sel); return { radius: c.borderTopLeftRadius, shadow: c.boxShadow, ...(withFill ? { bg: c.backgroundColor } : {}) }; };
    o.menu = pop("menu", ".mini-menu");
    o.collab = pop("collab", ".collab-pop");
    o.metric = pop("metric", ".mk-metric-pop");
    o.dialog = pop("dialog", ".mini-dialog", false);
    o.sheet = pop("sheet", ".mini-sheet", false);
    o.toast = pop("toast", ".mini-toast");
    o.inertTone = { bg: st("inert-tone", "div").backgroundColor, shadow: st("inert-tone", "div").boxShadow, radius: st("inert-tone", "div").borderRadius };
    o.inertGroup = { bg: st("inert-group", "div").backgroundColor, radius: st("inert-group", "div").borderRadius, shadow: st("inert-group", "div").boxShadow };
    return o;
  },
  readHover() { return getComputedStyle(document.querySelector('[data-fx="row"] .mini-lr')).backgroundColor; },
  async run(look, dark, attrs) { this.draw(look, dark, attrs); await frames(); return this.read(); },
};
`;

if (!BASE) throw new Error("TEST_BASE_URL is missing: run this through apps/editor/test/run-browser.mjs");
if (!process.env.CHROME_PATH) throw new Error("Set CHROME_PATH to a Chromium executable");

const dir = join(SHELL, DIR);
const cleanup = () => rmSync(dir, { recursive: true, force: true });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { cleanup(); process.exit(1); });

let browser;
try {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), PAGE);
  writeFileSync(join(dir, "entry.js"), ENTRY);

  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const context = await browser.newContext({ viewport: { width: 1000, height: 1100 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${BASE}/${DIR}/index.html`);
  await page.waitForFunction(() => window.__e2e, undefined, { timeout: 30000 });
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
  await page.evaluate(() => window.__e2e.mount());
  const cdp = await context.newCDPSession(page);

  /** The readings for one scenario, look and mode, with the row hovered once for its hover fill. */
  const take = async (scen, look, mode) => {
    await cdp.send("Emulation.setEmulatedMedia", { media: "", features: scen.media });
    const r = await page.evaluate(([l, dark, attrs]) => window.__e2e.run(l, dark, attrs), [look, mode === "dark", scen.attrs]);
    await page.hover('[data-fx="row"] .mini-lr');
    r.rowHover = await page.evaluate(() => window.__e2e.readHover());
    await page.mouse.move(0, 0);
    return r;
  };
  const all = new Map();
  for (const scen of SCENARIOS) for (const mode of MODES) for (const look of ["default", "nolook", "theme"]) all.set(`${scen.id}|${mode}|${look}`, await take(scen, look === "default" ? null : look, mode));
  const get = (scen, mode, look) => all.get(`${scen}|${mode}|${look}`);
  if (errors.length) throw new Error(`the gallery page threw: ${errors[0]}`);

  for (const mode of MODES) {
    const t = get("normal", mode, "theme");
    const d = get("normal", mode, "default");
    const w = WANT[mode];
    check(`${mode}: the look is on the root with its marks`, typeof t.lookAttr === "string" && t.lookAttr.length > 0 && d.lookAttr === null, `theme ${JSON.stringify(t.lookAttr)}, default ${JSON.stringify(d.lookAttr)}`);
    same(`${mode}: segmented track radius`, t.segTrack, "999px");
    same(`${mode}: segmented thumb radius`, t.segThumb, "999px");
    same(`${mode}: segmented thumb background`, t.segThumbBg, w.thumb);
    same(`${mode}: selected tab is a pill`, t.tab, "999px");
    same(`${mode}: check box is a circle`, t["check-off"].radius, "50%");
    same(`${mode}: unchecked check box has a dashed border`, t["check-off"].style, "dashed");
    same(`${mode}: checked check box has a dashed (transparent) border`, t["check-on"].style, "dashed");
    same(`${mode}: field radius`, t.field.radius, "34px");
    check(`${mode}: field box-shadow holds the ring`, t.field.shadow.includes(w.ring), t.field.shadow);
    same(`${mode}: selected row background`, t.rowSel, w.rowSel);
    same(`${mode}: tile in the selected row`, t.rowSelTile, w.rowSelTile);
    same(`${mode}: hovered row background`, t.rowHover, w.rowHover);
    check(`${mode}: chip has a box-shadow`, t.chip !== "none" && t.chip !== d.chip, `${t.chip} (default ${d.chip})`);
    check(`${mode}: the kit tile accent is themed`, t.tileAccent.bg !== d.tileAccent.bg && t.tileAccent.shadow !== "none", `${JSON.stringify(t.tileAccent)} (default ${JSON.stringify(d.tileAccent)})`);
    same(`${mode}: the kit group is themed`, [t.group.radius, t.group.bg !== d.group.bg], ["26px", true]);
    // Floating surfaces: the popover fill, radius and elevation, the dialog radius, and the dialog's shadow is the popover's.
    for (const k of ["menu", "collab", "metric"]) {
      same(`${mode}: the ${k} popover is drawn on the theme's popover fill`, t[k].bg, w.pop);
      same(`${mode}: the ${k} popover radius`, t[k].radius, "16px");
      check(`${mode}: the ${k} popover shadow holds the ring and the drop shadow`, t[k].shadow.includes(w.popRing) && t[k].shadow.includes("0px 12px 32px 0px"), t[k].shadow);
      check(`${mode}: the ${k} popover differs from the default look's in radius and shadow`, t[k].radius !== d[k].radius && t[k].shadow !== d[k].shadow, `${JSON.stringify(t[k])} (default ${JSON.stringify(d[k])})`);
    }
    for (const k of ["dialog", "sheet"]) {
      same(`${mode}: the ${k} radius`, t[k].radius, "26px");
      same(`${mode}: the ${k} shadow is the popover's`, t[k].shadow, t.metric.shadow);
    }
    check(`${mode}: the menu keeps the material rim before the popover shadow`, t.menu.shadow.endsWith(t.metric.shadow) && t.menu.shadow.length > t.metric.shadow.length, t.menu.shadow);
    same(`${mode}: a toast is not a popover and is unthemed`, t.toast, get("normal", mode, "nolook").toast);
    same(`${mode}: a toast keeps the default look's radius and shadow`, [t.toast.radius, t.toast.shadow], [d.toast.radius, d.toast.shadow]);
    // Inert fixtures: a plain element is not drawn by the look (section 10 item 16).
    same(`${mode}: a plain data-tone="accent" element is unthemed`, t.inertTone, d.inertTone);
    // The group fixture fills with `--fill`, a colour token the pack tints in its own ink (themePack.ts `overlays`). So the look
    // is judged against the same theme without its look, and the shape the look could have drawn against the default's.
    same(`${mode}: a plain element styled like a group is unthemed`, t.inertGroup, get("normal", mode, "nolook").inertGroup);
    same(`${mode}: a plain element styled like a group keeps the default shape`, [t.inertGroup.radius, t.inertGroup.shadow], [d.inertGroup.radius, d.inertGroup.shadow]);
    // Textarea clamp: a consumer's one-class radius loses to the clamp; a single-line field draws the field radius.
    same(`${mode}: a textarea with a consumer radius is clamped`, [d.area, t.area], ["40px", "16px"]);
    same(`${mode}: a single-line .inp draws the field radius`, t.single, "34px");
  }

  // Under contrast-more the look is off. Every cell equals the same theme's with no look at all (its own colours stay: they are
  // tokens, not the look), and the cells the look draws as shape (radii, borders, sizes) equal the default look's.
  const SHAPE = (r) => [r.segTrack, r.segThumb, r.tab, ["check-off", "check-on", "radio-off", "radio-on"].map((k) => r[k]), r.field.radius, r.single, r.area, r.tile.radius, r.group.radius, r.menu.radius, r.collab.radius, r.metric.radius, r.dialog.radius, r.sheet.radius, r.inertTone.radius];
  for (const scen of ["contrast-more", "contrast-more, coarse"]) {
    for (const mode of MODES) {
      const t = get(scen, mode, "theme");
      const n = get(scen, mode, "nolook");
      const d = get(scen, mode, "default");
      const { lookAttr, ...theirs } = t;
      const { lookAttr: none, ...ours } = n;
      check(`${scen}, ${mode}: the look is on the shell page and every rule that reads it is off`, typeof lookAttr === "string" && lookAttr.length > 0, JSON.stringify(lookAttr));
      check(`${scen}, ${mode}: every cell equals the theme's without its look`, JSON.stringify(theirs) === JSON.stringify(ours), `${JSON.stringify(theirs)} vs ${JSON.stringify(ours)}`);
      same(`${scen}, ${mode}: radii, borders and sizes equal the default look's`, SHAPE(t), SHAPE(d));
    }
  }

  // Forced colours: no additive rule applies; the hooked radius slots still do (spec 4.4).
  for (const scen of ["forced-colors", "forced-colors, coarse"]) {
    for (const mode of MODES) {
      const t = get(scen, mode, "theme");
      const n = get(scen, mode, "nolook");
      same(`${scen}, ${mode}: the check box is drawn as without the look`, [t["check-off"], t["check-on"]], [n["check-off"], n["check-on"]]);
      same(`${scen}, ${mode}: the tab is drawn as without the look`, t.tab, n.tab);
      same(`${scen}, ${mode}: the hooked field radius still applies`, t.field.radius, "34px");
      same(`${scen}, ${mode}: the hooked segmented radius still applies`, [t.segTrack, t.segThumb], ["999px", "999px"]);
      same(`${scen}, ${mode}: the hooked popover and dialog radii still apply`, [t.menu.radius, t.metric.radius, t.dialog.radius, t.sheet.radius], ["16px", "16px", "26px", "26px"]);
    }
  }

  // The boxes keep their size (A9): checked and unchecked, light and dark, fine and coarse, normal, forced colours, contrast-more.
  // 16x16 (20x20 coarse); under forced colours the kit's own 1px ButtonText border makes it 18x18 (22x22), as without any look.
  const BOXES = ["check-off", "check-on", "radio-off", "radio-on"];
  for (const scen of SCENARIOS) {
    for (const mode of MODES) {
      const t = get(scen.id, mode, "theme");
      const d = get(scen.id, mode, "default");
      const forced = scen.media.some((m) => m.name === "forced-colors");
      const coarse = scen.attrs["data-pointer"] === "coarse";
      const want = forced ? (coarse ? "22x22" : "18x18") : coarse ? SIZE.coarse : SIZE.fine;
      same(`box size ${want}: ${scen.id}, ${mode}`, BOXES.map((k) => t[k].size), BOXES.map(() => want));
      same(`box size equals the default look's: ${scen.id}, ${mode}`, BOXES.map((k) => t[k].size), BOXES.map((k) => d[k].size));
    }
  }

  // A look with a field radius and no mark: data-look is present and empty, and the textarea is still clamped.
  for (const mode of MODES) {
    const scen = SCENARIOS[0];
    await cdp.send("Emulation.setEmulatedMedia", { media: "", features: scen.media });
    const r = await page.evaluate(([dark, attrs]) => window.__e2e.run("bare", dark, attrs), [mode === "dark", scen.attrs]);
    same(`${mode}: a look with no mark writes an empty data-look`, r.lookAttr, "");
    same(`${mode}: the textarea is clamped to 16px, a single-line field is 34px`, [r.area, r.single], ["16px", "34px"]);
    const d = get("normal", mode, "default");
    // The fills are the theme's own tokens (--pop is tinted by the pack), so the radius and the shadow are compared.
    const shape = (x) => [x.menu, x.collab, x.metric, x.dialog, x.sheet].map((c) => [c.radius, c.shadow]);
    same(`${mode}: a look that sets no popover and no dialog slot leaves their radius and shadow as the default look draws them`, shape(r), shape(d));
  }
} catch (e) {
  failures++;
  console.log(`FAIL the gallery did not run: ${e instanceof Error ? e.stack : e}`);
} finally {
  await browser?.close().catch(() => {});
  cleanup();
}
console.log(failures ? `\n${failures} failure(s)` : "\nthe look gallery passed");
process.exit(failures ? 1 : 0);
