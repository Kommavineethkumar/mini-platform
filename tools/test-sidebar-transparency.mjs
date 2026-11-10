// Run with node tools/test-sidebar-transparency.mjs (CHROME_PATH overrides the local Chrome).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
try {
  const page = await browser.newPage();
  const css = (await Promise.all(["ui/shell/src/sidebar.css", "ui/shell/src/frame/native.css"].map((p) => readFile(p, "utf8")))).join("\n");
  await page.setContent(`<style>:root { --side: rgb(1,2,3); --sbw: 252px; } ${css}</style><div id="root"><div class="shell" style="position:fixed;inset:0"><aside class="sidebar glass" data-tint="clear"></aside><div class="pane" style="position:absolute;left:40%;top:20%;width:40%;height:60%"></div></div></div>`);
  const cdp = await page.context().newCDPSession(page);
  const styles = () => page.evaluate(() => ({
    ancestors: [document.documentElement, document.body, document.querySelector("#root"), document.querySelector(".shell")].map((e) => getComputedStyle(e).backgroundColor),
    image: getComputedStyle(document.querySelector("aside")).backgroundImage,
    color: getComputedStyle(document.querySelector("aside")).backgroundColor,
    reduced: matchMedia("(prefers-reduced-transparency: reduce)").matches,
    shellImage: getComputedStyle(document.querySelector(".shell")).backgroundImage,
  }));
  for (const reduced of [false, true]) {
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: reduced ? "reduce" : "no-preference" }] });
    await page.evaluate(() => { document.documentElement.className = "mini-vibrant mini-macos"; document.documentElement.removeAttribute("data-sidebar-transparency"); });
    let result = await styles();
    assert.equal(result.reduced, reduced);
    assert.equal(result.ancestors[1], reduced ? "rgb(1, 2, 3)" : "rgba(0, 0, 0, 0)");
    for (const theme of ["", "dark"]) for (const [mode, layout, width] of [["full", "glass", 252], ["rail", "glass", 68], ["peek", "sheet", 68], ["hidden-peek", "sheet", 0]]) for (const tint of ["clear", "orange", "green", "blue"]) for (const value of [0, 50, 100]) {
      await page.evaluate(({ theme, mode, layout, width, tint, value }) => {
        const root = document.documentElement;
        root.className = `mini-vibrant mini-macos ${theme}`;
        root.setAttribute("data-sidebar-transparency", "");
        root.style.setProperty("--sidebar-transparency", `${value}%`);
        const shell = document.querySelector(".shell");
        shell.className = `shell ${mode === "rail" || mode === "peek" ? "rail" : mode === "hidden-peek" ? "nosb" : ""}`;
        shell.style.setProperty("--sbw", `${width}px`);
        const aside = document.querySelector("aside");
        aside.className = `sidebar ${layout}`;
        aside.dataset.tint = tint;
      }, { theme, mode, layout, width, tint, value });
      result = await styles();
      assert.deepEqual(result.ancestors, Array(4).fill("rgba(0, 0, 0, 0)"), JSON.stringify({ mode, result }));
      assert.equal(result.shellImage, reduced ? `linear-gradient(to right, rgba(0, 0, 0, 0) ${width}px, rgb(1, 2, 3) ${width}px)` : "none", JSON.stringify({ mode, result }));
      assert.ok(result.image.includes(tint === "clear" ? "rgba(0, 0, 0, 0)" : ({ orange: "255, 149, 0", green: "52, 199, 89", blue: "10, 132, 255" })[tint]), result.image);
      assert.match(result.color, value === 0 ? /^color\(srgb [^/]+\)$/ : value === 50 ? /\/ 0\.5\)$/ : /\/ 0\)$/);
    }
    await page.evaluate(() => { document.documentElement.className = ""; });
    assert.notEqual((await styles()).color, "rgba(0, 0, 0, 0)");
  }
  console.log("Sidebar CSS: reduced preference, ancestors, 0/50/100, tints, themes, glass/sheet and fallback passed");
} finally { await browser.close(); }
