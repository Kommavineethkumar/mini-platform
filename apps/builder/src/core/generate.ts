// From a Draft to a runnable Mini app: the manifest, and the whole folder (manifest, package.json, src/main.tsx, src/styles.css, README…).
import { addonManifest } from "./addonApp";
import { blueprint, partsOf } from "./blueprints";
import { deriveCaps } from "./app/permissions";
import { surfaceManifest } from "./app/surfaces";
import { faceOf, faceSvg, iconLayerFiles } from "./appIcon";
import { reachReason } from "./app/reach";
import { invokeCapability } from "./app/crossApp";
import { callsCapability } from "./app/siteCalls";
import { sharedDataCapability } from "./app/sharedData";
import { withRecordKinds } from "./app/sharedRecords";
import { webCapability } from "./app/webData";
import { effectiveUses, usesCapabilities } from "./app/uses";
import { defaultReason, review, toManifestCapability } from "./capabilities";
import { CAPABILITY_RULES, GUIDE_POINTER, capabilityBrief } from "./capabilityBrief";
import { introOf } from "./intro";
import { applyWidgetDesign } from "./widgetDesign";
import type { AppDraft, CapDraft, Draft } from "./types";

/** Size budgets. The skill limit is the host's (files over 64 KB are skipped); the rest keep a starter small and its review readable. */
export const LIMITS = {
  manifestBytes: 64 * 1024,
  skillBytes: 64 * 1024,
  fileBytes: 256 * 1024,
  totalBytes: 1024 * 1024,
  nameChars: 40,
  descriptionChars: 300,
} as const;

const enc = new TextEncoder();
export const byteLength = (s: string) => enc.encode(s).length;

/** `Quick commands` → `quick-commands`: a folder and package name. */
export function slugify(name: string): string {
  const s = name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
  return s || "my-app";
}

/** The `name:` line of a SKILL.md, when it has one. */
export function skillName(md: string): string {
  const m = /^---\s*\n([\s\S]*?)\n---/.exec(md);
  const line = m?.[1]?.split("\n").find((l) => /^name\s*:/.test(l));
  return line ? line.replace(/^name\s*:\s*/, "").trim().replace(/^["']|["']$/g, "") : "";
}

function merge(into: Record<string, unknown>, key: string, value: unknown) {
  if (value === undefined) return;
  const cur = into[key];
  if (Array.isArray(value)) into[key] = [...((cur as unknown[]) ?? []), ...value];
  else if (value && typeof value === "object") into[key] = { ...((cur as object) ?? {}), ...(value as object) };
  else into[key] = value;
}

/** Whether worker source defines a handler for `id` as an object key (`"id"(…)` or `"id": …`), not merely mentions it. */
export function definesHandler(worker: string, id: string): boolean {
  const key = JSON.stringify(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[{,\\s])(?:async\\s+)?${key}\\s*[(:]`).test(worker);
}

/**
 * What an html app may use. Its own storage and notifications come from what its script uses (core/app/permissions.ts),
 * each with the plain default reason. Anything that reaches outside the app (core/app/uses.ts) must be declared in the
 * header with a reason and called by the script; a declaration alone gives nothing. Never the blueprint's list.
 */
export function appCapabilities(app: AppDraft): CapDraft[] {
  const derived = deriveCaps(app.html, app.header.permissions, []);
  // An explicit declaration bounds both spellings of the API and keeps the author's reason.
  const declared = usesCapabilities(effectiveUses(app.html, app.header.uses));
  const own = derived.caps.filter((id) => !declared.some((use) => use.id === id));
  return [...own.map((id) => ({ id, reason: reachReason(id, derived.sites) ?? defaultReason(id), ...(id === "net.fetch" ? { hosts: derived.sites } : {}) })), ...declared];
}

/** The manifest for a draft, as the object that goes into manifest.json. */
export function draftToManifest(d: Draft): Record<string, unknown> {
  if (d.addon) return addonManifest(d, d.addon);
  const m: Record<string, unknown> = {};
  // An html app is one page: one view, and no worker, actions or widgets (build plan E12) unless its script uses a convention below.
  if (d.app) m.views = [{ id: "main", title: d.name, slots: ["pane", "full-page", "window"], default: "pane" }];
  else for (const p of partsOf(d)) {
    merge(m, "views", p.views);
    merge(m, "actions", p.actions);
    merge(m, "widgets", p.widgets);
    merge(m, "background", p.background);
    merge(m, "topbar", p.topbar);
    merge(m, "skills", p.skills);
  }
  if (d.visual) {
    // A visual project replaces the blueprint's views and widgets, but keeps any blueprint action its worker
    // still defines (a template worker carried into the visual studio, e.g. the private workshop's apps).
    const kept = ((m.actions as { id: string }[] | undefined) ?? []).filter((a) => definesHandler(d.files.worker, a.id));
    for (const key of Object.keys(m)) delete m[key];
    if (kept.length) m.actions = kept;
    if (d.surfaces.includes("main")) m.views=[{id:"main",title:d.name,slots:["pane","full-page","window"],default:"pane"}];
    if (d.surfaces.includes("skill")) m.skills="skills/";
    if (d.surfaces.includes("widget")) {
      m.actions=[...((m.actions as unknown[] | undefined) ?? []),{id:"studio.widget.v1",title:"Widget data",handler:"worker",sideEffect:"none",input:{type:"object",properties:{}},output:{type:"object"}}];
      m.widgets=[{id:"visual",title:d.name,action:"studio.widget.v1",sizes:["s","m"],defaultSize:"m",refreshSec:60}];
    }
  }
  // What the app's own script switches on (app/surfaces.ts): a widget, an "Add to" action, reminders, sharedData. None: no worker.
  const extra = d.app ? surfaceManifest(d, d.app, appCapabilities(d.app).map((c) => c.id)) : null;
  if (extra) {
    m.actions = extra.actions;
    if (extra.widgets) m.widgets = extra.widgets;
    if (extra.background) m.background = extra.background;
    if (extra.launcher) m.launcher = extra.launcher;
    if (extra.sharedData?.length) m.sharedData = extra.sharedData;
    if (extra.intents) m.intents = extra.intents;
  }
  if (!d.app) applyWidgetDesign(m, d);
  const hasView = Array.isArray(m.views) && (m.views as unknown[]).length > 0;
  const layers = Object.keys(iconLayerFiles(d));
  const out: Record<string, unknown> = {
    schema: "mini.app/v1",
    id: d.id,
    name: d.name,
    version: d.version,
    publisher: { id: d.publisherId, name: d.publisherName },
    description: describes(d),
    icon: "icon.svg",
    ...(layers.length ? { iconLayers: layers } : {}),
    category: "developer",
    entry: { ...(hasView ? { ui: "ui/index.html" } : {}), ...(d.app && !extra ? {} : { worker: "worker.js" }) },
  };
  for (const k of ["views", "actions", "widgets", "skills", "background", "topbar", "launcher", "sharedData", "intents"]) if (m[k] !== undefined) out[k] = m[k];
  out.capabilities = (d.app ? appCapabilities(d.app) : d.capabilities).map(toManifestCapability);
  // An html app's sites come from generated code, so the host holds each to public addresses (`publicOnly`, mini-caps net.rs):
  // a listed name can never reach this computer or the local network, whatever it resolves to.
  if (d.app) for (const c of out.capabilities as Record<string, unknown>[]) if (c.id === "net.fetch") c.publicOnly = true;
  // Cross-app data: the exact actions of other apps the page reads from, as the code names them (core/app/crossApp.ts).
  const invoke = d.app ? invokeCapability(d.app.html) : [];
  const caps = out.capabilities as Record<string, unknown>[];
  // What the person lets it read is kept in its own storage (core/app/sources.ts), also for an app that saves nothing itself.
  if (invoke.length > 0 && !caps.some((c) => c.id === "storage.kv")) caps.unshift({ id: "storage.kv", reason: "Keep your choice of what it reads from your other apps." });
  caps.push(...invoke, ...(d.app ? [...webCapability(d.app.html), ...callsCapability(d.app.html), ...sharedDataCapability(d.app.html)] : []));
  if (d.app) withRecordKinds(caps, d.app.html);
  out.roles = ["desktop", "server"];
  out.minHost = "0.1.0";
  // First look (Labs): only once the author has written a note with a title and a body.
  const intro = introOf(d);
  if (intro) out.intro = intro;
  return out;
}

export const manifestJson = (d: Draft) => `${JSON.stringify(draftToManifest(d), null, 2)}\n`;

/**
 * What Mini says the app is, at install and in the Library. An app made in the chat starts from a blueprint's draft; until the
 * person writes a description of their own, the app's own one stands, not the blueprint's ("A focus timer with a notes box…").
 */
export function describes(d: Draft): string {
  const own = d.app?.header.description.trim();
  return own && d.description === blueprint(d.blueprint).draft.description ? own : d.description;
}

/** The app's icon. One made from a blueprint starts with the blueprint's own symbol. */
const iconFile = (d: Draft): string => faceSvg(faceOf(d.app ? d : { ...d, icon: { glyph: blueprint(d.blueprint).icon, ...d.icon } }));

function readme(d: Draft): string {
  const slug = slugify(d.name);
  const caps = d.capabilities.map((c) => {
    const r = review(c);
    return `| ${r.title} | ${r.sentence}${r.sensitive ? " (needs a careful look)" : ""} | ${c.reason.trim() || "-"} |`;
  });
  return [
    `# ${d.name}`,
    "",
    d.description,
    "",
    `A Mini app (\`${d.id}\`, version ${d.version}), made with Builder.`,
    "",
    "## Run it",
    "",
    `Put this folder in the Mini repository's \`apps/\` folder, then:`,
    "",
    "```sh",
    "pnpm install",
    `pnpm --filter @mini-app/${slug} build`,
    `node tools/pack-apps.mjs --apps ${slug}`,
    "```",
    "",
    "`mini app check .` tells you what is wrong with the manifest, naming the field.",
    "",
    "## What it asks for",
    "",
    ...(caps.length ? ["| Permission | What the review says | Why |", "| --- | --- | --- |", ...caps] : ["Nothing. It asks for no permissions."]),
    "",
    "## Files",
    "",
    "* `manifest.json`: id, views, actions, widgets and the permissions above.",
    "* `src/main.tsx`, `src/styles.css`: the view.",
    "* `src/worker.ts`: the actions. They run in the host and are the only code that reaches outside, through `ctx.cap(...)`.",
    ...(d.surfaces.includes("skill") ? ["* `static/skills/*/SKILL.md`: the agent skill. It is guidance only; the agent still asks before every action."] : []),
    ...(hasBot(d) ? [`* \`${botPath(d)}\`: the bot pack. Each bot has a persona, the skills it uses, triggers and handoff rules.`] : []),
    "",
    "## Changing what it can do",
    "",
    `For a person or a coding agent that edits this app. ${GUIDE_POINTER} \`developer/capabilities.md\` in the Mini repository has every capability.`,
    "",
    ...(d.capabilities.length ? capabilityBrief(d.capabilities.map((c) => c.id)) : ["Rules:", ...CAPABILITY_RULES.map((r) => `- ${r}`)]),
    ...(hasBot(d) ? ["", "## Set up the bot", "", "The bot pack is a description, not a running bot: Mini does not start it by installing this app.", "", "1. Install the app, so the skill and its actions are there.", "2. In Agent, make a bot and copy in the persona, triggers and handoffs from the bot pack.", "3. Point each handoff at a bot that exists on your team (`targetBotId`), or take the rule out.", "4. Triggers that are `enabled: false` stay off until someone turns them on."] : []),
    "",
  ].join("\n");
}

/** Every file of the exported app, path → text. Paths are relative to the app folder and always use `/`. */
export function scaffoldFiles(d: Draft): Record<string, string> {
  const slug = slugify(d.name);
  const m = draftToManifest(d);
  const hasView = !!(m.entry as { ui?: string }).ui;
  const files: Record<string, string> = {
    "manifest.json": `${JSON.stringify(m, null, 2)}\n`,
    "package.json": `${JSON.stringify({
      name: `@mini-app/${slug}`, version: d.version, private: true, type: "module",
      scripts: { dev: "vite", build: "vite build", typecheck: "tsc -p tsconfig.json --noEmit", test: "vitest run --passWithNoTests" },
      dependencies: { "@mini/kit": "workspace:*", "@mini/sdk": "workspace:*", "@mini/types": "workspace:*", preact: "10.29.8" },
      devDependencies: { typescript: "5.9.3", vite: "7.3.7", vitest: "3.2.7" },
    }, null, 2)}\n`,
    "tsconfig.json": `${JSON.stringify({ extends: "../../tsconfig.base.json", compilerOptions: { noImplicitAny: false }, include: ["src", "test", "*.ts"] }, null, 2)}\n`,
    "vite.config.ts": `import { defineMiniApp } from "@mini/sdk/vite";\n\nexport default defineMiniApp({ root: import.meta.dirname${hasView ? "" : ", headless: true"} });\n`,
    "icon.svg": iconFile(d),
    "src/worker.ts": d.files.worker,
    "README.md": readme(d),
  };
  if (hasView) {
    files["index.html"] = `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>${escapeHtml(d.name)}</title>\n  </head>\n  <body>\n    <div id="app"></div>\n    <script type="module" src="./src/main.tsx"></script>\n  </body>\n</html>\n`;
    files["src/main.tsx"] = d.files.view;
    files["src/styles.css"] = d.files.styles;
  }
  if (m.skills) files[`static/skills/${slugify(skillName(d.files.skill) || slug)}/SKILL.md`] = d.files.skill;
  if (hasBot(d)) files[botPath(d)] = d.files.bot;
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** A draft ships a bot pack when the bot surface is on and there is something in the file. */
export const hasBot = (d: Draft) => d.surfaces.includes("bot") && !!d.files.bot.trim();
export const botPath = (d: Draft) => `static/bots/${slugify(d.name)}.bot.json`;

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as Record<string, string>)[c] ?? c);

/** The whole app as one text block, for "Copy all": `=== path ===` before each file. */
export function bundleText(files: Record<string, string>): string {
  return Object.entries(files).map(([p, t]) => `=== ${p} ===\n${t.endsWith("\n") ? t : `${t}\n`}`).join("\n");
}

export const totalBytes = (files: Record<string, string>) => Object.values(files).reduce((n, t) => n + byteLength(t), 0);
