// Voice Island (`dev.mini.voice-island`) is retired: its work is split between Voice (the session) and Island (what you see).
// This is the shell's migration (pure planning plus a runner with injected effects, so it is tested without a browser):
//   1. Both new apps installed already  → carry the settings over and remove the old app.
//   2. They are in the catalog          → offer a one-click switch (never silent: installing is the person's decision). It installs
//      what is missing, accepting only permissions the old app already had, carries the settings over, then removes the old app.
//   3. Order matters: the host refuses Voice while Voice Island is installed (both declare `voiceisland.say.v1` and `voiceisland.stop.v1`;
//      the refusal comes when the install is requested, SEC1). So: every check that can fail without side effects first (packages are in
//      the catalog, the permissions they need are within what Voice Island holds, its settings are read), then Island (no clash), then
//      Voice Island is removed keeping its data (the host keeps settings and storage unless asked to purge), then Voice is installed
//      and the settings carried over. The host has no dry run and a disabled Voice Island still clashes (see planMigration), so the
//      switch is only offered when Voice is bundled with Mini (nothing to download). If Voice cannot be installed, Voice Island is put back from the catalog when it is listed there.
import { DEFAULT_SHORTCUT, parseAccelerator, judge } from "@mini/sdk/shortcut";
import { ISLAND_ID, VOICE_ID, VOICE_ISLAND_ID } from "./island";

export interface InstalledLite { id: string; version: string; enabled: boolean; views: string[]; scope: { kind: string; id?: string } }
/** `capabilities`: ids the package asks for, when the catalog lists them (used to refuse early, before anything is removed). */
export interface CatalogLite { packageId: string; version: string; source: string; capabilities?: string[] }
export interface InstallStep { packageId: string; entry: CatalogLite; update: boolean; scope: { kind: string; id?: string } }
export type Plan =
  | { kind: "none"; reason: string }
  | { kind: "retire" }
  | { kind: "offer"; install: InstallStep[]; /** Voice Island's own catalog entry, when listed: used to put it back if Voice cannot be installed. */ restore?: InstallStep };

/** What the migration needs to be true of the new apps to count them as "there". */
const hasView = (a: InstalledLite | undefined, view: string) => !!a && a.enabled && a.views.includes(view);

export function planMigration(installed: readonly InstalledLite[], catalog: readonly CatalogLite[]): Plan {
  const old = installed.find((a) => a.id === VOICE_ISLAND_ID);
  if (!old) return { kind: "none", reason: "not installed" };
  const island = installed.find((a) => a.id === ISLAND_ID), voice = installed.find((a) => a.id === VOICE_ID);
  const haveIsland = hasView(island, "bar"), haveVoice = hasView(voice, "session");
  if (haveIsland && haveVoice) return { kind: "retire" };
  const steps: InstallStep[] = [];
  for (const [id, have, cur] of [[VOICE_ID, haveVoice, voice], [ISLAND_ID, haveIsland, island]] as const) {
    if (have) continue;
    if (cur && !cur.enabled) return { kind: "none", reason: `${id} is turned off` }; // the person turned it off: not ours to undo
    const entry = catalog.find((c) => c.packageId === id);
    if (!entry) return { kind: "none", reason: `${id} is not in the catalog` };
    // Voice goes in after Voice Island is removed and the host has no dry run, so a failure then cannot be undone: only offer the switch
    // when Voice comes with Mini itself (source "local", nothing to download). Disabling Voice Island instead does not lift the clash:
    // the host's `check_action_ids` (crates/mini-host/src/apps.rs) looks at every installed app, enabled or not.
    if (id === VOICE_ID && entry.source !== "local") return { kind: "none", reason: `${id} would have to be downloaded` };
    steps.push({ packageId: id, entry, update: !!cur, scope: cur?.scope ?? old.scope ?? { kind: "user" } });
  }
  const oldEntry = catalog.find((c) => c.packageId === VOICE_ISLAND_ID);
  return { kind: "offer", install: steps, ...(oldEntry ? { restore: { packageId: VOICE_ISLAND_ID, entry: oldEntry, update: false, scope: old.scope ?? { kind: "user" } } } : {}) };
}

const SAME_KEYS = ["wake", "afterReply", "autoSend", "speakReplies", "inputDevice", "provider", "language", "voice", "rate"] as const;
const SAME_TYPE: Record<(typeof SAME_KEYS)[number], string> = { wake: "string", afterReply: "string", autoSend: "boolean", speakReplies: "boolean", inputDevice: "string", provider: "string", language: "string", voice: "string", rate: "number" };

/**
 * Voice Island's settings → Voice's. Values keep their meaning. The shortcut is kept when the person chose one, but the old default
 * (Alt+Space, which types a space on a Mac) becomes the new default (⇧⌘Space), and anything the new rules would not register is dropped.
 */
export function mapVoiceIslandSettings(old: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of SAME_KEYS) if (typeof old[k] === SAME_TYPE[k] && (typeof old[k] !== "number" || Number.isFinite(old[k] as number))) out[k] = old[k];
  const sc = old.shortcut;
  if (typeof sc === "string" && sc !== "Alt+Space") {
    const p = parseAccelerator(sc);
    if (p && judge(p).ok) out.shortcut = sc;
  } else out.shortcut = DEFAULT_SHORTCUT;
  return out;
}

export interface MigrationEnv {
  /** Install (or update) a package. Resolves "installed", or "needs_more" when it asks for permissions outside `allowed` (nothing is installed then). */
  install(step: InstallStep, allowed: string[]): Promise<"installed" | "needs_more">;
  /** Capability ids Voice Island holds now. */
  grantsOf(appId: string): Promise<string[]>;
  getSettings(appId: string): Promise<Record<string, unknown>>;
  saveSettings(appId: string, s: Record<string, unknown>): Promise<unknown>;
  uninstall(appId: string): Promise<unknown>;
}
export type Outcome = { ok: true } | { ok: false; reason: string };

/** Capabilities the host grants without asking (`AUTO_GRANTED` in mini-contract). */
const AUTO_GRANTED = ["storage.kv", "storage.docs", "notify", "shell.sidebar"];
const failed = (e: unknown, fallback: string) => (e as Error)?.message || fallback;
const needsMoreText = (id: string) => `${id} asks for permissions Voice Island did not have. Install it from the Library.`;
const needsMore = (id: string): Outcome => ({ ok: false, reason: needsMoreText(id) });

export async function runMigration(env: MigrationEnv, plan: Plan): Promise<Outcome> {
  if (plan.kind === "none") return { ok: false, reason: plan.reason };
  let old: Record<string, unknown>;
  let allowed: string[] = [];
  // Everything that can fail without side effects comes first. Nothing is installed or removed until all of it passes.
  try {
    old = await env.getSettings(VOICE_ISLAND_ID);
    if (plan.kind === "offer") {
      allowed = await env.grantsOf(VOICE_ISLAND_ID);
      for (const step of plan.install) {
        if (step.entry.capabilities?.some((c) => !AUTO_GRANTED.includes(c) && !allowed.includes(c))) return needsMore(step.packageId);
      }
    }
  } catch (e) {
    return { ok: false, reason: failed(e, "The switch did not start. Voice Island is unchanged.") };
  }

  if (plan.kind === "offer") {
    // Island has no clash with Voice Island; Voice goes last, after Voice Island is out of the way.
    const steps = [...plan.install].sort((a, b) => Number(a.packageId === VOICE_ID) - Number(b.packageId === VOICE_ID));
    const voiceStep = steps.find((s) => s.packageId === VOICE_ID);
    try {
      for (const step of steps.filter((s) => s !== voiceStep)) {
        if ((await env.install(step, allowed)) === "needs_more") return needsMore(step.packageId);
      }
    } catch (e) {
      return { ok: false, reason: failed(e, "The switch did not finish. Voice Island is unchanged.") };
    }
    if (voiceStep) {
      try {
        await env.uninstall(VOICE_ISLAND_ID);
      } catch (e) {
        return { ok: false, reason: failed(e, "Voice Island could not be removed. It is unchanged.") };
      }
      let why = "";
      try {
        if ((await env.install(voiceStep, allowed)) === "installed") why = "ok";
        else why = needsMoreText(VOICE_ID);
      } catch (e) {
        why = failed(e, "Voice could not be installed.");
      }
      if (why !== "ok") return restoreOld(env, plan, allowed, why);
    }
  } else {
    try {
      await env.uninstall(VOICE_ISLAND_ID);
    } catch (e) {
      return { ok: false, reason: failed(e, "Voice Island could not be removed. It is unchanged.") };
    }
  }

  // Voice Island is gone and Voice is in: carry the settings over (read before the removal, kept in memory).
  try {
    // The host reads settings back with the manifest defaults filled in, so on a Voice that was installed just now "mine" is only defaults
    // and must not win (found against the real host: wake "tap" came back as the default "listen"). On a Voice that was already there,
    // what the person set on it wins over what is carried over.
    const fresh = plan.kind === "offer" && plan.install.some((s) => s.packageId === VOICE_ID);
    const mine = fresh ? {} : await env.getSettings(VOICE_ID).catch(() => ({} as Record<string, unknown>));
    await env.saveSettings(VOICE_ID, { ...mapVoiceIslandSettings(old), ...mine });
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: `Voice is installed, but your old settings could not be carried over: ${failed(e, "try again from Settings")}` };
  }
}

/** Voice would not install after Voice Island was removed: put Voice Island back, if the catalog lists it, so a voice app works. */
async function restoreOld(env: MigrationEnv, plan: Extract<Plan, { kind: "offer" }>, allowed: string[], why: string): Promise<Outcome> {
  if (plan.restore) {
    try {
      if ((await env.install(plan.restore, allowed)) === "installed") return { ok: false, reason: `${why} Voice Island was put back and your settings are as they were.` };
    } catch { /* falls through to the plain message */ }
  }
  return { ok: false, reason: `${why} Install Voice from the Library. Your Voice Island settings are kept and carry over then.` };
}
