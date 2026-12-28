// @vitest-environment happy-dom
// E12: the installable package of an html app (build plan E12, with plan-review items 4, 7, 8a and 16). The page is checked as
// text, then its boot and the app's script are run in a fresh happy-dom window against a stubbed Mini.
import { Window } from "happy-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deriveCaps } from "../src/core/app/permissions";
import { draftOf } from "../src/core/blueprints";
import { appCapabilities, draftToManifest } from "../src/core/generate";
import { APP_CSP, installPackage } from "../src/core/package";
import { applyVisual, visualOf } from "../src/core/visual";
import { validateDraft } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";
import type { AppDraft, Draft } from "../src/core/types";

const SCRIPT = [
  "const list = document.getElementById('list');",
  "const items = JSON.parse(localStorage.getItem('items') || '[]');",
  "const note = 'export default function App() {}';",
  "list.textContent = items.join(',') + '|' + note;",
  "document.getElementById('add').addEventListener('click', () => { items.push('new'); localStorage.setItem('items', JSON.stringify(items)); });",
].join("\n");

const page = (script: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tasks</title>
<style>:root{--page:#fff;--text:#111}body{background:var(--page)}</style>
</head>
<body>
<ul id="list"></ul>
<button id="add">Add</button>
<script>
${script}
</script>
</body>
</html>`;

function appDraft(html = page(SCRIPT)): Draft {
  const app: AppDraft = {
    html,
    header: { name: "Tasks", description: "A task list.", icon: "list", permissions: ["notify"] },
    turns: [],
    head: -1,
    snapshots: {},
  };
  return { ...draftOf("focus"), app };
}

const files = (d: Draft) => unzipStored(installPackage(d));
/** One file of the package: `""` when it is missing, which every check below then fails on. */
const file = (d: Draft, path: string) => files(d)[path] ?? "";
/** The text of every <script> in `doc`, in order. */
const scripts = (doc: string) => [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

describe("installPackage for an html app", () => {
  it("ships the manifest, the icon, the page, and editable source, and no worker", () => {
    expect(Object.keys(files(appDraft())).sort()).toEqual(["builder-source.json", "icon.svg", "manifest.json", "ui/index.html", "ui/tour.js"]);
  });

  it("has the app's one script plus the boot, with the app's code as written (no strip, no pretend SDK)", () => {
    const html = file(appDraft(), "ui/index.html");
    const [boot, app, ...rest] = scripts(html);
    expect(rest).toEqual([]);
    expect(boot).toContain("__mb");
    expect(boot).toContain("/api/v1/cap/");
    expect(app).toMatch(/^__mb\.start\((?:\(Date=>)?function\(localStorage,sessionStorage,mini\)\{\n/);
    expect(app).toContain(`\n${SCRIPT}\n`);
    expect(app).toMatch(/\n\}(?:\)\(globalThis\.__mbDate\|\|globalThis\.Date\))?,\{at:\d+,from:\d+\}\)$/);
    expect(html).not.toContain("__default");
    expect(html).not.toContain("createPreviewRuntime");
  });

  it("puts the narrowing CSP and the kit stylesheet before the app's own styles, and not the preview CSP", () => {
    const html = file(appDraft(), "ui/index.html");
    const csp = html.indexOf(APP_CSP);
    expect(csp).toBeGreaterThan(html.indexOf("<head>"));
    expect(APP_CSP).toContain("form-action 'none'");
    expect(APP_CSP).toContain("frame-src 'none'");
    expect(APP_CSP).toContain("object-src 'none'");
    expect(html.indexOf('href="/shared/v1/kit.css"')).toBeGreaterThan(csp);
    expect(html.indexOf(":root{--page:#fff")).toBeGreaterThan(html.indexOf('href="/shared/v1/kit.css"'));
    expect(html).not.toContain("default-src 'none'");
  });

  it("takes its capabilities from what the script uses, not the blueprint or the header", () => {
    const d = appDraft();
    const manifest = JSON.parse(file(d, "manifest.json")) as Record<string, unknown>;
    expect(d.capabilities.map((c) => c.id)).toEqual(["storage.kv", "notify"]);
    const app = d.app as AppDraft;
    const derived = deriveCaps(app.html, app.header.permissions, []).caps;
    expect(derived).toEqual(["storage.kv"]);
    expect((manifest.capabilities as { id: string }[]).map((c) => c.id)).toEqual(derived);
    expect(manifest.capabilities).toEqual(appCapabilities(app));
    expect(manifest).toEqual(draftToManifest(d));
    expect(manifest.entry).toEqual({ ui: "ui/index.html" });
    expect(manifest.views).toEqual([{ id: "main", title: d.name, slots: ["pane", "full-page", "window"], default: "pane" }]);
    for (const key of ["actions", "widgets", "skills", "background", "topbar"]) expect(manifest[key]).toBeUndefined();
    const quiet = JSON.parse(file(appDraft(page("document.title = 'x';")), "manifest.json")) as { capabilities: unknown[] };
    expect(quiet.capabilities).toEqual([]);
  });

  it("leaves the visual studio's package as it was", () => {
    const initial = draftOf("live");
    const visual = applyVisual(initial, visualOf(initial));
    const out = files(visual);
    expect(Object.keys(out)).toContain("worker.js");
    const html = out["ui/index.html"] ?? "";
    expect(scripts(html)).toHaveLength(4);
    expect(html).not.toContain(APP_CSP);
    expect(html).toContain("/api/v1/actions/invoke");
  });
  it("checks an html app against what it ships, not the blueprint's view and actions", () => {
    const issues = validateDraft(appDraft());
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(issues.map((i) => i.code)).not.toContain("view.unknown-action");
    const nameless = appDraft();
    expect(validateDraft({ ...nameless, name: "" }).map((i) => i.code)).toContain("name.required");
    const big = appDraft(page(`const pad = "${"x".repeat(300 * 1024)}";`));
    expect(validateDraft(big).map((i) => i.code)).toContain("size.file");
  });
});

describe("the installed html app at run time", () => {
  let win: Window;
  let shell: { postMessage: ReturnType<typeof vi.fn> };
  let calls: Array<{ url: string; body: unknown; auth: string; csp: string | null }>;
  let saved: Record<string, unknown>;

  beforeEach(() => {
    win = new Window({ url: "http://127.0.0.1:7561/apps/com.acme.focus/ui/index.html" });
    shell = { postMessage: vi.fn() };
    calls = [];
    saved = { "ls:items": '["milk"]', "other:x": "1" };
  });

  const fakeFetch = async (url: string, init: { body: string; headers: Record<string, string> }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    const csp = win.document.querySelector('meta[http-equiv="Content-Security-Policy"][content^="connect-src"]');
    calls.push({ url, body, auth: init.headers.Authorization ?? "", csp: csp?.getAttribute("content") ?? null });
    if (url.endsWith("/getPrefix"))
      return { ok: true, json: async () => ({ entries: Object.entries(saved).map(([key, value]) => ({ key, value })) }) };
    if (url.endsWith("/setMany")) {
      Object.assign(saved, body.entries);
      return { ok: true, json: async () => ({ ok: true, count: 1 }) };
    }
    return { ok: false, json: async () => ({ error: { code: "denied", message: "No." } }) };
  };

  /** Loads the packaged page into `win` and runs its boot and the app's script, as the installed page would. */
  function boot(d: Draft) {
    const html = file(d, "ui/index.html");
    win.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    const [bootSrc, appSrc] = scripts(html);
    const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch: fakeFetch };
    new Function(...Object.keys(env), bootSrc ?? "")(...Object.values(env));
    const mb = (win as unknown as { __mb: { flush(): Promise<void> } }).__mb;
    new Function("window", "document", "__mb", appSrc ?? "")(win, win.document, mb);
    return mb;
  }

  const init = (extra: Record<string, unknown> = {}) =>
    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: shell as never,
        data: { mini: 1, type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1", theme: "dark", ...extra },
      }),
    );

  it("loads saved data through the capability route after narrowing connect-src, and saves through it", async () => {
    const mb = boot(appDraft());
    expect(calls).toEqual([]);
    init();
    await vi.waitFor(() => expect(win.document.getElementById("list")?.textContent).toBe("milk|export default function App() {}"));
    expect(calls[0]).toEqual({
      url: "http://127.0.0.1:7561/api/v1/cap/storage.kv/getPrefix",
      body: { prefix: "ls:", limit: 2000 },
      auth: "Bearer app-token-1",
      csp: "connect-src http://127.0.0.1:7561",
    });
    expect(win.document.documentElement.classList.contains("dark")).toBe(true);

    (win.document.getElementById("add") as unknown as { click(): void } | null)?.click();
    await mb.flush();
    expect(calls.at(-1)?.url).toBe("http://127.0.0.1:7561/api/v1/cap/storage.kv/setMany");
    expect(saved["ls:items"]).toBe('["milk","new"]');
    expect(saved["other:x"]).toBe("1");
  });

  it("keeps the shell's messages, and so the token, from listeners the app adds", async () => {
    boot(appDraft());
    const seen: unknown[] = [];
    win.addEventListener("message", (e) => seen.push((e as unknown as MessageEvent).data));
    win.addEventListener("message", (e) => seen.push((e as unknown as MessageEvent).data), true);
    init();
    win.dispatchEvent(new win.MessageEvent("message", { source: shell as never, data: { mini: 1, type: "token", token: "app-token-2" } }));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(seen).toEqual([]);
  });

  it("makes no host call for storage when the app does not use it", async () => {
    const mb = boot(appDraft(page("document.getElementById('list').textContent = 'ready';")));
    init();
    await vi.waitFor(() => expect(win.document.getElementById("list")?.textContent).toBe("ready"));
    await mb.flush();
    expect(calls).toEqual([]);
    expect(win.document.querySelector('meta[content^="connect-src"]')?.getAttribute("content")).toBe("connect-src http://127.0.0.1:7561");
  });
});
