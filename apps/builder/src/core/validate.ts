// The live contract check. It mirrors what the host does at install (crates/mini-contract Manifest::validate, the namespace rule) and
// what `mini app check` says, in plain words with a repair button where one is safe. Pure: no I/O, so it runs on every keystroke.
import { addonPackageFiles, addonProblems } from "./addonApp";
import { blueprint } from "./blueprints";
import { parseBotPack } from "./bot";
import { AUTO_GRANTED, CAPABILITY_IDS, LEAST_PRIVILEGE, capabilityName, defaultReason, newCapability, review, usedCapabilities, writesFiles } from "./capabilities";
import { hardcodedColors } from "./css";
import { LIMITS, byteLength, draftToManifest, manifestJson, scaffoldFiles, skillName, slugify, totalBytes } from "./generate";
import { INTRO_LIMITS, chars, hasControl, introProblems } from "./intro";
import type { Draft, Fix, Issue, ManifestPart, Severity } from "./types";

/** `dev.mini` and everything under it is Mini's (crates/mini-contract namespace.rs). */
export function isReservedId(id: string): boolean {
  const s = id.trim();
  const p = "dev.mini.";
  return s.toLowerCase() === "dev.mini" || (s.length > p.length && s.slice(0, p.length).toLowerCase() === p);
}

const ID = /^[a-z0-9.-]{3,100}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const HOST = /^(\*\.)?[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+(:\d{1,5})?$/;
const ACTION = /^[a-z0-9_.-]+\.v\d+$/i;

/** A version that is nearly semver (`1`, `1.2`, `v1.2.3`) made into one. */
export function fixSemver(v: string): string {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(v.trim());
  return m ? `${m[1]}.${m[2] ?? 0}.${m[3] ?? 0}` : "0.1.0";
}

/** An id of the person's own, from the app name: `com.acme.quick-commands`. */
export function suggestId(d: Pick<Draft, "name" | "publisherId">): string {
  const pub = /^[a-z0-9-]{2,30}$/.test(d.publisherId) && !isReservedId(d.publisherId) ? d.publisherId : "acme";
  return `com.${pub}.${slugify(d.name).replace(/-/g, "")}`.slice(0, 100);
}

const issue = (code: string, severity: Severity, message: string, path?: string, fix?: Fix): Issue => ({ code, severity, message, ...(path ? { path } : {}), ...(fix ? { fix } : {}) });

function allParts(d: Draft): ManifestPart[] {
  const b = blueprint(d.blueprint);
  return [b.core, ...d.surfaces.map((s) => b.parts[s]).filter((p): p is ManifestPart => !!p)];
}

/** The problems with a generated manifest object: the same rules as `checkManifest` in @mini/sdk/vite and the host's install check. */
export function manifestProblems(m: any): Issue[] {
  const out: Issue[] = [];
  const e = (code: string, msg: string, path?: string) => out.push(issue(code, "error", msg, path));
  if (m?.schema !== "mini.app/v1") e("manifest.schema", 'schema must be "mini.app/v1"', "schema");
  if (typeof m?.id !== "string" || !ID.test(m.id) || !m.id.includes(".")) e("manifest.id", "id must be reverse-DNS: [a-z0-9.-], 3-100 characters, with a dot", "id");
  if (typeof m?.name !== "string" || !m.name.trim()) e("manifest.name", "name is required", "name");
  if (typeof m?.version !== "string" || !SEMVER.test(m.version)) e("manifest.version", "version must be semver, like 1.0.0", "version");
  if (!m?.publisher?.id || !m?.publisher?.name) e("manifest.publisher", "publisher {id, name} is required", "publisher");
  const views: any[] = Array.isArray(m?.views) ? m.views : [];
  if (views.length && !m?.entry?.ui) e("manifest.entry-ui", "views need entry.ui", "entry.ui");
  const seen = new Set<string>();
  for (const [i, a] of (Array.isArray(m?.actions) ? m.actions : []).entries()) {
    if (!a?.id || !ACTION.test(a.id)) e("manifest.action-id", `actions[${i}].id must look like "notes.create.v1"`, `actions[${i}].id`);
    else if (seen.has(a.id)) e("manifest.action-dup", `duplicate action ${a.id}`, `actions[${i}].id`);
    else seen.add(a.id);
    if (!["none", "local", "external", "destructive"].includes(a?.sideEffect)) e("manifest.side-effect", `actions[${i}].sideEffect must be none, local, external or destructive`, `actions[${i}].sideEffect`);
    if (!["worker", "ui"].includes(a?.handler)) e("manifest.handler", `actions[${i}].handler must be worker or ui`, `actions[${i}].handler`);
    if (a?.handler === "worker" && !m?.entry?.worker) e("manifest.entry-worker", `action ${a.id} uses a worker but entry.worker is missing`, "entry.worker");
    if (a?.view && !views.some((v) => v?.id === a.view)) e("manifest.action-view", `action ${a.id} names the unknown view ${a.view}`, `actions[${i}].view`);
  }
  for (const [i, w] of (Array.isArray(m?.widgets) ? m.widgets : []).entries()) {
    const a = (m.actions ?? []).find((x: any) => x?.id === w?.action);
    if (!a) e("manifest.widget-action", `widgets[${i}].action ${w?.action} is not one of this app's actions`, `widgets[${i}].action`);
    else if (a.sideEffect !== "none") e("manifest.widget-effect", `widgets[${i}].action ${w.action} must have sideEffect "none"`, `widgets[${i}].action`);
    if (w?.refreshSec !== undefined && !(typeof w.refreshSec === "number" && w.refreshSec >= 30)) e("manifest.widget-refresh", `widgets[${i}].refreshSec must be at least 30`, `widgets[${i}].refreshSec`);
  }
  for (const t of Array.isArray(m?.background?.triggers) ? m.background.triggers : []) {
    if (!(m.actions ?? []).some((a: any) => a?.id === t?.action && a?.handler === "worker")) e("manifest.trigger-action", `background trigger ${t?.id} runs ${t?.action}, which is not one of the app's worker actions`, "background.triggers");
  }
  for (const [i, c] of (Array.isArray(m?.capabilities) ? m.capabilities : []).entries()) {
    if (!(CAPABILITY_IDS as readonly string[]).includes(c?.id)) e("manifest.capability", `unknown capability ${c?.id}`, `capabilities[${i}].id`);
  }
  if (m?.intro !== undefined) {
    // First look: the host's `validate_intro`. Plain text, short, one to three notes, known views.
    const text = (v: unknown, max: number) => typeof v === "string" && !!v.trim() && chars(v) <= max && !hasControl(v);
    const notes: any[] = Array.isArray(m.intro?.notes) ? m.intro.notes : [];
    if (notes.length < 1 || notes.length > INTRO_LIMITS.notes) e("manifest.intro-notes", `intro.notes must have 1 to ${INTRO_LIMITS.notes} notes`, "intro.notes");
    if (m.intro?.badge !== undefined && !text(m.intro.badge, INTRO_LIMITS.badge)) e("manifest.intro-badge", `intro.badge must be 1 to ${INTRO_LIMITS.badge} characters, without control characters`, "intro.badge");
    for (const [i, n] of notes.entries()) {
      if (!text(n?.title, INTRO_LIMITS.title)) e("manifest.intro-title", `intro.notes[${i}].title must be 1 to ${INTRO_LIMITS.title} characters, without control characters`, `intro.notes[${i}].title`);
      if (!text(n?.body, INTRO_LIMITS.body)) e("manifest.intro-body", `intro.notes[${i}].body must be 1 to ${INTRO_LIMITS.body} characters, without control characters`, `intro.notes[${i}].body`);
      if (n?.view !== undefined && !views.some((v) => v?.id === n.view)) e("manifest.intro-view", `intro.notes[${i}].view names the unknown view ${n.view}`, `intro.notes[${i}].view`);
    }
  }
  return out;
}

/** Everything wrong, or worth knowing, about a draft. Errors first, then warnings, then hints; stable within each. */
export function validateDraft(d: Draft): Issue[] {
  const out: Issue[] = [];
  const add = (...a: Parameters<typeof issue>) => out.push(issue(...a));
  const b = blueprint(d.blueprint);

  // ---- identity
  const id = d.id.trim();
  if (!id) add("id.required", "error", "Give the app an id.", "id", { kind: "set", field: "id", value: suggestId(d), label: `Use ${suggestId(d)}` });
  else if (!ID.test(id) || !id.includes(".")) {
    add("id.format", "error", "The id must be lowercase letters, digits, dots and dashes, 3 to 100 characters, with at least one dot (com.acme.focus).", "id", { kind: "set", field: "id", value: suggestId(d), label: `Use ${suggestId(d)}` });
  } else if (isReservedId(id)) {
    add("id.reserved", "warn", "dev.mini.* belongs to Mini. Mini turns off anything that claims it unless it came from Mini itself, so this app would not run. Use an id of your own.", "id", { kind: "set", field: "id", value: suggestId(d), label: `Use ${suggestId(d)}` });
  }
  if (d.publisherId.trim() && isReservedId(d.publisherId)) {
    add("publisher.reserved", "warn", "The publisher id dev.mini belongs to Mini too. Use your own, like acme.", "publisherId", { kind: "set", field: "publisherId", value: "acme", label: "Use acme" });
  }
  if (!d.publisherId.trim() || !d.publisherName.trim()) add("publisher.required", "error", "Say who publishes it: a publisher id and name are required.", "publisher");
  if (!d.name.trim()) add("name.required", "error", "Give the app a name.", "name");
  else if (d.name.trim().length > LIMITS.nameChars) add("name.long", "warn", `Keep the name under ${LIMITS.nameChars} characters so it fits in the sidebar.`, "name");
  if (!SEMVER.test(d.version.trim())) add("version.semver", "error", "The version must be semver: three numbers like 0.1.0.", "version", { kind: "set", field: "version", value: fixSemver(d.version), label: `Use ${fixSemver(d.version)}` });
  if (!d.description.trim()) add("description.empty", "warn", "Describe what it does in a sentence: people read it before they install.", "description");
  else if (d.description.length > LIMITS.descriptionChars) add("description.long", "warn", `Keep the description under ${LIMITS.descriptionChars} characters.`, "description");

  // An html app ships only its page (build plan E12): the blueprint's surfaces, capabilities and files are not in its package,
  // and the app engine has already checked the page and derived what it may use.
  if (d.app) {
    const manifest = draftToManifest(d);
    return finish(d, out, manifest, { "manifest.json": manifestJson(d), "ui/index.html": d.app.html });
  }

  // A Mini add-on (`kind: "plugin"`): ships manifest.json, icon.svg and worker.js without top-level views.
  if (d.addon) {
    for (const msg of addonProblems(d.addon)) add("addon.invalid", "error", msg, "addon");
    const manifest = draftToManifest(d);
    return finish(d, out, manifest, addonPackageFiles(d, d.addon));
  }

  // ---- surfaces
  const parts = allParts(d);
  const hasView = parts.some((p) => p.views?.length);
  const hasThing = hasView || parts.some((p) => p.widgets?.length || p.background || p.skills);
  if (!hasThing) add("surfaces.none", "error", "Turn on at least one surface: the app has nowhere to show up.", "surfaces", { kind: "addSurface", surface: "main", label: "Turn on the main view" });
  for (const s of d.surfaces) {
    const needs = b.parts[s]?.needs ?? [];
    if (needs.includes("main") && !d.surfaces.includes("main")) {
      add("surface.needs-view", "error", `The ${surfaceTitle(s)} runs in the main view, which is off.`, "surfaces", { kind: "addSurface", surface: "main", label: "Turn on the main view" });
    }
  }

  // ---- capabilities
  const have = new Map<string, number>();
  d.capabilities.forEach((c, i) => {
    const path = `capabilities[${i}]`;
    if (have.has(c.id)) add("cap.duplicate", "error", `${c.id} is listed twice.`, `${path}.id`, { kind: "removeCapability", id: c.id, label: "Remove the extra one" });
    have.set(c.id, i);
    if (!(CAPABILITY_IDS as readonly string[]).includes(c.id)) add("cap.unknown", "error", `Mini does not know a capability called ${c.id}.`, `${path}.id`, { kind: "removeCapability", id: c.id, label: "Remove it" });
    const auto = AUTO_GRANTED.includes(c.id);
    if (!c.reason.trim()) {
      const suggestion = defaultReason(c.id) || "Needed for what the app does.";
      add("cap.reason", auto ? "warn" : "error", `Say why ${c.id} is needed. The person reads it at install.`, `${path}.reason`, { kind: "setReason", id: c.id, value: suggestion, label: "Add a reason" });
    } else if (c.reason.trim().length > 200) {
      add("cap.reason-long", "warn", `The reason for ${c.id} is long. One sentence is easier to approve.`, `${path}.reason`);
    }
    if (c.id === "net.fetch") {
      const hosts = c.hosts ?? [];
      if (!hosts.length) add("cap.hosts-empty", "error", "net.fetch needs the hosts it may reach. Without a list the review reads “any website”.", `${path}.hosts`);
      for (const h of hosts) {
        if (h === "*" || h === "*.*") add("cap.hosts-wide", "warn", "Any website is more than a starter needs. List the hosts instead.", `${path}.hosts`, { kind: "setHosts", id: c.id, hosts: hosts.filter((x) => x !== h), label: "Remove the wildcard" });
        else if (!HOST.test(h.toLowerCase())) add("cap.hosts-format", "error", `“${h}” is not a host name. Use example.com or *.example.com, without https://.`, `${path}.hosts`, { kind: "setHosts", id: c.id, hosts: hosts.map((x) => hostOnly(x)).filter(Boolean), label: "Clean up the hosts" });
      }
    }
    if (c.id === "host.fs") {
      if (!c.roots?.length) add("cap.roots-empty", "warn", "No folder named: the review says “folders you pick”. Name the folder, like ${workspace}.", `${path}.roots`);
      if ((c.roots ?? []).some((r) => r === "~" || r === "${home}" || r === "/")) add("cap.roots-wide", "warn", "That is the whole home folder. Name the one folder the app needs.", `${path}.roots`);
      if (c.mode === "rw" && !writesFiles(d.files.worker, d.files.view)) add("cap.fs-rw-unused", "hint", "The code only reads files. Read-only is enough, and a shorter review.", `${path}.mode`, { kind: "setMode", id: c.id, mode: "r", label: "Make it read-only" });
    }
    const hint = LEAST_PRIVILEGE[c.id];
    if (hint && review(c).sensitive) add("cap.sensitive", "hint", `${review(c).title}: ${hint}`, `${path}.id`);
  });

  const used = usedCapabilities(d.files.worker, d.files.view);
  const declared = new Set(d.capabilities.map((c) => c.id));
  for (const u of used) {
    if (!declared.has(u)) add("cap.missing", "error", `The code uses ${capabilityName(u)}, but the app does not ask for it, so Mini would refuse it.`, "capabilities", { kind: "addCapability", id: u, label: `Ask for ${capabilityName(u)}` });
  }
  const neededBySurface = new Set<string>([...(b.core.needs ?? []), ...d.surfaces.flatMap((s) => b.parts[s]?.needs ?? [])].filter((n) => n !== "main"));
  for (const n of neededBySurface) {
    if (!declared.has(n) && !used.includes(n)) add("cap.surface-needs", "warn", `This blueprint works best with ${capabilityName(n)}.`, "capabilities", { kind: "addCapability", id: n, label: `Ask for ${capabilityName(n)}` });
  }
  for (const c of d.capabilities) {
    if (!used.includes(c.id) && !neededBySurface.has(c.id)) {
      add("cap.unused", "hint", `${capabilityName(c.id)} is asked for but the code never uses it. Ask for less and the review gets shorter.`, `capabilities.${c.id}`, { kind: "removeCapability", id: c.id, label: `Remove ${capabilityName(c.id)}` });
    }
  }

  // ---- code
  const manifest = draftToManifest(d) as any;
  if (!d.files.worker.trim()) add("worker.empty", "error", "The worker is empty, but the actions run there.", "files.worker");
  else if (!/export\s+default\b/.test(d.files.worker)) add("worker.export", "error", "src/worker.ts must export default defineWorker({ … }).", "files.worker");
  for (const a of manifest.actions ?? []) {
    if (a.handler === "worker" && d.files.worker.trim() && !d.files.worker.includes(a.id)) add("worker.action-missing", "error", `The manifest has the action ${a.id}, but the worker has no handler for it.`, "files.worker");
    if (a.handler === "ui" && !d.files.view.includes(a.id)) add("view.handler-missing", "warn", `${a.id} runs in the view, but the view never calls mini.handle("${a.id}", …).`, "files.view");
  }
  if (hasView && !d.files.view.trim()) add("view.empty", "error", "The view is empty.", "files.view");
  const calls = [...d.files.view.matchAll(/\bmini\.call\(\s*["']([^"']+)["']/g)].map((m) => m[1]);
  for (const c of new Set(calls)) if (!(manifest.actions ?? []).some((a: any) => a.id === c)) add("view.unknown-action", "warn", `The view calls ${c}, which the manifest does not declare.`, "files.view");
  if (d.surfaces.includes("skill")) {
    const md = d.files.skill;
    const fm = /^---\s*\n([\s\S]*?)\n---/.exec(md);
    if (!fm || !skillName(md) || !/^description\s*:\s*\S/m.test(fm[1] ?? "")) add("skill.frontmatter", "error", "SKILL.md starts with a name and a one-line description between --- lines.", "files.skill");
    if (byteLength(md) > LIMITS.skillBytes) add("skill.size", "error", "SKILL.md is over 64 KB. Mini skips files that large.", "files.skill");
  }
  if (d.surfaces.includes("bot")) {
    if (!d.surfaces.includes("skill")) add("bot.needs-skill", "error", "The bot follows the agent skill, which is off.", "surfaces", { kind: "addSurface", surface: "skill", label: "Turn on the agent skill" });
    if (!d.files.bot.trim()) add("bot.empty", "error", "The bot pack is empty.", "files.bot");
    else {
      const pack = parseBotPack(d.files.bot);
      for (const p of pack.problems) add("bot.invalid", "error", p, "files.bot");
      const sk = skillName(d.files.skill);
      for (const bot of pack.bots) {
        if (sk && d.surfaces.includes("skill") && !bot.skills.includes(sk)) add("bot.skill-name", "warn", `The bot ${bot.id || "(no id)"} does not list this pack's skill, ${sk}.`, "files.bot");
      }
    }
  }
  if (hasView) {
    for (const c of hardcodedColors(d.files.styles)) add("styles.color", "warn", `src/styles.css line ${c.line} writes the colour ${c.value}. Use a kit token like var(--ink), so it follows light and dark.`, "files.styles");
  }

  return finish(d, out, manifest, scaffoldFiles(d));
}

/** The checks every draft gets last: its First look note, the contract check of its manifest, and the size of what ships. */
function finish(d: Draft, out: Issue[], manifest: Record<string, unknown>, files: Record<string, string>): Issue[] {
  const add = (...a: Parameters<typeof issue>) => out.push(issue(...a));
  // ---- First look (Labs): the note members see the first time they open this version
  const viewIds = (Array.isArray(manifest.views) ? manifest.views : []).map((v: any) => String(v?.id));
  for (const p of introProblems(d, viewIds)) add(p.code, "error", p.message, p.path);

  // ---- the generated manifest, and size
  // The id, name and version already have friendlier rows above; the contract check adds the rest (and is the safety net for those three).
  const friendly = new Set(["manifest.id", "manifest.name", "manifest.version", "manifest.publisher"]);
  const covered = (c: string) => out.some((o) => o.code.startsWith({ "manifest.id": "id.", "manifest.name": "name.", "manifest.version": "version.", "manifest.publisher": "publisher." }[c] ?? "\0"));
  // The First look rows above say the same as the contract's intro rows, in plainer words.
  const introSaid = out.some((o) => o.code.startsWith("intro."));
  out.push(...manifestProblems(manifest).filter((p) => !(friendly.has(p.code) && covered(p.code)) && !(introSaid && p.code.startsWith("manifest.intro"))));
  if (byteLength(files["manifest.json"] ?? "") > LIMITS.manifestBytes) add("size.manifest", "error", "manifest.json is over 64 KB.", "manifest");
  for (const [p, t] of Object.entries(files)) if (byteLength(t) > LIMITS.fileBytes) add("size.file", "warn", `${p} is over ${LIMITS.fileBytes / 1024} KB. Split it or trim it.`, `files.${p}`);
  if (totalBytes(files) > LIMITS.totalBytes) add("size.total", "error", `The whole app is over ${LIMITS.totalBytes / 1024 / 1024} MB.`, "files");

  const rank = { error: 0, warn: 1, hint: 2 } as const;
  return dedupe(out).sort((a, b2) => rank[a.severity] - rank[b2.severity]);
}

function dedupe(list: Issue[]): Issue[] {
  const seen = new Set<string>();
  return list.filter((i) => { const k = `${i.code}|${i.path ?? ""}|${i.message}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const hostOnly = (h: string) => h.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/\/.*$/, "");

export function surfaceTitle(s: string): string {
  return ({ main: "main view", widget: "Dashboard widget", command: "palette command", skill: "agent skill", background: "background check", bot: "bot definition" } as Record<string, string>)[s] ?? s;
}

export const counts = (issues: Issue[]) => ({
  error: issues.filter((i) => i.severity === "error").length,
  warn: issues.filter((i) => i.severity === "warn").length,
  hint: issues.filter((i) => i.severity === "hint").length,
});

/** Can the app be exported? Only errors stop it; a warning is the person's call. */
export const canExport = (issues: Issue[]) => !issues.some((i) => i.severity === "error");

/** Apply a repair to a draft and return the new draft. */
export function applyFix(d: Draft, fix: Fix): Draft {
  const caps = d.capabilities;
  switch (fix.kind) {
    case "set": return { ...d, [fix.field]: fix.value };
    case "addCapability": return caps.some((c) => c.id === fix.id) ? d : { ...d, capabilities: [...caps, newCapability(fix.id)] };
    case "removeCapability": {
      const i = caps.findIndex((c) => c.id === fix.id);
      return i < 0 ? d : { ...d, capabilities: caps.filter((_, k) => k !== i) };
    }
    case "setReason": return { ...d, capabilities: caps.map((c) => (c.id === fix.id ? { ...c, reason: fix.value } : c)) };
    case "setHosts": return { ...d, capabilities: caps.map((c) => (c.id === fix.id ? { ...c, hosts: fix.hosts } : c)) };
    case "setMode": return { ...d, capabilities: caps.map((c) => (c.id === fix.id ? { ...c, mode: fix.mode } : c)) };
    case "addSurface": return d.surfaces.includes(fix.surface) ? d : { ...d, surfaces: [...d.surfaces, fix.surface] };
  }
}
