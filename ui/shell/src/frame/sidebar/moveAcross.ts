// Move tabs to another of the person's workspaces, with Undo (labs.pagesacross; docs/design/pages-across-workspaces.md). A Browser view
// only reaches its own workspace, so the shell carries them as the person, in this order: this workspace's Browser says what the tabs
// are, the other one's adds them, and only then do they close here, through recently closed tabs. Whatever stops on the way leaves the
// tabs open where they were, and the toast says what is true. Undo is the same way back: out of there first, then reopened here.
import type { Context } from "@mini/types";
import { api } from "../../api/client";
import { announce } from "../../state/announce";
import { resolveContext, sameContext } from "../../state/contextSwitch";
import { BROWSER_APP } from "../../state/labs";
import { labPagesAcross } from "../../state/labSignals";
import { clearPicked, inOrder } from "../../state/makeStack";
import { readMayLeave } from "../../state/pagesAcross";
import { ACROSS_MAX, canGoAcross, movedWords, notSureWords, placeWords, RECEIVE_ACTION, RECEIVE_UNDO_ACTION, tooManyWords, undoFailedWords, undoneWords, type Stay, type StayWhy } from "../../state/pagesAcrossWords";
import { hideOptimistically } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { activeContext, contexts, openView, switchContext, toast } from "../../state/store";
import type { WorkspaceTarget } from "../../state/workspaceStepModel";
import { sidebarCommand } from "./commands";

/** The Browser's sidebar actions for this (apps/browser core/across.ts). */
const GIVE = "across:give", CLOSE = "across:close", BACK = "across:back";
export const ACROSS_UNDO_MS = 10_000;

interface Given { id: string; url: string; title: string; project?: string }
interface Receipt { added: { index: number; id: string }[]; stays: { index: number; why: StayWhy }[]; groups: string[] }

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(rec) : []);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Call the other workspace's Browser as the person. Null when it did not say yes: its answer then can't be counted on. */
async function ask(context: Context, action: string, input: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  try {
    const r = await api.invoke({ action, input, context });
    return r.status === "ok" ? rec(r.output) : null;
  } catch { return null; }
}

/**
 * The rows about to go, for the keyboard: when it is on something in the sidebar that goes with them (the row, or the heading of
 * their group), it moves to the next row that stays, else the one before. A keyboard elsewhere is left alone.
 */
function keepKeyboard(going: ReadonlySet<string>): () => void {
  const side = document.querySelector<HTMLElement>(".sidebar");
  const from = document.activeElement;
  if (!side || !(from instanceof HTMLElement) || !side.contains(from)) return () => {};
  const rows = [...side.querySelectorAll<HTMLElement>("[data-entry]")].filter((el) => !going.has(el.dataset.entry ?? ""));
  const after = rows.find((el) => from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  const to = after ?? rows.at(-1);
  return () => requestAnimationFrame(() => { if (!from.isConnected && to?.isConnected) (to.querySelector<HTMLElement>(".sb-r") ?? to).focus(); });
}

let moving = false;

/** Move these tabs to `target`, in the sidebar's order. Answers how many are there now and no longer here. */
export async function moveAcross(rows: readonly SbEntry[], target: WorkspaceTarget): Promise<number> {
  if (moving || !labPagesAcross.peek()) return 0;
  const going = inOrder(rows.filter(canGoAcross)), first = going[0];
  const from = activeContext.peek(), to = resolveContext(contexts.peek(), target.context);
  if (!first || !from) return 0;
  if (!to || sameContext(from, to)) { toast("That workspace is not one of yours any more.", { icon: "warn" }); return 0; }
  if (going.length > ACROSS_MAX) { toast(tooManyWords(), { icon: "warn" }); return 0; }
  moving = true;
  clearPicked();
  try { return await carry(going, first, from, to, target.label); } finally { moving = false; }
}

async function carry(going: readonly SbEntry[], first: SbEntry, from: Context, to: Context, name: string): Promise<number> {
  const here = () => sameContext(from, activeContext.peek());
  const titleOf = new Map(going.map((e) => [e.id, e.title]));
  const stay = (id: string, why: StayWhy, project?: string): Stay => ({ why, title: titleOf.get(id) ?? "", ...(project ? { project } : {}) });
  // The organisation's rule as it is now, not as it was when the menu was drawn. The Browser reads it again too.
  if (!(await readMayLeave(from))) { toast(movedWords({ to: name, titles: [], added: 0, closed: 0, stays: [stay(first.id, "policy")] }), { icon: "warn" }); return 0; }
  const said = await sidebarCommand(first, "action", { action: GIVE, ids: going.map((e) => e.id) });
  if (said === null || !here()) return 0; // the Browser said why itself, or the person has gone to another workspace meanwhile
  const given = list(rec(rec(said).given).tabs).filter((t): t is Record<string, unknown> & Given => typeof t.id === "string" && typeof t.url === "string" && typeof t.title === "string");
  const stays = list(rec(rec(said).given).stays).map((s) => stay(String(s.id), s.why as StayWhy));
  if (!given.length) { if (stays.length) toast(movedWords({ to: name, titles: [], added: 0, closed: 0, stays }), { icon: "info", private: true }); return 0; }

  const answer = await ask(to, RECEIVE_ACTION, { tabs: given.map(({ id: _id, project: _project, ...t }) => t) });
  if (!answer) { toast(notSureWords(name, given.length), { icon: "warn" }); return 0; }
  const receipt: Receipt = {
    added: list(answer.added).filter((t): t is Record<string, unknown> & Receipt["added"][number] => typeof t.index === "number" && !!given[t.index] && typeof t.id === "string"),
    stays: list(answer.stays).flatMap((s) => (typeof s.index === "number" ? [{ index: s.index, why: s.why as StayWhy }] : [])), groups: strings(answer.groups),
  };
  for (const s of receipt.stays) { const t = given[s.index]; if (t) stays.push(stay(t.id, s.why, t.project)); }
  const there = receipt.added.flatMap((a) => given[a.index] ?? []);

  // They are there: now they go here. In another workspace by now, that Browser is not the one in front, so they stay open.
  let closed: string[] = [];
  if (there.length && here()) {
    const rowsOf = going.filter((e) => there.some((t) => t.id === e.id));
    const settle = keepKeyboard(new Set(rowsOf.map(keyOf)));
    for (const e of rowsOf) hideOptimistically(e);
    closed = strings(rec(await sidebarCommand(first, "action", { action: CLOSE, tabs: there.map((t) => ({ id: t.id, url: t.url })) })).closed);
    settle();
  }
  const words = movedWords({ to: name, titles: there.map((t) => titleOf.get(t.id) || t.title), added: there.length, closed: closed.length, stays });
  if (!there.length) { if (words) toast(words, { icon: "info", private: true }); return 0; }
  const front = going.find((e) => (e.selected || e.state?.active) && closed.includes(e.id))?.id;
  const show = receipt.added.find((a) => given[a.index]?.id === front) ?? receipt.added[0];
  toast(words, {
    icon: "move", private: true, ttl: ACROSS_UNDO_MS, action: "Undo", undo: true,
    onAction: () => { void takeBack({ first, from, to, name, given, receipt, closed, front }); },
    second: { label: `Open ${placeWords(name)}`, run: () => { openView({ appId: BROWSER_APP, params: show ? { tabId: show.id } : {}, context: to }); } },
  });
  return closed.length;
}

interface Moved { first: SbEntry; from: Context; to: Context; name: string; given: readonly Given[]; receipt: Receipt; closed: readonly string[]; front?: string }

/** Undo: out of the other workspace first, each only while nobody used it there, and then back here as they were. */
async function takeBack(m: Moved): Promise<void> {
  const answer = await ask(m.to, RECEIVE_UNDO_ACTION, { added: m.receipt.added, groups: m.receipt.groups });
  if (!answer) { toast(undoFailedWords(m.name), { icon: "warn" }); return; }
  const idsOf = (v: unknown) => (Array.isArray(v) ? v : []).flatMap((i) => (typeof i === "number" ? m.given[i]?.id ?? [] : []));
  // One closed there since is gone from both places: it comes back here, as Undo of a move should leave it.
  const want = [...idsOf(answer.removed), ...idsOf(answer.gone)].filter((id) => m.closed.includes(id));
  let back = 0;
  if (want.length) {
    // They belong to the workspace they came from: Undo from anywhere else goes back there with them.
    if (!sameContext(m.from, activeContext.peek())) await switchContext(m.from).catch(() => {});
    if (sameContext(m.from, activeContext.peek())) {
      const front = m.front && want.includes(m.front) ? { front: m.front } : {};
      back = strings(rec(await sidebarCommand(m.first, "action", { action: BACK, ids: want, ...front })).back).length;
    }
  }
  const kept = idsOf(answer.kept).length, words = undoneWords({ to: m.name, back, lost: want.length - back, kept });
  // All as it was needs no second toast: it is said, as other Undos are.
  if (back && back === want.length && !kept) announce(words); else toast(words, { icon: kept ? "info" : "warn" });
}
