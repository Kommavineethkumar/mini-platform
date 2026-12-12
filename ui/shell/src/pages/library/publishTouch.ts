// "What it can touch" when publishing (portal.html#touch: "The same map shows on install, update, Builder (what you will
// ask), Portal approvals and App settings"; portal-flows "Who must approve" draws it beside the approver). Before a
// package is sent to a portal, its author sees the map every person who installs it will see, lit for everything the
// package asks for. When an older copy of the same app is installed on this computer, what this version adds, and what
// it no longer asks for, is marked and said in words, as an update review would. It only shows: publishing grants
// nothing on this computer or anywhere else, and no tile is a switch.
import type { PackageInspect } from "../../api/client";
import { AUTO_GRANTED, andList, diffSentences, touchAreas, updateDiff, withDropped, type TouchLine } from "../common/touchMap";

/** The installed copy of the same app, from the shell's app list: its version and the capability ids its manifest asks for. */
export interface PublishInstalled { version?: string; capabilities?: readonly string[] }

/**
 * The map's lines for a package about to be published: every capability it asks for, lit (a listing has nothing
 * switched off). With an installed copy of a different version, what that copy never asked for is New and what it asked
 * for and this package does not comes back as a dropped line.
 */
export function publishLines(caps: PackageInspect["capabilities"], installed?: PublishInstalled): TouchLine[] {
  const installedCaps = installed?.capabilities;
  const had = installedCaps ? new Set(installedCaps) : undefined;
  const seen = new Set<string>();
  const lines: TouchLine[] = [];
  for (const c of caps) {
    if (!c || typeof c.id !== "string" || seen.has(c.id)) continue;
    seen.add(c.id);
    const isNew = !!had && !had.has(c.id) && c.id !== "shell.sidebar";
    lines.push({
      id: c.id, constraints: c.constraints, reason: c.reason, on: true,
      autoGranted: c.autoGranted === true || AUTO_GRANTED.has(c.id), perUse: c.perUse === true,
      ...(isNew ? { isNew: true, change: "new" as const } : {}),
    });
  }
  return installedCaps ? withDropped(lines, installedCaps) : lines;
}

/** Whether an installed copy is worth comparing with: same app, a known manifest, and another version. */
export const comparable = (version: string, installed: PublishInstalled | undefined): installed is PublishInstalled =>
  Boolean(installed?.capabilities && installed.version && installed.version !== version);

/**
 * The line above the map when an older copy is installed here: "Compared with 0.9.2 on this computer: 1.0.0 adds Vault.
 * 0.9.2 already asked for Files. It no longer asks for Git." Nothing without a copy to compare with.
 */
export function publishDiff(lines: readonly TouchLine[], version: string, installed: PublishInstalled | undefined): string {
  if (!comparable(version, installed)) return "";
  return [`Compared with ${installed.version} on this computer:`, ...diffSentences(updateDiff(lines), version, installed.version)].join(" ");
}

/** A tile name inside a list: "Its own storage" reads "its own storage" after the first item. */
const inList = (name: string, i: number): string => (i > 0 && /^Its own /.test(name) ? `i${name.slice(1)}` : name);

/**
 * The confirm step's row, by tile name: what it can reach and which of it is sensitive. "Files, Network and Vault.
 * Sensitive: Network and Vault." Empty when it asks for nothing.
 */
export function publishReach(lines: readonly TouchLine[]): string {
  const lit = touchAreas(lines).flatMap((a) => a.tiles).filter((t) => t.state === "lit");
  if (!lit.length) return "";
  const names = andList(lit.map((t, i) => inList(t.name, i)));
  const amber = lit.filter((t) => t.amber).map((t, i) => inList(t.name, i));
  const added = lit.filter((t) => t.isNew).map((t, i) => inList(t.name, i));
  return [`${names}.`, amber.length ? `Sensitive: ${andList(amber)}.` : "", added.length ? `New in this version: ${andList(added)}.` : ""].filter(Boolean).join(" ");
}

/** Under the map: who reads this access next. Said plainly; publishing grants nothing. */
export function publishNote(o: { needsApproval: boolean; self: boolean }): string {
  const who = o.needsApproval && !o.self ? "Whoever approves it sees what it asks for before they decide. " : "";
  return `${who}Publishing allows nothing by itself. Each person who installs it reviews this access first and can switch off anything not marked Automatic.`;
}
