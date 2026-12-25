// Kin in Notes (labs, core setting `labs.kin`; design hub sidebar.html#kin, "Kin crosses apps: a note in Notes, a run in
// Agent and a tab in Browser share a thread"; ROOMS-SPEC 3.8 `opened`). A web link followed in the preview of a pinned note,
// or Cmd- or Ctrl-clicked in its write view (`webLinkAt`),
// opens in Mini's Browser through `open.url` with `kinFrom`, the note's own sidebar row id, so the tab reads "Opened from
// Queue notes" and pulling the note's thread lifts the tabs its links opened. Who sent it comes from Mini, never from the
// data: the host stamps the intent's `from`, as for the Terminal, the Reader and the Editor (apps/browser/src/core/kinOpened.ts).
//
// The switch is a core setting Notes cannot read, so the shell tells every Notes frame whether it is on: a `labs.kin {on}`
// command when the lab changes, and to a new Notes document once it is ready while the lab is on
// (ui/shell/src/frame/kinNotes.ts). Until it does, and for every note that has no row in the sidebar (not pinned, in Trash,
// past the fifty the sidebar lists, or kept in a team space), a link stays a plain link and opens as it did before.
// Ids only; it only shows.
import { mini } from "@mini/sdk";
import { sidebarEntries, type Note } from "./core";

/** The command the shell sends (the same name as `KIN_COMMAND` in ui/shell/src/frame/kinNotes.ts). */
export const KIN_COMMAND = "labs.kin";

let on = false;
const subs = new Set<(on: boolean) => void>();

/** Whether the shell said Kin is on. */
export const kinLab = {
  get on(): boolean { return on; },
  set(next: boolean): void {
    if (next === on) return;
    on = next;
    for (const fn of [...subs]) fn(on);
  },
  subscribe(fn: (on: boolean) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; },
};

/** Follow the shell's `labs.kin` command; returns a function that stops it. Safe to call before the handshake. */
export function watchKin(m: Pick<typeof mini, "on"> = mini): () => void {
  return m.on("command", ({ name, args }) => {
    if (name !== KIN_COMMAND) return;
    kinLab.set((args as { on?: unknown } | undefined)?.on === true);
  });
}

/** A web address a tab can open: http or https only (mail links keep opening as they did). */
export const isWebLink = (url: string): boolean => /^https?:\/\//i.test(url.trim());

/**
 * The sidebar row a link followed in note `id` names: the note's own id while it is one of the rows Notes publishes
 * (`sidebarEntries`: pinned, not in Trash, among the fifty most recently edited), else undefined. Pure.
 */
export function kinRowOf(id: string, notes: readonly Note[]): string | undefined {
  return sidebarEntries([...notes]).some((e) => e.id === id) ? id : undefined;
}

type Send = (req: { intent: "open.url"; data: { url: string; kinFrom: string } }) => Promise<{ ok: boolean; status?: string; error?: { code?: string; message?: string } }>;

/**
 * Open `url` in Mini's Browser naming the note's row, on the person's own press. When no app takes the link, it opens as a
 * plain link would; any other refusal is said in one line. A chooser the person cancelled opens nothing.
 */
export async function openFromNote(url: string, row: string, deps: { send?: Send; openPlain?: (url: string) => void; say?: (message: string) => void; stillCurrent?: () => boolean } = {}): Promise<void> {
  const send = deps.send ?? ((req) => mini.intents.send(req));
  const openPlain = deps.openPlain ?? ((u) => { window.open(u, "_blank", "noopener,noreferrer"); });
  const say = deps.say ?? ((m) => { mini.ui.toastError?.(m); });
  const stillCurrent = deps.stillCurrent ?? (() => true);
  if (!stillCurrent()) return;
  try {
    const r = await send({ intent: "open.url", data: { url, kinFrom: row } });
    if (!stillCurrent() || r.ok || r.status === "cancelled") return;
    if (r.status === "none" || r.error?.code === "not_found") { openPlain(url); return; }
    if (r.error?.message) say(r.error.message);
  } catch {
    if (stillCurrent()) openPlain(url);
  }
}

const MD_LINK = /\[([^\]\n]*)\]\(([^)\s]+)\)/g;
const BARE_LINK = /https?:\/\/[^\s<>]+/gi;
const TAIL = /[.,;:!?'"]$/;

/** A bare address without sentence punctuation or closing brackets it never opened. */
export function trimBareLinkTail(url: string): string {
  let round = 0, square = 0;
  for (const c of url) {
    if (c === ")") round++;
    if (c === "(") round--;
    if (c === "]") square++;
    if (c === "[") square--;
  }
  let end = url.length;
  while (end > 0) {
    const c = url.charAt(end - 1);
    if (TAIL.test(c)) end--;
    else if (c === ")" && round > 0) { end--; round--; }
    else if (c === "]" && square > 0) { end--; square--; }
    else break;
  }
  return url.slice(0, end);
}

/**
 * The web link (http or https) whose span in `text` holds `offset` (a caret position, so its end counts too), else
 * undefined: a markdown `[label](url)` answers its url whether the offset is on the label or the address; a bare address
 * answers itself without trailing punctuation. Mail links and other schemes answer nothing. Pure; used for a Cmd- or
 * Ctrl-click in the write view.
 */
export function webLinkAt(text: string, offset: number): string | undefined {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) return undefined;
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  const nl = text.indexOf("\n", offset);
  const line = text.slice(start, nl < 0 ? text.length : nl);
  const at = offset - start;
  const spans: [number, number][] = [];
  for (const m of line.matchAll(MD_LINK)) {
    const from = m.index ?? 0;
    const url = m[2] ?? "";
    if (at >= from && at <= from + m[0].length) return isWebLink(url) ? url : undefined;
    spans.push([from, from + m[0].length]);
  }
  for (const m of line.matchAll(BARE_LINK)) {
    const from = m.index ?? 0;
    if (spans.some(([a, b]) => from >= a && from < b)) continue; // the address inside a [label](url) already answered
    const url = trimBareLinkTail(m[0]);
    if (at >= from && at <= from + url.length) return url;
  }
  return undefined;
}
