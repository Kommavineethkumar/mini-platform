// @vitest-environment happy-dom
// E10: the preview of an html app (build plan §1.9, with plan-review item 9). The document is checked as text, and its two
// scripts (the boot script in <head>, the app's own script wrapped in `__mb.start`) are run in a fresh happy-dom window.
import { Window } from "happy-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { APP_KIT_ATTR } from "../src/core/app/kit";
import { STYLE_ATTR, applyStyle, styleCss } from "../src/core/app/look";
import { BRIDGE_ATTR, sanitize } from "../src/core/app/sanitize";
import { buildAppDoc, buildPreviewDoc, DIALOG_LOOP_MESSAGE, previewSandbox, previewTabs } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";

const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">`;

const SCRIPT = [
  "const list = document.getElementById('list');",
  "const items = JSON.parse(localStorage.getItem('items') || '[]');",
  "const note = 'export default function App() {}';",
  "list.textContent = items.join(',') + '|' + note;",
].join("\n");

const APP = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tasks</title>
<style>:root{--page:#fff;--text:#111}body{background:var(--page)}</style>
</head>
<body>
<ul id="list"></ul>
<script>
${SCRIPT}
</script>
</body>
</html>`;

/** The text of every inline <script> in `doc`, in order. */
const scripts = (doc: string) => [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

let win: Window;
beforeEach(() => {
  win = new Window({ url: "http://localhost:7561/" });
});

/** Loads `doc`'s markup into `win` and runs its boot script there. */
function bootDoc(doc: string) {
  win.document.write(doc.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
  new Function("window", scripts(doc)[0] ?? "")(win);
  return (win as unknown as { __mb: { start: unknown; errors: unknown[] } }).__mb;
}

describe("buildAppDoc", () => {
  it("adds the CSP, the kit tokens and the runtime before the app's own styles, and keeps the bridge", () => {
    const doc = buildAppDoc(APP, { theme: "light" });
    const csp = doc.indexOf(CSP);
    const tokens = doc.indexOf("--ground");
    const runtime = doc.indexOf("__mb");
    const own = doc.indexOf(":root{--page:#fff");
    expect(csp).toBeGreaterThan(doc.indexOf("<head>"));
    expect(tokens).toBeGreaterThan(csp);
    expect(runtime).toBeGreaterThan(tokens);
    expect(own).toBeGreaterThan(runtime);
    expect(doc).toContain(`<style ${BRIDGE_ATTR}>`);
    expect(doc.startsWith("<!doctype html>")).toBe(true);
    expect(doc).not.toContain("@font-face");
  });

  it("puts a new app's style element after the kit and before the app's own styles, and keeps the bridge", () => {
    const style = { layout: "dashboard", accent: "red", density: "compact", display: "rounded" } as const;
    const doc = buildAppDoc(applyStyle(APP, style), { theme: "dark" });
    const kit = doc.indexOf(`<style ${APP_KIT_ATTR}>`);
    const mine = doc.indexOf(`<style ${STYLE_ATTR}="dashboard red compact rounded">`);
    expect(kit).toBeGreaterThan(0);
    expect(mine).toBeGreaterThan(kit);
    expect(doc.indexOf(":root{--page:#fff")).toBeGreaterThan(mine);
    expect(doc).toContain(styleCss(style));
    expect(doc).toContain(`<style ${BRIDGE_ATTR}>`);
    expect(doc).not.toMatch(/@font-face|fonts\.googleapis/);
  });

  it("wraps the app's script in __mb.start and leaves its text, `export default` included, untouched", () => {
    const doc = buildAppDoc(APP, { theme: "light" });
    const own = scripts(doc).at(-1) ?? "";
    expect(own.startsWith("__mb.start(function(localStorage,sessionStorage,mini){\n")).toBe(true);
    expect(own).toContain(SCRIPT);
    expect(own).toContain("'export default function App() {}'");
    expect(scripts(doc)).toHaveLength(2);
    // Not the pretend SDK of the other preview, and nothing stripped.
    expect(doc).not.toContain("__miniPreviewSource");
    expect(doc).not.toContain("preact");
  });

  it("maps document lines back to lines of the app's (sanitised, as stored) source", () => {
    const source = sanitize(APP).html;
    const doc = buildAppDoc(source, { theme: "light" });
    const map = /\},\{at:(\d+),from:(\d+)\}\)<\/script>/.exec(doc);
    expect(map).not.toBeNull();
    const [at, from] = [Number(map?.[1]), Number(map?.[2])];
    const docLines = doc.split("\n");
    const srcLines = source.split("\n");
    // Line `at` of the document is line `from` of the source: the body starts mid-line in both, so compare whole lines after it.
    SCRIPT.split("\n").forEach((text, i) => {
      expect(docLines[at + i]).toBe(text);
      expect(srcLines[from + i]).toBe(text);
    });
  });

  it("keeps a module script a module, and builds a page with no script", () => {
    const moduleDoc = buildAppDoc(APP.replace("<script>", '<script type="module">'), { theme: "light" });
    expect(moduleDoc).toContain('<script type="module">__mb.start(');
    const bare = buildAppDoc("<!doctype html><html><head><title>A</title></head><body><p>Hi</p></body></html>", { theme: "dark" });
    expect(bare).toContain(CSP);
    expect(bare).toContain("<p>Hi</p>");
    expect(scripts(bare)).toHaveLength(1);
  });

  it("puts the additions before a script the app wrote ahead of its <head>", () => {
    const doc = buildAppDoc("<script>document.title = 'x';</script><head><title>A</title></head><body></body>", { theme: "light" });
    expect(doc.indexOf(CSP)).toBeLessThan(doc.indexOf("__mb.start("));
    expect(doc.indexOf(CSP)).toBeGreaterThanOrEqual(0);
  });

  it("runs the app against the sample data in an in-frame store", async () => {
    const doc = buildAppDoc(APP, { theme: "light", kv: { items: ["milk", "eggs"] } });
    const mb = bootDoc(doc);
    new Function("__mb", "document", scripts(doc).at(-1) ?? "")(mb, win.document);
    await vi.waitFor(() => expect(win.document.getElementById("list")?.textContent).toBe("milk,eggs|export default function App() {}"));
    expect(mb.errors).toEqual([]);
  });
});

describe("the theme message", () => {
  const channel = "c-1";
  const send = (data: unknown) => win.dispatchEvent(new win.MessageEvent("message", { data, source: win.parent as never }));

  it("starts in the asked theme and toggles .dark and data-theme on <html>", () => {
    bootDoc(buildAppDoc(APP, { theme: "dark" }, channel));
    const root = win.document.documentElement;
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.dataset.theme).toBe("dark");

    send({ mini_preview_cmd: 1, channel, type: "theme", theme: "light" });
    expect(root.classList.contains("dark")).toBe(false);
    expect(root.dataset.theme).toBe("light");
    expect(root.getAttribute("lang")).toBe("en");

    send({ mini_preview_cmd: 1, channel, type: "theme", theme: "dark" });
    expect(root.classList.contains("dark")).toBe(true);
  });

  it("ignores another channel, a bad theme and other windows", () => {
    bootDoc(buildAppDoc(APP, { theme: "light" }, channel));
    const root = win.document.documentElement;
    send({ mini_preview_cmd: 1, channel: "other", type: "theme", theme: "dark" });
    send({ mini_preview_cmd: 1, channel, type: "theme", theme: "sepia" });
    win.dispatchEvent(new win.MessageEvent("message", { data: { mini_preview_cmd: 1, channel, type: "theme", theme: "dark" }, source: null }));
    expect(root.classList.contains("dark")).toBe(false);
    expect(root.dataset.theme).toBe("light");
  });
});

describe("dialogs (plan-review item 9)", () => {
  it("shows two dialogs in a row, then answers Cancel until the person presses something, and says so once", () => {
    const confirm = vi.fn(() => true);
    const alert = vi.fn();
    Object.assign(win, { confirm, alert });
    const posted = vi.spyOn(win.parent, "postMessage");
    bootDoc(buildAppDoc(APP, { theme: "light" }));
    const w = win as unknown as { confirm(m?: string): boolean; alert(m?: string): void };

    expect(w.confirm("Delete?")).toBe(true);
    w.alert("Done");
    expect(w.confirm("Again?")).toBe(false);
    expect(w.confirm("Again?")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    const loops = posted.mock.calls.filter(([m]) => (m as { type?: string }).type === "app-error");
    expect(loops).toEqual([[{ type: "app-error", message: DIALOG_LOOP_MESSAGE, line: null }, "*"]]);

    win.dispatchEvent(new win.PointerEvent("pointerdown"));
    expect(w.confirm("Delete?")).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});

describe("the preview frame per mode", () => {
  const app: AppDraft = { html: APP, header: { name: "Tasks", description: "A list", icon: "check", permissions: ["storage.kv"] }, turns: [], head: -1, snapshots: {} };
  const visual: Draft = draftOf("focus");
  const html: Draft = { ...visual, app };

  it("adds allow-forms and allow-modals only for an html app", () => {
    expect(previewSandbox(visual)).toBe("allow-scripts");
    expect(previewSandbox(html)).toBe("allow-scripts allow-forms allow-modals allow-downloads");
  });

  it("offers one View tab for an html app and the usual tabs otherwise", () => {
    expect(previewTabs(html)).toEqual(["view"]);
    expect(previewTabs(visual)).toEqual(previewTabs(draftOf("focus")));
    expect(buildPreviewDoc(visual, { theme: "light", endpointUp: true })).toContain("__miniPreviewSource");
  });
});
