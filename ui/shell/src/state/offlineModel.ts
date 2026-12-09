// Pre-mended, STA-04 (design hub settings.html#premended, FLOWS.md "Mini is offline"): the words for a computer that lost
// its network. Pure: no preact, no store. The store (offline.ts) follows the window's online and offline events; the top
// band's chip (frame/OfflineChip.tsx) draws these words in the kit's ErrorCard.
//
// Nothing here is a fix. Mini has no setting that brings a network back, so the card stages nothing and offers no button:
// it says what happened, what is safe, the one thing to do, and when the active organisation was last synced (the host's
// own `fetchedAt` for its policy, never a guess). When the network is back the chip goes and one quiet notice says so.

/** The organisation the window is in, with the host's last sync of its policy (null: never synced on this computer). */
export interface OfflineOrg { name: string; syncedAt: number | null }

export interface OfflineInput {
  /** When this window saw the network go (or when it started without one). */
  since: number;
  now: number;
  org?: OfflineOrg | null;
}

export interface OfflineWords {
  /** The chip's own text. */
  chip: string;
  /** The chip's accessible name and tooltip. */
  label: string;
  title: string;
  happened: string;
  safe: string;
  todo: string;
  /** "Acme was last synced at 14:58." Only in an organisation's workspace. */
  synced?: string;
}

/** Offline for less than this is a blink: the chip went and came, so no "Back online" notice. */
export const BACK_ONLINE_AFTER_MS = 3000;

const DAY = 86_400_000;

function sameDay(a: number, b: number): boolean {
  const x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/** A 24-hour clock time ("14:58"), as the rest of the shell writes times. */
export function clockTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** "14:58" today, "yesterday at 14:58", else "Mon 3 Nov at 14:58". */
export function whenWords(ms: number, now: number): string {
  if (sameDay(ms, now)) return clockTime(ms);
  if (sameDay(ms, now - DAY)) return `yesterday at ${clockTime(ms)}`;
  const day = new Date(ms).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return `${day} at ${clockTime(ms)}`;
}

/** How long, in words: "a few seconds", "1 minute", "4 minutes", "2 hours", "3 days" (rounded down past a minute). */
export function spanWords(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return "a few seconds";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} ${m === 1 ? "minute" : "minutes"}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} ${h === 1 ? "hour" : "hours"}`;
  const d = Math.floor(h / 24);
  return `${d} days`;
}

/** The chip's and the card's words while offline. */
export function offlineWords({ since, now, org }: OfflineInput): OfflineWords {
  const at = whenWords(since, now);
  const name = org?.name.trim();
  const syncedAt = org?.syncedAt;
  const synced = name
    ? syncedAt != null && syncedAt <= now
      ? `${name} was last synced ${sameDay(syncedAt, now) ? "at " : ""}${whenWords(syncedAt, now)}.`
      : `${name} has not synced to this computer yet.`
    : undefined;
  return {
    chip: "Offline",
    label: `Offline since ${at}. Show what still works`,
    title: "You’re offline",
    happened: name
      ? `This computer has had no network since ${at}, so Mini can’t reach the internet or ${name}’s portal.`
      : `This computer has had no network since ${at}, so Mini can’t reach the internet.`,
    safe: "Apps that work on this computer keep working, and nothing you saved was lost.",
    todo: "Check your Wi-Fi or network cable. There is nothing to press here: Mini notices when the network is back.",
    synced,
  };
}

/** The one notice when the network is back, or null after a blink (under BACK_ONLINE_AFTER_MS). */
export function backOnlineText(since: number, now: number): string | null {
  const gone = now - since;
  if (!(gone >= BACK_ONLINE_AFTER_MS)) return null;
  return `Back online. You were offline for ${spanWords(gone)}.`;
}
