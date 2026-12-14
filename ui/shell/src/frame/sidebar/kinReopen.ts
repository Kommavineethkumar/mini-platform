// Kin (labs.kin, ROOMS-SPEC.md 3.8): "A link to an entry that is gone stays, drawn as closed". On a pulled thread a closed
// Browser tab was a dead end; now it offers "Reopen", on the person's own press. The shell sends the Browser the tab's id only
// (`sidebar.action {id, action: "kin:reopen"}`); the Browser brings back that one tab from its recently closed tabs, with the
// same id, in the background, so the tabs opened from it and the room that remembers it find it on the thread again. Never a
// private tab (the Browser never keeps one), never another app's row. A toast offers Undo for ten seconds, which closes it
// again only while it is the tab this press opened (the Browser checks). When the Browser no longer keeps it, its own words say
// so and the button goes for this session.
//
// Knowing before the press: when a thread is pulled, and again whenever the Browser publishes another set of tabs, the shell
// asks the Browser which of the thread's closed tab ids it still keeps (`sidebar.action {id, action: "kin:kept", ids}`, ids
// only, answered `{kept: [ids]}`), and offers Reopen only on those. The question goes only to a Browser frame that is open and
// ready; it opens, mounts or toasts nothing, and an older Browser (no answer, `not_found`) leaves Reopen on every closed tab,
// as before, with the press-time refusal above. Round two hundred and seventy-six: the palette asks the same question as it
// opens, for the closed tabs related to what is in front (`askKinKeptAtOpen`, `kinKeptAtOpen`), and its "Reopen …" rows leave
// out a tab the Browser no longer keeps; that answer holds only until the Browser publishes another set of tabs. A second
// Reopen or Open pressed while one is under way says so in the status line rather than nothing.
//
// A closed note (Notes): a note has a row only while it is pinned (or among the few recently edited), so once it is unpinned,
// or drops past the fifty Notes lists, the thread keeps it as closed. Nothing comes back for it, so it offers "Open", not
// "Reopen": on the person's press the shell sends Notes the note's id only, the way a row's own press does
// (`sidebar.activate {id, kin: true}`, which shows Notes' main view first). Notes opens that note as it is (it is not pinned
// again and nothing in it changes), only from the current personal workspace's notes and never in a team space; a note in
// Trash or gone is refused in Notes' own words, and the button goes for this session. Never a private row, never another
// app's row (a Terminal session that ended is gone with its process: there is nothing to open again).
//
// Round two hundred and eighty-two: as the palette opens, the shell asks Notes, as it asks the Browser, which of the closed
// notes related to what is in front a press of Open would still find (`sidebar.action {id, action: "kin:there", ids}`, ids
// only, answered `{there: [ids]}`: apps/notes/src/kinOpen.ts `kinThere`), so its "Open … in Notes" rows leave out a note that
// is in Trash or gone rather than meeting Notes' refusal on the press (`askKinThereAtOpen`, `kinThereAtOpen`). One question,
// at most `KIN_THERE_MAX` ids, to a Notes frame already open and ready, which reads only. The answer holds only until Notes
// publishes another set of rows, as the Browser's does; no answer (an older Notes, none open, a refusal) changes nothing.
import { computed, signal } from "@preact/signals";
import { announce } from "../../state/announce";
import { BROWSER_APP, labKin } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { shieldFromGlance } from "../../state/audience";
import { toast, toasts } from "../../state/store";
import { sidebarCommand, sidebarQuery } from "./commands";

/** The Browser's sidebar actions (apps/browser/src/core/sidebar.ts `KIN_REOPEN_ACTION`, `KIN_RECLOSE_ACTION`, `KIN_KEPT_ACTION`). */
export const KIN_REOPEN_ACTION = "kin:reopen";
export const KIN_RECLOSE_ACTION = "kin:reclose:";
export const KIN_KEPT_ACTION = "kin:kept";
/** At most this many ids in one `kin:kept` question (the Browser looks at no more: apps/browser/src/core/closed.ts `KIN_KEPT_MAX`). */
export const KIN_KEPT_MAX = 40;
/** How long the toast's Undo stays up. */
export const REOPEN_UNDO_MS = 10_000;

const SEP = "\u001f";

/** Notes (its manifest id): a closed note on a thread opens in Notes, by its id. */
export const NOTES_APP = "dev.mini.notes";
/** Notes' sidebar question (apps/notes/src/kinOpen.ts `KIN_THERE_ACTION`): which of these notes Open would still find. */
export const KIN_THERE_ACTION = "kin:there";
/** At most this many ids in one `kin:there` question (Notes looks at no more: apps/notes/src/kinOpen.ts `KIN_THERE_MAX`). */
export const KIN_THERE_MAX = 40;

/** Closed relatives the Browser said it no longer keeps, or Notes would not open, by key: their button goes for this session. */
export const kinNotKept = signal<ReadonlySet<string>>(new Set());

/** The Browser tab id of a relative's key, or null when it is another app's row. */
export function closedTabId(key: string): string | null {
  const at = key.indexOf(SEP);
  if (at < 0 || key.slice(0, at) !== BROWSER_APP) return null;
  const id = key.slice(at + 1);
  return /^[A-Za-z0-9_-]{1,120}$/.test(id) ? id : null;
}

/** The Notes note id of a relative's key (`n_` and up to 40 lowercase letters or digits), or null for any other row. */
export function closedNoteId(key: string): string | null {
  const at = key.indexOf(SEP);
  if (at < 0 || key.slice(0, at) !== NOTES_APP) return null;
  const id = key.slice(at + 1);
  return /^n_[a-z0-9]{1,40}$/.test(id) ? id : null;
}

/**
 * The Browser's last answer to `kin:kept`: the closed tab ids asked about, and those of them it still keeps. Null until a
 * Browser answered (or when it could not: an older Browser, none open), and then nothing is known before the press.
 */
export const kinKept = signal<{ asked: ReadonlySet<string>; kept: ReadonlySet<string> } | null>(null);

/**
 * Round two hundred and seventy-six: the Browser's answer to the `kin:kept` question the palette asks as it opens (the closed
 * tabs related to what is in front, so its "Reopen …" rows leave out a tab the Browser no longer keeps), with the Browser's
 * rows as they were when it was asked (`browserRowsMark`). It counts only while the Browser has published no other set of
 * tabs since: a tab can only start or stop being kept by being opened or closed, which changes that set. Kept apart from
 * `kinKept`, which a pulled thread asks for its own relatives, so neither question wipes out what the other learned. Only
 * in memory; null until a Browser answered.
 */
export const kinKeptAtOpen = signal<{ mark: string; asked: ReadonlySet<string>; kept: ReadonlySet<string> } | null>(null);

/**
 * Whether the Browser has said it no longer keeps this closed tab: refused a Reopen of it this session, or answered a
 * `kin:kept` question (the thread's, or the palette's while its answer still holds) without it. False for any other row.
 */
export function knownNotKept(r: Pick<KinRelative, "key">): boolean {
  const id = closedTabId(r.key);
  if (!id) return false;
  if (kinNotKept.value.has(r.key)) return true;
  const k = kinKept.value;
  if (k?.asked.has(id) && !k.kept.has(id)) return true;
  const p = kinKeptAtOpen.value;
  return !!p?.asked.has(id) && !p.kept.has(id) && p.mark === browserRowsMark.value;
}

/**
 * Round two hundred and ninety-one: the one phrase for reopening a closed related tab, "Reopen Lunch menu", used alike by the
 * pulled thread's button (its tooltip and its name) and the palette's row. A closed note says "Open Old plan in Notes"
 * (kinFoundNote.ts `foundNoteWords`, the same words as a note a chat made).
 */
export const kinReopenWords = (name: string): string => `Reopen ${name}`;

/** Can "Reopen" be offered for this relative: the lab is on, it is a closed Browser tab, not private, and not known to be gone. */
export function canReopen(r: Pick<KinRelative, "key" | "entry" | "private">): boolean {
  const id = closedTabId(r.key);
  if (!labKin.peek() || r.entry || r.private || !id) return false;
  // Hidden only when the Browser said it no longer keeps it (a refused press, or an answer to `kin:kept`).
  return !knownNotKept(r);
}

/** The closed, non-private Browser tabs on a thread, by id, as asked about: each once, at most `KIN_KEPT_MAX`. */
export function closedBrowserIds(list: readonly Pick<KinRelative, "key" | "entry" | "private">[]): string[] {
  const ids = new Set<string>();
  for (const r of list) {
    const id = !r.entry && !r.private ? closedTabId(r.key) : null;
    if (id) ids.add(id);
  }
  return [...ids].slice(0, KIN_KEPT_MAX);
}

/**
 * Changes when the Browser publishes another set of rows (a tab opened, closed or came back, here or in another view), so a
 * pulled thread asks again; the Browser's other publishes (a title, a spinner) leave it as it was.
 */
export const browserRowsMark = computed(() => {
  const ids: string[] = [];
  for (const e of sidebarEntries.value) if (e.appId === BROWSER_APP) ids.push(e.id);
  return ids.sort().join(SEP);
});

/** The Browser's answer to `kin:kept`, read strictly: the ids it names that were asked, or null when it is not an answer. */
function keptAnswer(v: unknown, asked: readonly string[]): Set<string> | null {
  if (!v || typeof v !== "object") return null;
  const kept = (v as Record<string, unknown>).kept;
  if (!Array.isArray(kept)) return null;
  const want = new Set(asked);
  return new Set(kept.filter((x): x is string => typeof x === "string" && want.has(x)));
}

let keptAsk = 0;

/**
 * Ask the Browser which of a pulled thread's closed tabs it still keeps, so Reopen shows only on those. Nothing is asked with
 * the lab off or when the thread has no closed Browser tab (a private one is never named). Only the newest question's answer
 * counts; no answer (an older Browser, none open and ready) leaves Reopen on every closed tab, as before.
 */
export async function askKinKept(list: readonly Pick<KinRelative, "key" | "entry" | "private">[]): Promise<void> {
  const my = ++keptAsk;
  if (!labKin.peek()) return;
  const ids = closedBrowserIds(list);
  const first = ids[0];
  if (!first) return;
  let out: unknown = null;
  try { out = await sidebarQuery(BROWSER_APP, "action", { id: first, action: KIN_KEPT_ACTION, ids }); }
  catch { out = null; }
  if (my !== keptAsk) return;
  const kept = keptAnswer(out, ids);
  kinKept.value = kept ? { asked: new Set(ids), kept } : null;
}

let openAsk = 0;

/**
 * Round two hundred and seventy-six: as the palette opens, ask the Browser which of the closed tabs related to what is in
 * front it still keeps (the same `kin:kept` question a pulled thread asks: ids only, at most `KIN_KEPT_MAX`, one question, to
 * a Browser frame already open and ready, reads only), so the palette's "Reopen …" rows leave out a tab it no longer keeps
 * rather than meeting its refusal on the press. Nothing is asked with the lab off or when there is no such tab; only the
 * newest question's answer counts, and no answer (an older Browser, none open and ready) changes nothing.
 */
export async function askKinKeptAtOpen(list: readonly Pick<KinRelative, "key" | "entry" | "private">[]): Promise<void> {
  const my = ++openAsk;
  if (!labKin.peek()) return;
  const ids = closedBrowserIds(list);
  const first = ids[0];
  if (!first) return;
  const mark = browserRowsMark.peek();
  let out: unknown = null;
  try { out = await sidebarQuery(BROWSER_APP, "action", { id: first, action: KIN_KEPT_ACTION, ids }); }
  catch { out = null; }
  if (my !== openAsk || !labKin.peek()) return;
  const kept = keptAnswer(out, ids);
  if (kept) kinKeptAtOpen.value = { mark, asked: new Set(ids), kept };
}

/** The Browser's answer, read strictly: the reopened tab's id and the Undo action. */
function answer(v: unknown, id: string): { undo: string } | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const ok = Array.isArray(o.ids) && o.ids.length === 1 && o.ids[0] === id;
  return ok && typeof o.undo === "string" && o.undo.startsWith(KIN_RECLOSE_ACTION) ? { undo: o.undo } : null;
}

/**
 * What is under way: a Reopen or an Open in Notes waits for its app's answer, and a second press meanwhile does not send a
 * second one. Round two hundred and seventy-six: that press says so in the polite status line, rather than nothing.
 */
let busy: { kind: "reopen" | "open"; key: string; name: string } | null = null;

/** Says that a Reopen or an Open is already under way, naming the one pressed now when it is another. Always false. */
function underWay(r: Pick<KinRelative, "key">, name: string): false {
  const now = busy;
  if (!now) return false;
  const what = now.kind === "reopen" ? `Still reopening ${now.name}.` : `Still opening ${now.name} in Notes.`;
  announce(now.key === r.key ? what : `${what} Try ${name} again in a moment.`);
  return false;
}

/** The newest toast's id now, so a press can tell afterwards whether its app's refusal was toasted while it waited. */
const newestToast = (): number => toasts.peek().reduce((m, t) => Math.max(m, t.id), 0);

/**
 * Round two hundred and ninety-four: whether the app's own refusal was toasted since `since` and is read out as it is. The
 * shell's `sidebarCommand` toasts an app's refusal as a warning in the app's own words, and a toast that is not quiet is a
 * polite status of its own, so a screen reader has already heard why; saying "… was not reopened." in the status line too told
 * one refusal twice. Not when Glance-safe shortens the toast ("A notice from Mini") or no toast came (an odd answer, Quiet hour
 * holding it): then the status line still says it.
 */
function refusalToasted(since: number): boolean {
  const shortened = shieldFromGlance.peek();
  return toasts.peek().some((t) => t.id > since && t.icon === "warn" && !t.quiet && !(shortened && (t.private || !!t.from)));
}

/**
 * Bring a closed relative back (the person pressed "Reopen" on it in a pulled thread). `name` is what the thread calls it.
 * Resolves true when the Browser reopened it. A refusal is toasted by `sidebarCommand` with the Browser's own words.
 */
export async function reopenKin(r: Pick<KinRelative, "key" | "entry" | "private">, name: string): Promise<boolean> {
  const id = closedTabId(r.key);
  if (!id || !canReopen(r)) return false;
  if (busy) return underWay(r, name);
  busy = { kind: "reopen", key: r.key, name };
  const tab = { appId: BROWSER_APP, id, kind: "tab", title: name } as SbEntry;
  const since = newestToast();
  let back: { undo: string } | null = null;
  try {
    back = answer(await sidebarCommand(tab, "action", { action: KIN_REOPEN_ACTION }), id);
  } finally { busy = null; }
  if (!back) {
    kinNotKept.value = new Set([...kinNotKept.peek(), r.key]);
    if (!refusalToasted(since)) announce(`${name} was not reopened.`);
    return false;
  }
  const words = `Reopened ${name} in the background.`;
  announce(words);
  const { undo } = back;
  // Round two hundred and ninety-four: the toast carries Undo but is quiet, since the status line has just said the same words.
  toast(words, {
    action: "Undo", ttl: REOPEN_UNDO_MS, icon: "history", undo: true, quiet: true,
    onAction: () => {
      void sidebarCommand(tab, "action", { action: undo }).then((res) => {
        if (res) announce(`${name} is closed again.`);
      });
    },
  });
  return true;
}

/**
 * Round two hundred and eighty-two: Notes' answer to the `kin:there` question the palette asks as it opens (the closed notes
 * related to what is in front), with Notes' rows as they were when it was asked (`notesRowsMark`). It counts only while Notes
 * has published no other set of rows since, as `kinKeptAtOpen` does for the Browser. Only in memory; null until Notes answered.
 */
export const kinThereAtOpen = signal<{ mark: string; asked: ReadonlySet<string>; there: ReadonlySet<string>; trash?: ReadonlySet<string> } | null>(null);

/** Changes when Notes publishes another set of rows (a note pinned, unpinned, trashed, restored or newly among the recent). */
export const notesRowsMark = computed(() => {
  const ids: string[] = [];
  for (const e of sidebarEntries.value) if (e.appId === NOTES_APP) ids.push(e.id);
  return ids.sort().join(SEP);
});

/**
 * Whether Notes has said, answering the palette's `kin:there` while that answer still holds, that a press of Open would not
 * find this closed note (in Trash, or gone). False for any other row, and before any answer.
 */
export function knownNotThere(r: Pick<KinRelative, "key">): boolean {
  const p = kinThereAtOpen.value;
  if (!p) return false;
  const id = closedNoteId(r.key);
  return !!id && p.asked.has(id) && !p.there.has(id) && p.mark === notesRowsMark.value;
}

/**
 * Round two hundred and eighty-eight: whether Notes' same answer also said this closed note is in Trash (rather than deleted
 * for good), so the palette can say so. False before any answer, for an older Notes that does not say, and once the answer no
 * longer holds.
 */
export function knownInTrash(r: Pick<KinRelative, "key">): boolean {
  const id = closedNoteId(r.key);
  return !!id && knownNotThere(r) && !!kinThereAtOpen.value?.trash?.has(id);
}

/** The closed, non-private notes on a thread, by id, as asked about: each once, at most `KIN_THERE_MAX`. */
export function closedNoteIds(list: readonly Pick<KinRelative, "key" | "entry" | "private">[]): string[] {
  const ids = new Set<string>();
  for (const r of list) {
    const id = !r.entry && !r.private ? closedNoteId(r.key) : null;
    if (id) ids.add(id);
  }
  return [...ids].slice(0, KIN_THERE_MAX);
}

/**
 * Notes' answer to `kin:there`, read strictly: the ids it names that were asked, or null when it is not an answer. Round two
 * hundred and eighty-eight: and those of the rest it says are in Trash (`trash`; empty when an older Notes does not say).
 */
function thereAnswer(v: unknown, asked: readonly string[]): { there: Set<string>; trash: Set<string> } | null {
  if (!v || typeof v !== "object") return null;
  const { there, trash } = v as Record<string, unknown>;
  if (!Array.isArray(there)) return null;
  const want = new Set(asked);
  const ok = new Set(there.filter((x): x is string => typeof x === "string" && want.has(x)));
  const bin = new Set(Array.isArray(trash) ? trash.filter((x): x is string => typeof x === "string" && want.has(x) && !ok.has(x)) : []);
  return { there: ok, trash: bin };
}

let thereAsk = 0;

/**
 * Round two hundred and eighty-two: as the palette opens, ask Notes which of the closed notes related to what is in front a
 * press of Open would still find (ids only, at most `KIN_THERE_MAX`, one question, to a Notes frame already open and ready,
 * which reads only), so the palette's "Open … in Notes" rows leave out a note in Trash or gone. Nothing is asked with the lab
 * off or when there is no such note; only the newest question's answer counts, and no answer (an older Notes, none open and
 * ready, a refusal) changes nothing.
 */
export async function askKinThereAtOpen(list: readonly Pick<KinRelative, "key" | "entry" | "private">[]): Promise<void> {
  const my = ++thereAsk;
  if (!labKin.peek()) return;
  const ids = closedNoteIds(list);
  const first = ids[0];
  if (!first) return;
  const mark = notesRowsMark.peek();
  let out: unknown = null;
  try { out = await sidebarQuery(NOTES_APP, "action", { id: first, action: KIN_THERE_ACTION, ids }); }
  catch { out = null; }
  if (my !== thereAsk || !labKin.peek()) return;
  const answer = thereAnswer(out, ids);
  if (answer) kinThereAtOpen.value = { mark, asked: new Set(ids), there: answer.there, trash: answer.trash };
}

/**
 * Can "Open" be offered for this relative: the lab is on, it is a closed note (no row now), not private, Notes did not refuse
 * it, and (round two hundred and eighty-two) Notes did not answer the palette's question without it.
 */
export function canOpenNote(r: Pick<KinRelative, "key" | "entry" | "private">): boolean {
  return labKin.peek() && !r.entry && !r.private && !!closedNoteId(r.key) && !kinNotKept.value.has(r.key) && !knownNotThere(r);
}

/**
 * Open a closed note from a pulled thread in Notes (the person pressed "Open" on it). `name` is what the thread calls it.
 * Sends the note's id only, as a row's press does, marked `kin` so Notes opens it only from a personal workspace. Resolves
 * true when Notes opened it; otherwise Notes has said why in its own words and the button goes for this session.
 */
export async function openKinNote(r: Pick<KinRelative, "key" | "entry" | "private">, name: string): Promise<boolean> {
  const id = closedNoteId(r.key);
  if (!id || !canOpenNote(r)) return false;
  if (busy) return underWay(r, name);
  busy = { kind: "open", key: r.key, name };
  const note = { appId: NOTES_APP, id, kind: "item", title: name } as SbEntry;
  const since = newestToast();
  let out: unknown = null;
  try { out = await sidebarCommand(note, "activate", { kin: true }); } finally { busy = null; }
  if (!out || typeof out !== "object" || (out as Record<string, unknown>).opened !== true) {
    kinNotKept.value = new Set([...kinNotKept.peek(), r.key]);
    if (!refusalToasted(since)) announce(`${name} was not opened.`);
    return false;
  }
  announce(`Opened ${name} in Notes.`);
  return true;
}
