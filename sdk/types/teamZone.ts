// A teammate's time zone, as every reader reads it (docs/design/collaboration-framework.md, "Their time of day"): an entry of its
// own in the core room `status`, beside what the person says of themselves, so that it is there while they are away too. An older
// Mini reads only the ids it knows and passes it over.
//
// It counts only when the Portal's stamp of who wrote it (`by`) is the person its id names, and only a zone this computer knows does.
import type { CoreEntry } from "./coreRoom";
import { ID } from "./discussionIndex";
import { canonicalZone } from "./zones";

export interface TeamZone { who: string; zone: string; id: string; seq: number }

/** A person's one entry. */
export const zoneEntryId = (userId: string): string => `zone:${userId}`;
export const zoneValue = (zone: string): Record<string, unknown> => ({ v: 1, zone });

/** The longest name of a zone that is looked at. Real ones have at most 32 characters. */
export const ZONE_MAX = 64;
/** A name as the tz database writes one. Not "+05:30", which some engines take as well: that is no place, and has no summer time. */
const NAME = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;
/** The zone by its name on this computer, or null when it is not one it knows. */
export const knownZone = (v: unknown): string | null => (typeof v === "string" && v.length <= ZONE_MAX && NAME.test(v) ? canonicalZone(v) : null);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** An entry as somebody's zone, or null when it is not one they wrote themselves. */
export function parseZone(e: Pick<CoreEntry, "id" | "value" | "seq" | "by">): TeamZone | null {
  if (!ID.test(e.by) || e.id !== zoneEntryId(e.by) || !isObj(e.value) || e.value.v !== 1) return null;
  const zone = knownZone(e.value.zone);
  return zone ? { who: e.by, zone, id: e.id, seq: e.seq } : null;
}
