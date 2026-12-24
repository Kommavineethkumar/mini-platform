// Recovery-key step (D13) and the Locked screen: pure logic, unit tested in tests/recovery.test.ts.
import { platformKind, type PlatformKind } from "@mini/kit";
import type { DataProtectionStatus } from "../../api/client";
import { linuxDesktop } from "../../state/desktopWords";
import { type Platform, platformOf } from "../settings/engineLogic";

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

/** What this computer calls the place that keeps passwords for its programs: a keyring on Linux, a keychain elsewhere. */
export function keychainWord(platform: Platform = linuxDesktop() ? "linux" : platformOf(typeof navigator !== "undefined" ? navigator.userAgent : "")): "keyring" | "keychain" {
  return platform === "linux" ? "keyring" : "keychain";
}

/** Where this system keeps Mini's key: a keychain or a keyring, or what Windows does instead. */
export type KeyStore = "keyring" | "keychain" | "windows";
const keyStore = (): KeyStore => (platformKind() === "windows" ? "windows" : keychainWord());

/** The store as a sentence names it. */
export function keyKeeper(store: KeyStore = keyStore()): { the: string; a: string; here: string } {
  return store === "windows"
    ? { the: "Windows data protection", a: "Windows data protection", here: "Windows data protection" }
    : { the: `the ${store}`, a: `a ${store}`, here: `this computer's ${store}` };
}

/** Plain words for a lock reason (Locked screen). */
export function lockText(reason: DataProtectionStatus["reason"], why?: string, store: KeyStore = keyStore()): { title: string; sub: string } {
  switch (reason) {
    case "user_locked": return { title: "Mini is locked", sub: "Your data is closed. Enter your passphrase or your recovery key to open it." };
    case "os_key_lost": return { title: "Mini cannot open your data", sub: `${store === "windows" ? "The key that Windows protects" : `The key in ${keyKeeper(store).here}`} is missing, for example after a reset or on a new computer. Enter your recovery key.` };
    case "os_access_denied":
      if (store === "windows") return { title: "Windows did not give Mini the key", sub: "Mini needs Windows data protection to open your data. Try again, or enter your recovery key." };
      return store === "keyring"
        ? { title: "The keyring is locked", sub: "Mini needs your keyring to open your data. Try again and enter the keyring's password (usually the one you sign in with), or enter your recovery key." }
        : { title: "The keychain said no", sub: "Mini needs the keychain to open your data. Try again and choose Allow, or enter your recovery key." };
    case "keyring_lost": return { title: "The key file is missing", sub: "Your data is still encrypted and Mini will not make a new key over it. Restore the key file from a backup, then enter your recovery key." };
    default: return { title: "Enter your passphrase", sub: why ? `Mini cannot use ${keyKeeper(store).a} here (${why}). Your passphrase opens your data.` : "Your passphrase opens your data." };
  }
}

/** Group a recovery key into lines for reading it out: 4 groups of 4 characters per line. */
export function keyLines(key: string): string[] {
  const groups = key.split("-");
  const out: string[] = [];
  for (let i = 0; i < groups.length; i += 4) out.push(groups.slice(i, i + 4).join("  "));
  return out;
}

/** A recovery key is 56 characters, printed as 14 groups of 4 (crates/mini-seal/src/recovery.rs: CHARS, GROUP). */
export const RECOVERY_KEY_CHARS = 56;
export const RECOVERY_KEY_GROUPS = 14;
// The host's alphabet (Crockford base32: no I, L, O or U) plus the three look-alikes it reads as 1, 1 and 0.
const KEY_CHARS = "0123456789ABCDEFGHJKMNPQRSTVWXYZILO";

export type RecoveryKeyShape =
  | { state: "empty" | "short" | "long" | "ok"; count: number }
  | { state: "bad"; count: number; char: string; position: number };

/**
 * The shape of what was typed, read the way the host reads it: dashes, underscores and spaces are skipped and capitals
 * do not matter. "ok" means the length and characters are right, never that this is the right key: the key carries a
 * check the host verifies, and only the host knows which key opens the data.
 */
export function recoveryKeyShape(input: string): RecoveryKeyShape {
  let count = 0;
  for (const c of input) {
    if (c === "-" || c === "_" || /\s/.test(c)) continue;
    count += 1;
    // ASCII only, as the host uppercases: "ı" must not pass as "I".
    if (c.charCodeAt(0) > 127 || !KEY_CHARS.includes(c.toUpperCase())) return { state: "bad", count, char: c, position: count };
  }
  if (count === 0) return { state: "empty", count };
  if (count < RECOVERY_KEY_CHARS) return { state: "short", count };
  return { state: count === RECOVERY_KEY_CHARS ? "ok" : "long", count };
}

/** The line under the recovery key field: the expected shape first, then how far the typed text is from it. */
export function recoveryKeyHint(shape: RecoveryKeyShape): string {
  switch (shape.state) {
    case "empty": return `${RECOVERY_KEY_GROUPS} groups of 4 letters and numbers, ${RECOVERY_KEY_CHARS} in all. Capitals, dashes and spaces do not matter.`;
    case "short": return `${shape.count} of ${RECOVERY_KEY_CHARS} characters. Capitals, dashes and spaces do not matter.`;
    case "long": return `${shape.count} characters, and a recovery key has ${RECOVERY_KEY_CHARS}. Look for a group typed twice.`;
    case "bad": return `A recovery key does not use "${shape.char}". Check character ${shape.position}.`;
    default: return `${RECOVERY_KEY_CHARS} of ${RECOVERY_KEY_CHARS} characters, the right shape. Mini checks the key itself when you unlock.`;
  }
}

/** Retention days as the settings field shows them: `0` is "until I delete". */
export const daysLabel = (d: number) => (d === 0 ? "Until I delete" : d === 1 ? "1 day" : `${d} days`);
export function parseDays(text: string): number | undefined {
  const t = text.trim();
  if (!/^\d{1,4}$/.test(t)) return undefined;
  const n = Number(t);
  return n <= 3650 ? n : undefined;
}
