// The post-update "What's new" note (flow UPD-06): after Mini relaunches on a new version, the restored-session strip (or, when
// it does not show, a toast) offers "What's new", a short note on which version Mini is now, which it was, and which apps came
// back on a new version with it. Everything comes from what the shell already reads
// at start (the host's status and the installed apps); the last versions seen are kept on this device only
// (localStorage `mini.whatsNew.seen`). Nothing is fetched and nothing is sent. The first start on a device records the versions
// and says nothing: there is no "before" to compare with.
import { effect, signal } from "@preact/signals";

export const SEEN_KEY = "mini.whatsNew.seen";
/** At most this many app lines; the rest are counted ("and 3 more apps"). */
export const APP_LINES = 5;

export interface VersionSnapshot { version: string; apps: Record<string, string> }
export interface AppChange { name: string; from?: string; to: string }
export interface WhatsNew { from: string; to: string; apps: AppChange[]; more: number }

const VERSION = /^[\w.+-]{1,64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A stored snapshot, or null when it is missing or not ours. */
export function parseSnapshot(raw: unknown): VersionSnapshot | null {
  if (!isObj(raw) || typeof raw.version !== "string" || !VERSION.test(raw.version)) return null;
  const apps: Record<string, string> = {};
  if (isObj(raw.apps)) for (const [id, v] of Object.entries(raw.apps)) if (typeof v === "string" && VERSION.test(v)) apps[id] = v;
  return { version: raw.version, apps };
}

/** The snapshot of what runs now: Mini's version and each installed app's. */
export function snapshotOf(version: string, apps: readonly { id: string; version?: string }[]): VersionSnapshot {
  const out: Record<string, string> = {};
  for (const a of apps) if (typeof a.version === "string" && VERSION.test(a.version)) out[a.id] = a.version;
  return { version, apps: out };
}

/**
 * What changed since `prev`, or null when Mini's own version did not (or there is no `prev`). Apps that are new since then,
 * or on another version, are listed by name; at most APP_LINES of them, the rest counted in `more`.
 */
export function whatsNewFrom(prev: VersionSnapshot | null, now: VersionSnapshot, names: Readonly<Record<string, string>> = {}): WhatsNew | null {
  if (!prev || !VERSION.test(now.version) || prev.version === now.version) return null;
  const changes: AppChange[] = [];
  for (const [id, to] of Object.entries(now.apps)) {
    const from = prev.apps[id];
    if (from === to) continue;
    changes.push({ name: names[id] || id.split(".").pop() || id, ...(from ? { from } : {}), to });
  }
  changes.sort((a, b) => a.name.localeCompare(b.name));
  return { from: prev.version, to: now.version, apps: changes.slice(0, APP_LINES), more: Math.max(0, changes.length - APP_LINES) };
}

/** "Notes 2.6.0 → 2.7.0", or "Pomodoro 0.1.0 (new)". */
export const changeLine = (c: AppChange) => (c.from ? `${c.name} ${c.from} → ${c.to}` : `${c.name} ${c.to} (new)`);

// ---------------------------------------------------------------- the note in the shell
/** What changed with the last update, until the person has read it ("Got it"). */
export const whatsNew = signal<WhatsNew | null>(null);
/** The note is open (the restored-session strip's "What's new" button, or the toast's). */
export const whatsNewOpen = signal(false);
export function openWhatsNew(): void { if (whatsNew.peek()) whatsNewOpen.value = true; }
/** Read: close it and do not offer it again. */
export function dismissWhatsNew(): void { whatsNewOpen.value = false; whatsNew.value = null; }

function readSeen(): VersionSnapshot | null {
  try { return parseSnapshot(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null")); } catch { return null; }
}
function writeSeen(s: VersionSnapshot): void {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(s)); } catch { /* private mode: the note may show again next time */ }
}

export interface WhatsNewSources {
  ready: () => boolean;
  version: () => string | undefined;
  apps: () => readonly { id: string; version?: string; manifest?: { name?: string } }[];
}
let stop: (() => void) | null = null;
/**
 * Once the shell is ready, compare what runs now with what ran last time on this device and raise the note when Mini's version
 * changed. From then on the snapshot follows the installed apps, so an app updated during a session is not reported later as
 * part of Mini's update. Idempotent; returns the stop.
 */
export function wireWhatsNew(src: WhatsNewSources): () => void {
  if (stop) return stop;
  let checked = false;
  const off = effect(() => {
    if (!src.ready()) return;
    const version = src.version();
    const apps = src.apps();
    if (!version || !VERSION.test(version) || !apps.length) return;
    const now = snapshotOf(version, apps);
    if (!checked) {
      checked = true;
      const names: Record<string, string> = {};
      for (const a of apps) if (a.manifest?.name) names[a.id] = a.manifest.name;
      const note = whatsNewFrom(readSeen(), now, names);
      if (note) whatsNew.value = note;
    }
    writeSeen(now);
  });
  stop = () => { off(); stop = null; };
  return stop;
}
/** For tests. */
export function resetWhatsNewForTests(): void { stop?.(); stop = null; whatsNew.value = null; whatsNewOpen.value = false; }
