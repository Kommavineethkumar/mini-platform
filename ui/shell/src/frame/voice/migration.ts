// Runs the Voice Island → Voice + Island switch (state/islandMigration.ts) in the real shell.
import { api } from "../../api/client";
import { installSource } from "../../pages/library/logic";
import { apps, toast } from "../../state/store";
import { planMigration, runMigration, type InstalledLite, type MigrationEnv } from "../../state/islandMigration";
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
/** Called when the apps are loaded. Quiet when there is nothing to do; one toast with a Switch button when the person must decide. */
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
  toast("Voice Island is now two apps: Voice and Island.", {
    action: "Switch",
    onAction: () => {
      busy = true;
      void runMigration(env, plan).then((r) => {
        busy = false;
        toast(r.ok ? "Switched to Voice and Island. Your settings were kept." : r.reason, r.ok ? undefined : { icon: "warn" });
      });
    },
  });
}
