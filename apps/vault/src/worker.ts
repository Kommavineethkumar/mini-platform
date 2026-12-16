// Headless actions. The widget's: the only thing read is the vault's own `list` (no side effects), and its answer is reduced
// to "locked or not" and "how many" at once, so nothing about an item leaves this function. Saving one login (the Browser's
// "Save login" offer): the input is checked and handed to the vault's own `saveLogin`, which the host asks the person about
// and which keeps one login per site and sign-in name. The password is never logged, kept or sent back.
import { defineWorker } from "@mini/sdk/worker";
import { vaultGlance, type VaultGlanceData } from "./widgets";

export type LoginSaveStatus = "created" | "updated" | "unchanged";
export interface LoginSaveInput { site: string; username?: string; password: string }
export interface LoginSaveOutput { status: LoginSaveStatus; id: string; name: string; site: string; username: string }

export type VaultActions = {
  "vault.widget.status.v1": { input: Record<string, never>; output: VaultGlanceData };
  "vault.login.save.v1": { input: LoginSaveInput; output: LoginSaveOutput };
};

/** The checked input of `vault.login.save.v1`. The messages never repeat what was given. */
function loginToSave(input: unknown): { site: string; username: string; password: string } {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const site = typeof i.site === "string" ? i.site.trim().toLowerCase() : "";
  if (!site) throw new Error("Give the site this login is for.");
  if (site.length > 253 || [...site].some((c) => /\s/.test(c) || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw new Error("Give the site as a web address, such as example.com.");
  if (i.username !== undefined && i.username !== null && typeof i.username !== "string") throw new Error("The sign-in name must be text.");
  const username = typeof i.username === "string" ? i.username.trim() : "";
  if (username.length > 500) throw new Error("The sign-in name is too long (500 characters at most).");
  if (typeof i.password !== "string" || !i.password) throw new Error("Give the password to save.");
  if (i.password.length > 4096) throw new Error("The password is too long (4096 characters at most).");
  return { site, username, password: i.password };
}

export default defineWorker<VaultActions>({
  async "vault.widget.status.v1"(_input, ctx) {
    return vaultGlance(await ctx.cap("vault", "list", {}), Date.now());
  },
  async "vault.login.save.v1"(input, ctx) {
    const login = loginToSave(input);
    const answer = await ctx.cap<{ status?: unknown; item?: { id?: unknown; name?: unknown } } | null>("vault", "saveLogin", login);
    const status = answer?.status;
    if ((status !== "created" && status !== "updated" && status !== "unchanged") || typeof answer?.item?.id !== "string") throw new Error("Vault did not say whether the login was saved.");
    return { status, id: answer.item.id, name: typeof answer.item.name === "string" ? answer.item.name : login.site, site: login.site, username: login.username };
  },
});
