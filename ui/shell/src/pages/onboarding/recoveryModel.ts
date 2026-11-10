// Recovery-key step (D13) and the Locked screen: pure logic, unit tested in tests/recovery.test.ts.
import type { DataProtectionStatus } from "../../api/client";

export type RecoveryView = "loading" | "setup" | "unlock" | "show" | "saved";

/** What the step shows for the host's data-protection status. */
export function recoveryView(st: DataProtectionStatus | undefined, pendingKey: boolean): RecoveryView {
  if (!st) return "loading";
  if (st.state === "needs_setup") return "setup";
  if (st.state === "locked") return "unlock";
  if (pendingKey || st.recovery?.acknowledged === false) return "show";
  return "saved";
}

/**
 * First run no longer stops at the key: the last screen shows a "Save recovery key" pill while the host has a key the
 * person has not confirmed, or protection is not set up yet. A locked or unknown status shows nothing.
 */
export const needsRecovery = (st?: DataProtectionStatus) => !!st && st.state !== "locked" && (st.recoveryPending || st.recovery?.acknowledged === false || st.state === "needs_setup");

/** Continue is allowed once the key is saved (confirmed by the person), or nothing is left to save. */
export const canContinue = (view: RecoveryView, confirmed: boolean) => (view === "show" ? confirmed : view === "saved");

export const MIN_PASSPHRASE = 8;

/** A message for the passphrase form, or `undefined` when it can be sent. */
export function passphraseProblem(pass: string, again: string): string | undefined {
  if (pass.length < MIN_PASSPHRASE) return `Use at least ${MIN_PASSPHRASE} characters.`;
  if (pass !== again) return "The two passphrases are not the same.";
  return undefined;
}

/** Plain words for a lock reason (Locked screen). */
export function lockText(reason: DataProtectionStatus["reason"], why?: string): { title: string; sub: string } {
  switch (reason) {
    case "user_locked": return { title: "Mini is locked", sub: "Your data is closed. Enter your passphrase or your recovery key to open it." };
    case "os_key_lost": return { title: "Mini cannot open your data", sub: "The key in this computer's keychain is missing, for example after a reset or on a new computer. Enter your recovery key." };
    case "os_access_denied": return { title: "The keychain said no", sub: "Mini needs the keychain to open your data. Try again and choose Allow, or enter your recovery key." };
    case "keyring_lost": return { title: "The key file is missing", sub: "Your data is still encrypted and Mini will not make a new key over it. Restore the key file from a backup, then enter your recovery key." };
    default: return { title: "Enter your passphrase", sub: why ? `Mini cannot use a keychain here (${why}). Your passphrase opens your data.` : "Your passphrase opens your data." };
  }
}

/** Group a recovery key into lines for reading it out: 4 groups of 4 characters per line. */
export function keyLines(key: string): string[] {
  const groups = key.split("-");
  const out: string[] = [];
  for (let i = 0; i < groups.length; i += 4) out.push(groups.slice(i, i + 4).join("  "));
  return out;
}

/** Retention days as the settings field shows them: `0` is "until I delete". */
export const daysLabel = (d: number) => (d === 0 ? "Until I delete" : d === 1 ? "1 day" : `${d} days`);
export function parseDays(text: string): number | undefined {
  const t = text.trim();
  if (!/^\d{1,4}$/.test(t)) return undefined;
  const n = Number(t);
  return n <= 3650 ? n : undefined;
}
