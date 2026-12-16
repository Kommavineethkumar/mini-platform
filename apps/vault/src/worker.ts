// Headless action for the Vault widget. It reads the vault's own `status` (no side effects, never asked per use): whether
// the vault is locked and how many items it holds, and nothing about any item. A host older than `status` answers that
// the op does not exist; then the widget reads `list` as before and reduces it to the same two facts at once, so nothing
// about an item leaves this function either way.
import { defineWorker } from "@mini/sdk/worker";
import { vaultGlance, type VaultGlanceData } from "./widgets";

export type VaultActions = {
  "vault.widget.status.v1": { input: Record<string, never>; output: VaultGlanceData };
};

/** An older host has no `status` op and says so with `not_found` ("vault has no operation status."). */
function noStatusOp(e: unknown): boolean {
  const err = e as { code?: unknown; message?: unknown } | null;
  return err?.code === "not_found" || (typeof err?.message === "string" && err.message.includes("no operation status"));
}

export default defineWorker<VaultActions>({
  async "vault.widget.status.v1"(_input, ctx) {
    let answer: unknown;
    try {
      answer = await ctx.cap("vault", "status", {});
    } catch (e) {
      if (!noStatusOp(e)) throw e;
      answer = await ctx.cap("vault", "list", {});
    }
    return vaultGlance(answer, Date.now());
  },
});
