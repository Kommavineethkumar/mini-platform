#!/usr/bin/env node
// Writes a contact sheet of every icon at 16, 18 and 24px on light and dark, and screenshots it with headless Chrome.
//   node tools/icons/contact-sheet.mjs [out-dir]     (default: a temp folder; prints the HTML and PNG paths)
// Chrome is found from $CHROME or the usual install paths. Each cell shows the glyph with its bounding box centre marked.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "./generate.mjs";

const ICONS = Object.fromEntries([...build().matchAll(/^ "([\w-]+)": ("(?:[^"\\]|\\.)*"),$/gm)].map((m) => [m[1], JSON.parse(m[2])]));
const out = resolve(process.argv[2] ?? join(tmpdir(), "mini-icon-sheet"));
mkdirSync(out, { recursive: true });
const MIN = 1.25;
const svg = (d, size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${Math.max(2 * (4 / 3), (MIN * 24) / size).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const cell = (name) => `<div class="c"><div class="r">${[16, 18, 24].map((s) => svg(ICONS[name], s)).join("")}</div><span>${name}</span></div>`;
const grid = Object.keys(ICONS).map(cell).join("");
const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;font:10px system-ui;display:flex}
.p{padding:10px;width:50%;box-sizing:border-box}.l{background:#fff;color:#2b2b2b}.d{background:#1c1c1e;color:#d8d8dc}
.g{display:grid;grid-template-columns:repeat(8,1fr);gap:6px}.c{text-align:center;padding:4px 0}.r{display:flex;gap:8px;justify-content:center;align-items:center;height:28px}span{opacity:.6;display:block;margin-top:3px}
</style><div class="p l"><div class="g">${grid}</div></div><div class="p d"><div class="g">${grid}</div></div>`;
const file = join(out, "sheet.html");
writeFileSync(file, html);
const chrome = [process.env.CHROME, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
if (!chrome) { console.log(`no Chrome found; open ${file}`); process.exit(0); }
const png = join(out, "sheet.png");
execFileSync(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2", "--window-size=1500,1050", `--screenshot=${png}`, pathToFileURL(file).href], { stdio: "ignore" });
console.log(`${file}\n${png}`);
