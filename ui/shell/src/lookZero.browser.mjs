// The zero-change gate for theme format 2, in a real browser (plan P0b, spec 9.1 Z3).
//
// It proves the kit draws what it drew before: the kit gallery is rendered by the merge-base kit (a detached worktree of
// `git merge-base HEAD origin/main`, components and CSS together) and by this working tree's kit, in the same Chrome run, and
// the two are compared by computed style and bounding box. There is no stored golden: fonts and rendering differ between
// machines, so the reference is built fresh every time.
//
//   - When there is nothing to compare. Once a branch is on main, the merge-base is HEAD, and with an unmodified tree both sides
//     are the same sources. The gate then says so, makes no comparison, prints no "ok" for one, and ends with "compared nothing"
//     (still exit 0 when its own checks hold). The mutation checks still run: they prove the gate can see a change. A working
//     tree with uncommitted changes in the compared sources is not "the same": it is compared with HEAD as usual.
//     LOOK_ADOPTION_BASE (as in tools/check-look-adoption.mjs) names the base commit itself, instead of the merge-base.
//
//   - Two trees. The merge-base worktree gets `node_modules` mirrored from this tree (the workspace links stay inside the
//     worktree, so `@mini/kit` there is the OLD kit), and its own Vite server; this tree is served by the harness's server.
//   - One gallery spec, rendered twice: ROWS below, in `div[data-gallery-key]`, the first element child compared. Each tree
//     gets a temporary `ui/shell/.look-gallery/` that imports `@mini/kit` and `state/themePack` from its own tree.
//   - Covered: the default look and the nine themes, light and dark; rest, hover and focus (CDP CSS.forcePseudoState, set once
//     on every node of a state's copy of the gallery); `::placeholder`; the liquid material; forced colours and
//     `prefers-contrast: more` (Emulation.setEmulatedMedia, with data-contrast="more"); a coarse pointer. Transitions are off.
//   - One deliberate difference is expected, and only one: the liquid table header's fill, tinted by commit 6ff8a1787 (see
//     TINT_EXPECTED). It applies only while the base kit has no --mat-rgb, and the gate fails if it is not seen.
//   - Three mutation checks run on a temporary copy of this tree and each must be reported as a difference, so the gate is
//     known to be able to fail.
//
// Run through the shared harness: `pnpm --filter @mini/shell test:browser` (needs Chrome, CHROME_PATH).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const BASE = process.env.TEST_BASE_URL;
const SHELL = fileURLToPath(new URL("../", import.meta.url)); // ui/shell/
const ROOT = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: SHELL, encoding: "utf8" }).trim();
const GALLERY_DIR = ".look-gallery";
const LIMIT_MS = 45000;
/** What the two sides are built from: the gallery's sources and the files the mutation phase copies over the reference tree. */
const COMPARED_SOURCES = ["ui/kit/src", "ui/shell/src", "sdk/js/src", "sdk/js/package.json", "ui/kit/package.json", "ui/shell/package.json", "ui/shell/vite.config.ts"];
const started = Date.now();

let failures = 0;
const check = (name, ok, why) => {
  if (ok) console.log(`ok   ${name}`);
  else { failures++; console.log(`FAIL ${name}: ${why}`); }
};

/** The nine themes by id, as the shell has them, then the default look (no pack). */
const NINE = ["night", "shapes", "spine", "pearl", "dial", "pencil", "poster", "matte", "tint"];
/** Each scenario sets root attributes and media emulation before a pack is drawn. */
const SCENARIOS = [
  { id: "normal", attrs: {}, media: [] },
  { id: "liquid", attrs: { "data-material": "liquid" }, media: [] },
  { id: "forced-colors", attrs: {}, media: [{ name: "forced-colors", value: "active" }] },
  { id: "contrast-more", attrs: { "data-contrast": "more" }, media: [{ name: "prefers-contrast", value: "more" }] },
  { id: "coarse-pointer", attrs: { "data-pointer": "coarse" }, media: [{ name: "pointer", value: "coarse" }] },
];
const MODES = ["light", "dark"];
const STATES = ["rest", "hover", "focus"];
const FORCED = { hover: ["hover"], focus: ["focus", "focus-visible"] };

/**
 * The gallery spec. `html` rows hold raw markup (the segmented pre-measure fallback, which has no wrapper component, and the
 * caption class). `parts` are descendant selectors recorded as well as the first element child. `since: "new"` marks a cell
 * a later phase adds (or one using a prop only the new kit reads): it is not compared, and a note says when it is absent.
 */
const ROWS = [
  { key: "btn.default", component: "Button", props: { children: "Button" } },
  { key: "btn.primary", component: "Button", props: { kind: "primary", children: "Primary" } },
  { key: "btn.primary.sm", component: "Button", props: { kind: "primary", size: "sm", children: "Primary" } },
  { key: "btn.primary.lg", component: "Button", props: { kind: "primary", size: "lg", children: "Primary" } },
  { key: "btn.ghost", component: "Button", props: { kind: "ghost", children: "Ghost" } },
  { key: "btn.danger", component: "Button", props: { kind: "danger", children: "Danger" } },
  { key: "btn.sm", component: "Button", props: { size: "sm", children: "Small" } },
  { key: "btn.lg", component: "Button", props: { size: "lg", children: "Large" } },
  { key: "btn.disabled", component: "Button", props: { disabled: true, children: "Disabled" } },
  { key: "field", component: "Field", props: { ariaLabel: "Name", value: "", placeholder: "Placeholder" }, parts: ["input"] },
  { key: "field.value", component: "Field", props: { ariaLabel: "Name", value: "Some text" }, parts: ["input"] },
  { key: "field.error", component: "Field", props: { label: "Name", value: "x", error: "Too short" }, parts: ["input"] },
  { key: "textarea", component: "TextArea", props: { ariaLabel: "Notes", value: "", placeholder: "Placeholder", rows: 3 }, parts: ["textarea"] },
  { key: "checkbox.off", component: "Checkbox", props: { checked: false, label: "Unchecked" }, parts: [".box"] },
  { key: "checkbox.on", component: "Checkbox", props: { checked: true, label: "Checked" }, parts: [".box"] },
  { key: "checkbox.disabled", component: "Checkbox", props: { checked: true, disabled: true, label: "Disabled" }, parts: [".box"] },
  { key: "radio.off", component: "Radio", props: { checked: false, label: "Off", name: "r" } },
  { key: "radio.on", component: "Radio", props: { checked: true, label: "On", name: "r" } },
  { key: "seg", component: "Segmented", props: { items: [{ value: "a", label: "One" }, { value: "b", label: "Two" }, { value: "c", label: "Three" }], value: "b" }, parts: [".thumb", 'button[aria-selected="true"]'] },
  { key: "seg.fallback", component: "html", props: { html: '<div class="mini-seg" role="tablist"><button type="button" role="tab" aria-selected="true" style="background:var(--raised);box-shadow:var(--pill-shadow)">One</button><button type="button" role="tab" aria-selected="false">Two</button></div>' }, parts: ['button[aria-selected="true"]'] },
  { key: "tabs", component: "Tabs", props: { items: [{ value: "a", label: "One" }, { value: "b", label: "Two" }], value: "a" }, parts: ['button[aria-selected="true"]', ".bar"] },
  { key: "row.rest", component: "ListRow", props: { title: "Row", sub: "Sub line", role: "option", onClick: true } },
  { key: "row.selected", component: "ListRow", props: { title: "Row", sub: "Sub line", role: "option", selected: true, onClick: true } },
  { key: "row.disabled", component: "ListRow", props: { title: "Row", sub: "Sub line", role: "option", disabled: true, onClick: true } },
  { key: "chip.neutral", component: "Chip", props: { children: "Chip" } },
  ...["ok", "agent", "warn", "danger", "progress", "private"].map((tone) => ({ key: `chip.${tone}`, component: "Chip", props: { tone, children: tone } })),
  { key: "chip.pressed", component: "Chip", props: { children: "Pressed", pressed: true, onClick: true } },
  { key: "tile", component: "Tile", props: { icon: "star" } },
  { key: "tile.accent", component: "Tile", props: { icon: "star", tone: "accent" }, since: "new" },
  ...["neutral", "ok", "warn", "danger", "agent"].map((kind) => ({ key: `badge.${kind}`, component: "Badge", props: { kind, children: kind } })),
  { key: "group", component: "Group", props: { children: "Group" }, since: "new" },
  { key: "card", component: "Card", props: { children: "Card" } },
  { key: "card.selected", component: "Card", props: { children: "Card", selected: true } },
  { key: "table", component: "Table", props: { table: true, rows: [{ a: "One", b: "1" }, { a: "Two", b: "2" }] }, parts: ["th", "td"] },
  { key: "caption", component: "html", props: { html: '<div class="cap">Caption</div>' } },
  { key: "section", component: "Section", props: { title: "Section", children: "Body" }, parts: ["h3"] },
];

const PROPS = ["background-color", "border-radius", "box-shadow", "color", "font-weight", "text-transform", "letter-spacing", "border-top-width", "outline"];

/** The page each tree serves: mounts the three state copies of the gallery, draws a look, dumps what the spec lists. */
function entrySource() {
  return `import { h, render } from "preact";
import * as kit from "@mini/kit";
import { BUILTIN_PACKS, applyThemePack } from "../src/state/themePack.ts";

const ROWS = ${JSON.stringify(ROWS)};
const NINE = ${JSON.stringify(NINE)};
const PROPS = ${JSON.stringify(PROPS)};
const STATES = ${JSON.stringify(STATES)};
const noop = () => {};

function adapt(row) {
  const p = { onChange: noop, ...row.props };
  if (p.onClick) p.onClick = noop;
  if (p.table) {
    delete p.table;
    p.columns = [{ key: "a", title: "Name", render: (r) => r.a }, { key: "b", title: "Size", align: "right", render: (r) => r.b }];
  }
  return p;
}
function fill(wrapper, row) {
  if (row.component === "html") { wrapper.innerHTML = row.props.html; return; }
  const C = kit[row.component];
  if (typeof C === "function") render(h(C, adapt(row)), wrapper);
}
const px = (n) => Math.round(n * 100) / 100;
function read(el, pseudo) {
  const cs = getComputedStyle(el, pseudo);
  const o = {};
  for (const p of PROPS) o[p] = cs.getPropertyValue(p);
  if (!pseudo) { const r = el.getBoundingClientRect(); o.width = px(r.width); o.height = px(r.height); }
  return o;
}
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

window.__gallery = {
  ids: NINE.filter((id) => BUILTIN_PACKS.find((p) => p.id === id)),
  async mount() {
    const host = document.getElementById("g");
    for (const state of STATES) {
      const box = document.createElement("div");
      box.dataset.state = state;
      box.style.cssText = "width:380px;padding:8px";
      for (const row of ROWS) {
        const wrapper = document.createElement("div");
        wrapper.dataset.galleryKey = row.key;
        wrapper.style.cssText = "width:360px;margin:6px 0";
        fill(wrapper, row);
        box.appendChild(wrapper);
      }
      host.appendChild(box);
    }
    await frames();
    return true;
  },
  draw(id, dark, attrs) {
    const root = document.documentElement;
    for (const a of ["data-material", "data-contrast", "data-pointer"]) root.removeAttribute(a);
    for (const [k, v] of Object.entries(attrs)) root.setAttribute(k, v);
    applyThemePack(id ? BUILTIN_PACKS.find((p) => p.id === id) : null);
    root.classList.toggle("dark", dark);
  },
  dump() {
    const out = {};
    for (const box of document.querySelectorAll("[data-state]")) {
      for (const wrapper of box.children) {
        const row = ROWS.find((r) => r.key === wrapper.dataset.galleryKey);
        const first = wrapper.firstElementChild;
        const cell = first ? { el: read(first), parts: {} } : null;
        if (cell) {
          const ph = first.matches("[placeholder]") ? first : first.querySelector("[placeholder]");
          if (ph) cell.parts["::placeholder"] = read(ph, "::placeholder");
          for (const sel of row.parts || []) { const el = first.querySelector(sel); cell.parts[sel] = el ? read(el) : null; }
        }
        out[box.dataset.state + "|" + row.key] = cell;
      }
    }
    return out;
  },
  async run(id, dark, attrs) { this.draw(id, dark, attrs); await frames(); return this.dump(); },
};
`;
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>look gallery</title></head><body><div id="g"></div><script type="module" src="./entry.js"></script></body></html>\n`;

function writeGallery(shellDir) {
  const dir = join(shellDir, GALLERY_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), PAGE);
  writeFileSync(join(dir, "entry.js"), entrySource());
}

const freePort = () => new Promise((ok, no) => {
  const s = createNetServer();
  s.once("error", no);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); });
});

/** A Vite server rooted at another tree's `ui/shell`. Its files are reached through links into this tree's node_modules. */
async function serveTree(treeRoot) {
  const port = await freePort();
  const server = await createServer({
    root: join(treeRoot, "ui", "shell"),
    configFile: join(treeRoot, "ui", "shell", "vite.config.ts"),
    clearScreen: false,
    logLevel: "error",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: "127.0.0.1", port, strictPort: true, hmr: false, watch: null, fs: { strict: false } },
  });
  await server.listen();
  return { server, base: `http://127.0.0.1:${port}` };
}

/** Mirror a node_modules into the worktree. Links into the workspace stay relative so they resolve inside the worktree. */
function mirrorModules(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const e of readdirSync(src, { withFileTypes: true })) {
    if (e.name === ".vite") continue;
    const s = join(src, e.name);
    const d = join(dst, e.name);
    if (e.isSymbolicLink()) {
      const target = readlinkSync(s);
      const abs = resolve(src, target);
      const inWorkspace = abs.startsWith(ROOT + sep) && !abs.includes(`${sep}node_modules${sep}`);
      symlinkSync(inWorkspace ? target : realpathSync(s), d);
    } else if (e.isDirectory() && e.name.startsWith("@")) mirrorModules(s, d);
    else symlinkSync(s, d);
  }
}
function linkModules(wt) {
  const dirs = new Set(["."]);
  for (const f of execFileSync("git", ["ls-files", "ui/*package.json", "sdk/*package.json"], { cwd: ROOT, encoding: "utf8" }).split("\n")) if (f) dirs.add(dirname(f));
  for (const d of dirs) if (existsSync(join(ROOT, d, "node_modules"))) mirrorModules(join(ROOT, d, "node_modules"), join(wt, d, "node_modules"));
}

/** Render the gallery on one tree and collect every dump: `scenario|look|mode` to `{ "state|key": cell }`. */
async function collect(browser, base, plan) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${base}/${GALLERY_DIR}/index.html`);
    await page.waitForFunction(() => window.__gallery, undefined, { timeout: 30000 });
    await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
    const ids = await page.evaluate(() => window.__gallery.ids);
    await page.evaluate(() => window.__gallery.mount());
    const cdp = await context.newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    for (const [state, classes] of Object.entries(FORCED)) {
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-state="${state}"]` });
      const all = await cdp.send("DOM.querySelectorAll", { nodeId, selector: "*" });
      for (const id of [nodeId, ...all.nodeIds]) await cdp.send("CSS.forcePseudoState", { nodeId: id, forcedPseudoClasses: classes });
    }
    const dumps = new Map();
    for (const scen of SCENARIOS.filter((s) => plan.scenarios.includes(s.id))) {
      await cdp.send("Emulation.setEmulatedMedia", { media: "", features: scen.media });
      for (const look of plan.looks(ids)) {
        for (const mode of plan.modes) {
          dumps.set(`${scen.id}|${look ?? "default"}|${mode}`, await page.evaluate(([l, dark, attrs]) => window.__gallery.run(l, dark, attrs), [look, mode === "dark", scen.attrs]));
        }
      }
    }
    if (errors.length) throw new Error(`the gallery page threw: ${errors[0]}`);
    return { ids, dumps };
  } finally {
    await context.close();
  }
}

/** A row that drew nothing at the merge-base (or a part that matched nothing) would be skipped silently by the comparison: report it. */
function drewNothing(ref) {
  for (const [set, dump] of ref.dumps) {
    for (const [cellKey, cell] of Object.entries(dump)) {
      const key = cellKey.split("|")[1];
      if (ROWS.find((r) => r.key === key)?.since === "new") continue;
      if (cell === null) return `${set} ${cellKey}: the row drew nothing at the merge-base`;
      for (const [part, p] of Object.entries(cell.parts)) if (p === null) return `${set} ${cellKey}: the part ${part} was not found at the merge-base`;
    }
  }
  return null;
}

/**
 * The one deliberate change this branch makes to the default drawing (commit 6ff8a1787, "tint the glass materials from the
 * pack's popover surface"): under the liquid material the table header's fill is the chrome material, which is now mixed from
 * the pack's --mat-rgb. It is expected ONLY while the base kit has no --mat-rgb token (so it ends by itself once the base has
 * the tint), ONLY for this scenario, row, part and property, and the gate fails if the expected difference is not seen
 * (a stale entry). Every other difference, in this cell or any other, still fails. Used only for the base comparison: the
 * mutation checks stay exact.
 */
const TINT_EXPECTED = { commit: "6ff8a1787", scenario: "liquid", row: "table", part: "th", prop: "background-color" };
const tintExpected = (set, cellKey, part, prop) =>
  set.split("|")[0] === TINT_EXPECTED.scenario && cellKey.split("|")[1] === TINT_EXPECTED.row && part === TINT_EXPECTED.part && prop === TINT_EXPECTED.prop;

/** The first difference between two collections, or null: cell key, property, both values. `expected` (optional) is a predicate for deliberate differences; `seen.count` counts those skipped. */
function firstDifference(ref, now, partial = false, expected = null, seen = { count: 0 }) {
  for (const [set, refDump] of ref.dumps) {
    const nowDump = now.dumps.get(set);
    if (!nowDump && partial) continue; // a mutation run draws only some sets; the full run must draw them all
    for (const [cellKey, refCell] of Object.entries(refDump)) {
      const key = cellKey.split("|")[1];
      if (refCell === null || ROWS.find((r) => r.key === key)?.since === "new") continue; // not at the merge-base: nothing to compare
      const cell = nowDump?.[cellKey];
      if (!cell) return `${set} ${cellKey}: the cell exists at the merge-base and is missing now`;
      const sides = [["", refCell.el, cell.el], ...Object.keys(refCell.parts).map((p) => [p, refCell.parts[p], cell.parts[p]])];
      for (const [part, a, b] of sides) {
        if (a === null) continue;
        if (!b) return `${set} ${cellKey} ${part}: the part exists at the merge-base and is missing now`;
        for (const prop of Object.keys(a)) if (a[prop] !== b[prop]) {
          if (expected?.(set, cellKey, part, prop)) { seen.count++; continue; }
          return `${set} ${cellKey} ${part} ${prop}: merge-base ${JSON.stringify(a[prop])}, now ${JSON.stringify(b[prop])}`;
        }
      }
    }
  }
  return null;
}

/** Each mutation edits a copy of the new side and must make the gate see a difference. */
const MUTATIONS = [
  {
    name: "an inline style on a Checkbox",
    file: "ui/kit/src/components.tsx",
    edit(src) {
      const at = src.indexOf("export function Checkbox");
      const label = at < 0 ? -1 : src.indexOf("<label", at);
      if (label < 0) return null;
      const end = src.indexOf(">", label);
      const open = src.indexOf("style={{", label);
      if (open >= 0 && open < end) return `${src.slice(0, open + 8)} border: "1px solid red",${src.slice(open + 8)}`;
      return `${src.slice(0, label + 6)} style={{ border: "1px solid red" }}${src.slice(label + 6)}`;
    },
  },
  {
    name: "a changed .btn:hover box-shadow",
    file: "ui/kit/src/tokens.css",
    edit: (src) => `${src}\n.btn:hover { box-shadow: 0 0 0 3px #ff00ff !important; }\n`,
  },
  {
    name: "a changed #26262b dark thumb colour",
    file: "ui/kit/src/tokens.css",
    edit(src) {
      const lines = src.split("\n");
      const i = lines.findIndex((l) => l.includes("#26262b") && l.includes(".mini-seg .thumb"));
      if (i < 0) return null;
      lines[i] = lines[i].replace("#26262b", "#26272c");
      return lines.join("\n");
    },
  },
  {
    name: "a changed Section title weight",
    file: "ui/kit/src/components.tsx",
    edit(src) {
      const from = 'fontSize: "var(--fs-title)", fontWeight: 650, lineHeight: 1.3';
      return src.includes(from) ? src.replace(from, from.replace("650", "700")) : null;
    },
  },
  // A control: a change that draws the same must NOT be reported as a difference.
  { name: "a harmless comment", file: "ui/kit/src/tokens.css", edit: (src) => `${src}\n/* nothing */\n`, harmless: true },
];

const FULL = { scenarios: SCENARIOS.map((s) => s.id), looks: (ids) => [null, ...ids], modes: MODES };
const MUTATION_PLAN = { scenarios: ["normal"], looks: () => [null], modes: MODES };

// ---------------------------------------------------------------------------------------------------------------------

if (!BASE) throw new Error("TEST_BASE_URL is missing: run this through apps/editor/test/run-browser.mjs");
if (!process.env.CHROME_PATH) throw new Error("Set CHROME_PATH to a Chromium executable");

let treeDir = null;
let worktree = null;
const cleanup = () => {
  rmSync(join(SHELL, GALLERY_DIR), { recursive: true, force: true });
  if (worktree) {
    try { execFileSync("git", ["worktree", "remove", "--force", worktree], { cwd: ROOT, stdio: "ignore" }); } catch { /* removed below */ }
    try { execFileSync("git", ["worktree", "prune"], { cwd: ROOT, stdio: "ignore" }); } catch { /* nothing to prune */ }
    worktree = null;
  }
  if (treeDir) { rmSync(treeDir, { recursive: true, force: true }); treeDir = null; }
};
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { cleanup(); process.exit(1); });

let browser;
let refServer;
let compared = false;
try {
  let mergeBase;
  const override = process.env.LOOK_ADOPTION_BASE;
  if (override) mergeBase = execFileSync("git", ["rev-parse", "--verify", `${override}^{commit}`], { cwd: ROOT, encoding: "utf8" }).trim();
  else for (const ref of ["origin/main", "main"]) {
    try { mergeBase = execFileSync("git", ["merge-base", "HEAD", ref], { cwd: ROOT, encoding: "utf8" }).trim(); break; } catch { /* try the next */ }
  }
  if (!mergeBase) throw new Error("no merge-base with origin/main or main");
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const sameCommit = mergeBase === head;
  // Both sides are the same sources only when nothing the gallery is built from differs from HEAD (tracked or untracked).
  const changed = sameCommit ? execFileSync("git", ["status", "--porcelain", "--untracked-files=all", "--", ...COMPARED_SOURCES], { cwd: ROOT, encoding: "utf8" }).trim() : "";
  const nothingToCompare = sameCommit && changed === "";
  if (nothingToCompare) console.log(`note  nothing to compare: the merge-base is HEAD (${head.slice(0, 9)}) and ${COMPARED_SOURCES.join(", ")} are unmodified, so both sides are the same sources. The kit-versus-merge-base checks are NOT made; only the gate's own checks run.`);
  else if (sameCommit) console.log(`note  the merge-base is HEAD (${head.slice(0, 9)}), but the working tree has uncommitted changes in the compared sources: comparing the tree with HEAD`);

  treeDir = mkdtempSync(join(tmpdir(), "look-zero-"));
  worktree = join(treeDir, "base");
  execFileSync("git", ["worktree", "add", "--detach", worktree, mergeBase], { cwd: ROOT, stdio: "ignore" });
  linkModules(worktree);
  writeGallery(join(worktree, "ui", "shell"));
  writeGallery(SHELL);
  refServer = await serveTree(worktree);

  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const ref = await collect(browser, refServer.base, FULL);
  await refServer.server.close();
  refServer = null;
  const empty = drewNothing(ref);
  if (nothingToCompare) {
    // The reference is only the fixed point the mutation checks are measured against: check it is a usable one, and claim nothing more.
    check("the reference gallery lists the nine themes", ref.ids.length === NINE.length, `listed ${JSON.stringify(ref.ids)}`);
    check("the reference gallery draws every row and part", empty === null, empty ?? "");
  } else {
    const now = await collect(browser, BASE, FULL);
    check("both sides list the same themes", JSON.stringify(ref.ids) === JSON.stringify(now.ids) && ref.ids.length === NINE.length, `merge-base ${JSON.stringify(ref.ids)}, now ${JSON.stringify(now.ids)}`);
    check("every row and part draws at the merge-base", empty === null, empty ?? "");
    const tintActive = !readFileSync(join(worktree, "ui", "kit", "src", "tokens.css"), "utf8").includes("--mat-rgb");
    const tintSeen = { count: 0 };
    const diff = firstDifference(ref, now, false, tintActive ? tintExpected : null, tintSeen);
    check(`the kit gallery draws the same as at ${mergeBase.slice(0, 9)} (${SCENARIOS.length} scenarios, ${NINE.length + 1} looks, light and dark)${tintActive ? ` apart from the liquid table-header tint of ${TINT_EXPECTED.commit}` : ""}`, diff === null, diff ?? "");
    if (tintActive) {
      check(`the expected tint of ${TINT_EXPECTED.commit} is drawn (the exemption is not stale)`, tintSeen.count > 0, "the base has no --mat-rgb but the liquid table header did not change: remove TINT_EXPECTED");
      if (tintSeen.count > 0) console.log(`note  ${tintSeen.count} liquid table-header fills differ by the tint of ${TINT_EXPECTED.commit}, as expected; nothing else differs`);
    }
    const pending = ROWS.filter((r) => r.since === "new" && !now.dumps.get("normal|default|light")?.[`rest|${r.key}`]).map((r) => r.key);
    if (pending.length) console.log(`note  cells a later phase adds, not drawn yet: ${pending.join(", ")}`);
  }
  compared = !nothingToCompare;

  // The mutation checks: the new side, copied over the merge-base worktree (which is no longer needed), then edited.
  for (const dir of ["ui/kit/src", "ui/shell/src", "sdk/js/src"]) {
    rmSync(join(worktree, dir), { recursive: true, force: true });
    cpSync(join(ROOT, dir), join(worktree, dir), { recursive: true });
  }
  for (const file of ["sdk/js/package.json", "ui/kit/package.json", "ui/shell/package.json", "ui/shell/vite.config.ts"]) cpSync(join(ROOT, file), join(worktree, file));
  const pristine = new Map();
  for (const m of MUTATIONS) {
    const file = join(worktree, m.file);
    if (!pristine.has(m.file)) pristine.set(m.file, readFileSync(file, "utf8"));
    const edited = m.edit(pristine.get(m.file));
    if (edited === null) { check(`mutation: ${m.name}`, false, `the gate cannot find where to make this change in ${m.file}; update MUTATIONS`); continue; }
    writeFileSync(file, edited);
    const { server, base } = await serveTree(worktree);
    try {
      const mutant = await collect(browser, base, MUTATION_PLAN);
      const seen = firstDifference(ref, mutant, true);
      if (m.harmless) check(`control is not flagged: ${m.name}`, seen === null, seen ?? "");
      else check(`mutation is caught: ${m.name}`, seen !== null, "the gate passed with the change in place");
      if (seen && !m.harmless) console.log(`      (${seen})`);
    } finally {
      await server.close();
      writeFileSync(file, pristine.get(m.file));
    }
  }
} catch (e) {
  failures++;
  console.log(`FAIL the look gate did not run: ${e instanceof Error ? e.stack : e}`);
} finally {
  await refServer?.server.close().catch(() => {});
  await browser?.close().catch(() => {});
  cleanup();
}
const elapsed = Date.now() - started;
check(`the gate finished in under ${LIMIT_MS / 1000}s`, elapsed < LIMIT_MS, `${Math.round(elapsed / 1000)}s: split the themes into groups run as separate files`);
if (failures) console.log(`\n${failures} failure(s)`);
else if (compared) console.log("\nthe look gate passed");
else console.log("\nthe look gate compared nothing: the merge-base is HEAD with an unmodified tree, so there was no change to check. Its own checks (reference gallery, mutations) passed. This is not a pass for the kit.");
process.exit(failures ? 1 : 0);
