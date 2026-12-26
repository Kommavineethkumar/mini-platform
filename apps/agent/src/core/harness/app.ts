// A setup that an app brings (made in Builder), and what that app sees of the work: the panel's record of the one chat that last
// worked by it, never what was said there. The app may fill in the boxes, say how much time there is, turn controls, set stage
// stops and turn a choice round, as a person's press in its page does; every line it wrote carries its name. It can reach no other
// chat, and nothing here allows a call.
import { asImage, kitPicture } from "@mini/boardkit/still";
import { AGENT_SETUP_SUFFIX, type AppControl, type AppPicture, type AppStage, type AppStageState, type AppWork, readOffer } from "@mini/types/agentSetup";
import type { Setup } from "../setups";
import { workingSetupOf } from "../setups";
import { K } from "../store";
import type { ActionInfo, Conversation, KvStore } from "../types";
import { indicatorOf, valueIn } from "./indicators";
import { inUse, openKept } from "./kept";
import { standOf } from "./numbers";
import { livePicture, readSetupKit } from "./picture";
import { wordsRefused } from "./spec";
import { specOf } from "./builtin";
import type { Kept, WorkSpec, WorkState } from "./types";
import { changeNote, changeWork, controlsOf, fillIn, line, openWork, setMinutes, setStop, stagesOf, turn, valueOf } from "./work";

const APP_ID = /^[A-Za-z0-9._-]{1,120}$/;
export const appSetupId = (app: string): string => `app:${app}`;

/** The actions that hold a setup, one for each app: read-only, answered with no page open, and named after the app itself. */
export function setupOffers(actions: readonly Pick<ActionInfo, "id" | "appId" | "appName" | "sideEffect" | "handler">[]): { action: string; app: string; name: string }[] {
  const out = new Map<string, { action: string; app: string; name: string }>();
  for (const a of actions) {
    if (!a.id.endsWith(AGENT_SETUP_SUFFIX) || a.sideEffect !== "none" || a.handler === "ui" || !a.appId || !APP_ID.test(a.appId)) continue;
    if (!out.has(a.appId)) out.set(a.appId, { action: a.id, app: a.appId, name: line(a.appName, 60) || "An app" });
  }
  return [...out.values()].slice(0, 12);
}

/** What an app answered, as a setup the person may add; or why it cannot be one, in words. */
export function offeredSetup(from: { app: string; name: string }, answer: unknown): Setup | { error: string } {
  const o = readOffer(answer);
  if ("error" in o) return o;
  const bad = wordsRefused(o.spec);
  if (bad) return { error: `It says something a setup may not say: “${bad}”` };
  let kit: (Setup["work"] extends { kit?: infer K } | undefined ? K : never) | undefined = undefined;
  if (o.kit) {
    const k = readSetupKit(o.kit, o.name);
    if ("error" in k) return { error: `Its board kit cannot be used. ${k.error}` };
    kit = k.kit;
  }
  return { id: appSetupId(from.app), name: o.name, work: { spec: o.spec, ...(kit ? { kit } : {}), app: { id: from.app, name: from.name } } };
}

/** The chat that works by a setup its app brought: remembered when a run or the panel opens it. */
export async function noteAppChat(kv: Pick<KvStore, "get" | "set">, setup: Pick<Setup, "work">, chat: string): Promise<void> {
  const app = setup.work?.app?.id;
  if (app && (await kv.get<unknown>(K.harnessApp(app))) !== chat) await kv.set(K.harnessApp(app), chat);
}

type Chats = { getConversation(id: string): Promise<Conversation | undefined>; kv: KvStore };
/** The chat of an app's setup, while it still works by it. */
export async function chatOfApp(store: Chats, app: string): Promise<{ conv: Conversation; setup: Setup } | undefined> {
  const id = await store.kv.get<unknown>(K.harnessApp(app)), conv = typeof id === "string" ? await store.getConversation(id).catch(() => undefined) : undefined;
  const setup = conv && !conv.archived ? workingSetupOf(conv, {}) : undefined;
  return setup?.work?.app?.id === app ? { conv: conv!, setup } : undefined;
}

function appStages(spec: WorkSpec, w: WorkState, running: boolean, hidden: boolean): AppStage[] {
  const list = stagesOf(spec), went = w.went ?? [], at = went.at(-1)?.stage ?? (running ? list[0]?.id : undefined);
  const lastNote = new Map<string, string>();
  if (!hidden) for (const x of went) if (x.text) lastNote.set(x.stage, x.text);
  const seen = new Set(went.map((x) => x.stage)), stops = new Set(w.stops ?? []);
  return list.map((s) => {
    const state: AppStageState = running && s.id === at ? (w.heldAt === s.id ? "held" : "now") : seen.has(s.id) ? "done" : w.outcome && !running ? "skipped" : "next";
    const art = w.art?.[s.id] ?? s.art, text = lastNote.get(s.id);
    return { id: s.id, label: s.label, ...(s.about ? { about: s.about } : {}), ...(art ? { art } : {}), state, stop: stops.has(s.id), ...(text ? { text } : {}) };
  });
}

function appPicture(w: WorkState): AppPicture | undefined {
  const live = livePicture(w);
  if (!live) return undefined;
  let svg: string | undefined;
  try { svg = asImage(kitPicture(live, { ...live.kit, objects: w.kit?.objects ?? [] }, { goal: false })); } catch { /* parts still sent without image */ }
  return {
    ...(live.picture.title ? { title: live.picture.title } : {}),
    goal: live.goal,
    parts: live.picture.parts.map((p) => ({
      id: p.id, kind: p.kind, title: p.title,
      ...(p.tag ? { tag: p.tag } : {}), ...(p.value ? { value: p.value } : {}),
      ...(p.note ? { note: p.note } : {}), ...(p.state ? { state: p.state } : {}), ...(p.group ? { group: p.group } : {}),
    })),
    links: (live.picture.links ?? []).map((l) => [...l] as [string, string, string?, string?]),
    ...(svg ? { svg } : {}),
  };
}

export function appView(spec: WorkSpec, w: WorkState, kept: Kept, running: boolean): AppWork {
  const of = (k: string) => w.notes.filter((n) => n.kind === k).slice(-12), opt = <T>(k: string, v: T | undefined) => (v === undefined || v === "" ? {} : { [k]: v });
  const ownIds = new Set((w.controls ?? []).map((c) => c.id));
  const controls: AppControl[] = (w.closed ? (spec.controls ?? []) : controlsOf(spec, w)).map((c) => ({ ...c, value: valueOf(c, w), ...(ownIds.has(c.id) ? { own: true as const } : {}) }));
  const kit = w.kit ? { id: w.kit.id, name: w.kit.name, ...(w.kitFrom ? { from: w.kitFrom } : {}) } : undefined;
  const stages = appStages(spec, w, running, w.closed === true);
  const base = { running, ...(w.minutes === undefined ? {} : { minutes: w.minutes }), minutesUsed: Math.round(w.spentMs / 6000) / 10, fill: w.fill, stages, controls, ...(kit ? { kit } : {}) };
  // What a private task found stays in Mini: an app may reach the network.
  if (w.closed) return { ...base, hidden: true, targets: w.targets.map(({ id, text }) => ({ id, text, state: "none", measured: false })), signs: [], choices: [], guesses: [], found: [], varies: [], learned: [], panels: [] };
  const picture = appPicture(w);
  const panels = (w.panels ?? []).map(({ at: _at, stage: _stage, ...p }) => p);
  return {
    ...base,
    ...(w.heldAt ? { heldAt: w.heldAt } : {}),
    panels,
    ...(picture ? { picture } : {}),
    targets: w.targets.map((t) => { const s = standOf(t); return { id: t.id, text: t.text, ...opt("unit", t.unit), ...opt("before", s.before), ...opt("now", s.now), ...opt("goal", s.goal), state: s.standing, measured: s.measured }; }),
    signs: [...spec.indicators, ...w.added].flatMap((raw) => { const s = w.signs[raw.id], v = s && valueIn(raw, s.value); return v ? [{ id: raw.id, label: indicatorOf(raw).label, value: v.label, tone: v.tone, ...opt("why", s.why), basis: s.basis }] : []; }),
    choices: of("choice").map((n) => ({ id: n.id, ...opt("about", n.about), text: n.changed?.to ?? n.text, ...opt("why", n.changed ? undefined : n.why), options: n.options ?? [] })),
    guesses: of("guess").filter((n) => !n.changed).map((n) => ({ id: n.id, text: n.text, ...opt("ifWrong", n.other) })),
    found: of("saw").map((n) => ({ text: n.text, shown: !!n.step })),
    varies: of("varies").map((n) => ({ text: n.text, ...opt("pin", n.other) })),
    learned: inUse(kept).map((l) => l.text),
    ...(w.outcome ? { done: { text: w.outcome.text, met: w.outcome.met.map(({ what, state }) => ({ what, state })), left: w.outcome.left } } : {}),
  } as AppWork;
}

/** `agent.work.get.v1`. */
export async function workForApp(store: Chats, app: string): Promise<{ work: AppWork | null }> {
  const at = await chatOfApp(store, app);
  if (!at) return { work: null };
  const w = await openWork(store.kv, at.conv.id);
  if (w?.setup !== at.setup.id) return { work: null };
  return { work: appView(specOf(at.setup.work!), w, await openKept(store.kv, at.setup.id), at.conv.lastStatus === "running" || at.conv.lastStatus === "waiting") };
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** What can be written to a chat's work is what its panel lets a person write, and nothing else of the chat. `by`: the app that does it, when it is not the person. */
export async function setWork(kv: KvStore, chat: string, setup: Setup, input: unknown, now: number, by?: string): Promise<void> {
  const i = isRecord(input) ? input : {}, spec = specOf(setup.work!);
  const knownStages = new Set(stagesOf(spec).map((s) => s.id));
  await changeWork(kv, chat, setup.id, now, (was) => {
    let w = was;
    if (isRecord(i.fill)) for (const [id, text] of Object.entries(i.fill).slice(0, 12)) if (typeof text === "string" && text !== (w.fill[id] ?? "")) w = fillIn(w, spec, id, text, by);
    if (i.minutes === null || (typeof i.minutes === "number" && Number.isFinite(i.minutes))) w = setMinutes(w, i.minutes as number | null);
    if (isRecord(i.turn) && typeof i.turn.id === "string") w = turn(w, spec, i.turn.id, i.turn.value, now, by);
    if (isRecord(i.turns)) for (const [id, val] of Object.entries(i.turns).slice(0, 12)) w = turn(w, spec, id, val, now, by);
    if (isRecord(i.stop) && typeof i.stop.stage === "string" && typeof i.stop.on === "boolean" && knownStages.has(i.stop.stage)) w = setStop(w, i.stop.stage, i.stop.on);
    for (const [key, kind] of [["choose", "choice"], ["correct", "guess"]] as const) {
      const c = i[key], n = isRecord(c) ? w.notes.find((x) => x.id === c.id && x.kind === kind) : undefined, to = isRecord(c) ? line(c.to) : "";
      // Another way is one the Agent named, or the one it had picked: an app cannot write the Agent a new order as if the person had picked it.
      if (n && to && (kind === "guess" || to === n.text || n.options?.some((o) => o.label === to))) w = changeNote(w, n.id, to, now, by);
    }
    return w;
  });
}

/** `agent.work.set.v1` from the app that brought the setup. */
export async function setForApp(store: Chats, app: string, input: unknown, now: number): Promise<{ ok: boolean; reason?: string }> {
  const at = await chatOfApp(store, app);
  if (!at) return { ok: false, reason: "Nothing works by this setup yet. Start the Agent first." };
  await setWork(store.kv, at.conv.id, at.setup, input, now, at.setup.work!.app!.name);
  return { ok: true };
}

/** The same from the person's own Tasks page or board, for one chat of theirs. */
export async function setForPerson(store: Chats, chat: string, input: unknown, now: number): Promise<{ ok: boolean; reason?: string }> {
  const conv = await store.getConversation(chat).catch(() => undefined), setup = conv && !conv.archived ? workingSetupOf(conv, {}) : undefined;
  if (!setup) return { ok: false, reason: conv && !conv.archived ? "This chat has no setup that can be changed here." : "That chat is archived or gone." };
  await setWork(store.kv, chat, setup, input, now);
  return { ok: true };
}
