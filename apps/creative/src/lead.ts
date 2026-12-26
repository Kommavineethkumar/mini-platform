// Follow the host (Labs): whoever hosts a live session can have the room follow them round the board, and bring
// everyone to one card with a single press.
//
// The reference is Vinny's old prototype, "Apps made together", where a host builds live and the others "hop in" to
// watch. Nothing is copied. What is Mini's own:
// - following is gentle, never a lock: the host's place shows as a soft ring in their own colour with their name, and
//   the follower's board glides there; the moment a follower reaches for the board themselves, they are left to look
//   around on their own, with one button to follow again;
// - the host's place is where they already are: the card they last touched, which the live layer shares anyway, so
//   leading costs the host nothing but the switch;
// - "Bring everyone here" is the one call that reaches people looking around too, a ripple out from the card, heard
//   once by a screen reader, and never replayed to someone who joins later.
// Like the plan, the lead is one entry of the room, written whole by the host's controls.
import type { Entry, Item, Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const LEAD_SETTING = "labsFollowHost";
/** The lab is on only when the setting is exactly `true`. */
export function leadLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[LEAD_SETTING] === true;
}

/** The one place in a session that holds the lead. */
export const LEAD_ID = "lead";
/** A call to come over is news for this long; someone who opens the board later does not hear it. */
export const CALL_FRESH_MS = 20_000;

/**
 * The host's lead: `on` while the room follows them. `call` counts the times they brought everyone to a card, and `card`
 * is the card of the latest call (null before the first). `at` is when the lead last changed.
 */
export interface Lead { t: "lead"; on: boolean; call: number; card: string | null; by: Person; at: number }

const LEAD_KEYS = new Set(["t", "on", "call", "card", "by", "at"]);
const CARD_ID_MAX = 128;

/** Why a value cannot be stored as a lead; null when it can. The person is checked with every other item's, in model.ts. */
export function leadProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => !LEAD_KEYS.has(k))) return "The lead cannot be read.";
  if (typeof x.on !== "boolean") return "Say whether the room follows the host.";
  if (typeof x.call !== "number" || !Number.isSafeInteger(x.call) || x.call < 0) return "The lead's calls cannot be read.";
  if (x.card !== null && (typeof x.card !== "string" || x.card === "" || x.card.length > CARD_ID_MAX)) return "The lead does not say which card.";
  return null;
}

/** The session's lead, read from its room: null when there is none. */
export function leadOf(entries: Iterable<Entry<Item>>): Lead | null {
  for (const e of entries) if (e.id === LEAD_ID && e.value.t === "lead") return e.value;
  return null;
}

/** The lead with following turned on or off, by `by`. */
export function leading(was: Lead | null, on: boolean, by: Person, now: number): Lead {
  return { t: "lead", on, call: was?.call ?? 0, card: was?.card ?? null, by, at: now };
}

/** The lead after `by` brings everyone to `card`. Following is left as it was. */
export function calling(was: Lead | null, card: string, by: Person, now: number): Lead {
  return { t: "lead", on: was?.on ?? false, call: (was?.call ?? 0) + 1, card, by, at: now };
}

/** Whether the room follows `hostId` now: the lead is on and was set by whoever hosts. A lead left by a host who has
 *  since handed over is not followed, so nobody follows someone who no longer runs the session. */
export function followsHost(lead: Lead | null, hostId: string | null | undefined): boolean {
  return !!lead && lead.on && !!hostId && lead.by.id === hostId;
}

/** Whether a call is news to someone who last saw `seen` calls: a new one, from the host, made recently. */
export function freshCall(lead: Lead | null, seen: number, hostId: string | null | undefined, now: number): boolean {
  return !!lead && !!lead.card && lead.call > seen && !!hostId && lead.by.id === hostId && now - lead.at <= CALL_FRESH_MS;
}

/** First names read better on a small tag: "Rico Alvarez" is "Rico". */
export function shortName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first || "The host";
}

/** What a follower's chip says. */
export function followText(hostName: string, paused: boolean): string {
  return paused ? `${shortName(hostName)} is leading` : `Following ${shortName(hostName)}`;
}

/** What the room hears when the host brings everyone to a card. */
export function calledText(hostName: string, cardText: string | undefined): string {
  const where = cardText ? `: ${cardText}` : "";
  return `${shortName(hostName)} brought everyone to a card${where}`;
}

/** What the room hears when the host starts or stops leading. */
export function leadSaid(hostName: string, on: boolean): string {
  return on ? `${shortName(hostName)} is leading. Your board follows where they go.` : `${shortName(hostName)} stopped leading.`;
}
