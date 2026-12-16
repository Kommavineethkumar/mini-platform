// The sandboxed preview: a document for an `<iframe sandbox="allow-scripts" srcdoc=…>`. Opaque origin, no network, no access to the real
// `mini`: the person's code talks to the pretend SDK of previewRuntime.ts.
import { blueprint, partsOf } from "./blueprints";
import { canReplaceVisualLayout } from "./draftCreate";
import { draftToManifest } from "./generate";
import { createPreviewRuntime, type PreviewConfig, type PreviewEnv } from "./previewRuntime";
import type { Draft } from "./types";
import preactSrc from "../../node_modules/preact/dist/preact.min.umd.js?raw";
import hooksSrc from "../../node_modules/preact/hooks/dist/hooks.umd.js?raw";
import tokensCss from "../../node_modules/@mini/kit/src/tokens.css?raw";

export interface PreviewOptions {
  theme: "light" | "dark";
  /** Pretend answer of every net.fetch. */
  endpointUp: boolean;
  /** Pretend storage.kv at start (the preview's "sample data"). */
  kv?: Record<string, unknown>;
  workspace?: string;
  /** Only the existing generated suggestion review wants keyboard Back from its sandbox. */
  suggestionEscape?: boolean;
  /** Only the modal for an exact generated draft needs Escape from its plain preview buttons. */
  generatedButtonEscape?: boolean;
}

/** Everything the iframe needs to behave like the installed app, taken from the draft. */
export function previewConfig(d: Draft, o: PreviewOptions): PreviewConfig {
  const m = draftToManifest(d) as { actions?: { id: string; handler: "worker" | "ui" }[] };
  const fs = d.capabilities.find((c) => c.id === "host.fs");
  const net = d.capabilities.find((c) => c.id === "net.fetch");
  return {
    app: { id: d.id, version: d.version },
    theme: o.theme,
    context: { workspace: o.workspace || "local:preview" },
    caps: d.capabilities.map((c) => c.id),
    hosts: net?.hosts ?? [],
    fsMode: fs?.mode === "rw" ? "rw" : "r",
    kv: o.kv ?? {},
    endpointUp: o.endpointUp,
    externalActions: d.visual?.blocks.flatMap(b => b.action ? [b.action] : []) ?? [],
    handlers: Object.fromEntries((m.actions ?? []).map((a) => [a.id, a.handler])),
    viewCode: d.surfaces.includes("main") ? d.files.view : "",
    workerCode: d.files.worker,
  };
}

/** The preview's CSP has no `font-src`, so the kit's @font-face rules could only be blocked (a console error per face on every open). */
const previewTokens = tokensCss.replace(/@font-face\s*\{[^}]*\}/g, "");

/** Text that is safe inside a `<script>` or `<style>` element. */
const inScript = (s: string) => s.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const inStyle = (s: string) => s.replace(/<\/(style)/gi, "<\\/$1");
const asJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export function buildPreviewDoc(d: Draft, o: PreviewOptions, channel = ""): string {
  const cfg = previewConfig(d, o);
  // Only a proven generated app renders the result as text. Handwritten views and Workshop keep the structured sample.
  if (cfg.externalActions?.length && d.visual?.intent === "app" && d.surfaces.includes("main") && canReplaceVisualLayout(d)) {
    cfg.plainVisualActionResult = true;
  }
  return buildFixtureDoc(cfg, channel, d.files.styles, o.suggestionEscape, o.generatedButtonEscape);
}

/** Serialized into srcdoc alongside the runtime. Draft source is assigned as script text inside that document. */
function bootPreview(createRuntime: typeof createPreviewRuntime, channel: string, suggestionEscape = false) {
  const post = (message: Record<string, unknown>) => parent.postMessage({ miniPreview: 1, channel, payload: JSON.stringify(message) }, "*");
  if (suggestionEscape) addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !event.isTrusted || event.isComposing || event.keyCode === 229 || event.repeat || event.defaultPrevented) return;
    event.preventDefault();
    post({ type: "suggestion-escape" });
  });
  const execute = (body: string, scope: Record<string, unknown>) => {
    let executeSource: ((...args: unknown[]) => unknown) | undefined;
    const script = document.createElement("script");
    // Setting text after HTML parsing preserves JS strings, comments and even literal closing tags.
    script.textContent = `window.__miniPreviewSource(function(${Object.keys(scope).join(",")}) {\n${body}\n});`;
    Object.assign(window, { __miniPreviewSource: (source: typeof executeSource) => { executeSource = source; } });
    try {
      document.body.append(script);
    } finally {
      script.remove();
      Reflect.deleteProperty(window, "__miniPreviewSource");
    }
    if (!executeSource) throw new SyntaxError("The preview script could not be loaded.");
    return executeSource(...Object.values(scope));
  };
  const cfg: PreviewConfig = JSON.parse(document.getElementById("cfg")?.textContent ?? "");
  const { preact, preactHooks: hooks } = window as Window & { preact?: PreviewEnv["globals"]["preact"]; preactHooks?: PreviewEnv["globals"]["hooks"] };
  createRuntime(cfg, {
    post, document, globals: { preact, hooks },
    onMessage: (fn) => addEventListener("message", (event) => {
      if (event.source === parent && event.data?.channel === channel) fn(event.data);
    }),
  }, execute);
  addEventListener("error", (e) => post({ type: "error", where: "view", message: String(e.message || e.error) }));
  addEventListener("unhandledrejection", (e) => post({ type: "error", where: "view", message: String(e.reason?.message || e.reason) }));
}

export function buildFixtureDoc(cfg: PreviewConfig, channel: string, styles = "", suggestionEscape = false, generatedButtonEscape = false): string {
  const theme = cfg.theme === "dark" ? "dark" : "light";
  return [
    "<!doctype html>",
    `<html lang="en" class="${theme === "dark" ? "dark" : ""}" data-theme="${theme}">`,
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">`,
    `<style>${inStyle(previewTokens)}</style>`,
    `<style>${inStyle(styles)}</style>`,
    "</head>",
    '<body class="mini-root"><div id="app"></div>',
    `<script type="application/json" id="cfg">${asJson(cfg)}</script>`,
    `<script>${inScript(preactSrc)}</script>`,
    `<script>${inScript(hooksSrc)}</script>`,
    `<script>(${inScript(bootPreview.toString())})(${inScript(createPreviewRuntime.toString())}, ${asJson(channel)}${suggestionEscape ? ", true" : ""});</script>`,
    ...(generatedButtonEscape
      ? [`<script>(${inScript(installGeneratedPreviewDismissal.toString())})(${asJson(channel)});</script>`]
      : []),
    "</body></html>",
  ].join("\n");
}

/** Loaded only after the generated app mounts, in the modal that can return to editing. */
function installGeneratedPreviewDismissal(channel: string) {
  addEventListener("keydown", event => {
    const target = event.target;
    if (event.key !== "Escape" || !event.isTrusted || event.isComposing || event.keyCode === 229 ||
        event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
        !(target instanceof HTMLButtonElement) || target.form || !document.getElementById("app")?.contains(target)) return;
    // Do not take Escape from edits, form controls, the browser, or handlers that consume it.
    // Decide after dispatch, and let the parent check the ready, current frame still owns focus.
    setTimeout(() => {
      if (event.defaultPrevented || document.activeElement !== target) return;
      parent.postMessage({ miniPreview: 1, channel, payload: JSON.stringify({ type: "suggestion-escape" }) }, "*");
    }, 0);
  });
}

/** What the preview tabs offer for this draft, in order. */
export type PreviewTab = "view" | "widget" | "command" | "alert" | "skill" | "simulator";
export function previewTabs(d: Draft): PreviewTab[] {
  const parts = partsOf(d);
  const tabs: PreviewTab[] = [];
  if (d.surfaces.includes("main")) tabs.push("view");
  if (parts.some((p) => p.widgets?.length)) tabs.push("widget");
  if (parts.some((p) => (p.actions as { handler?: string }[] | undefined)?.some((a) => a.handler === "ui"))) tabs.push("command");
  if (parts.some((p) => p.topbar)) tabs.push("alert");
  if (d.surfaces.includes("skill")) tabs.push("skill");
  if (d.surfaces.includes("bot")) tabs.push("simulator");
  return tabs;
}

export const blueprintTitle = (d: Draft) => blueprint(d.blueprint).title;
