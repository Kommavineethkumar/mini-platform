// Runs the Voice Island → Voice + Island switch (state/islandMigration.ts) in the real shell. When the person must decide, it asks in the
// "Switch to Voice and Island?" sheet (state/islandSwitch.ts, SwitchSheet.tsx), which then shows the switch's steps and its result (VOI-11).
import { api } from "../../api/client";
import { installSource } from "../../pages/library/logic";
import { apps, toast } from "../../state/store";
import { planMigration, runMigration, stepsFor, type InstalledLite, type MigrationEnv, type MigrationWatch, type Outcome, type Plan } from "../../state/islandMigration";
import { switchSheet } from "../../state/islandSwitch";
import { VOICE_ISLAND_ID } from "../../state/island";

const env: MigrationEnv = {
  async install(step, allowed) {
    const res = await api.install(installSource(step.entry), step.scope);
    if (res.status === "installed") return "installed";
    const caps = res.review.capabilities;
    // Only what Voice Island already held (or the host grants on its own) is accepted here; anything new is the person's call in the Library.
    if (caps.some((c) => !c.autoGranted && !allowed.includes(c.id))) return "needs_more";
    await api.confirmInstall(res.review.reviewId, caps.map((c) => c.id));
    return "installed";
  },
  grantsOf: async (id) => (await api.app(id)).grants?.map((g) => g.capability) ?? [],
  getSettings: (id) => api.settings(id),
  saveSettings: (id, s) => api.saveSettings(id, s),
  uninstall: (id) => api.uninstall(id),
};

const lite = (): InstalledLite[] => apps.value.map((a) => ({ id: a.id, version: a.version, enabled: a.enabled, views: a.manifest.views.map((v) => v.id), scope: a.scope }));

let busy = false;
let offered = false;
/** The switch the sheet asked about, kept until the person answers it. */
let pending: Plan | null = null;

/** Called when the apps are loaded. Quiet when there is nothing to do; the "Switch to Voice and Island?" sheet when the person must decide. */
export async function checkMigration(): Promise<void> {
  if (busy || !apps.value.some((a) => a.id === VOICE_ISLAND_ID)) return;
  const quiet = planMigration(lite(), []);
  if (quiet.kind === "retire") {
    busy = true;
    const r = await runMigration(env, quiet);
    busy = false;
    if (r.ok) toast("Voice Island was replaced by Voice and Island. Your settings were kept.");
    return;
  }
  if (offered) return;
  const catalog = await api.catalog().catch(() => []);
  const plan = planMigration(lite(), catalog.map((c) => ({ packageId: c.packageId, version: c.version, source: c.source, capabilities: (c.capabilities ?? (c as { manifest?: { capabilities?: { id: string }[] } }).manifest?.capabilities)?.map((k) => k.id) })));
  if (plan.kind !== "offer") return;
  offered = true;
  pending = plan;
  switchSheet.value = { phase: "ask", installs: plan.install.map((s) => s.packageId), steps: stepsFor(plan) };
}

/** Switch on the sheet: run the switch, showing each step as it starts, then the result in the same sheet. */
export async function runSwitch(run: (plan: Plan, watch: MigrationWatch) => Promise<Outcome> = (plan, watch) => runMigration(env, plan, watch)): Promise<void> {
  const plan = pending;
  if (!plan || busy) return;
  busy = true;
  const steps = stepsFor(plan);
  let kept: string[] = [];
  switchSheet.value = { phase: "moving", steps, current: steps[0] ?? "check", done: [] };
  const r = await run(plan, {
    step: (next) => {
      const cur = switchSheet.peek();
      const done = cur?.phase === "moving" && cur.current !== next ? [...cur.done, cur.current] : cur?.phase === "moving" ? cur.done : [];
      switchSheet.value = { phase: "moving", steps, current: next, done };
    },
    kept: (keys) => { kept = keys; },
  }).catch((e: unknown): Outcome => ({ ok: false, reason: (e as Error)?.message || "The switch did not finish." }));
  busy = false;
  pending = null;
  switchSheet.value = r.ok ? { phase: "done", kept } : { phase: "failed", reason: r.reason };
}

/** Not now, Done or Close. While the switch runs the sheet stays: it would otherwise hide a step that is half done. */
export function closeSwitch(): void {
  if (switchSheet.peek()?.phase === "moving") return;
  switchSheet.value = null;
}

/** For tests: a sheet asked about `plan`, as checkMigration leaves it. */
export function offerSwitchForTest(plan: Plan): void {
  pending = plan; busy = false;
  switchSheet.value = plan.kind === "offer" ? { phase: "ask", installs: plan.install.map((s) => s.packageId), steps: stepsFor(plan) } : null;
}
