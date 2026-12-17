import { ago } from "@mini/kit";

/** The exact time, in full, for a hover or a screen reader: "Thu, Dec 17, 2026, 2:31 PM". */
export function exactTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** When a message was sent, relative ("5 min ago"), with the exact time on hover. Shown when the message is hovered or focused. */
export function SentAt({ at, now }: { at: number; now?: number }) {
  if (!Number.isFinite(at) || at <= 0) return null;
  const exact = exactTime(at);
  return <time class="msg-sent-at" dateTime={new Date(at).toISOString()} title={exact} aria-label={`Sent ${exact}`}>{ago(at, now)}</time>;
}
