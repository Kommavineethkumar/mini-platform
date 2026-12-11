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
// as before, with the press-time refusal above.
import { computed, signal } from "@preact/signals";
import { announce } from "../../state/announce";
import { BROWSER_APP, labKin } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { toast } from "../../state/store";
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

/** Closed relatives the Browser said it no longer keeps, by key: their button goes for this session. */
export const kinNotKept = signal<ReadonlySet<string>>(new Set());

/** The Browser tab id of a relative's key, or null when it is another app's row. */
export function closedTabId(key: string): string | null {
  const at = key.indexOf(SEP);
  if (at < 0 || key.slice(0, at) !== BROWSER_APP) return null;
  const id = key.slice(at + 1);
  return /^[A-Za-z0-9_-]{1,120}$/.test(id) ? id : null;
}

/**
 * The Browser's last answer to `kin:kept`: the closed tab ids asked about, and those of them it still keeps. Null until a
 * Browser answered (or when it could not: an older Browser, none open), and then nothing is known before the press.
 */
export const kinKept = signal<{ asked: ReadonlySet<string>; kept: ReadonlySet<string> } | null>(null);

/** Can "Reopen" be offered for this relative: the lab is on, it is a closed Browser tab, not private, and not known to be gone. */
export function canReopen(r: Pick<KinRelative, "key" | "entry" | "private">): boolean {
  const id = closedTabId(r.key);
  if (!labKin.peek() || r.entry || r.private || !id || kinNotKept.value.has(r.key)) return false;
  // Hidden only when the Browser was asked about this tab and said it no longer keeps it.
  const k = kinKept.value;
  return !k?.asked.has(id) || !!k?.kept.has(id);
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

/** The Browser's answer, read strictly: the reopened tab's id and the Undo action. */
function answer(v: unknown, id: string): { undo: string } | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const ok = Array.isArray(o.ids) && o.ids.length === 1 && o.ids[0] === id;
  return ok && typeof o.undo === "string" && o.undo.startsWith(KIN_RECLOSE_ACTION) ? { undo: o.undo } : null;
}

let busy = false;

/**
 * Bring a closed relative back (the person pressed "Reopen" on it in a pulled thread). `name` is what the thread calls it.
 * Resolves true when the Browser reopened it. A refusal is toasted by `sidebarCommand` with the Browser's own words.
 */
export async function reopenKin(r: Pick<KinRelative, "key" | "entry" | "private">, name: string): Promise<boolean> {
  const id = closedTabId(r.key);
  if (!id || !canReopen(r) || busy) return false;
  busy = true;
  const tab = { appId: BROWSER_APP, id, kind: "tab", title: name } as SbEntry;
  let back: { undo: string } | null = null;
  try {
    back = answer(await sidebarCommand(tab, "action", { action: KIN_REOPEN_ACTION }), id);
  } finally { busy = false; }
  if (!back) {
    kinNotKept.value = new Set([...kinNotKept.peek(), r.key]);
    announce(`${name} was not reopened.`);
    return false;
  }
  const words = `Reopened ${name} in the background.`;
  announce(words);
  const { undo } = back;
  toast(words, {
    action: "Undo", ttl: REOPEN_UNDO_MS, icon: "history", undo: true,
    onAction: () => {
      void sidebarCommand(tab, "action", { action: undo }).then((res) => {
        if (res) announce(`${name} is closed again.`);
      });
    },
  });
  return true;
}
