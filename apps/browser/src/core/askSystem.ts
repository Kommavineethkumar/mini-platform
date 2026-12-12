// Labs, Ask from where it asked (browse.html#ask-where), round seventy: the hub's Platforms line, "macOS system prompts (camera,
// location) still appear after yours, once per app". On a Mac, the first yes Mini gives a site for the camera, the microphone, the
// location or the screen is followed by macOS asking whether Mini itself may use it. The card says so before the person answers,
// so a second prompt is not a surprise and a no there is not a mystery, and stops saying it once a yes for that kind was given on
// this Mac (macOS asks once per app). Pure words: it decides nothing and changes no answer.
import type { PermissionPrompt } from "./prompts";

/** What macOS itself guards for each app, by the engine's permission name. Anything else is not asked twice. */
const SYSTEM_KINDS: Record<string, SystemKind> = {
  camera: "camera",
  microphone: "microphone",
  geolocation: "location",
  location: "location",
  "display-capture": "screen",
  screen: "screen",
};

export type SystemKind = "camera" | "microphone" | "location" | "screen";
const ORDER: readonly SystemKind[] = ["camera", "microphone", "location", "screen"];

/** The kinds macOS guards that this request covers, in a fixed order, once each. */
export function systemKindsOf(p: Pick<PermissionPrompt, "permission" | "includes">): SystemKind[] {
  const names = p.includes && p.includes.length > 1 ? p.includes : [p.permission];
  const kinds = new Set<SystemKind>();
  for (const n of names) {
    const k = SYSTEM_KINDS[n.toLowerCase()];
    if (k) kinds.add(k);
  }
  return ORDER.filter((k) => kinds.has(k));
}

const joinAnd = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** "use your camera and microphone", "record your screen", "use your location and record your screen". */
function whatMacAsks(kinds: readonly SystemKind[]): string {
  const used = kinds.filter((k) => k !== "screen");
  const parts: string[] = [];
  if (used.length > 0) parts.push(`use your ${joinAnd(used)}`);
  if (kinds.includes("screen")) parts.push("record your screen");
  return parts.join(" and ");
}

/**
 * The note under the cells, or null: only on a Mac, only for kinds macOS guards, and only for those no yes has been given for on
 * this Mac yet (`asked`). Names only what is still to be asked.
 */
export function systemNote(p: Pick<PermissionPrompt, "permission" | "includes">, mac: boolean, asked: readonly SystemKind[]): string | null {
  if (!mac) return null;
  const left = systemKindsOf(p).filter((k) => !asked.includes(k));
  if (left.length === 0) return null;
  return `After you allow, macOS may also ask once whether Mini can ${whatMacAsks(left)}. If you say no there, the site gets nothing. You can change it later in System Settings, under Privacy & Security.`;
}

/** The kinds a yes on this request has now taken past macOS's own question, added to `asked`. The same list when nothing is new. */
export function noteSystemAsked(asked: readonly SystemKind[], p: Pick<PermissionPrompt, "permission" | "includes">): readonly SystemKind[] {
  const fresh = systemKindsOf(p).filter((k) => !asked.includes(k));
  return fresh.length === 0 ? asked : [...asked, ...fresh];
}

/** A stored list, read back: only the kinds this file knows, once each. */
export function readSystemAsked(v: unknown): SystemKind[] {
  if (!Array.isArray(v)) return [];
  return ORDER.filter((k) => v.includes(k));
}
