// Runs what the launcher offers for several found things at once (groupActions.ts), in the window that has the workspace: the
// palette in that window calls `runGroup`, and the floating one sends `{ kind: "hits" }` with the things and the verb by name
// (`runGroupPayload`). Everything is worked out again here from the verb's name. Each thing is done one after the other, as the
// person, and only while the workspace it was found in is in front; then one notice says how many worked, how many did not and
// why, with one Undo when every change has a way back.
import type { ActionInfo } from "@mini/types";
import { api, explain } from "../../api/client";
import { checkHit, hitTarget, type CrossHit } from "../../state/crossSearch";
import { columns } from "../../state/layout";
import { protection, showsLock } from "../../state/lock";
import { takesBack } from "../../state/launcherUndo";
import { noteOpened } from "../../state/openedLately";
import { noteRecdoAction } from "../../state/recdoStore";
import { recordAction } from "../../state/usage";
import { activeWorkspaceId, agentApp, appById, contexts, focusView, focused, layout, maxPanes, openView, refreshRequests, reviewRequestId, failToast, toast } from "../../state/store";
import { saysNoHandler } from "../../state/uiFrames";
import { frameById, waitReady } from "../bridge";
import { askAgent } from "../commands";
import { focusFrontView } from "../focusReturn";
import { closeUndoOf } from "../sidebar/closeUndo";
import { sidebarCommand } from "../sidebar/commands";
import { isRisky } from "./barRows";
import { FILE_OPEN, NOTE_CREATE, PAGE_OPEN, TASK_CREATE, askText, counted, eachOf, groupVerbs, noteText, planOpen, saidOf, taskInputs, wasOf, wentWords, type EachVerb, type GroupContext, type Went } from "./groupActions";
import { named } from "./hitActions";
import { changedSince, elsewhere, readFor, tabRow } from "./hitRun";
import { PICKS_MAX } from "./pickState";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const LOCKED = "Mini is locked.", CHAT_READ = "agent.conversations.read.v1", FRAME_WAIT_MS = 8000, STARTING_MS = 8000, AGAIN_MS = 250;
const why = (e: unknown): string => (e instanceof Error && !("code" in e) ? e.message : explain(e));
const installed = (id: string) => appById.peek().get(id)?.enabled === true;

/** Why nothing may be done to it now: another workspace came to the front, or Mini was locked, while the ones before it ran. */
export const stopped = (h: CrossHit): string | null => (showsLock(protection.peek()) ? LOCKED : elsewhere(h));

export type Ran = { is: "ok"; output: unknown } | { is: "waiting"; request: string } | { is: "out"; why: string };
/** One action as the person, without a notice of its own. `asked`: they said yes to the whole group in the question. */
export async function run(a: ActionInfo, input: Record<string, unknown>, asked: boolean): Promise<Ran> {
  try {
    const r = await api.invoke({ action: a.id, input });
    recordAction(a.appId, a.id);
    void noteRecdoAction({ appId: a.appId, appName: a.appName, id: a.id, title: a.title, sideEffect: a.sideEffect, schema: a.input }, input, r.status, asked);
    if (r.status === "ok") return { is: "ok", output: r.output };
    return r.status === "pending" ? { is: "waiting", request: r.request } : { is: "out", why: r.error?.message ?? "It was not allowed." };
  } catch (e) { return { is: "out", why: why(e) }; }
}

interface Tally { ok: CrossHit[]; waiting: string[]; out: { hit: CrossHit; why: string }[] }
/** Do `one` to each, in order. */
export async function forEach<T extends { hit: CrossHit }>(list: readonly T[], one: (x: T) => Promise<Ran>): Promise<Tally> {
  const t: Tally = { ok: [], waiting: [], out: [] };
  for (const x of list) {
    const no = stopped(x.hit);
    const r: Ran = no ? { is: "out", why: no } : await one(x);
    if (r.is === "ok") t.ok.push(x.hit);
    else if (r.is === "waiting") t.waiting.push(r.request);
    else t.out.push({ hit: x.hit, why: r.why });
  }
  return t;
}

/** The one notice. `act`: Undo, or the way to what was made. */
export function tell(t: Pick<Tally, "waiting" | "out">, w: Pick<Went, "said" | "already">, act?: { label: string; undo?: true; run: () => unknown }): void {
  if (t.waiting.length) void refreshRequests().catch(() => {});
  const request = t.waiting[0], review = request ? { label: "Review", run: () => { reviewRequestId.value = request; } } : null;
  const first = act?.undo ? { ...act, run: takesBack(w.said ?? "", act.run) } : act ?? review;
  toast(wentWords({ ...w, waiting: t.waiting.length, out: t.out }), {
    icon: t.out.length ? "warn" : t.waiting.length ? "shield" : "check", private: true, ttl: 10_000,
    ...(first ? { action: first.label, onAction: () => void first.run() } : {}), ...(act?.undo ? { undo: true } : {}), ...(act && review ? { second: review } : {}),
  });
}

/** Take back what was done, the last first. */
export async function takeBack(list: readonly { hit: CrossHit; back: () => Promise<Ran> }[]): Promise<boolean> {
  const t = await forEach([...list].reverse(), (x) => x.back());
  tell(t, { said: t.ok.length ? `Put ${counted(t.ok)} back.` : null });
  return t.ok.length + t.waiting.length > 0;
}

async function each(v: EachVerb, hits: readonly CrossHit[], c: GroupContext, actions: readonly ActionInfo[], asked: boolean): Promise<void> {
  const e = eachOf(v, hits, c);
  if (!e) return;
  const backs: { hit: CrossHit; back: () => Promise<Ran> }[] = [];
  const t = await forEach(e.todo, async ({ hit, does }) => {
    const a = actions.find((x) => x.id === does.action);
    if (!a) return { is: "out", why: "No app provides that action." };
    const r = await run(a, does.input, asked), back = does.back;
    // The same place and the same kind of change they just agreed to, so their press of Undo is the whole question.
    if (r.is === "ok" && back) backs.push({ hit, back: async () => {
      try { if (await changedSince(back, actions)) return { is: "out", why: "It was changed since, so it stays as it is." }; } catch (e) { return { is: "out", why: why(e) }; }
      return run(a, back.input, asked);
    } });
    return r;
  });
  const undo = backs.length > 0 && backs.length === t.ok.length;
  tell(t, { said: t.ok.length ? saidOf(v, counted(t.ok)) : null, already: { n: e.already, was: wasOf(v) } }, undo ? { label: "Undo", undo: true, run: () => takeBack(backs) } : undefined);
}

/** Close them as the × of their rows does: the Browser keeps each, and Undo brings them all back. */
async function closeAll(hits: readonly CrossHit[]): Promise<void> {
  const backs: { hit: CrossHit; back: () => Promise<Ran> }[] = [];
  const t = await forEach(hits.map((hit) => ({ hit })), async ({ hit }) => {
    let no = "The Browser did not close it.";
    const row = tabRow(hit), answer = await sidebarCommand(row, "close", {}, undefined, (why) => { no = why; });
    if (answer === null) return { is: "out", why: no };
    if (isObj(answer) && answer.closed === false) return { is: "out", why: "It asks you something first." };
    const undo = closeUndoOf(answer);
    if (undo) backs.push({ hit, back: async () => {
      let still = "The Browser did not bring it back.";
      return (await sidebarCommand(row, "action", { action: undo }, undefined, (why) => { still = why; })) === null ? { is: "out", why: still } : { is: "ok", output: null };
    } });
    return { is: "ok", output: answer };
  });
  const undo = backs.length > 0 && backs.length === t.ok.length;
  tell(t, { said: t.ok.length ? `Closed ${counted(t.ok)}.` : null }, undo ? { label: "Undo", undo: true, run: () => takeBack(backs) } : undefined);
}

/** Those that may be handed to another app. Its app says which chats are private only when one is read, so each chat is read first. */
async function mayLeave(hits: readonly CrossHit[], actions: readonly ActionInfo[]): Promise<{ hits: CrossHit[]; out: Tally["out"] }> {
  const t = await forEach(hits.map((hit) => ({ hit })), async ({ hit }) => {
    if (hit.facts?.private) return { is: "out", why: "It is private." };
    if (hit.kind === "chat") { try { await readFor(actions, CHAT_READ, { id: hit.ref }); } catch (e) { return { is: "out", why: why(e) }; } }
    return { is: "ok", output: null };
  });
  return { hits: t.ok, out: t.out };
}

async function intoNote(hits: readonly CrossHit[], name: string, a: ActionInfo, actions: readonly ActionInfo[], asked: boolean): Promise<void> {
  const may = await mayLeave(hits, actions), first = may.hits[0], no = first ? stopped(first) : null;
  if (!first || no) { tell({ waiting: [], out: no ? may.hits.map((hit) => ({ hit, why: no })) : may.out }, { said: null }); return; }
  const r = await run(a, { text: noteText(name, may.hits), ...(first.workspace ? { expectedWorkspace: first.workspace } : {}) }, asked);
  if (r.is === "out") { tell({ waiting: [], out: may.hits.map((hit) => ({ hit, why: r.why })) }, { said: null }); return; }
  const id = r.is === "ok" && isObj(r.output) && typeof r.output.id === "string" ? r.output.id : null;
  tell({ waiting: r.is === "waiting" ? [r.request] : [], out: may.out }, { said: r.is === "ok" ? `Put ${counted(may.hits)} in ${named(name)}.` : null },
    id ? { label: "Open", run: () => { openView({ appId: a.appId, params: { noteId: id } }); focusFrontView(); } } : undefined);
}

async function intoTasks(hits: readonly CrossHit[], a: ActionInfo, actions: readonly ActionInfo[], asked: boolean): Promise<void> {
  const may = await mayLeave(hits, actions);
  const t = await forEach(taskInputs(may.hits), ({ input }) => run(a, input, asked));
  t.out.unshift(...may.out);
  const n = t.ok.length;
  tell(t, { said: n ? `Added ${n} task${n === 1 ? "" : "s"} to the board.` : null }, n ? { label: "Open", run: () => { openView({ appId: a.appId }); focusFrontView(); } } : undefined);
}

async function toAgent(hits: readonly CrossHit[], question: string, actions: readonly ActionInfo[]): Promise<void> {
  const may = await mayLeave(hits, actions), no = may.hits[0] ? stopped(may.hits[0]) : null;
  if (!may.hits.length || no) { tell({ waiting: [], out: no ? may.hits.map((hit) => ({ hit, why: no })) : may.out }, { said: null }); return; }
  if (askAgent(askText(question, may.hits)) && may.out.length) tell({ waiting: [], out: may.out }, { said: `Asked about ${counted(may.hits)}.` });
}

// ---------------------------------------------------------------- opening

async function viewReady(id: string): Promise<void> {
  for (let i = 0; i < FRAME_WAIT_MS / 50; i++) {
    const f = frameById(id);
    if (f) { await waitReady(f, FRAME_WAIT_MS); return; }
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** A view that is up may not have said yet what it answers (the Browser reads its tabs first): until then it is asked again. */
async function whenStarted(ask: () => Promise<Ran>): Promise<Ran> {
  for (let i = 0; ; i++) {
    const r = await ask();
    if (r.is !== "out" || !saysNoHandler({ code: "not_found", message: r.why }) || i >= STARTING_MS / AGAIN_MS) return r;
    await new Promise((ok) => setTimeout(ok, AGAIN_MS));
  }
}

/** A view for the next thing: beside the ones this group opened, never in the place of one. */
function nextView(target: { appId: string; params: Record<string, unknown> }, opened: ReadonlyMap<string, string>): string | null {
  const l = layout.peek(), shown = columns(l).slice(0, l.mode), ids = new Set(opened.values());
  if (!ids.size) return openView(target);
  const room = shown.length < l.mode || l.mode < maxPanes.peek();
  if (!room) { const spare = shown.find((c) => !ids.has(c.id)); if (spare) focusView(spare.id); }
  // A second thing of one app needs a view of its own; an app not used yet may show it where it is open already.
  const again = l.items.some((i) => ids.has(i.id) && i.appId === target.appId);
  return openView({ ...target, placement: room ? "beside" : "replace", ...(again ? { newInstance: true } : {}) });
}

async function openAll(hits: readonly CrossHit[], c: GroupContext, actions: readonly ActionInfo[]): Promise<void> {
  const deps = { actions, invoke: api.invoke, context: () => contexts.peek()?.active, installed };
  const web = (h: CrossHit) => h.kind === "bookmark" || h.kind === "teampage" || h.kind === "history";
  // A thing that has gone since says so instead of opening something else in its place.
  const checked = await Promise.all(hits.map(async (hit) => ({ hit, no: web(hit) ? stopped(hit) : await checkHit(hit, deps).then((r) => (r.ok ? null : r.message)) })));
  const gone = checked.flatMap(({ hit, no }) => (no ? [{ hit, why: no }] : []));
  const plan = planOpen(checked.filter((x) => !x.no).map((x) => x.hit), c);
  const opened = new Map<string, string>();
  const t = await forEach(plan.open, async ({ hit, share }) => {
    const there = share ? opened.get(share) : undefined;
    const target = web(hit) ? { appId: hit.appId, params: { url: hit.url } } : hitTarget(hit, installed);
    if (!target) return { is: "out", why: "Mini can't open that result." };
    if (there !== undefined && hit.kind !== "tab") {
      // Its app has a view up: one more page or file in it.
      const a = actions.find((x) => x.id === (web(hit) ? PAGE_OPEN : FILE_OPEN));
      if (!a) return { is: "out", why: "No app provides that action." };
      await viewReady(there);
      return whenStarted(() => run(a, web(hit) ? { url: hit.url } : { path: hit.ref, ...(hit.line ? { line: hit.line } : {}) }, false));
    }
    if (there !== undefined) {
      let no = "The Browser did not show it.";
      return (await sidebarCommand(tabRow(hit), "activate", {}, undefined, (why) => { no = why; })) === null ? { is: "out", why: no } : { is: "ok", output: null };
    }
    const id = nextView(target, opened);
    if (id === null) return { is: "out", why: "Its app did not open." };
    opened.set(share ?? hit.id, id);
    return { is: "ok", output: null };
  });
  for (const h of t.ok) noteOpened(h, activeWorkspaceId.peek());
  const first = opened.values().next().value;
  if (first && focused.peek()?.id !== first) focusView(first);
  if (t.ok.length) focusFrontView();
  // Everything asked for is on screen: that says it.
  t.out.unshift(...gone, ...plan.left.map((hit) => ({ hit, why: "There is no room beside the others." })));
  if (t.out.length || t.waiting.length) tell(t, { said: t.ok.length ? `Opened ${counted(t.ok)}.` : null });
}

// ---------------------------------------------------------------- the way in

/** Do the verb named `id` to all of `hits`. `asked`: the person's own press in the question ran it; without it one that asks is not run. */
export async function runGroup(hits: readonly CrossHit[], id: string, o: { actions: readonly ActionInfo[]; asked: boolean; text?: string }): Promise<void> {
  const c: GroupContext = { actions: o.actions, installed, now: Date.now(), panes: maxPanes.peek(), agent: !!agentApp.peek() };
  const v = groupVerbs(hits, c).find((x) => x.id === id), a = v?.action ? o.actions.find((x) => x.id === v.action) : undefined;
  if (!v || (v.action && !a)) { toast("That can't be done with them any more.", { icon: "warn" }); return; }
  if (((a && isRisky(a)) || v.asks) && !o.asked) return;
  const text = o.text?.trim() ?? "";
  if (v.form && !text) return;
  try {
    switch (v.does.do) {
      case "each": await each(v.does.verb, hits, c, o.actions, o.asked); return;
      case "close": await closeAll(hits); return;
      case "open": await openAll(hits, c, o.actions); return;
      case "note": if (a?.id === NOTE_CREATE) await intoNote(hits, text, a, o.actions, o.asked); return;
      case "tasks": if (a?.id === TASK_CREATE) await intoTasks(hits, a, o.actions, o.asked); return;
      case "ask": await toAgent(hits, text, o.actions); return;
      case "send": { const m = await import("./groupSend"); await m.sendGroup(hits, o.actions); return; }
      case "copy": return; // The launcher copies by itself, on the press.
    }
  } catch (e) { failToast(e); }
}

/** The floating palette's message: everything but the things, the verb's name and the typed line is worked out here. */
export async function runGroupPayload(p: Record<string, unknown>): Promise<void> {
  const ok = (h: unknown): h is CrossHit => isObj(h) && ["kind", "id", "appId", "title"].every((k) => typeof h[k] === "string");
  if (!Array.isArray(p.hits) || !p.hits.length || p.hits.length > PICKS_MAX || !p.hits.every(ok) || typeof p.verb !== "string") return;
  let actions: ActionInfo[];
  try { actions = await api.actions(); } catch (e) { failToast(e); return; }
  await runGroup(p.hits, p.verb, { actions, asked: p.asked === true, ...(typeof p.text === "string" ? { text: p.text } : {}) });
}
