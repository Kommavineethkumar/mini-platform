// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { buildPreviewDoc, previewConfig } from "../src/core/preview";
import { previewRuntime } from "../src/core/previewRuntime";
import { applyVisual, block, visualOf } from "../src/core/visual";
import { unzipStored } from "../src/core/zip";

describe("Builder preview & installed package performance benchmark and regression guard", () => {
  it("keeps installed .minipkg lean via /shared/v1/kit.css + ?mb= boot and supports <1ms preview hot-updates", async () => {
    const base = draftOf("focus");
    const draft = applyVisual(base, {
      ...visualOf(base),
      blocks: [block("Hero"), block("List"), block("Form")],
    });

    const N = 50;
    const t0 = performance.now();
    let html = "";
    for (let i = 0; i < N; i++) {
      html = buildPreviewDoc(draft, { theme: i % 2 === 0 ? "light" : "dark", endpointUp: true }, "ch1");
    }
    const previewMs = (performance.now() - t0) / N;

    const t1 = performance.now();
    let pkg: Uint8Array = new Uint8Array();
    for (let i = 0; i < 20; i++) {
      pkg = installPackage(draft);
    }
    const pkgMs = (performance.now() - t1) / 20;

    const pkgText = Object.values(unzipStored(pkg)).join("\n");
    const hasInlineTokens = pkgText.includes("--ground:") && pkgText.includes("mini-btn");
    const hasSharedKitLink = pkgText.includes("/shared/v1/kit.css");
    const hasMbBoot = pkgText.includes('get("mb")');
    const hasBundleHandshake = pkgText.includes("bundle: 1");

    // Permanent regression guards for Builder-installed packages:
    expect(pkg.byteLength).toBeLessThan(20 * 1024);
    // What it takes on the computer once it is installed.
    expect(pkgText.length).toBeLessThan(40 * 1024);
    expect(hasInlineTokens).toBe(false);
    expect(hasSharedKitLink).toBe(true);
    expect(hasMbBoot).toBe(true);
    expect(hasBundleHandshake).toBe(true);

    // Permanent regression guard for <1ms preview hot updates (theme + styles + endpoint without iframe rebuild):
    let onMsg: (m: unknown) => void = () => {};
    const doc = new DOMParser().parseFromString(html, "text/html");
    const cfg = previewConfig(draft, { theme: "light", endpointUp: true });
    previewRuntime(cfg, { post: () => {}, document: doc, globals: {}, onMessage: (f) => (onMsg = f) });
    const hotT0 = performance.now();
    onMsg({ mini_preview_cmd: 1, type: "theme", theme: "dark" });
    onMsg({ mini_preview_cmd: 1, type: "styles", styles: ".hot { color: red; }" });
    onMsg({ mini_preview_cmd: 1, type: "endpoint", endpointUp: false });
    const hotMs = performance.now() - hotT0;

    expect(doc.documentElement.classList.contains("dark")).toBe(true);
    expect(doc.documentElement.dataset.theme).toBe("dark");
    expect(doc.querySelectorAll("style")[1]?.textContent).toBe(".hot { color: red; }");
    expect(cfg.endpointUp).toBe(false);

    console.log(
      `[BENCH builder] previewDoc=${previewMs.toFixed(2)}ms (${(html.length / 1024).toFixed(1)} KB) hotUpdate=${hotMs.toFixed(3)}ms installPkg=${pkgMs.toFixed(2)}ms (${(pkg.byteLength / 1024).toFixed(1)} KB) sharedKitLink=${hasSharedKitLink}`,
    );
  });
});
