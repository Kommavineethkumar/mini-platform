// Workspace kits, the shell's side: publish a saved recipe to the team, preview and apply a kit to a new workspace, and
// choose whether to adopt a newer version. The Portal holds the kits (`/orgs/{org}/kits`); this device keeps only a small
// pointer per workspace (which kit and version it was made from, and what the person left out) so an update can be
// offered. Nothing here installs an app, runs a command or rearranges a workspace the person has not accepted a diff for.
import { signal } from "@preact/signals";
import { api, explain } from "../api/client";
import { CORE, emptyLayout } from "./layout";
import { bundleEnv, savedLayoutFor, savedLayouts } from "./savedLayouts";
import { activeWorkspaceId, appById, layout, refreshContexts, replaceLayout, status, switchContext, failToast, toast, writeWorkspaceLayout } from "./store";
import { pageTitle } from "./pages";
import { exportKit, diffKits, kitAsRecipe, planKit, type KitBody, type KitDeclined, type KitDiff, type KitExportInput, type KitPlan, type KitEnv } from "./workspaceKit";

/** A view of a kit as a person knows it: its app's name, or the page's own. */
export const viewName = (id: string, view?: string): string => (id === CORE ? pageTitle(view ?? "") : appById.peek().get(id)?.manifest.name ?? id);

/** A kit as the Portal lists it (no body). */
export interface KitSummary { name: string; description: string; version: number; bytes: number; publishedBy: { name?: string } | null; publishedAt: number }
export interface KitVersion extends KitSummary { body: KitBody }
export interface KitTeam { account: string; org: string }

/** Which kit and version a workspace was made from, and what the person left out. */
export interface Adoption {
  account: string;
  org: string;
  kit: string;
  version: number;
  declined: { apps: string[]; links: string[]; instructions: boolean };
  /** The newest version the person chose not to take, so it is not offered again until another is published. */
  skippedVersion?: number;
  adoptedAt: number;
}

export const KIT_ADOPTIONS_KEY = "mini.workspaceKits.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
function load(): Record<string, Adoption> {
  try { const v = ls?.getItem(KIT_ADOPTIONS_KEY); const o = v ? JSON.parse(v) : {}; return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch { return {}; }
}
/** workspace id → the kit it was made from. */
export const kitAdoptions = signal<Record<string, Adoption>>(load());
function remember(ws: string, a: Adoption | null) {
  const next = { ...kitAdoptions.value };
  if (a) next[ws] = a; else delete next[ws];
  kitAdoptions.value = next;
  try { ls?.setItem(KIT_ADOPTIONS_KEY, JSON.stringify(next)); } catch { /* private mode or full: kept for this session */ }
}
export const adoptionOf = (workspace: string): Adoption | null => kitAdoptions.value[workspace] ?? null;

const base = (t: KitTeam) => `orgs/${encodeURIComponent(t.org)}/kits`;

export const listKits = (t: KitTeam) => api.portal<{ kits: KitSummary[] }>(t.account, "GET", base(t)).then((r) => r.kits);
export const fetchKit = (t: KitTeam, name: string, version?: number, init?: { cache: "no-store" }) =>
  api.portal<{ kit: KitVersion }>(t.account, "GET", `${base(t)}/${encodeURIComponent(name)}${version ? `?version=${version}` : ""}`, undefined, init).then((r) => r.kit);

/** Publish (or republish as the next version) a saved layout as a kit. Admins only; the Portal refuses anyone else. */
export async function publishKit(t: KitTeam, name: string, description: string, input: KitExportInput): Promise<{ ok: boolean; version?: number; problems: string[]; dropped: string[] }> {
  const x = exportKit(input);
  if (!x.kit) return { ok: false, problems: x.problems, dropped: x.dropped };
  try {
    const r = await api.portal<{ kit: { version: number } }>(t.account, "POST", base(t), { name, description, body: x.kit });
    return { ok: true, version: r.kit.version, problems: [], dropped: x.dropped };
  } catch (e) {
    return { ok: false, problems: [explain(e)], dropped: x.dropped };
  }
}

/**
 * The version Portal will give the next publish under `name` (flow ACC-11). Portal's publish takes no version field: it
 * numbers versions itself, one past the highest it has had under that name. Read from the live list (`listKits`), so a
 * name that exists gives its latest + 1. A name not in the list gives 1, but Portal continues the numbering of a kit
 * that was retracted, which the list does not show (`afterRetract`). Undefined while the list is not read.
 */
export function nextKitVersion(kits: readonly KitSummary[] | null | undefined, name: string): { version: number; republish: boolean } | undefined {
  if (!kits || !name) return undefined;
  const latest = kits.find((k) => k.name === name);
  return latest ? { version: latest.version + 1, republish: true } : { version: 1, republish: false };
}

/** The read-only version line under the kit's name: the number and why it cannot be typed. */
export function kitVersionText(next: { version: number; republish: boolean } | undefined, loadFailed: boolean): { value: string; note: string } {
  const why = "Portal numbers each published version itself and takes no version from Mini, so this cannot be changed here.";
  if (!next) return loadFailed
    ? { value: "Assigned by Portal", note: `Mini could not read the kits already published. ${why}` }
    : { value: "Reading…", note: why };
  if (next.republish) return { value: `Version ${next.version}`, note: `${why} If nothing changed since version ${next.version - 1}, Portal keeps version ${next.version - 1}.` };
  return { value: "Version 1", note: `${why} A kit by this name that was retracted continues from its last number.` };
}

function kitEnv(): KitEnv {
  return {
    ...bundleEnv(),
    hostVersion: status.value?.version ?? "0.0.0",
    installed: (appId) => { const a = appById.value.get(appId); return a?.enabled !== false ? a?.manifest : undefined; },
  };
}

/** Plan applying a fetched kit to a new workspace (see `planKit`). Pure; nothing is created. */
export const previewKit = (kit: KitBody, workspace: string, declined?: KitDeclined): KitPlan => planKit(kit, { workspace, declined }, kitEnv());

const record = (t: KitTeam, k: KitVersion, plan: KitPlan, declined: KitDeclined): Adoption => ({
  account: t.account, org: t.org, kit: k.name, version: k.version,
  declined: { apps: plan.declinedApps, links: plan.declinedLinks, instructions: !!declined.instructions }, adoptedAt: Date.now(),
});

/**
 * Apply `kit` to a NEW workspace: plan it, let the person confirm the plan (`confirm`), then create the workspace, store the
 * kit's layout as its layout and remember where it came from. The workspace on screen is not touched.
 */
export async function applyKit(t: KitTeam, kit: KitVersion, input: { workspace: string; declined?: KitDeclined }, confirm: (plan: KitPlan) => Promise<boolean>): Promise<{ ok: boolean; workspace?: string; plan: KitPlan }> {
  const plan = planKit(kit.body, input, kitEnv());
  if (plan.status === "blocked") { toast(plan.problems[0] ?? "This kit cannot be applied here.", { icon: "warn" }); return { ok: false, plan }; }
  if (!(await confirm(plan))) return { ok: false, plan };
  const current = previewKit(kit.body, input.workspace, input.declined);
  if (current.status === "blocked") {
    toast(current.problems[0] ?? "This kit cannot be applied here.", { icon: "warn" });
    return { ok: false, plan: current };
  }
  try {
    const w = await api.createLocalWorkspace(plan.workspace);
    await writeWorkspaceLayout(w.id, plan.layout);
    remember(w.id, record(t, kit, plan, input.declined ?? {}));
    await refreshContexts();
    await switchContext({ workspace: w.id });
    const left = plan.missingOptional.length ? ` ${plan.missingOptional.length === 1 ? "One optional app is" : `${plan.missingOptional.length} optional apps are`} not installed and left out.` : "";
    toast(`Workspace “${w.name}” opened from the kit “${kit.name}”.${left}`, { icon: left ? "warn" : "check" });
    return { ok: true, workspace: w.id, plan };
  } catch (e) {
    failToast(e);
    return { ok: false, plan };
  }
}

// ------------------------------------------------------------------ updates
export interface KitUpdate {
  adoption: Adoption;
  /** The newest version the Portal has. */
  latest: KitVersion;
  /** True when `latest` is newer than the adopted version and was not skipped. */
  available: boolean;
  /** What would change in this workspace if the person accepted. Null when no update. */
  diff: KitDiff | null;
  /** Applying `latest` the way this workspace adopted the kit (same declined apps and links). */
  plan: KitPlan | null;
}

/** Look for a newer version of the kit `workspace` was made from. Reads only: the workspace is never changed here. */
export async function checkKitUpdate(workspace: string): Promise<KitUpdate | null> {
  const adoption = adoptionOf(workspace);
  if (!adoption) return null;
  const t = { account: adoption.account, org: adoption.org };
  const latest = await fetchKit(t, adoption.kit);
  const available = latest.version > adoption.version && latest.version !== adoption.skippedVersion;
  if (!available) return { adoption, latest, available: false, diff: null, plan: null };
  const current = await fetchKit(t, adoption.kit, adoption.version).catch(() => null);
  const declined: KitDeclined = { apps: adoption.declined.apps, links: adoption.declined.links, instructions: adoption.declined.instructions };
  return {
    adoption, latest, available: true, diff: diffKits(current?.body ?? null, latest.body, viewName),
    plan: planKit(latest.body, { workspace: workspace || "workspace", declined }, kitEnv()),
  };
}

/** The person said no to this version: it is not offered again, and the workspace stays exactly as it is. */
export function skipKitUpdate(workspace: string, version: number) {
  const a = adoptionOf(workspace);
  if (a) remember(workspace, { ...a, skippedVersion: version });
}

/**
 * The person accepted the diff for `workspace`: replace its layout with the new version's and move its pointer forward.
 * On screen the live layout is rearranged in place (frames are reused); another workspace's layout is written to its store.
 */
export async function adoptKitUpdate(workspace: string, update: KitUpdate, stillReviewing = () => true, reviewAgain = () => {}): Promise<boolean> {
  const { plan, latest, adoption } = update;
  if (!update.available || !plan) return false;
  if (plan.status === "blocked") { toast(plan.problems[0] ?? "This update cannot be applied here.", { icon: "warn" }); return false; }
  const reviewIsCurrent = () => stillReviewing() && adoptionOf(workspace) === adoption;
  const rejectReview = () => { reviewAgain(); return false; };
  if (!reviewIsCurrent()) return rejectReview();
  try {
    const fresh = await fetchKit({ account: adoption.account, org: adoption.org }, adoption.kit, undefined, { cache: "no-store" });
    if (!reviewIsCurrent() || fresh.name !== adoption.kit || fresh.name !== latest.name ||
        fresh.version !== latest.version || JSON.stringify(fresh.body) !== JSON.stringify(latest.body)) return rejectReview();
  } catch { return rejectReview(); }
  const current = previewKit(latest.body, workspace || "workspace", adoption.declined);
  if (current.status === "blocked") { toast(current.problems[0] ?? "This update cannot be applied here.", { icon: "warn" }); return false; }
  try {
    const active = activeWorkspaceId.value === workspace;
    if (active) {
      const recipe = kitAsRecipe(latest.body, "kit", "Kit", new Set([...plan.declinedApps, ...plan.missingOptional]));
      const r = savedLayoutFor(layout.value, recipe, bundleEnv());
      if (r.layout === layout.value) { toast("Nothing in this kit can be opened here.", { icon: "warn" }); return false; }
      replaceLayout(r.layout, r.closed, r.focus);
    } else {
      await writeWorkspaceLayout(workspace, plan.layout);
    }
    remember(workspace, { ...adoption, version: latest.version, skippedVersion: undefined, adoptedAt: Date.now() });
    // The active layout's normal save runs later, independently of the adoption record.
    if (active) toast(`Applied version ${latest.version} of “${latest.name}” in this window. Saving hasn’t been confirmed.`);
    else toast(`Updated to version ${latest.version} of “${latest.name}”.`, { icon: "check" });
    return true;
  } catch (e) {
    failToast(e);
    return false;
  }
}

/** The saved recipes a person can publish as kits. */
export const publishableLayouts = () => savedLayouts.value.filter((s) => s.kind !== "structure");
export { emptyLayout };
