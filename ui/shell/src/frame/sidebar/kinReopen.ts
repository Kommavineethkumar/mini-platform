// Kin (labs.kin, ROOMS-SPEC.md 3.8): "A link to an entry that is gone stays, drawn as closed". On a pulled thread a closed
// Browser tab was a dead end; now it offers "Reopen", on the person's own press. The shell sends the Browser the tab's id only
// (`sidebar.action {id, action: "kin:reopen"}`); the Browser brings back that one tab from its recently closed tabs, with the
// same id, in the background, so the tabs opened from it and the room that remembers it find it on the thread again. Never a
// private tab (the Browser never keeps one), never another app's row. A toast offers Undo for ten seconds, which closes it
// again only while it is the tab this press opened (the Browser checks). When the Browser no longer keeps it, its own words say
// so and the button goes for this session.
import { signal } from "@preact/signals";
import { announce } from "../../state/announce";
import { BROWSER_APP, labKin } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import type { SbEntry } from "../../state/sidebarModel";
import { toast } from "../../state/store";
import { sidebarCommand } from "./commands";

/** The Browser's sidebar actions (apps/browser/src/core/sidebar.ts `KIN_REOPEN_ACTION`, `KIN_RECLOSE_ACTION`). */
export const KIN_REOPEN_ACTION = "kin:reopen";
export const KIN_RECLOSE_ACTION = "kin:reclose:";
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

/** Can "Reopen" be offered for this relative: the lab is on, it is a closed Browser tab, not private, and not known to be gone. */
export function canReopen(r: Pick<KinRelative, "key" | "entry" | "private">): boolean {
  return labKin.peek() && !r.entry && !r.private && !!closedTabId(r.key) && !kinNotKept.value.has(r.key);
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
