// Voice Island (`dev.mini.voice-island`) is retired: its work is split between Voice (the session) and Island (what you see).
// This is the shell's migration (pure planning plus a runner with injected effects, so it is tested without a browser):
//   1. Both new apps installed already  → carry the settings over and remove the old app.
//   2. They are in the catalog          → offer a one-click switch (never silent: installing is the person's decision). It installs
//      what is missing, accepting only permissions the old app already had, carries the settings over, then removes the old app.
//   3. Anything fails                   → nothing is removed; Voice Island keeps working.
import { DEFAULT_SHORTCUT, parseAccelerator, judge } from "@mini/sdk/shortcut";
import { ISLAND_ID, VOICE_ID, VOICE_ISLAND_ID } from "./island";

export interface InstalledLite { id: string; version: string; enabled: boolean; views: string[]; scope: { kind: string; id?: string } }
export interface CatalogLite { packageId: string; version: string; source: string }
export interface InstallStep { packageId: string; entry: CatalogLite; update: boolean; scope: { kind: string; id?: string } }
export type Plan =
  | { kind: "none"; reason: string }
  | { kind: "retire" }
  | { kind: "offer"; install: InstallStep[] };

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
    steps.push({ packageId: id, entry, update: !!cur, scope: cur?.scope ?? old.scope ?? { kind: "user" } });
  }
  return { kind: "offer", install: steps };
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

export async function runMigration(env: MigrationEnv, plan: Plan): Promise<Outcome> {
  if (plan.kind === "none") return { ok: false, reason: plan.reason };
  try {
    if (plan.kind === "offer") {
      const allowed = await env.grantsOf(VOICE_ISLAND_ID);
      for (const step of plan.install) {
        const r = await env.install(step, allowed);
        if (r === "needs_more") return { ok: false, reason: `${step.packageId} asks for permissions Voice Island did not have. Install it from the Library.` };
      }
    }
    const old = await env.getSettings(VOICE_ISLAND_ID).catch(() => ({} as Record<string, unknown>));
    const mine = await env.getSettings(VOICE_ID).catch(() => ({} as Record<string, unknown>));
    // What the person already set on the new Voice wins over what is carried over.
    await env.saveSettings(VOICE_ID, { ...mapVoiceIslandSettings(old), ...mine });
    await env.uninstall(VOICE_ISLAND_ID);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: (e as Error)?.message || "The switch did not finish." };
  }
}
