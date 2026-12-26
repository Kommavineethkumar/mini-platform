// A setup that an app brings (made in Builder), and what that app sees of the work: the panel's record of the one chat that last
// worked by it, never what was said there. The app may fill in the boxes, say how much time there is and turn a choice round, as a
// person's press in its page does; every line it wrote carries its name. It can reach no other chat, and nothing here allows a call.
import { AGENT_SETUP_SUFFIX, type AppWork, readOffer } from "@mini/types/agentSetup";
import type { Setup } from "../setups";
import { workingSetupOf } from "../setups";
import { K } from "../store";
import type { ActionInfo, Conversation, KvStore } from "../types";
import { indicatorOf, valueIn } from "./indicators";
import { inUse, openKept } from "./kept";
import { standOf } from "./numbers";
import { wordsRefused } from "./spec";
import { specOf } from "./builtin";
import type { Kept, WorkSpec, WorkState } from "./types";
import { changeNote, changeWork, fillIn, line, openWork, setMinutes } from "./work";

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
  return { id: appSetupId(from.app), name: o.name, work: { spec: o.spec, app: { id: from.app, name: from.name } } };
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

export function appView(spec: WorkSpec, w: WorkState, kept: Kept, running: boolean): AppWork {
  const of = (k: string) => w.notes.filter((n) => n.kind === k).slice(-12), opt = <T>(k: string, v: T | undefined) => (v === undefined || v === "" ? {} : { [k]: v });
  const base = { running, ...(w.minutes === undefined ? {} : { minutes: w.minutes }), minutesUsed: Math.round(w.spentMs / 6000) / 10, fill: w.fill };
  // What a private task found stays in Mini: an app may reach the network.
  if (w.closed) return { ...base, hidden: true, targets: w.targets.map(({ id, text }) => ({ id, text, state: "none", measured: false })), signs: [], choices: [], guesses: [], found: [], varies: [], learned: [] };
  return {
    ...base,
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
/** `agent.work.set.v1`: what can be written is what the panel lets a person write, and nothing else of the chat. */
export async function setForApp(store: Chats, app: string, input: unknown, now: number): Promise<{ ok: boolean; reason?: string }> {
  const at = await chatOfApp(store, app), i = isRecord(input) ? input : {};
  if (!at) return { ok: false, reason: "Nothing works by this setup yet. Start the Agent first." };
  const spec = specOf(at.setup.work!), name = at.setup.work!.app!.name;
  await changeWork(store.kv, at.conv.id, at.setup.id, now, (was) => {
    let w = was;
    if (isRecord(i.fill)) for (const [id, text] of Object.entries(i.fill).slice(0, 12)) if (typeof text === "string" && text !== (w.fill[id] ?? "")) w = fillIn(w, spec, id, text, name);
    if (i.minutes === null || (typeof i.minutes === "number" && Number.isFinite(i.minutes))) w = setMinutes(w, i.minutes as number | null);
    for (const [key, kind] of [["choose", "choice"], ["correct", "guess"]] as const) {
      const c = i[key], n = isRecord(c) ? w.notes.find((x) => x.id === c.id && x.kind === kind) : undefined, to = isRecord(c) ? line(c.to) : "";
      // Another way is one the Agent named: an app cannot write the Agent a new order as if the person had picked it.
      if (n && to && (kind === "guess" || n.options?.some((o) => o.label === to))) w = changeNote(w, n.id, to, now, name);
    }
    return w;
  });
  return { ok: true };
}
