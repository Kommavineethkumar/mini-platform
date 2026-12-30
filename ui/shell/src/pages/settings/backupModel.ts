// Settings, Privacy and data: the words and choices of a backup, a restore and its undo. Pure (tested in backupModel.test.ts).
import type { AutoBackupStatus, BackupContents, MissingApp, RestoreChoice, RestorePreview, RestoreReport, RestoreSectionName, RestoreUndoInfo, RestoreUndone } from "../../api/client";
import { sizeLabel } from "./privacyModel";

const DAY_MS = 86_400_000;
/** After this long the backup row says it is time for a new one. */
export const BACKUP_OLD_DAYS = 30;

/** What a backup holds and what it does not, said in the same words on the page and in the dialog. */
export const BACKUP_HOLDS = "Notes, tasks, chats and everything else your apps keep, browsing history, settings, pictures in notes, your own skills, activity and your vault.";
export const BACKUP_LEAVES_OUT = "The other files in your workspace folders, permissions, the apps themselves (only their names), and settings that belong to this computer.";

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const sentences = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

/** Whole days between two moments by the calendar, so last night is yesterday. */
function daysBetween(from: number, to: number): number {
  const day = (t: number) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS; };
  return Math.max(0, day(to) - day(from));
}

/** Made, not saved: where the file went, and whether it got there, is between the person and their browser. */
export function lastBackupLine(at: number | null, now: number): string {
  if (!at) return "No backup yet.";
  const days = daysBetween(at, now);
  const when = days === 0 ? "today" : days === 1 ? "yesterday" : `${count(days, "day")} ago`;
  return sentences([`Last backup made ${when}.`, days > BACKUP_OLD_DAYS && "It may be time for a new one."]);
}

const clock = (at: number, locale?: string) => new Date(at).toLocaleTimeString(locale, { timeStyle: "short" });

/** "Last automatic backup: today, 09:12, in Backups. Next: tomorrow." */
export function autoBackupLine(s: AutoBackupStatus, now: number, locale?: string): string {
  if (!s.on) return "Mini can save an encrypted backup in a folder you choose, every day or every week.";
  const { last } = s;
  if (s.running && !last) return "Making the first backup now.";
  if (!last) return s.problem ? "No automatic backup yet." : `The first backup is made soon, in ${s.folderName}.`;
  const days = daysBetween(last.at, now);
  const day = days === 0 ? "today" : days === 1 ? "yesterday" : new Date(last.at).toLocaleDateString(locale, { day: "numeric", month: "short" });
  return sentences([
    `Last automatic backup: ${day}, ${clock(last.at, locale)}, in ${last.folderName}.`,
    last.vault === "locked" && "Your vault was locked, so it is not in it.",
    unreadableLine(last.unreadable),
    !s.problem && s.nextAt !== null && `Next: ${nextDay(s.nextAt, now, locale)}.`,
  ]);
}
function nextDay(at: number, now: number, locale?: string): string {
  if (at <= now) return "soon";
  const days = daysBetween(now, at);
  return days === 0 ? "later today" : days === 1 ? "tomorrow" : new Date(at).toLocaleDateString(locale, days < 7 ? { weekday: "long" } : { day: "numeric", month: "short" });
}

/** Trouble that a new try cannot mend: something has to be entered first. */
export const needsSecret = (s: AutoBackupStatus): boolean => s.problem?.reason === "recovery_key_changed" || s.problem?.reason === "key_missing";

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

const OFFERED = 3;
/** The workspaces a restore added, to switch to with a button. None when there are too many for a row of buttons. */
export function restoredWorkspaces(r: RestoreReport): { id: string; name: string }[] {
  const { names = [], ids = [] } = r.workspaces ?? {};
  return names.length > OFFERED ? [] : names.flatMap((name, i) => { const id = ids[i]; return id ? [{ id, name }] : []; });
}

/** The workspaces a restore adds: nobody looks for their notes in another workspace unasked. `did` once it has happened; `offered`
 *  when buttons that switch to them stand beside it. */
export function workspaceLine(w: { names?: string[] } | undefined, did = false, offered = false): string | undefined {
  const names = w?.names ?? [];
  if (!names.length) return undefined;
  const more = names.length - 3;
  const what = names.length === 1 ? `the workspace ${names[0]}` : `the workspaces ${names.slice(0, 3).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  if (offered) return `Added ${what}.`;
  return `${did ? "Added" : "Adds"} ${what}. Switch workspaces at the top of the sidebar to see what is in ${names.length === 1 ? "it" : "them"}.`;
}

// ---------------------------------------------------------------- choosing what comes back

export type WhenDifferent = "keep" | "newer";
/** A line to tick. `id` is `app:<id>` for an app's data, else the kind of record. */
export interface RestoreLine { id: string; name: string; note: string; add: number; backupNewer: number; hereNewer: number; disabled?: boolean }

const KINDS = { settings: "Settings and look", pictures: "Pictures in notes", skills: "Your own skills", history: "Browsing history", activity: "Activity and requests", vault: "Passwords and keys" } as const;

/** The lines to tick: only what would bring something, or could. What is here already in full is counted in `sameHere`. */
export function restoreLines(p: RestorePreview): { lines: RestoreLine[]; sameHere: number } {
  const lines: RestoreLine[] = [];
  let sameHere = 0;
  const num = (n: number) => n.toLocaleString("en-US");
  // What makes a new computer feel like theirs comes first: below a long list of apps nobody would see it.
  const extra = (id: "settings" | "pictures" | "skills", add: number, here: number, notes: (string | false)[], disabled = false) => {
    if (add > 0 || disabled) lines.push({ id, name: KINDS[id], note: notes.filter(Boolean).join(", "), add, backupNewer: 0, hereNewer: 0, ...(disabled ? { disabled } : {}) });
    else if (here > 0) sameHere++;
  };
  const { settings: set, pictures: pic, skills } = p;
  if (set) extra("settings", set.replace ? set.add + set.differ : set.add, set.same + set.differ, set.replace ? [`${num(set.add + set.differ)} to bring over`] : [`${num(set.add)} to add`, set.differ > 0 && `${num(set.differ)} you set here ${set.differ === 1 ? "stays" : "stay"}`]);
  if (pic) extra("pictures", pic.add, pic.here, pic.add === 0 ? ["The folder of the workspace is not there now. Connect the disk it is on, then look again."] : [`${num(pic.add)} to add (${sizeLabel(pic.bytes)})`, pic.renamed > 0 && `${num(pic.renamed)} ${pic.renamed === 1 ? "gets" : "get"} a new name`, pic.here > 0 && `${num(pic.here)} here already`], pic.add === 0 && pic.noFolder > 0);
  if (skills) extra("skills", skills.add, skills.here + skills.differ, [`${num(skills.add)} to add`, skills.differ > 0 && `${num(skills.differ)} with the same name ${skills.differ === 1 ? "stays" : "stay"} as here`]);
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
export function restoreChoice(lines: readonly RestoreLine[], ticked: ReadonlySet<string>, whenDifferent: WhenDifferent, withoutWayBack: boolean, into?: "here" | "own"): RestoreChoice {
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
    if (on("settings")) sections.push("settings");
    if (on("pictures")) sections.push("files");
    if (on("skills")) sections.push("skills");
    out.sections = sections;
    if (!all) out.apps = chosenApps;
  }
  if (whenDifferent === "newer") out.whenDifferent = "newer";
  if (withoutWayBack) out.withoutWayBack = true;
  if (into === "here") out.into = "here";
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
    [r.settings?.restored ?? 0, "setting", "settings"],
    [r.pictures?.restored ?? 0, "picture", "pictures"],
    [r.skills?.restored ?? 0, "skill", "skills"],
  ].filter(([n]) => (n as number) > 0).map(([n, one, many]) => count(n as number, one as string, many as string));
  const kept = r.kv?.kept ?? 0;
  return sentences([
    parts.length ? `Added ${parts.join(", ")}.` : replaced ? undefined : "Nothing new was added.",
    replaced > 0 && `Replaced ${count(replaced, "older entry", "older entries")}.`,
    kept > 0 && `${count(kept, "entry differs and stays", "entries differ and stay")} as ${kept === 1 ? "it was" : "they were"} here.`,
    ...(r.kv?.appsLeftOut ?? []).map((l) => l.why),
    (r.pictures?.renamed ?? 0) > 0 && "Pictures that had the name of another one here got a new name, also in the notes that show them.",
    (r.pictures?.noFolder ?? 0) > 0 && "Some pictures did not come back, because the folder of their workspace is not there now.",
    r.into ? `It is in the workspace ${r.into.name}.` : undefined,
    workspaceLine(r.workspaces, true, restoredWorkspaces(r).length > 0),
  ]);
}

const OLDER: Record<string, string> = { activity: "activity", requests: "requests", history: "browsing history" };
/** Said after a backup whose oldest records did not fit. */
export function olderLeftOutLine(kinds: readonly string[] | undefined): string | undefined {
  const named = (kinds ?? []).flatMap((k) => OLDER[k] ?? []);
  return named.length ? `There was too much ${named.join(" and ")} for one file, so the oldest is not in it.` : undefined;
}
/** Said after a backup when the disk damaged something that was saved. */
export function unreadableLine(n: number | undefined): string | undefined {
  return n ? `${count(n, "saved entry", "saved entries")} could not be read and ${n === 1 ? "is" : "are"} not in it.` : undefined;
}
/** How many pictures the file has, under the tick in "Make a backup". */
export function picturesNote(c: BackupContents["pictures"]): string {
  return sentences([`${count(c.count, "picture")}, ${sizeLabel(c.bytes)}.`, c.leftOut > 0 && `${count(c.leftOut, "older one does", "older ones do")} not fit and ${c.leftOut === 1 ? "is" : "are"} not in the file (${sizeLabel(c.leftOutBytes)}).`]);
}

const named = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const FROM: Record<MissingApp["from"], string> = { mini: "", organisation: "from your organisation", folder: "from a folder on the other computer", file: "from a file" };
/** The apps of the backup that are not here, in words: those the Library here has, and those the person has to get again. */
export function missingLines(apps: readonly MissingApp[]): { add?: string; other?: string } {
  const add = apps.filter((a) => a.add), other = apps.filter((a) => !a.add);
  return {
    ...(add.length ? { add: `${add.length === 1 ? "This app was" : "These apps were"} in the backup and ${add.length === 1 ? "is" : "are"} not here: ${named(add.map((a) => a.name))}.` } : {}),
    ...(other.length ? { other: `Not in Mini's own Library, so add ${other.length === 1 ? "it" : "them"} again yourself: ${named(other.map((a) => `${a.name} (${FROM[a.from]})`))}.` } : {}),
  };
}
