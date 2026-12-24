// Runs what the launcher's Actions menu offers for a found thing (hitActions.ts), in the window that has the workspace: the
// palette in that window calls `runHit`, and the floating one sends `{ kind: "hit" }` with the thing and the verb by name, which
// is looked up again here (`runHitPayload`). It runs as the person, through the path every action of the palette takes
// (paneRun.ts `runAction`), and says in one toast what happened, with Undo where there is a way back.
import type { ActionInfo } from "@mini/types";
import { api } from "../../api/client";
import type { CrossHit } from "../../state/crossSearch";
import { sidebarEntries } from "../../state/sidebar";
import { takesBack } from "../../state/launcherUndo";
import type { SbEntry } from "../../state/sidebarModel";
import { appById, contexts, failToast, toast } from "../../state/store";
import { runAction } from "../paneRun";
import { offerCloseUndo } from "../sidebar/closeUndo";
import { sidebarCommand } from "../sidebar/commands";
import { isRisky } from "./barRows";
import { hitVerbs, named, verbById, type Back, type HitDo } from "./hitActions";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Why nothing is done with a thing found in another workspace, or null when it is from the one in front. */
export function elsewhere(h: Pick<CrossHit, "workspace">): string | null {
  return h.workspace !== undefined && h.workspace !== (contexts.peek()?.active?.workspace ?? "") ? "That result is from another workspace. Search again here." : null;
}

/** Ask an action that only reads. Throws what the host or the app says. */
export async function readFor(actions: readonly ActionInfo[], id: string, input: Record<string, unknown>): Promise<unknown> {
  const a = actions.find((x) => x.id === id);
  if (a?.sideEffect !== "none") throw new Error("No app provides that any more.");
  const context = contexts.peek()?.active;
  const r = await api.invoke({ action: id, input, ...(context ? { context } : {}) });
  if (r.status !== "ok") throw new Error((r.status === "denied" ? r.error?.message : undefined) ?? "The app did not answer.");
  return r.output;
}

/** The sidebar row of a found tab, or one made of its id when it has none there. */
export const tabRow = (h: CrossHit): SbEntry => sidebarEntries.peek().find((e) => e.appId === h.appId && e.id === h.ref && e.kind === "tab") ?? { appId: h.appId, id: h.ref ?? "", kind: "tab", title: h.title };

const gone = (): false => { toast("That can no longer be undone from here.", { icon: "warn" }); return false; };

/** Close a tab as its sidebar row's × does: the Browser keeps it, and the toast has Undo. A tab with no row there is closed by its id. */
async function closeTab(h: CrossHit): Promise<void> {
  const row = tabRow(h);
  const answer = await sidebarCommand(row, "close");
  if (answer !== null && !offerCloseUndo(row, answer, (said, back) => takesBack(said, () => (elsewhere(h) ? gone() : back())))) toast(`Closed ${named(h.title)}.`, { icon: "check", private: true });
}

/** It was taken back, or waits for the person's approval to be. */
const worked = (status: string | undefined): boolean => status === "ok" || status === "pending";

/** Was it changed by somebody since, so that taking it back would undo their work? A thing that has gone throws, with why. An app
 *  that has no way to read it is taken at its word. */
export const changedSince = async (b: Back, actions: readonly ActionInfo[]): Promise<boolean> =>
  !!b.still && actions.some((a) => a.id === b.still?.action) && !b.still.so(await readFor(actions, b.still.action, b.still.input));

/** Do it. `asked`: the person's own press in the confirm step ran it; without it an action that asks is not run. */
export async function runHit(h: CrossHit, d: HitDo, actions: readonly ActionInfo[], asked: boolean): Promise<void> {
  const no = elsewhere(h);
  if (no) { toast(no, { icon: "warn" }); return; }
  if (d.do === "close") { await closeTab(h); return; }
  if (d.do !== "run") return;
  const a = actions.find((x) => x.id === d.action);
  if (!a) { toast("No app provides that action.", { icon: "warn" }); return; }
  if (isRisky(a) && !asked) return;
  try {
    const input = d.first ? { ...d.input, ...d.first.add(await readFor(actions, d.first.action, d.first.input)) } : d.input;
    const opts = { asked, viaBar: true };
    const { back, backFrom, said } = d;
    let out: unknown;
    const takeBack = async (by: ActionInfo, input: Record<string, unknown>, said: string) => worked(await runAction(by, input, { ...opts, said, takesBack: true }));
    const putBack = async (b: Back) => {
      if (elsewhere(h)) return gone();
      if (await changedSince(b, actions)) { toast(`${named(h.title)} was changed since, so it stays as it is.`, { icon: "info", private: true }); return false; }
      return takeBack(a, b.input, b.said);
    };
    const runBack = async () => {
      const way = backFrom?.(out), by = way && actions.find((x) => x.id === way.action);
      if (!way || !by || elsewhere(h)) return gone();
      try { return await takeBack(by, way.first ? { ...way.input, ...way.first.add(await readFor(actions, way.first.action, way.first.input)) } : way.input, way.said); }
      catch (e) { failToast(e); return false; }
    };
    // The same place and the same kind of change the person just agreed to, so their press of Undo is the whole question.
    await runAction(a, input, { ...opts, said: (o) => { out = o; return typeof said === "function" ? said(o) : said; }, ...(backFrom ? { back: runBack } : {}), ...(back ? { back: () => putBack(back) } : {}) });
  } catch (e) { failToast(e); }
}

/** The thing as the floating palette sends it: what the table reads and nothing else (never the text it was found by). */
export function hitForPayload(h: CrossHit): Record<string, unknown> {
  const { hay: _h, about: _a, sub: _s, look: _l, state: _st, ...rest } = h;
  return rest;
}

/** Run a verb picked in the floating palette. Everything but the thing, the verb's name and the typed line is worked out here. */
export async function runHitPayload(p: Record<string, unknown>): Promise<void> {
  const h = p.hit;
  if (!isObj(h) || typeof h.kind !== "string" || typeof h.id !== "string" || typeof h.appId !== "string" || typeof h.title !== "string" || typeof p.verb !== "string") return;
  const hit = h as unknown as CrossHit;
  let actions: ActionInfo[];
  try { actions = await api.actions(); } catch (e) { failToast(e); return; }
  const verbs = hitVerbs(hit, { actions, installed: (id) => appById.peek().get(id)?.enabled === true, now: Date.now() });
  const does = verbById(verbs, p.verb)?.does;
  const now = does?.do === "form" ? (typeof p.text === "string" && p.text.trim() ? does.next(p.text) : undefined) : does;
  if (!now || typeof now === "string") { toast("That can't be done with it any more.", { icon: "warn" }); return; }
  await runHit(hit, now, actions, p.asked === true);
}
