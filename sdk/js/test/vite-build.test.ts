// Real Vite builds of small fixture apps through `defineMiniApp`: the worker comes out fully minified and still loads, and
// the kit's base stylesheets leave the app's bundle for the host's shared `/shared/v1/kit.css`.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { defineMiniApp, SHARED_KIT_CSS_HREF } from "../src/vite";

// Vitest runs with NODE_ENV=test, under which the Preact preset adds its development-only `preact/debug` import. A real
// `vite build` runs as production, so these builds do too.
beforeAll(() => { vi.stubEnv("NODE_ENV", "production"); });
afterAll(() => { vi.unstubAllEnvs(); });

const tmp: string[] = [];
afterEach(() => { for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A fixture tree in a temp folder: `files` maps a relative path to its text. */
function fixture(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mini-vite-build-")));
  tmp.push(root);
  for (const [rel, text] of Object.entries(files)) {
    const file = join(root, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

const manifest = (extra: Record<string, unknown>) => JSON.stringify({
  schema: "mini.app/v1", id: "dev.test.fixture", name: "Fixture", version: "1.0.0", publisher: { id: "test", name: "Test" }, icon: "icon.svg", ...extra,
});

const run = (root: string, opts: { headless?: boolean; sharedKitCss?: boolean; inputs?: string[] } = {}) => build({
  ...defineMiniApp({
    root, headless: opts.headless, sharedKitCss: opts.sharedKitCss,
    vite: opts.inputs ? { build: { rollupOptions: { input: opts.inputs.map((f) => join(root, f)) } } } : undefined,
  }),
  configFile: false, logLevel: "silent",
});

const WORKER = `
// A comment that must not survive.
function aVeryLongLocalHelperName(firstOperandValue: number, secondOperandValue: number): number {
  const intermediateSumOfBothOperands = firstOperandValue + secondOperandValue;
  if (intermediateSumOfBothOperands > 100) {
    return intermediateSumOfBothOperands - 100;
  }
  return intermediateSumOfBothOperands;
}

export default {
  "t.add.v1": async (input: { a: number; b: number }) => {
    const { a, b } = input;
    return { sum: aVeryLongLocalHelperName(a, b), note: "kept   as   written" };
  },
};
`;

describe("dist/worker.js", () => {
  const headless = (worker: string) => fixture({
    "manifest.json": manifest({ entry: { worker: "worker.js" }, actions: [{ id: "t.add.v1", sideEffect: "none", handler: "worker" }] }),
    "icon.svg": "<svg/>",
    "src/worker.ts": worker,
  });

  it("is minified in full (whitespace, syntax and identifiers) and still exports its actions", async () => {
    const root = headless(WORKER);
    await run(root, { headless: true });
    const out = join(root, "dist/worker.js");
    const src = readFileSync(out, "utf8");
    expect(src.trimEnd().split("\n")).toHaveLength(1); // no line breaks left
    expect(src).not.toMatch(/[;{}]\s{2,}/); // nor indentation
    expect(src).not.toContain("A comment that must not survive");
    expect(src).not.toContain("aVeryLongLocalHelperName");
    expect(src).not.toContain("intermediateSumOfBothOperands");
    expect(src).toContain("kept   as   written"); // string contents are not whitespace
    const mod: { default: Record<string, (input: unknown) => Promise<unknown>> } = await import(pathToFileURL(out).href);
    expect(await mod.default["t.add.v1"]({ a: 70, b: 50 })).toEqual({ sum: 20, note: "kept   as   written" });
  });

  it("can stage a headless package without producing normal dist or UI", async () => {
    const root = headless(WORKER);
    const packageDir = join(root, "candidate");
    await build({ ...defineMiniApp({ root, headless: true, packageDir }), configFile: false, logLevel: "silent" });
    expect(readdirSync(packageDir).sort()).toEqual(["icon.svg", "manifest.json", "worker.js"]);
    expect(existsSync(join(root, "dist"))).toBe(false);
  });

  it("still refuses a worker that keeps an import statement", async () => {
    const root = headless(`import "https://example.invalid/dep.js";\n${WORKER}`);
    await expect(run(root, { headless: true })).rejects.toThrow(/import statement/);
  });

  it("builds the small worker the widgets read from, and refuses one that lacks what a widget reads", async () => {
    const app = (small: Record<string, string>, widgetWorker = "widget-worker.js") => fixture({
      "manifest.json": manifest({ entry: { worker: "worker.js", widgetWorker }, actions: [{ id: "t.add.v1", sideEffect: "none", handler: "worker" }, { id: "t.w.v1", sideEffect: "none", handler: "worker" }],
        widgets: [{ id: "w", title: "W", action: "t.w.v1" }, { id: "other", title: "Other", source: { app: "dev.test.other", action: "o.w.v1" } }], capabilities: [{ id: "actions.invoke", reason: "Shows another app's widget" }] }),
      "icon.svg": "<svg/>",
      "src/worker.ts": `export default { "t.add.v1": () => "large", "t.w.v1": () => "large" };`, ...small,
    });
    const root = app({ "src/widget-worker.ts": `export default { "t.w.v1": () => "small" };` });
    await run(root, { headless: true });
    const table = (await import(`${pathToFileURL(join(root, "dist/widget-worker.js")).href}?t=1`)).default;
    expect(Object.keys(table)).toEqual(["t.w.v1"]);
    await expect(run(app({ "src/widget-worker.ts": "export default {};" }), { headless: true })).rejects.toThrow(/widget-worker\.js does not implement: t\.w\.v1/);
    await expect(run(app({}), { headless: true })).rejects.toThrow(/no src\/widget-worker\.ts/);
    await expect(run(app({}, "small.js"), { headless: true })).rejects.toThrow(/must be "widget-worker\.js"/);
  });

  it("still refuses a worker that lacks an action the manifest routes to it", async () => {
    const root = headless(`export default { "t.other.v1": async () => 1 };`);
    await expect(run(root, { headless: true })).rejects.toThrow(/does not implement: t\.add\.v1/);
  });
});

// The fixture mirrors the repo's layout (`ui/kit/src/*.css` beside the app), so the plugin sees the paths it sees in a real build.
const KIT = {
  "ui/kit/src/tokens.css": `@font-face { font-family: "Google Sans"; src: url("./fonts/GoogleSans-Variable-Latin.woff2") format("woff2"); }\n.kit-tokens-marker { color: #010203; }\n`,
  "ui/kit/src/tactile.css": ".kit-tactile-marker { color: #020304; }\n",
  "ui/kit/src/keyboard.css": ".kit-keyboard-marker { color: #030405; }\n",
  "ui/kit/src/flow.css": ".kit-flow-marker { color: #040506; }\n",
  "ui/kit/src/linux.css": ".kit-linux-marker { color: #040507; }\n",
  "ui/kit/src/widgets.css": ".kit-widgets-marker { color: #050607; }\n",
  "ui/kit/src/fonts/GoogleSans-Variable-Latin.woff2": "not a real font",
  "ui/kit/src/index.ts": `import "./tokens.css";\nimport "./tactile.css";\nimport "./keyboard.css";\nimport "./flow.css";\nimport "./linux.css";\nimport "./widgets.css";\nexport const kit = 1;\n`,
};
const APP = {
  "app/manifest.json": manifest({ entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Main", slots: ["pane"] }] }),
  "app/icon.svg": "<svg/>",
  "app/index.html": `<!doctype html><html><head><meta charset="utf-8"><title>Fixture</title></head><body><div id="app"></div><script type="module" src="./src/main.ts"></script></body></html>`,
  "app/src/main.ts": `import { kit } from "../../ui/kit/src/index.ts";\nimport "./app.css";\ndocument.title = String(kit);\n`,
  "app/src/app.css": ".app-own-marker { color: #060708; }\n",
};

describe("the package output", () => {
  it("stages a complete UI package without changing the normal dist", async () => {
    const root = fixture({ ...KIT, ...APP, "app/dist/keep.txt": "previous build" });
    const app = join(root, "app");
    const packageDir = join(root, "candidate");
    const runCandidate = () => build({ ...defineMiniApp({ root: app, packageDir }), configFile: false, logLevel: "silent" });
    await runCandidate();
    expect(readdirSync(join(app, "dist"))).toEqual(["keep.txt"]);
    expect(readFileSync(join(app, "dist/keep.txt"), "utf8")).toBe("previous build");
    expect(readFileSync(join(packageDir, "manifest.json"), "utf8")).toBe(APP["app/manifest.json"]);
    expect(existsSync(join(packageDir, "ui/index.html"))).toBe(true);
    expect(existsSync(join(packageDir, "icon.svg"))).toBe(true);
    await expect(runCandidate()).rejects.toThrow(/must be empty/);
    expect(existsSync(join(packageDir, "ui/index.html"))).toBe(true);
  });

  it("carries every icon layer into the package at the same relative path", async () => {
    const layers = ["icon/1-back.svg", "icon/2-body.svg"];
    const root = fixture({
      ...KIT, ...APP,
      "app/manifest.json": manifest({ entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Main", slots: ["pane"] }], iconLayers: layers }),
      "app/icon/1-back.svg": "<svg id='back'/>", "app/icon/2-body.svg": "<svg id='body'/>",
    });
    const packageDir = join(root, "candidate");
    await build({ ...defineMiniApp({ root: join(root, "app"), packageDir }), configFile: false, logLevel: "silent" });
    expect(readFileSync(join(packageDir, "icon/1-back.svg"), "utf8")).toBe("<svg id='back'/>");
    expect(readFileSync(join(packageDir, "icon/2-body.svg"), "utf8")).toBe("<svg id='body'/>");
  });

  it("fails the build naming a listed icon layer that does not exist", async () => {
    const root = fixture({
      ...KIT, ...APP,
      "app/manifest.json": manifest({ entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Main", slots: ["pane"] }], iconLayers: ["icon/1-back.svg", "icon/gone.svg"] }),
      "app/icon/1-back.svg": "<svg/>",
    });
    await expect(build({ ...defineMiniApp({ root: join(root, "app"), packageDir: join(root, "candidate") }), configFile: false, logLevel: "silent" }))
      .rejects.toThrow(/icon\/gone\.svg/);
  });

  it("refuses a raw Vite output override before clearing normal dist", async () => {
    const root = fixture({ ...KIT, ...APP, "app/dist/keep.txt": "previous build" });
    const app = join(root, "app");
    const outDir = join(root, "bare-ui");
    await expect(build({
      ...defineMiniApp({ root: app, vite: { build: { outDir } } }), configFile: false, logLevel: "silent",
    })).rejects.toThrow(/packageDir/);
    expect(readdirSync(join(app, "dist"))).toEqual(["keep.txt"]);
    expect(existsSync(outDir)).toBe(false);
  });
});

const MARKERS = ["kit-tokens-marker", "kit-tactile-marker", "kit-keyboard-marker", "kit-flow-marker", "kit-linux-marker"];
/** Every stylesheet the build wrote for the UI, as one string. */
function emittedCss(root: string): string {
  const dir = join(root, "app/dist/ui/assets");
  if (!existsSync(dir)) return "";
  return readdirSync(dir).filter((f) => f.endsWith(".css")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
}
const html = (root: string, page = "index.html") => readFileSync(join(root, "app/dist/ui", page), "utf8");
const LINK = `<link rel="stylesheet" href="${SHARED_KIT_CSS_HREF}">`;

describe("the kit's base stylesheets", () => {
  it("leave the app's CSS, and the page links the host's shared copy ahead of its own stylesheet", async () => {
    const root = fixture({ ...KIT, ...APP });
    await run(join(root, "app"));
    const css = emittedCss(root);
    for (const marker of MARKERS) expect(css, marker).not.toContain(marker);
    expect(css).toContain("app-own-marker");
    expect(css).toContain("kit-widgets-marker"); // widgets.css is not one of the five
    expect(css).not.toContain("GoogleSans");
    const page = html(root);
    expect(SHARED_KIT_CSS_HREF).toBe("/shared/v1/kit.css");
    expect(page.split(LINK)).toHaveLength(2); // once, and absolute: `base: "./"` leaves it alone
    const own = page.search(/<link rel="stylesheet"[^>]*href="\.\/assets\/[^"]+\.css"/);
    expect(own).toBeGreaterThan(-1);
    expect(page.indexOf(LINK)).toBeLessThan(own);
    expect(page.indexOf(LINK)).toBeGreaterThan(page.indexOf("<head>"));
    expect(page.indexOf(LINK)).toBeLessThan(page.indexOf("</head>"));
  });

  it("stay in the app's CSS with `sharedKitCss: false`", async () => {
    const root = fixture({ ...KIT, ...APP });
    await run(join(root, "app"), { sharedKitCss: false });
    const css = emittedCss(root);
    for (const marker of MARKERS) expect(css, marker).toContain(marker);
    expect(css).toContain("/shared/v1/fonts/GoogleSans-Variable-Latin.woff2"); // the font rewrite is its own option
    expect(html(root)).not.toContain(SHARED_KIT_CSS_HREF);
  });

  it("link only the pages that use them, when an app has several", async () => {
    const root = fixture({
      ...KIT, ...APP,
      "app/session.html": `<!doctype html><html><head><meta charset="utf-8"><title>Session</title></head><body><script type="module" src="./src/session.ts"></script></body></html>`,
      "app/src/session.ts": `import "./session.css";\ndocument.title = "session";\n`,
      "app/src/session.css": ".session-own-marker { color: #070809; }\n",
      // Reaches the kit only through a chunk it loads later: the rules are gone from the bundle all the same.
      "app/lazy.html": `<!doctype html><html><head><meta charset="utf-8"><title>Lazy</title></head><body><script type="module" src="./src/lazy.ts"></script></body></html>`,
      "app/src/lazy.ts": `void import("./lazyPanel.ts").then((m) => { document.title = m.title; });\n`,
      "app/src/lazyPanel.ts": `import "../../ui/kit/src/flow.css";\nexport const title = "lazy";\n`,
    });
    await run(join(root, "app"), { inputs: ["index.html", "session.html", "lazy.html"] });
    expect(html(root).split(LINK)).toHaveLength(2);
    expect(html(root, "session.html")).not.toContain(SHARED_KIT_CSS_HREF);
    expect(html(root, "session.html")).toMatch(/<link rel="stylesheet"/); // its own stylesheet is still linked
    expect(html(root, "lazy.html").split(LINK)).toHaveLength(2);
    for (const marker of MARKERS) expect(emittedCss(root), marker).not.toContain(marker);
  });

  it("are left whole when imported as text (`?raw`), and such a page gets no link", async () => {
    const root = fixture({
      ...KIT, ...APP,
      "app/src/main.ts": `import tokens from "../../ui/kit/src/tokens.css?raw";\nimport "./app.css";\ndocument.title = tokens;\n`,
    });
    await run(join(root, "app"));
    const js = readdirSync(join(root, "app/dist/ui/assets")).filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(root, "app/dist/ui/assets", f), "utf8")).join("\n");
    expect(js).toContain("kit-tokens-marker");
    expect(html(root)).not.toContain(SHARED_KIT_CSS_HREF);
  });
});

describe("vite build --watch", () => {
  /** Starts a watch build and returns a way to wait for its next result: "ok", or the error's text. */
  async function watch(root: string, headless = false) {
    const watcher = (await build({ ...defineMiniApp({ root, headless, vite: { build: { watch: {} } } }), configFile: false, logLevel: "silent" })) as unknown as {
      on(event: "event", fn: (e: { code: string; error?: Error; result?: { close(): Promise<void> } }) => void): void; close(): Promise<void>;
    };
    const results: string[] = [];
    let last: string | undefined;
    watcher.on("event", (e) => {
      if (e.code === "ERROR") last = e.error?.message ?? "error";
      if (e.code === "END") results.push("ok");
      if (last !== undefined) { results.push(last); last = undefined; }
    });
    const next = () => vi.waitFor(() => { const r = results.shift(); if (r === undefined) throw new Error("no build yet"); return r; }, { timeout: 15_000, interval: 20 });
    return { next, close: () => watcher.close() };
  }
  const files = (sum = "a + b") => ({
    "manifest.json": manifest({ entry: { ui: "ui/index.html", worker: "worker.js" }, actions: [{ id: "t.add.v1", sideEffect: "none", handler: "worker" }] }),
    "icon.svg": "<svg/>",
    "index.html": '<!doctype html><html><head></head><body><script type="module" src="./src/main.ts"></script></body></html>',
    "src/main.ts": 'document.title = "first";',
    "src/sum.ts": `export const sum = (a: number, b: number) => ${sum};`,
    "src/worker.ts": 'import { sum } from "./sum"; export default { "t.add.v1": async (i: any) => ({ sum: sum(i.a, i.b), mark: "one" }) };',
  });
  /** The watcher looks at its files again a moment after it reports an error; nobody types faster than that. */
  const settled = () => new Promise((r) => setTimeout(r, 400));
  const text = (root: string, rel: string) => readFileSync(join(root, "dist", rel), "utf8");

  it("builds again for the worker, a file only the worker reads, and the manifest, which no page imports", async () => {
    const root = fixture(files());
    const w = await watch(root);
    try {
      expect(await w.next()).toBe("ok");
      await vi.waitFor(() => expect(text(root, "worker.js")).toContain("one"));
      writeFileSync(join(root, "src/worker.ts"), files()["src/worker.ts"].replace('"one"', '"two"'));
      await vi.waitFor(() => expect(text(root, "worker.js")).toContain("two"), { timeout: 15_000 });
      writeFileSync(join(root, "src/sum.ts"), files("a * b * 7")["src/sum.ts"]);
      await vi.waitFor(() => expect(text(root, "worker.js")).toContain("7"), { timeout: 15_000 });
      writeFileSync(join(root, "manifest.json"), files()["manifest.json"].replace("Fixture", "Renamed"));
      await vi.waitFor(() => expect(text(root, "manifest.json")).toContain("Renamed"), { timeout: 15_000 });
    } finally { await w.close(); }
  }, 60_000);

  it("keeps the last build that worked while the source is broken", async () => {
    const root = fixture(files());
    const w = await watch(root);
    try {
      expect(await w.next()).toBe("ok");
      await vi.waitFor(() => expect(existsSync(join(root, "dist/worker.js"))).toBe(true));
      writeFileSync(join(root, "src/main.ts"), "const x = ;");
      expect(await w.next()).toMatch(/Unexpected|Transform failed/);
      for (const rel of ["ui/index.html", "manifest.json", "worker.js"]) expect(existsSync(join(root, "dist", rel)), rel).toBe(true);
      await settled();
      writeFileSync(join(root, "src/main.ts"), 'document.title = "second";');
      await vi.waitFor(() => expect(readdirSync(join(root, "dist/ui/assets")).map((f) => text(root, `ui/assets/${f}`)).join()).toContain("second"), { timeout: 15_000 });
    } finally { await w.close(); }
  }, 60_000);

  it("goes on watching after a manifest or a worker that does not build", async () => {
    const root = fixture(files());
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const w = await watch(root);
    try {
      expect(await w.next()).toBe("ok");
      await vi.waitFor(() => expect(text(root, "worker.js")).toContain("one"));
      await settled();
      writeFileSync(join(root, "manifest.json"), files()["manifest.json"].replace('"1.0.0"', '"one"'));
      await vi.waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringMatching(/version must be semver[\s\S]*Waiting for the next change/)), { timeout: 5000 });
      expect(text(root, "manifest.json")).toContain("1.0.0");
      await settled();
      writeFileSync(join(root, "manifest.json"), files()["manifest.json"].replace("Fixture", "Mended"));
      await vi.waitFor(() => expect(text(root, "manifest.json")).toContain("Mended"), { timeout: 5000 });
      await settled();
      writeFileSync(join(root, "src/worker.ts"), "export default {");
      await settled();
      expect(text(root, "worker.js")).toContain("one");
      writeFileSync(join(root, "src/worker.ts"), files()["src/worker.ts"].replace('"one"', '"mended"'));
      await vi.waitFor(() => expect(text(root, "worker.js")).toContain("mended"), { timeout: 5000 });
    } finally { await w.close(); said.mockRestore(); }
  }, 60_000);
});
