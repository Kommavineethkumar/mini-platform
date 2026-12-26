// Every setup and the work by them, together: what the Tasks page shows by setup and what Canvas draws as live cards (sdk/types/
// agentWork.ts has the shape; docs/design/agent-harnesses.md, "All of them together"). Everything in it is read from the records there
// are: the setups, what each learned, the panel of a chat and its run. Nothing here writes, asks a model or keeps a copy.
import { OVERVIEW_LIMITS, type AgentOverview, type SetupRow, type WorkAsk, type WorkRow, type WorkStands } from "@mini/types/agentWork";
import { nowOf, type RunNow } from "../liveboard/now";
import { readSetups, SETUPS_KEY, type Setup } from "../setups";
import { numbersMasked } from "../stain-number";
import { K } from "../store";
import type { Conversation, ConversationSummary, KvStore, Run } from "../types";
import { isOwnId, specOf, withOwn } from "./builtin";
import { panelLine, signsNow, STANDS, wayTo } from "./glance";
import { indicatorOf, valueIn } from "./indicators";
import { inUse, readKept } from "./kept";
import { sayNumber, standOf } from "./numbers";
import { timeWords } from "./time";
import type { Kept, Target, WorkSpec, WorkState } from "./types";
import { line, readWork, stagesOf } from "./work";

/** What it reads with: the store of a view or of the worker. */
export interface OverviewStore {
  listConversations(): Promise<ConversationSummary[]>;
  getRuns(ids: readonly string[]): Promise<Map<string, Run>>;
  getConversation(id: string): Promise<Conversation | undefined>;
}

const LIVE = new Set(["running", "waiting"]);
const say = (s: string, max: number = OVERVIEW_LIMITS.text): string => numbersMasked(line(s, max));

/** The newest chats that are at work, that stopped half way, or that work by a setup; and any that were asked for by id. */
export function chatsShown(all: readonly ConversationSummary[], asked: readonly string[] = []): ConversationSummary[] {
  const want = new Set(asked), chats = all.filter((c) => !c.archived && (!c.bot || LIVE.has(c.lastStatus ?? "")));
  const live = chats.filter((c) => LIVE.has(c.lastStatus ?? "")), rest = chats.filter((c) => !live.includes(c) && c.setup).sort((a, b) => b.updatedAt - a.updatedAt);
  const shown = [...live, ...rest].slice(0, OVERVIEW_LIMITS.work), has = new Set(shown.map((c) => c.id));
  return [...shown, ...all.filter((c) => want.has(c.id) && !c.archived && !has.has(c.id))];
}

function standsOf(now: RunNow | undefined, c: Pick<ConversationSummary, "lastStatus">): WorkStands {
  switch (now?.state) {
    case "asking": case "approval": case "waiting": return "asks";
    case "paused": return "paused";
    case "working": return "working";
    case "done": return "done";
    case "stopped": return "stopped";
    default: return !c.lastStatus ? "idle" : c.lastStatus === "done" ? "done" : LIVE.has(c.lastStatus) ? "working" : "stopped";
  }
}

/** A question about private things is answered where the rest of them is: in the chat. */
const PRIVATE_ASK = "It asks about something private. Answer it in the chat.";
const askOf = (now: RunNow, hidden: boolean): WorkAsk | undefined => {
  const a = now.ask;
  if (!a) return undefined;
  const by = now.by ? { by: say(now.by.title, 80) } : {};
  return hidden ? { request: a.request, prompt: PRIVATE_ASK, choices: [], elsewhere: true, ...by } : { ...a, ...by };
};

function targetRow(t: Target): WorkRow["targets"][number] {
  const s = standOf(t), { word, tone } = STANDS[s.standing], way = wayTo(s), n = (x: number | undefined) => (x === undefined ? "" : sayNumber(x, t.unit));
  const about = [s.before !== undefined ? `before ${n(s.before)}` : "", s.now !== undefined ? `now ${n(s.now)}` : ""].filter(Boolean).join(", ");
  return { text: say(t.text), word, tone, ...(way === undefined ? {} : { way }), ...(about ? { line: about } : {}), ...((s.now ?? s.before) !== undefined ? { reads: n(s.now ?? s.before) } : {}), ...(s.now !== undefined && s.before !== undefined ? { from: n(s.before) } : {}) };
}

/** The way of the work as it stands: the part it is at, the ones behind it and the ones to come. */
function trackOf(spec: WorkSpec, w: WorkState, stands: WorkStands): WorkRow["track"] {
  const went = new Set((w.went ?? []).map((x) => x.stage)), at = (w.went ?? []).at(-1)?.stage ?? stagesOf(spec)[0]?.id, live = stands === "asks" || stands === "working" || stands === "paused";
  return stagesOf(spec).slice(0, OVERVIEW_LIMITS.list).map((s) => ({ label: s.label, state: live && s.id === at ? (w.heldAt === s.id || stands === "paused" ? "held" : stands === "asks" ? "asks" : "now") : went.has(s.id) ? "done" : "next" }));
}

export function workRow(c: ConversationSummary, run: Run | undefined, w: WorkState | undefined, setup: { id: string; name: string; spec?: WorkSpec } | undefined): WorkRow {
  const now = run && nowOf(run), stands = standsOf(now, c), hidden = w?.closed === true, spec = setup?.spec, mine = w && spec && w.setup === setup.id ? w : undefined;
  const step = stands === "working" ? run?.steps.filter((s) => s.kind === "tool" && s.status === "running").at(-1) : undefined;
  const seen = mine && spec ? signsNow(spec, mine) : [], ask = now && askOf(now, hidden), kinds = (k: string) => (mine && !hidden ? mine.notes.filter((n) => n.kind === k).slice(-OVERVIEW_LIMITS.list) : []);
  const words = mine && !hidden ? panelLine(seen, mine) : "", out = hidden ? undefined : mine?.outcome;
  return {
    chat: c.id, title: say(c.title, 200) || "Untitled", at: c.updatedAt, ...(c.lastRunId ? { run: c.lastRunId } : {}), ...(setup ? { setup: { id: setup.id, name: setup.name } } : {}),
    stands, ...(step && !hidden ? { doing: say(step.title, 200) } : {}), ...(words ? { line: words } : {}),
    ...(ask ? { ask } : {}), ...(now?.review ? { review: hidden ? { request: now.review.request, title: "A step that needs your OK" } : now.review } : {}), ...(now?.also?.length ? { also: now.also.length } : {}),
    fill: mine && spec && !hidden ? spec.fill.flatMap((f) => { const text = say(mine.fill[f.id] ?? ""); return text ? [{ id: f.id, label: f.label, text }] : []; }) : [],
    targets: mine ? (hidden ? mine.targets.map((t) => ({ text: say(t.text), word: STANDS.none.word, tone: STANDS.none.tone })) : mine.targets.map(targetRow)) : [],
    // How the targets stand is said on each of them.
    signs: hidden ? [] : seen.filter(({ i }) => i.id !== "targets" || !mine?.targets.length).flatMap(({ i, sign }) => { const v = valueIn(i, sign.value); return v ? [{ label: i.label, value: v.label, tone: v.tone }] : []; }),
    track: mine && spec ? trackOf(spec, mine, stands) : [],
    ways: kinds("choice").map((n) => { const now = n.changed?.to ?? n.text; return { id: n.id, ...(n.about ? { about: say(n.about) } : {}), text: say(now), others: [...(n.options ?? []).map((o) => o.label), ...(n.changed ? [n.text] : [])].filter((o) => o.toLowerCase() !== now.toLowerCase()).slice(0, 6) }; }),
    guesses: kinds("guess").filter((n) => !n.changed).map((n) => say(n.text)), found: kinds("saw").map((n) => say(n.text)),
    ...(mine && mine.minutes !== undefined ? { minutes: mine.minutes } : {}), ...(mine && (mine.asked || mine.minutes !== undefined) ? { time: timeWords(mine) } : {}),
    ...(out ? { result: { text: say(out.text), met: out.met.filter((m) => m.state === "yes").length, of: out.met.length, left: out.left.map((l) => say(l)) } } : {}), ...(hidden ? { hidden: true as const } : {}),
  };
}

export function setupRow(s: Setup, k: Pick<Kept, "lessons" | "suggestions" | "used">): SetupRow {
  const spec = specOf(s.work!);
  return {
    id: s.id, name: s.name, from: s.work!.app ? { app: s.work!.app.name } : isOwnId(s.id) && s.work!.own ? "mini" : "you", about: spec.about, used: k.used,
    fill: spec.fill.map((f) => f.label), watches: spec.indicators.map((i) => indicatorOf(i).label), stages: stagesOf(spec).map((x) => x.label), learned: inUse(k).slice(0, OVERVIEW_LIMITS.list).map((l) => say(l.text)), proposes: k.suggestions.length,
  };
}

const many = async (kv: Pick<KvStore, "get" | "getMany">, keys: string[]): Promise<unknown[]> => (kv.getMany ? kv.getMany(keys) : Promise.all(keys.map((k) => kv.get<unknown>(k))));

/** `asked`: the chats a board has cards of, so that each is answered for, however old it is. */
export async function readTogether(store: OverviewStore, kv: Pick<KvStore, "get" | "getMany">, asked: readonly string[] = []): Promise<AgentOverview> {
  const [all, stored] = await Promise.all([store.listConversations(), kv.get<unknown>(SETUPS_KEY)]);
  const setups = withOwn(readSetups(stored)).filter((s) => s.work), chats = chatsShown(all, asked);
  const [runs, panels, kept] = await Promise.all([store.getRuns(chats.flatMap((c) => c.lastRunId ?? [])), many(kv, chats.map((c) => K.harness(c.id))), many(kv, setups.map((s) => K.harnessKept(s.id)))]);
  const work = await Promise.all(chats.map(async (c, i) => {
    const w = readWork(panels[i]);
    // The chat holds the setup as it was picked. Its index row names it; the words come from the setup now, or from the chat when that is gone.
    const id = c.setup?.id ?? w?.setup, listed = setups.find((s) => s.id === id), own = id && !listed ? (await store.getConversation(c.id).catch(() => undefined))?.setup : undefined, s = listed ?? (own?.work && own.id === id ? own : undefined);
    return workRow(c, c.lastRunId ? runs.get(c.lastRunId) : undefined, w, s?.work ? { id: s.id, name: s.name, spec: specOf(s.work) } : c.setup);
  }));
  const there = new Set(all.filter((c) => !c.archived).map((c) => c.id));
  return { setups: setups.map((s, i) => setupRow(s, readKept(kept[i]))), work: work.sort((a, b) => RANK[a.stands] - RANK[b.stands] || b.at - a.at), gone: asked.filter((id) => !there.has(id)) };
}
/** What waits on the person first, then what is going on, then the rest. */
const RANK: Readonly<Record<WorkStands, number>> = { asks: 0, paused: 1, working: 2, stopped: 3, idle: 4, done: 4 };
