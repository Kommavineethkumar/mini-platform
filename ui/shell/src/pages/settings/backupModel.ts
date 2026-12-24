// Settings, Privacy and data: the words and choices of a backup, a restore and its undo. Pure (tested in backupModel.test.ts).
import type { RestoreChoice, RestorePreview, RestoreReport, RestoreSectionName, RestoreUndoInfo, RestoreUndone } from "../../api/client";

const DAY_MS = 86_400_000;
/** After this long the backup row says it is time for a new one. */
export const BACKUP_OLD_DAYS = 30;

/** What a backup holds and what it does not, said in the same words on the page and in the dialog. */
export const BACKUP_HOLDS = "Notes, tasks, chats and everything else your apps keep, browsing history, activity and your vault.";
export const BACKUP_LEAVES_OUT = "Files on this computer (pictures and PDFs in notes too), settings, installed apps, permissions and skills.";

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const sentences = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

/** Whole days between two moments by the calendar, so last night is yesterday. */
function daysBetween(from: number, to: number): number {
  const day = (t: number) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS; };
  return Math.max(0, day(to) - day(from));
}

export function lastBackupLine(at: number | null, now: number): string {
  if (!at) return "No backup yet.";
  const days = daysBetween(at, now);
  const when = days === 0 ? "today" : days === 1 ? "yesterday" : `${count(days, "day")} ago`;
  return sentences([`Last backup: ${when}.`, days > BACKUP_OLD_DAYS && "It may be time for a new one."]);
}

/** "24 Dec, 14:10", in the order and clock of the person's own language. */
export const dayAndTime = (at: number, locale?: string) => new Date(at).toLocaleString(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Under "Undo the restore": when it was and what goes back. */
export function undoLine(u: RestoreUndoInfo, locale?: string): string {
  return sentences([`Restored ${dayAndTime(u.at, locale)}.`, `${changes(u.added, u.replaced)}.`, `You can undo this until ${new Date(u.until).toLocaleDateString(locale, { day: "numeric", month: "short" })}.`]);
}
const changes = (added: number, replaced: number) => (replaced ? `Added ${count(added, "entry", "entries")} and replaced ${replaced.toLocaleString("en-US")}` : `Added ${count(added, "entry", "entries")}`);

export function undoneLine(r: RestoreUndone): string {
  const stayed = r.changed + r.workspacesKept;
  return sentences([
    "The restore was undone.",
    r.removed > 0 && `${count(r.removed, "entry was", "entries were")} removed.`,
    r.putBack > 0 && `${count(r.putBack, "earlier one is", "earlier ones are")} back.`,
    stayed > 0 && `${count(stayed, "changed since and stays", "changed since and stay")} as ${stayed === 1 ? "it is" : "they are"}.`,
  ]);
}

/** Where restored data is found: a backup keeps its own workspaces, and nobody looks for their notes in another one unasked. */
export function workspaceLine(w: { names?: string[] } | undefined): string | undefined {
  const names = w?.names ?? [];
  if (!names.length) return undefined;
  const shown = names.slice(0, 3).join(", ");
  const more = names.length - 3;
  return names.length === 1 ? `Your data comes back in its own workspace: ${shown}. Switch workspaces at the top of the sidebar.`
    : `Your data comes back in its own workspaces: ${shown}${more > 0 ? ` and ${more} more` : ""}. Switch workspaces at the top of the sidebar.`;
}

// ---------------------------------------------------------------- choosing what comes back

export type WhenDifferent = "keep" | "newer";
/** A line to tick. `id` is `app:<id>` for an app's data, else the kind of record. */
export interface RestoreLine { id: string; name: string; note: string; add: number; backupNewer: number; hereNewer: number; disabled?: boolean }

const KINDS = { history: "Browsing history", activity: "Activity and requests", vault: "Passwords and keys" } as const;

/** The lines to tick: only what would bring something, or could. What is here already in full is counted in `sameHere`. */
export function restoreLines(p: RestorePreview): { lines: RestoreLine[]; sameHere: number } {
  const lines: RestoreLine[] = [];
  let sameHere = 0;
  for (const a of p.apps) {
    if (a.add + a.differ === 0) { sameHere++; continue; }
    const words = [a.add > 0 && `${a.add.toLocaleString("en-US")} to add`, a.differ > 0 && `${a.differ.toLocaleString("en-US")} ${a.differ === 1 ? "differs" : "differ"} from here`, a.same > 0 && `${a.same.toLocaleString("en-US")} here already`].filter(Boolean);
    lines.push({ id: `app:${a.id}`, name: a.name, note: `${a.id === "core" ? "Schedules, lists and other things Mini keeps. " : ""}${words.join(", ")}${a.installed ? "" : ". Not installed here"}`, add: a.add, backupNewer: a.backupNewer, hereNewer: a.hereNewer });
  }
  const kind = (id: keyof typeof KINDS, add: number, here: number) => {
    if (add > 0) lines.push({ id, name: KINDS[id], note: `${add.toLocaleString("en-US")} to add${here > 0 ? `, ${here.toLocaleString("en-US")} here already` : ""}`, add, backupNewer: 0, hereNewer: 0 });
    else if (here > 0) sameHere++;
  };
  kind("history", p.history.add, p.history.here);
  kind("activity", p.activity.add + p.requests.add, p.activity.here + p.requests.here);
  if (p.vault && "locked" in p.vault) lines.push({ id: "vault", name: KINDS.vault, note: `${p.vault.count.toLocaleString("en-US")} in the backup. Unlock the vault to bring them back.`, add: 0, backupNewer: 0, hereNewer: 0, disabled: true });
  else if (p.vault) kind("vault", p.vault.add, p.vault.here);
  return { lines, sameHere };
}

/** What the ticked lines come to, and what each answer to "what if something differs" would do. */
export function restoreTotals(lines: readonly RestoreLine[], ticked: ReadonlySet<string>) {
  const chosen = lines.filter((l) => ticked.has(l.id) && !l.disabled);
  const sum = (of: (l: RestoreLine) => number) => chosen.reduce((t, l) => t + of(l), 0);
  return { chosen: chosen.length, add: sum((l) => l.add), backupNewer: sum((l) => l.backupNewer), hereNewer: sum((l) => l.hereNewer) };
}

/** What to send. With everything ticked nothing is named, so the workspaces and the entries that are the same come along as a whole. */
export function restoreChoice(lines: readonly RestoreLine[], ticked: ReadonlySet<string>, whenDifferent: WhenDifferent, withoutWayBack: boolean): RestoreChoice {
  const on = (id: string) => ticked.has(id) && !lines.some((l) => l.id === id && l.disabled);
  const apps = lines.filter((l) => l.id.startsWith("app:"));
  const chosenApps = apps.filter((l) => on(l.id)).map((l) => l.id.slice(4));
  const out: RestoreChoice = {};
  if (lines.some((l) => !on(l.id))) {
    const all = chosenApps.length === apps.length;
    const sections: RestoreSectionName[] = [];
    if (all) sections.push("workspaces");
    if (all || chosenApps.length > 0) sections.push("kv");
    if (on("activity")) sections.push("activity", "requests");
    if (on("history")) sections.push("history");
    if (on("vault")) sections.push("vault");
    out.sections = sections;
    if (!all) out.apps = chosenApps;
  }
  if (whenDifferent === "newer") out.whenDifferent = "newer";
  if (withoutWayBack) out.withoutWayBack = true;
  return out;
}

/** What each answer would do to the chosen entries that differ, in numbers. */
export function differWords(t: { backupNewer: number; hereNewer: number }): Record<WhenDifferent, string> {
  const all = t.backupNewer + t.hereNewer;
  const stay = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "stays as it is" : "stay as they are"}`;
  return {
    keep: `${stay(all)}. Nothing is replaced.`,
    newer: t.backupNewer === 0 ? "Everything here is newer, so nothing is replaced." : sentences([`${t.backupNewer.toLocaleString("en-US")} here ${t.backupNewer === 1 ? "is older and is replaced" : "are older and are replaced"}.`, t.hereNewer > 0 && `${stay(t.hereNewer)}.`]),
  };
}

/** The result of a restore, said on the page: what came back, what stayed, and any app that was left out. */
export function restoreSummary(r: RestoreReport): string {
  const got = (k: "history" | "activity" | "requests" | "vault") => r[k]?.restored ?? 0;
  const replaced = r.kv?.replaced ?? 0;
  const parts = [
    [r.kv?.added ?? (r.kv?.restored ?? 0) - replaced, "entry", "entries"],
    [got("history"), "visited page", "visited pages"],
    [got("activity") + got("requests"), "activity record", "activity records"],
    [got("vault"), "vault item", "vault items"],
  ].filter(([n]) => (n as number) > 0).map(([n, one, many]) => count(n as number, one as string, many as string));
  const kept = r.kv?.kept ?? 0;
  return sentences([
    parts.length ? `Added ${parts.join(", ")}.` : replaced ? undefined : "Nothing new was added.",
    replaced > 0 && `Replaced ${count(replaced, "older entry", "older entries")}.`,
    kept > 0 && `${count(kept, "entry differs and stays", "entries differ and stay")} as ${kept === 1 ? "it was" : "they were"} here.`,
    ...(r.kv?.appsLeftOut ?? []).map((l) => l.why),
    workspaceLine(r.workspaces),
  ]);
}

const OLDER: Record<string, string> = { activity: "activity", requests: "requests", history: "browsing history" };
/** Said after a backup whose oldest records did not fit. */
export function olderLeftOutLine(kinds: readonly string[] | undefined): string | undefined {
  const named = (kinds ?? []).flatMap((k) => OLDER[k] ?? []);
  return named.length ? `There was too much ${named.join(" and ")} for one file, so the oldest is not in it.` : undefined;
}
