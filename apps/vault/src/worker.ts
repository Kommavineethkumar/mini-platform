// Headless action for the Vault widget. The only thing read is the vault's own `list` (no side effects): its answer is reduced
// to "locked or not" and "how many" at once, so nothing about an item leaves this function.
import { defineWorker } from "@mini/sdk/worker";
import { vaultGlance, type VaultGlanceData } from "./widgets";

export type VaultActions = {
  "vault.widget.status.v1": { input: Record<string, never>; output: VaultGlanceData };
};

export default defineWorker<VaultActions>({
  async "vault.widget.status.v1"(_input, ctx) {
    return vaultGlance(await ctx.cap("vault", "list", {}), Date.now());
  },
});
