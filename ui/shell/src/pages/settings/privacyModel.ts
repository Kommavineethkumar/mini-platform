// Settings, Privacy and data: the words and rules that do not need a screen (unit tested in tests/privacy.model.test.ts).
import { platformKind, type PlatformKind } from "@mini/kit";
import { localDay } from "@mini/sdk/days";
import { keyKeeper } from "../onboarding/recoveryModel";
import type { AutoLock, BackupInfo, DataProtectionStatus } from "../../api/client";
import { keychainWord } from "../onboarding/recoveryModel";

type Keystore = DataProtectionStatus["keystore"];

/** What the computer Mini runs on calls its own check that it is you, inside a sentence. An older host names none: it had only Touch ID. */
export const ownerCheckName = (s: Pick<DataProtectionStatus, "touchId">): string => s.touchId?.name || "Touch ID";
export const ownerCheckFirst = (s: Pick<DataProtectionStatus, "touchId">): string => ownerCheckName(s).replace(/^./, (c) => c.toUpperCase());

/** Said under that setting: who asks and what happens when the first way fails, or what it cannot do here. */
export function ownerCheckHelp(s: Pick<DataProtectionStatus, "touchId" | "hasOsSlot">): string {
  if (!s.hasOsSlot) return "This computer does not keep Mini's key, so it can't open Mini for you. Mini only asks before a secret is shown or used.";
  return ownerCheckName(s) === "Touch ID" ? "Mini asks for your account password if your fingerprint does not work." : "Your system asks in its own window. Mini never sees what you enter.";
}

/** The host's `keystore.backend` ids (mini-seal osstore) in plain words. */
export function storeName(backend: string): string {
  switch (backend) {
    case "macos-keychain": return "this Mac's keychain";
    case "windows-dpapi": return "Windows data protection (your Windows account)";
    case "secret-service": return "this computer's keyring (Secret Service)";
    case "key-file": return "a key file in Mini's data folder";
    case "memory": return "a temporary key store (testing)";
    case "none": return "no keystore";
    default: return `the key store "${backend}"`;
  }
}

/**
 * What unlocked Mini, said from the slot that actually did it and the keystore behind that slot. The "os" slot is
 * whatever this computer provides: a keychain on a Mac, DPAPI on Windows, the Secret Service on Linux, or (the weak
 * test setting `MINI_KEYSTORE=keyfile`) a plain key file, which must never be called a keychain.
 */
export function unlockText(s: Pick<DataProtectionStatus, "state" | "reason" | "unlockedBy" | "keystore" | "hasOsSlot">): string {
  if (s.state === "needs_setup") return "Locked until you choose a passphrase.";
  if (s.state === "locked") {
    switch (s.reason) {
      case "user_locked": return "Locked. Enter your passphrase or recovery key to open it.";
      case "needs_passphrase": return "Locked. Your passphrase opens it.";
      case "os_key_lost": return `Locked. The key in ${storeName(s.keystore.backend)} is missing.`;
      case "os_access_denied": return `Locked. ${capital(storeName(s.keystore.backend))} did not give Mini the key.`;
      case "keyring_lost": return "Locked. The key file is missing.";
      default: return "Locked.";
    }
  }
  switch (s.unlockedBy ?? "os") {
    case "passphrase": return "Unlocked with your passphrase.";
    case "recovery": return "Unlocked with your recovery key.";
    default: return `Unlocked with ${storeName(s.keystore.backend)}.`;
  }
}

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Said when the system keeps no key for Mini, without a full stop. */
export const noKeychain = (p: PlatformKind = platformKind()): string => (p === "windows" ? "Windows data protection is not available to Mini here" : `This computer has no ${keychainWord()} Mini can use`);

/** One sentence under the level badge, matching the keystore. */
export function levelNote(level: string, ks: Keystore): string {
  const where = storeName(ks.backend);
  switch (level) {
    case "Strong": return `The key is in ${where} and only Mini can ask for it.`;
    case "Standard": return `The key is in ${where}. Other programs you run could ask for it too.`;
    case "Passphrase": return "Your passphrase guards the key. It is as strong as the passphrase.";
    case "Weak":
      return ks.backend === "key-file"
        ? `The key sits in a file next to your data. This only stops other user accounts. Use a passphrase or ${keyKeeper().a}.`
        : `${noKeychain()}. Use a passphrase.`;
    default: return "";
  }
}

// ---------------------------------------------------------------- auto-lock (DP9)

export const IDLE_CHOICES: { minutes: number; label: string }[] = [
  { minutes: 0, label: "Never" }, { minutes: 5, label: "5 minutes" }, { minutes: 15, label: "15 minutes" },
  { minutes: 30, label: "30 minutes" }, { minutes: 60, label: "1 hour" }, { minutes: 240, label: "4 hours" },
];
export const idleLabel = (m: number) => IDLE_CHOICES.find((c) => c.minutes === m)?.label ?? `${m} minutes`;

/** Nothing is at hand to open Mini once it is locked: no passphrase, no check by this computer, and a recovery key nobody said they saved. */
export const nothingToOpenWith = (s: Pick<DataProtectionStatus, "hasPassphrase" | "hasOsSlot" | "touchId" | "recovery">): boolean =>
  !s.hasPassphrase && s.recovery?.acknowledged === false && !(s.touchId?.enabled && s.touchId.available && s.hasOsSlot);
/** Asked before such a lock. Started again, Mini opens by itself with this computer's own key. */
export const LOCK_ASK = {
  title: "Lock with nothing to open it?",
  body: "You have no passphrase and have not saved your recovery key. Until Mini is started again, there is no way to open it.",
  confirm: "Lock anyway",
} as const;

/** Said under the auto-lock settings: what happens after Mini locks, depending on how it can be opened again. */
export function unlockHint(s: Pick<DataProtectionStatus, "hasPassphrase" | "hasOsSlot" | "touchId"> & Partial<Pick<DataProtectionStatus, "recovery">>): string {
  if (s.touchId?.enabled && s.touchId.available && s.hasOsSlot) return `To open Mini again you use ${ownerCheckName(s)}, or enter your passphrase or recovery key.`;
  if (s.hasPassphrase) return "To open Mini again you enter your passphrase or your recovery key.";
  if (nothingToOpenWith({ ...s, recovery: s.recovery })) return "Save your recovery key or add a passphrase first: you need one of them to open Mini again.";
  return "To open Mini again you enter your recovery key. Add a passphrase below for a quicker way.";
}

/** The idle clock. Pure, so tests can drive it without timers. */
export interface IdleState { lastActive: number; lastTick: number }
/** A gap this long between two ticks of a short timer means the computer slept (timers stop while it sleeps). */
export const SLEEP_GAP_MS = 45_000;
export const TICK_MS = 10_000;

export type LockDecision = "none" | "idle" | "sleep";

/** What the tick at `now` should do. Pure: the caller keeps `IdleState` and sets it with `advance`. */
export function lockDecision(st: IdleState, now: number, al: Pick<AutoLock, "idleMinutes" | "onSleep"> | undefined): LockDecision {
  if (!al) return "none";
  if (al.onSleep && now - st.lastTick > SLEEP_GAP_MS) return "sleep";
  if (al.idleMinutes > 0 && now - st.lastActive >= al.idleMinutes * 60_000) return "idle";
  return "none";
}
export const advance = (st: IdleState, now: number, active: boolean): IdleState => ({ lastActive: active ? now : st.lastActive, lastTick: now });

// ---------------------------------------------------------------- how long things are kept

/** The periods offered, in days; 0 keeps everything until the person deletes it. */
export const KEEP_CHOICES: readonly number[] = [30, 90, 365, 0];
/** The choices for a class kept for `days` now: a period set elsewhere (45 days) stays in the list, in its place. */
export const keepOptions = (days: number): number[] =>
  KEEP_CHOICES.includes(days) ? [...KEEP_CHOICES] : [...KEEP_CHOICES, days].sort((a, b) => (a || Infinity) - (b || Infinity));
export const keepLabel = (days: number): string => (days === 0 ? "Until I delete it" : days === 365 ? "1 year" : days === 1 ? "1 day" : `${days} days`);

interface KeepClass { days: number; personDays: number; orgMax?: number | null; orgMin?: number | null }
/** The days that would be in force for a choice: the organisation's most and least count here as they do in the host (retention.rs). */
function daysInForce(pick: number, c: KeepClass): number {
  const capped = c.orgMax && (pick === 0 || pick > c.orgMax) ? c.orgMax : pick;
  return c.orgMin && capped !== 0 && capped < c.orgMin ? c.orgMin : capped;
}
/**
 * What saving would delete, said before Save: each kind whose time in force gets shorter. Empty when nothing does (a longer time, or
 * one the organisation's own rule makes the same as now). `kept`: the person once chose to keep their older conversations.
 */
export function shorterLine(rows: readonly { id: string; what: string; pick: number; now: KeepClass }[], kept = false): string {
  const long = (d: number) => d || Infinity;
  const cut = rows.map((r) => ({ ...r, days: daysInForce(r.pick, r.now) })).filter((r) => r.pick !== r.now.personDays && long(r.days) < long(r.now.days));
  if (!cut.length) return "";
  const names = cut.map((r) => `${r.what} older than ${keepLabel(r.days)}`);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return `Once you save, ${list} ${cut.length > 1 || cut[0]?.id !== "history" ? "are" : "is"} deleted for good within a day.${kept && cut.some((r) => r.id === "transcripts") ? " The older conversations you chose to keep stay." : ""}`;
}

// ---------------------------------------------------------------- backup (DP8)

export const BACKUP_EXT = ".minibackup";
/** The host takes 768 MB with the file written out as text (`MAX_UPLOAD` in crates/mini-host/src/backup.rs), which makes it a third larger. */
export const MAX_BACKUP_BYTES = 570 * 1024 * 1024;
/** Why a chosen file is not read at all, or `undefined` when it can be. */
export const backupFileProblem = (bytes: number): string | undefined =>
  bytes > MAX_BACKUP_BYTES ? `This file is larger than Mini can restore (${sizeLabel(MAX_BACKUP_BYTES)}).` : bytes === 0 ? "This file is empty. Choose the backup again." : undefined;

export const backupFileName = (d = new Date()) => `mini-backup-${localDay(d)}${BACKUP_EXT}`;

export const MIN_BACKUP_PASSPHRASE = 8;
/** A message for the backup passphrase form, or `undefined` when it can be used. */
export function backupSecretProblem(pass: string, again: string): string | undefined {
  if (pass.length < MIN_BACKUP_PASSPHRASE) return `Use at least ${MIN_BACKUP_PASSPHRASE} characters.`;
  if (pass !== again) return "The two passphrases are not the same.";
  return undefined;
}

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** What the file needs to open it, in words, before the person is asked for anything. */
export function backupNeeds(info: BackupInfo): string {
  return info.wrap === "recovery"
    ? `This backup is sealed with a recovery key${info.recoveryFingerprint ? ` (key check ${info.recoveryFingerprint})` : ""}. Enter that recovery key.`
    : "This backup is sealed with a passphrase. Enter the passphrase you chose when you made it.";
}

// ---------------------------------------------------------------- bytes <-> base64 (no big strings in one call)

export function bytesToBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === "function") return native.call(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}
export function base64ToBytes(b64: string): Uint8Array {
  const fromB64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  if (typeof fromB64 === "function") return fromB64(b64);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------- Delete browsing data
export type ClearRange = "hour" | "day" | "week" | "all";
export const CLEAR_RANGES: { value: ClearRange; label: string; ms?: number }[] = [
  { value: "hour", label: "Last hour", ms: 3_600_000 },
  { value: "day", label: "Last day", ms: 86_400_000 },
  { value: "week", label: "Last 7 days", ms: 7 * 86_400_000 },
  { value: "all", label: "All time" },
];
/** The `since` (ms since epoch) to send for a range; undefined clears everything. */
export function clearSince(range: ClearRange, now: number): number | undefined {
  const ms = CLEAR_RANGES.find((r) => r.value === range)?.ms;
  return ms === undefined ? undefined : now - ms;
}
/** The confirm question for a range. */
export function clearTitle(range: ClearRange): string {
  if (range === "all") return "Delete all browsing history?";
  return `Delete browsing history from the ${CLEAR_RANGES.find((r) => r.value === range)!.label.toLowerCase()}?`;
}

/**
 * Whose visits to delete. The host's clear op (`POST /api/v1/data/clear-browsing`, crates/mini-host/src/retention.rs) takes
 * `since` or `agentOnly`; with `agentOnly` it deletes every visit the agent made, whatever the range, so the range is not
 * offered then. Cookies and site data have no clear op, so they are not offered at all (CLEAR_NOT_COVERED says so).
 */
export type ClearWho = "everyone" | "agent";
export const CLEAR_WHO: { value: ClearWho; label: string }[] = [
  { value: "everyone", label: "Mine and the agent's" },
  { value: "agent", label: "Only the agent's" },
];
/** What the Kinds row says: browsing history is the one kind this deletes. */
export const CLEAR_KINDS = "Browsing history: the pages you and the agent visited.";
export const CLEAR_NOT_COVERED = "Cookies and site data are kept by the browser engine for each site; Mini cannot delete them from here yet. Passwords and bookmarks are never part of this.";

/**
 * Agent storage (what agents saved for web sites in the Browser) is not browsing history, so it is deleted only when asked for,
 * and the host takes that only with a clear of everything: `agentStorage` together with `since`, `agentOnly` or `run` is
 * refused (crates/mini-host/src/dataapi.rs, clear_browsing). So it is offered for "Mine and the agent's" over "All time" and
 * for nothing else; offering it anywhere else would be a button the host answers with an error.
 */
export function agentStorageOffered(range: ClearRange, who: ClearWho): boolean {
  return who === "everyone" && range === "all";
}
/** The row that offers it: plain words, no codenames. */
export const CLEAR_AGENT_STORAGE = { title: "Agent storage", sub: "What agents saved for web sites in the Browser. It goes only with all browsing history, from all time.", label: "Also delete agent storage" };

/** The body for the clear op. `agentStorage` is sent only where the host accepts it (agentStorageOffered). */
export function clearBody(range: ClearRange, who: ClearWho, now: number, agentStorage = false): { since?: number; agentOnly?: boolean; agentStorage?: true } {
  if (who === "agent") return { agentOnly: true };
  const since = clearSince(range, now);
  if (since === undefined) return agentStorage ? { agentStorage: true } : {};
  return { since };
}
/** The confirm question for a range and whose visits. */
export function clearQuestion(range: ClearRange, who: ClearWho, agentStorage = false): string {
  if (agentStorage && agentStorageOffered(range, who)) return "Delete all browsing history and agent storage?";
  return who === "agent" ? "Delete all of the agent's browsing history?" : clearTitle(range);
}
/** What the button would delete now, said beside it: the everyday case, or the choice made under More choices. */
export function clearScope(who: ClearWho, agentStorage = false): string {
  if (who === "agent") return "Deletes only the agent's visits, from any time. Your own visits stay.";
  return agentStorage
    ? "Deletes your visits, the agent's, and everything agents saved for web sites."
    : "Deletes your visits and the agent's. Never your passwords or bookmarks.";
}
/** The confirm dialog's line under the question. */
export function clearWarning(who: ClearWho, agentStorage = false): string {
  if (who === "agent") return "Every visit the agent made is deleted; your own visits stay. This cannot be undone.";
  return agentStorage
    ? "Visits by you and by the agent are deleted, and so is everything agents saved for web sites. This cannot be undone."
    : "Visits by you and by the agent are deleted. This cannot be undone.";
}
/** Said when agent storage was asked for and the host's answer does not say what happened to it. */
export const AGENT_STORAGE_NOT_DELETED = "Agent storage was not deleted.";

/**
 * The result line, from the op's own counts: visits, and the site stores whose agent storage went (only when it was asked for).
 * The host counts per workspace, so a site kept in two workspaces is two site stores; the line says "site stores", not web sites.
 */
export function clearedLine(n: number, sites?: number): string {
  const visits = !Number.isFinite(n) || n <= 0 ? "" : `${n.toLocaleString("en-US")} ${n === 1 ? "visit" : "visits"}`;
  if (sites === undefined) return visits ? `Cleared ${visits}.` : "Nothing to delete: no visits matched.";
  const stored = !Number.isFinite(sites) || sites <= 0 ? "" : `agent storage (${sites.toLocaleString("en-US")} ${sites === 1 ? "site store" : "site stores"})`;
  if (visits && stored) return `Cleared ${visits} and ${stored}.`;
  if (visits) return `Cleared ${visits}. No agent storage to delete.`;
  if (stored) return `Cleared ${stored}. No visits to delete.`;
  return "Nothing to delete: no visits matched and no agent storage was kept.";
}
