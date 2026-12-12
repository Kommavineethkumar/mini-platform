#!/usr/bin/env node
// Captures the host-free lab pages (kit gallery, shell band, shell widgets) over the matrix into PNGs and a manifest.
//
//   node tools/shots/capture.mjs --out DIR [--root TREE] [--matrix full|quick] [--only SUBSTRING]
//
// --root   the checkout to serve (default: this one). A base commit is captured by pointing --root at a worktree of it.
// --matrix full (default: scheme x density x look = 8 variants) or quick (scheme only = 2).
// --only   keep only variants or shots whose name contains this text.
// Output:  DIR/<variant>/<page>--<shot>.png and DIR/manifest.json (browser, flags, sha256 of every PNG).
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CHROME_ARGS, PAGES, REPO, forceStates, launch, loadSettled, matrix, newPage, startVite } from "./lib.mjs";

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };

export async function capture({ out, root = REPO, kind = "full", only = "" }) {
  mkdirSync(out, { recursive: true });
  const vite = await startVite(root);
  const browser = await launch();
  const manifest = { browser: browser.version(), args: CHROME_ARGS, matrix: kind, root, files: {}, problems: {}, fonts: {} };
  try {
    // Warm-up: the first load makes Vite pre-bundle dependencies and may reload the page once. Do that before anything is shot.
    const warm = await newPage(browser, PAGES[0], matrix("quick")[0], vite.url);
    await warm.page.goto(`${vite.url}${PAGES[0].path}`, { waitUntil: "load" });
    await warm.page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }).catch(() => {});
    await warm.context.close();

    for (const variant of matrix(kind)) {
      if (only && !variant.name.includes(only) && !PAGES.some((p) => `${p.id}`.includes(only))) continue;
      rmSync(join(out, variant.name), { recursive: true, force: true });
      mkdirSync(join(out, variant.name), { recursive: true });
      for (const def of PAGES) {
        if (only && !variant.name.includes(only) && !def.id.includes(only)) continue;
        const { page, context, problems } = await newPage(browser, def, variant, vite.url);
        const qs = def.id === "kit" ? `?theme=${variant.theme}&density=${variant.density}&look=${variant.look}`
          : def.id === "widgets" ? `?dark=${variant.theme === "dark" ? 1 : 0}` : "";
        const { fonts } = await loadSettled(page, `${vite.url}${def.path}${qs}`, def, variant);
        if (await forceStates(page)) await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 200)))));
        const targets = def.mode === "sections"
          ? (await page.$$eval("[data-shot]", (els) => els.map((e) => e.getAttribute("data-shot"))))
          : [def.id];
        for (const id of targets) {
          const file = `${def.id}--${id}.png`;
          const opts = { animations: "disabled", caret: "hide", scale: "css" };
          const png = def.mode === "sections"
            ? await page.locator(`[data-shot="${id}"]`).screenshot(opts)
            : await page.screenshot({ ...opts, fullPage: false });
          writeFileSync(join(out, variant.name, file), png);
          manifest.files[`${variant.name}/${file}`] = createHash("sha256").update(png).digest("hex");
        }
        manifest.fonts[`${variant.name}/${def.id}`] = fonts;
        if (problems.length) manifest.problems[`${variant.name}/${def.id}`] = [...new Set(problems)];
        await context.close();
        console.log(`  ${variant.name} ${def.id}: ${targets.length} shot(s)${problems.length ? `, ${new Set(problems).size} console problem(s)` : ""}`);
      }
    }
  } finally {
    await browser.close();
    await vite.stop();
  }
  writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
  return manifest;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const out = arg("--out");
  if (!out) { console.error("usage: node tools/shots/capture.mjs --out DIR [--root TREE] [--matrix full|quick] [--only TEXT]"); process.exit(2); }
  const t0 = Date.now();
  const m = await capture({ out: resolve(out), root: resolve(arg("--root", REPO)), kind: arg("--matrix", "full"), only: arg("--only", "") });
  console.log(`${Object.keys(m.files).length} PNGs in ${((Date.now() - t0) / 1000).toFixed(1)} s (${m.browser})`);
}
