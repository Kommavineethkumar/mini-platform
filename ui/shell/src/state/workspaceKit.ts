// Workspace kits: a team workflow kept by the Portal as a versioned starting point (apps, layout, entry links, optional
// instructions). Everything here is pure: exporting a kit from a saved recipe, planning what applying it would do, and
// diffing two versions. Placing the views is `planRecipe`'s job (state/savedLayouts.ts), so a kit and a personal recipe
// open the same way; the Portal stores the kit, there is no second store of layouts.
//
// A kit never carries one person's sessions, view params, local paths or secrets: `exportKit` rebuilds the payload from
// a fixed whitelist of fields (the Portal re-checks the same shape and refuses the rest), and the recipient's apply
// only ever creates a fresh workspace or, after they accept a shown diff, replaces one workspace's layout.
import type { Manifest, Slot } from "@mini/types";
import { columnSlots, CORE, dockOf, sidePanelOf, type Mode, type ShellLayout } from "./layout";
import { BROWSER_APP, cleanName, planRecipe, type BundleEnv, type SavedLayout, type SavedPane } from "./savedLayouts";

export interface KitApp { appId: string; required?: boolean }
export interface KitPane { col: number; appId: string; viewId: string; size?: number }
export interface KitLayout {
  mode: Mode;
  weights: number[];
  dock: { size: number; span: "first" | "all"; appId?: string; viewId?: string } | null;
  panes: KitPane[];
  sidePanel: { appId: string; viewId: string } | null;
}
export interface KitLink { title: string; url: string; optional?: boolean }
export interface KitBody {
  format: 1;
  host?: { minVersion?: string };
  apps: KitApp[];
  layout: KitLayout;
  links?: KitLink[];
  instructions?: string;
}

export const MAX_KIT_APPS = 40;
export const MAX_KIT_LINKS = 20;
export const MAX_KIT_PANES = 12;
export const MAX_KIT_INSTRUCTIONS = 8000;

// ------------------------------------------------------------------ what must never leave
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const LOCAL_PATH = /(^|[\s"'(=])(\/(users|home|private|var\/folders)\/|~\/|[a-z]:\\|file:)/i;
const SECRET = /(bearer\s|-----begin|sk-live|sk-ant|sk-proj|ghp_|gho_|xoxb-|password=|token=|secret=|api_key=|AKIA[0-9A-Z]{8}|gh[usr]_[a-z0-9]{16}|github_pat_|glpat-|xox[aprs]-|sk_live_|AIza[\w-]{30}|eyJ[\w-]{8,}\.[\w-]{8}|:\/\/[^\s/:@]*:[^\s/@]+@)/i;
/** Text that looks like a local path or a credential (never exported, never shown as a kit's). */
export const looksPrivate = (s: string) => LOCAL_PATH.test(s) || SECRET.test(s);

/** A web address a kit may carry: http(s), a host, no user name or password, no query (a query can hold a token). */
export function kitUrl(s: string): string | null {
  try {
    const u = new URL(s.trim());
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname || u.username || u.password || u.search) return null;
    u.hash = "";
    const out = u.href;
    return out.length <= 2000 && !looksPrivate(out.replace(/^https?:\/\/[^/]*/i, "")) ? out : null;
  } catch { return null; }
}

// ------------------------------------------------------------------ export
export interface KitExportInput {
  /** The saved layout to publish (a recipe or a bundle; its view params are never read). */
  layout: SavedLayout;
  /** Apps that a recipient may leave out. Every other app of the layout is required. */
  optionalApps?: readonly string[];
  links?: readonly KitLink[];
  instructions?: string;
  minVersion?: string;
}
export interface KitExport {
  kit: KitBody | null;
  /** Why nothing can be exported. */
  problems: string[];
  /** What was left out of the kit on purpose, for the person to see. */
  dropped: string[];
}

const num = (n: unknown, d: number) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : d);

/** Build the kit payload from a saved layout. Only whitelisted fields are copied, so nothing else can ride along. */
export function exportKit(input: KitExportInput): KitExport {
  const s = input.layout;
  const problems: string[] = [];
  const dropped: string[] = [];
  const keep = (appId: string, viewId: string) => SAFE_ID.test(appId) && SAFE_ID.test(viewId);

  const panes: KitPane[] = [];
  for (const p of (s.panes ?? []) as SavedPane[]) {
    if (!keep(p.appId, p.viewId) || !Number.isInteger(p.col) || p.col < 0 || p.col > 2) { dropped.push(`a view of ${String(p.appId)}`); continue; }
    panes.push({ col: p.col, appId: p.appId, viewId: p.viewId, ...(p.size !== undefined ? { size: num(p.size, 1) } : {}) });
  }
  if (panes.length > MAX_KIT_PANES) problems.push(`A kit has at most ${MAX_KIT_PANES} views.`);
  let dock: KitLayout["dock"] = null;
  if (s.dock) {
    dock = { size: Math.round(num(s.dock.size, 220)), span: s.dock.span === "all" ? "all" : "first" };
    if (s.dock.appId && s.dock.viewId) {
      if (keep(s.dock.appId, s.dock.viewId)) dock = { ...dock, appId: s.dock.appId, viewId: s.dock.viewId };
      else dropped.push(`the dock's view of ${s.dock.appId}`);
    }
  }
  const sp = s.sidePanel && keep(s.sidePanel.appId, s.sidePanel.viewId) ? { appId: s.sidePanel.appId, viewId: s.sidePanel.viewId } : null;

  const used: string[] = [];
  for (const id of [...panes.map((p) => p.appId), dock?.appId, sp?.appId]) if (id && id !== CORE && !used.includes(id)) used.push(id);
  if (!used.length) problems.push(`“${s.name}” has no apps to share.`);
  const optional = new Set(input.optionalApps ?? []);
  const apps: KitApp[] = used.map((appId) => ({ appId, required: !optional.has(appId) }));
  if (apps.length > MAX_KIT_APPS) problems.push(`A kit names at most ${MAX_KIT_APPS} apps.`);

  const links: KitLink[] = [];
  for (const l of input.links ?? []) {
    const url = kitUrl(l.url);
    const title = cleanName(l.title ?? "");
    if (!url || !title || looksPrivate(title)) { dropped.push(`the link “${title || l.url}”`); continue; }
    links.push({ title, url, ...(l.optional ? { optional: true } : {}) });
  }
  if (links.length > MAX_KIT_LINKS) problems.push(`A kit has at most ${MAX_KIT_LINKS} entry links.`);
  let instructions = (input.instructions ?? "").trim();
  if (instructions && looksPrivate(instructions)) { dropped.push("the team instructions (they look like they hold a path or a secret)"); instructions = ""; }
  if (instructions.length > MAX_KIT_INSTRUCTIONS) problems.push(`Team instructions are at most ${MAX_KIT_INSTRUCTIONS} characters.`);
  const minVersion = (input.minVersion ?? "").trim();
  if (minVersion && !/^\d+(\.\d+){0,3}$/.test(minVersion)) problems.push("The minimum version must look like 1.4.0.");
  if (problems.length) return { kit: null, problems, dropped };

  const mode = Math.max(1, Math.min(3, s.mode)) as Mode;
  const weights = (s.weights.length ? s.weights : [1]).slice(0, 3).map((w) => num(w, 1));
  const kit: KitBody = {
    format: 1,
    ...(minVersion ? { host: { minVersion } } : {}),
    apps,
    layout: { mode, weights, dock, panes, sidePanel: sp },
    ...(links.length ? { links } : {}),
    ...(instructions ? { instructions } : {}),
  };
  return { kit, problems, dropped };
}

// ------------------------------------------------------------------ versions
/** Numeric compare of dotted versions; a pre-release tag ("-beta.1") is ignored. <0 when a is older than b. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => (v.split(/[-+]/)[0] ?? "").split(".").map((x) => Number.parseInt(x, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

// ------------------------------------------------------------------ plan
/** What the person leaves out when applying. Required apps cannot be declined. */
export interface KitDeclined { apps?: readonly string[]; links?: readonly string[]; instructions?: boolean }
export interface KitEnv extends BundleEnv {
  /** This host's version (`GET /status`). */
  hostVersion: string;
  /** The manifest of the installed, enabled copy that runs here. */
  installed: (appId: string) => Pick<Manifest, "name" | "views"> | undefined;
}
export interface KitPlan {
  workspace: string;
  /** `ready` can be applied; `blocked` cannot (see `problems`). */
  status: "ready" | "blocked";
  problems: string[];
  incompatibleHost: boolean;
  /** Required apps that are not installed here. These block the apply. */
  missingRequired: string[];
  /** Optional apps that are not installed here (left out). */
  missingOptional: string[];
  /** Optional apps the person declined (left out). */
  declinedApps: string[];
  /** The fresh workspace's layout. */
  layout: ShellLayout;
  apps: string[];
  /** Entry links the person keeps (the first opens in the Browser when the kit has one). */
  links: KitLink[];
  declinedLinks: string[];
  /** Team instructions the person keeps, or null. */
  instructions: string | null;
  declinedInstructions: boolean;
  /** The address that opens in the Browser, if any. */
  url: string | null;
}

/** The kit as a recipe-shaped layout, minus the apps `leave` names, so `planRecipe` places it. */
export function kitAsRecipe(kit: KitBody, id: string, name: string, leave: ReadonlySet<string>): SavedLayout {
  const l = kit.layout;
  const panes = l.panes.filter((p) => !leave.has(p.appId));
  const dock = l.dock && !(l.dock.appId && leave.has(l.dock.appId)) ? l.dock : null;
  const side = l.sidePanel && !leave.has(l.sidePanel.appId) ? l.sidePanel : null;
  return {
    id, name, kind: "recipe", pinned: false, mode: l.mode, weights: l.weights,
    panes, ...(dock ? { dock } : {}), ...(side ? { sidePanel: side } : {}), createdAt: 0, updatedAt: 0,
  };
}

function requiredViewProblems(kit: KitLayout, required: ReadonlySet<string>, layout: ShellLayout, env: KitEnv): string[] {
  const problems = new Set<string>();
  const panes = columnSlots(layout);
  const check = (wanted: { appId?: string; viewId?: string } | null, placed: { appId: string; viewId: string } | null | undefined, slot: Slot) => {
    if (!wanted?.appId || !required.has(wanted.appId)) return;
    const app = env.installed(wanted.appId);
    if (!app) return; // The missing app is already listed, rather than listing all its views.
    const view = app.views.find((v) => v.id === wanted.viewId);
    if (!view?.slots.includes(slot)) {
      const id = wanted.viewId ?? "";
      const name = view?.title || (/^[a-z]+(?:-[a-z]+)*$/.test(id) ? id.replace(/(^|-)([a-z])/g, (_, sep, c: string) => (sep ? " " : "") + c.toUpperCase()) : "");
      problems.add(`This kit needs ${name || "a view"} from ${app.name}, but your installed copy can’t open it here.`);
    } else if (placed?.appId !== wanted.appId || placed.viewId !== wanted.viewId) {
      problems.add(slot === "pane" && kit.mode > env.maxCols
        ? "This window cannot fit all the views this kit needs. Try a wider window."
        : "This kit’s layout cannot place all its required views. Ask the kit publisher for an updated kit.");
    }
  };
  for (const pane of kit.panes) check(pane, panes[pane.col], "pane");
  check(kit.dock, dockOf(layout), "dock");
  check(kit.sidePanel, sidePanelOf(layout), "sidebar-panel");
  return [...problems];
}

/** Plan applying `kit` to a fresh workspace called `workspace`. Pure: nothing is created or installed. */
export function planKit(kit: KitBody, input: { workspace: string; declined?: KitDeclined }, env: KitEnv): KitPlan {
  const problems: string[] = [];
  const workspace = cleanName(input.workspace);
  if (!workspace) problems.push("Give the new workspace a name.");
  const min = kit.host?.minVersion;
  const incompatibleHost = !!min && compareVersions(env.hostVersion, min) < 0;
  if (incompatibleHost) problems.push(`This kit needs Mini ${min} or newer; this is ${env.hostVersion}.`);

  const required = new Set(kit.apps.filter((a) => a.required === true).map((a) => a.appId));
  const asked = new Set(input.declined?.apps ?? []);
  const declinedApps = kit.apps.map((a) => a.appId).filter((id) => asked.has(id) && !required.has(id));
  for (const id of asked) if (required.has(id)) problems.push(`${id} is required by this kit and cannot be left out.`);
  const missingRequired = [...required].filter((id) => !env.installed(id));
  if (missingRequired.length) problems.push(`Install ${missingRequired.join(", ")} first: this kit needs ${missingRequired.length === 1 ? "it" : "them"}.`);
  const missingOptional = kit.apps.filter((a) => !required.has(a.appId) && !asked.has(a.appId) && !env.installed(a.appId)).map((a) => a.appId);

  const leave = new Set([...declinedApps, ...missingOptional]);
  const recipe = kitAsRecipe(kit, "kit", workspace || "Kit", leave);
  const keptLinks = (kit.links ?? []).filter((l) => !(l.optional && (input.declined?.links ?? []).includes(l.url)));
  const declinedLinks = (kit.links ?? []).filter((l) => !keptLinks.includes(l)).map((l) => l.url);
  const first = keptLinks[0] ? kitUrl(keptLinks[0].url) : null;
  const probe = planRecipe(recipe, { workspace: workspace || "Kit" }, env);
  const url = first && probe.apps.includes(BROWSER_APP) ? first : null;
  const rp = url ? planRecipe(recipe, { workspace: workspace || "Kit", url }, env) : probe;
  // The recipe plan's own complaint about "none of the apps installed" is covered by the missing-app messages above.
  problems.push(...requiredViewProblems(kit.layout, required, rp.layout, env));
  for (const p of rp.problems) if (!problems.includes(p) && p !== "Give the new workspace a name.") problems.push(p);

  const declinedInstructions = !!input.declined?.instructions;
  return {
    workspace, status: problems.length ? "blocked" : "ready", problems, incompatibleHost, missingRequired, missingOptional, declinedApps,
    layout: rp.layout, apps: rp.apps, links: keptLinks, declinedLinks,
    instructions: kit.instructions && !declinedInstructions ? kit.instructions : null, declinedInstructions, url: rp.url,
  };
}

// ------------------------------------------------------------------ diff
export interface KitDiff {
  changed: boolean;
  host: { from: string | null; to: string | null } | null;
  apps: { added: string[]; removed: string[]; nowRequired: string[]; nowOptional: string[] };
  layout: { changed: boolean; from: string; to: string };
  links: { added: KitLink[]; removed: KitLink[] };
  instructions: "added" | "removed" | "changed" | null;
  /** One line per change, for the confirmation the person reads before accepting. */
  summary: string[];
}

/** A short description of a kit's arrangement: columns of views, a dock, a sidebar panel. `name` says a view as a person knows it. */
export function describeKitLayout(l: KitLayout, name: (appId: string, viewId?: string) => string = (a, v) => `${a}/${v}`): string {
  const cols = Array.from({ length: l.mode }, (_, c) => l.panes.filter((p) => p.col === c).map((p) => name(p.appId, p.viewId)).join(" + ") || "empty");
  const pct = (() => { const sum = l.weights.reduce((a, b) => a + b, 0) || 1; return l.weights.map((w) => Math.round((w / sum) * 100)).join("/"); })();
  return `${cols.join(" | ")} (${l.mode === 1 ? "single" : pct})${l.dock ? ` + dock ${l.dock.appId ? name(l.dock.appId, l.dock.viewId) : ""}`.trimEnd() : ""}${l.sidePanel ? ` + side ${name(l.sidePanel.appId, l.sidePanel.viewId)}` : ""}`;
}

/** What changes going from `from` (the version the workspace was made from; null when unknown) to `to`. */
export function diffKits(from: KitBody | null, to: KitBody, name?: (appId: string, viewId?: string) => string): KitDiff {
  const say = (list: string[]) => list.map((id) => (name ? name(id) : id)).join(", ");
  const a = from ?? { format: 1 as const, apps: [], layout: { mode: 1 as Mode, weights: [1], dock: null, panes: [], sidePanel: null }, links: [] };
  const ids = (k: KitBody) => k.apps.map((x) => x.appId);
  const req = (k: KitBody) => new Set(k.apps.filter((x) => x.required === true).map((x) => x.appId));
  const added = ids(to).filter((id) => !ids(a).includes(id));
  const removed = ids(a).filter((id) => !ids(to).includes(id));
  const ra = req(a);
  const rb = req(to);
  const both = ids(to).filter((id) => ids(a).includes(id));
  const nowRequired = both.filter((id) => rb.has(id) && !ra.has(id));
  const nowOptional = both.filter((id) => !rb.has(id) && ra.has(id));
  const la = describeKitLayout(a.layout, name);
  const lb = describeKitLayout(to.layout, name);
  const layoutChanged = JSON.stringify(a.layout) !== JSON.stringify(to.layout);
  const urls = (k: KitBody) => (k.links ?? []).map((l) => l.url);
  const linkAdded = (to.links ?? []).filter((l) => !urls(a).includes(l.url));
  const linkRemoved = (a.links ?? []).filter((l) => !urls(to).includes(l.url));
  const ia = a.instructions ?? "";
  const ib = to.instructions ?? "";
  const instructions = ia === ib ? null : !ia ? "added" : !ib ? "removed" : "changed";
  const ma = a.host?.minVersion ?? null;
  const mb = to.host?.minVersion ?? null;
  const host = ma === mb ? null : { from: ma, to: mb };

  const summary: string[] = [];
  if (host) summary.push(mb ? `Needs Mini ${mb} or newer${ma ? ` (was ${ma})` : ""}.` : "No longer needs a minimum Mini version.");
  if (added.length) summary.push(`Adds ${say(added)}.`);
  if (removed.length) summary.push(`Drops ${say(removed)}.`);
  if (nowRequired.length) summary.push(`${say(nowRequired)} now required.`);
  if (nowOptional.length) summary.push(`${say(nowOptional)} now optional.`);
  if (layoutChanged) summary.push(`Layout changes from ${la} to ${lb}.`);
  for (const l of linkAdded) summary.push(`Adds the link “${l.title}”.`);
  for (const l of linkRemoved) summary.push(`Drops the link “${l.title}”.`);
  if (instructions) summary.push(`Team instructions ${instructions}.`);
  return {
    changed: summary.length > 0, host, apps: { added, removed, nowRequired, nowOptional },
    layout: { changed: layoutChanged, from: la, to: lb }, links: { added: linkAdded, removed: linkRemoved }, instructions, summary,
  };
}
