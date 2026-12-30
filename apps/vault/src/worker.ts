// Headless action for the Vault widget. It reads the vault's own `status` (no side effects, never asked per use): whether
// the vault is locked and how many items it holds, and nothing about any item. A host older than `status` answers that
// the op does not exist; then the widget reads `list` as before and reduces it to the same two facts at once, so nothing
// about an item leaves this function either way.
// Saving one login (the Browser's "Save login" offer): the input is checked and handed to the vault's own `saveLogin`, which
// the host asks the person about and which keeps one login per site and sign-in name. The password is never logged, kept
// or sent back.
import { defineWorker } from "@mini/sdk/worker";
import { SAVED_KEY } from "./saved";
import { vaultGlance, type VaultGlanceData } from "./widgets";

export type LoginSaveStatus = "created" | "updated" | "unchanged";
export interface LoginSaveInput { site: string; username?: string; password: string }
export interface LoginSaveOutput { status: LoginSaveStatus; id: string; name: string; site: string; username: string }

export type VaultActions = {
  "vault.widget.status.v1": { input: Record<string, never>; output: VaultGlanceData };
  "vault.login.save.v1": { input: LoginSaveInput; output: LoginSaveOutput };
};

/** The caller sent something that cannot be saved: said as that, not as a fault of Vault. */
const wrong = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
/** The checked input of `vault.login.save.v1`. The messages never repeat what was given. */
function loginToSave(input: unknown): { site: string; username: string; password: string } {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const site = typeof i.site === "string" ? i.site.trim().toLowerCase() : "";
  if (!site) throw wrong("Give the site this login is for.");
  if (site.length > 253 || [...site].some((c) => /\s/.test(c) || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw wrong("Give the site as a web address, such as example.com.");
  if (i.username !== undefined && i.username !== null && typeof i.username !== "string") throw wrong("The sign-in name must be text.");
  const username = typeof i.username === "string" ? i.username.trim() : "";
  if (username.length > 500) throw wrong("The sign-in name is too long (500 characters at most).");
  if (typeof i.password !== "string" || !i.password) throw wrong("Give the password to save.");
  if (i.password.length > 4096) throw wrong("The password is too long (4096 characters at most).");
  return { site, username, password: i.password };
}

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
  async "vault.login.save.v1"(input, ctx) {
    const login = loginToSave(input);
    const answer = await ctx.cap<{ status?: unknown; item?: { id?: unknown; name?: unknown } } | null>("vault", "saveLogin", login);
    const status = answer?.status;
    if ((status !== "created" && status !== "updated" && status !== "unchanged") || typeof answer?.item?.id !== "string") throw new Error("Vault did not say whether the login was saved.");
    // The login is saved either way: an open list that is not told shows it the next time it is read.
    if (status !== "unchanged") await ctx.cap("storage.kv", "set", { key: SAVED_KEY, value: Date.now() }).catch(() => {});
    return { status, id: answer.item.id, name: typeof answer.item.name === "string" ? answer.item.name : login.site, site: login.site, username: login.username };
  },
});
