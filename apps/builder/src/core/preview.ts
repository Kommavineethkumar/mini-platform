// The sandboxed preview: a document for an `<iframe sandbox="allow-scripts" srcdoc=…>`. Opaque origin, no network, no access to the real
// `mini`: the person's code talks to the pretend SDK of previewRuntime.ts.
import { blueprint, partsOf } from "./blueprints";
import { draftToManifest } from "./generate";
import { previewRuntime, type PreviewConfig } from "./previewRuntime";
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

/** Text that is safe inside a `<script>` or `<style>` element. */
const inScript = (s: string) => s.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const inStyle = (s: string) => s.replace(/<\/(style)/gi, "<\\/$1");
const asJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export function buildPreviewDoc(d: Draft, o: PreviewOptions): string {
  const cfg = previewConfig(d, o);
  const boot = `(${previewRuntime.toString()})(JSON.parse(document.getElementById("cfg").textContent),{post:function(m){parent.postMessage(Object.assign({miniPreview:1},m),"*")},document:document,globals:{preact:window.preact,hooks:window.preactHooks},onMessage:function(f){addEventListener("message",function(e){f(e.data)})}});`;
  const errorBridge = `addEventListener("error",function(e){parent.postMessage({miniPreview:1,type:"error",where:"view",message:String(e.message||e.error)},"*")});addEventListener("unhandledrejection",function(e){parent.postMessage({miniPreview:1,type:"error",where:"view",message:String(e.reason&&e.reason.message||e.reason)},"*")});`;
  return [
    "<!doctype html>",
    `<html lang="en" class="${o.theme === "dark" ? "dark" : ""}" data-theme="${o.theme}">`,
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>${inStyle(tokensCss)}</style>`,
    `<style>${inStyle(d.files.styles)}</style>`,
    "</head>",
    '<body class="mini-root"><div id="app"></div>',
    `<script type="application/json" id="cfg">${asJson(cfg)}</script>`,
    `<script>${inScript(preactSrc)}</script>`,
    `<script>${inScript(hooksSrc)}</script>`,
    `<script>${errorBridge}</script>`,
    `<script>${inScript(boot)}</script>`,
    "</body></html>",
  ].join("\n");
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
