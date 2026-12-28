// "Apps shared here" on a project's Home: the apps that somebody made in Builder and shows this team while they are still being made,
// and the ones that were shared with the project and are in the Library. Pure: sections/MadeApps.tsx reads, draws and opens.
//
// Builder's room (`team-apps`, apps/builder/src/core/teamApps.ts) is written by teammates: a card counts only under the name of whoever
// wrote it, and one that is only suggested for another app belongs to that app.
import type { CoreEntry } from "@mini/types/coreRoom";
import { TEAM_KEY } from "../../builder/src/core/teamBase";
import { isRecord, line, ownerOf } from "../../builder/src/core/teamText";
import type { CatalogItem } from "./types";
import { bare } from "./util";

export const BUILDER = "dev.mini.builder", MADE_ROOM = "team-apps";
/** Rows before "Show all". */
export const MADE_LIMIT = 3;

export interface MadeApp { id: string; name: string; line: string; at: number; opens: { to: "builder"; key: string } | { to: "library"; app: string } }

export interface MadeInput {
  entries: readonly CoreEntry[];
  /** Null: not known. */
  catalog: readonly Pick<CatalogItem, "packageId" | "name" | "description" | "scopeKind" | "scopeId">[] | null;
  project: string; me: string;
  /** Builder's keys that the list of what the team works from has already. */
  listed: ReadonlySet<string>;
}

export function madeApps({ entries, catalog, project, me, listed }: MadeInput): MadeApp[] {
  const shown = entries.flatMap((e): MadeApp[] => {
    const v = e.value;
    if (!TEAM_KEY.test(e.id) || ownerOf(e.id) !== e.by || listed.has(e.id) || !isRecord(v) || v.v !== 1 || v.of !== undefined) return [];
    const asks = line(v.question, 160), by = e.by === bare(me) ? "You show this" : `${line(v.by, 60) || "A teammate"} shows this`;
    return [{ id: e.id, name: line(v.name, 80) || "Untitled app", line: asks ? `${by}: ${asks}` : `${by} to the team`, at: e.at, opens: { to: "builder", key: e.id } }];
  }).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  const shared = (catalog ?? []).flatMap((c): MadeApp[] => (c.scopeKind !== "project" || bare(c.scopeId ?? "") !== project || !c.packageId ? []
    : [{ id: c.packageId, name: line(c.name, 80) || "An app", line: line(c.description, 120) || "Shared with this project", at: 0, opens: { to: "library", app: c.packageId } }]))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...shown, ...shared];
}
