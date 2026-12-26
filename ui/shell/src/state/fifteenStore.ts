// Fifteen seconds, the shell's side (labs.fifteen; the model is state/fifteen.ts). Setup's first screen asks the sentence;
// That's it saves the answers here (`localStorage["mini.fifteen.v1"]`) and setup's last step, once the starter apps are
// installed, applies the choices still kept through the shell's own actions:
//   - the first room: added to Rooms (placed at the top) and entered with `enterRoom` (one undo step);
//   - the start page: the core setting `general.startPage` (never where the organisation fixed it);
//   - quiet hours: a "Quiet hours" season with Do Not Disturb on its schedule (Seasons asks before each change);
//   - the starting leash: `agent.mode` and the Agent's composer start mode, only ever stricter than they are now.
// Each write remembers what was there, and the toast's Put it back (for ten minutes) undoes exactly what this set.
//
// What it never does: create an account, accept terms, connect a model, send or load anything off this device, run the
// Agent, or give the Agent more room. With the lab off nothing here runs.
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { announce } from "./announce";
import {
  AGENT_APP_ID, CHOICE_NAME, FIFTEEN_KEY, INTERACTION_KEY, asAgentMode, asInteraction, keptChoices, neverWider, parsePending, planFifteen, quietSeason, secondsText,
  makeFirstRoom, type ChoiceId, type FifteenAnswers, type FifteenChoice, type PendingFifteen, type PlanContext,
} from "./fifteen";
import { labById, labFifteen, labSeasons, setLab } from "./labs";
import { addRoom, deleteRoom, newRoomId, placeExactly, type Room } from "./rooms";
import { currentRoomId, enterRoom, leaveRoom, roomsState, setRoomsState } from "./roomsStore";
import { newSeasonId, type Season } from "./seasons";
import { addSeasonQuietly, removeSeasonQuietly } from "./seasonsStore";
import { activeWorkspaceId, appById, readSetting, toast } from "./store";

export const START_KEY = "general.startPage";
export const START_LOCKED_KEY = "general.startPageLocked";
export const MODE_KEY = "agent.mode";
/** How long Put it back is offered after setup applied the sentence. */
export const PUT_BACK_MS = 10 * 60_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;

// ------------------------------------------------------------------ the answers waiting for setup's last step

export function readPending(): PendingFifteen | null {
  try { return parsePending(local?.getItem(FIFTEEN_KEY) ?? null); } catch { return null; }
}
export function savePending(answers: FifteenAnswers, undone: readonly ChoiceId[], startedAt: number, now = Date.now()): PendingFifteen {
  const p: PendingFifteen = { v: 1, answers, undone: [...undone], startedAt: Math.min(startedAt, now), savedAt: now };
  try { local?.setItem(FIFTEEN_KEY, JSON.stringify(p)); } catch { /* private mode: setup's last step finds nothing and opens as usual */ }
  return p;
}
export function clearPending(): void {
  try { local?.removeItem(FIFTEEN_KEY); } catch { /* none */ }
}

// ------------------------------------------------------------------ what the shell does it with

export interface FifteenIo {
  coreSettings(): Promise<Record<string, unknown>>;
  saveCore(key: string, value: unknown): Promise<void>;
  /** The Agent's own settings, or null when the Agent is not installed. */
  agentSettings(): Promise<Record<string, unknown> | null>;
  saveAgent(patch: Record<string, unknown>): Promise<void>;
  available(appId: string): boolean;
  appName(appId: string): string;
  clock(min: number): string;
  workspace(): string;
  seasonsOn(): boolean;
  setSeasonsLab(on: boolean): Promise<void>;
  addRoom(room: Room): boolean;
  enterRoom(id: string): boolean;
  removeRoom(id: string): void;
  addSeason(season: Season): boolean;
  removeSeason(id: string): void;
  newId(kind: "room" | "season"): string;
}

const timeOf = (min: number) => new Date(2000, 0, 1, 0, min % 1440).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Read a core setting from the nested or flat shape the host may answer with. */
const coreValue = (s: Record<string, unknown>, key: string): unknown => readSetting<unknown>(s, key, undefined);

export const shellIo: FifteenIo = {
  coreSettings: async () => ((await api.coreSettings()) ?? {}) as Record<string, unknown>,
  saveCore: async (key, value) => { const { saveSetting } = await import("../pages/settings/core"); await saveSetting(key, value); },
  agentSettings: async () => (appById.peek().has(AGENT_APP_ID) ? ((await api.settings(AGENT_APP_ID)) ?? {}) : null),
  saveAgent: async (patch) => { await api.saveSettings(AGENT_APP_ID, patch); },
  available: (id) => { const a = appById.peek().get(id); return !!a && a.enabled; },
  appName: (id) => appById.peek().get(id)?.manifest.name ?? id.split(".").pop() ?? id,
  clock: timeOf,
  workspace: () => activeWorkspaceId.peek(),
  seasonsOn: () => labSeasons.peek(),
  setSeasonsLab: async (on) => { const lab = labById("seasons"); if (lab) await setLab(lab, on, shellIo.saveCore); },
  addRoom: (room) => {
    const s = roomsState.peek();
    const added = addRoom(s, room);
    if (added === s) return false;
    setRoomsState(placeExactly(added, [room.id, ...s.rooms.filter((r) => r.pinned).map((r) => r.id)], room.createdAt));
    return true;
  },
  enterRoom: (id) => enterRoom(id),
  removeRoom: (id) => { if (currentRoomId.peek() === id) leaveRoom(); setRoomsState(deleteRoom(roomsState.peek(), id).state); },
  addSeason: (season) => addSeasonQuietly(season),
  removeSeason: (id) => { removeSeasonQuietly(id); },
  newId: (kind) => (kind === "room" ? newRoomId() : newSeasonId()),
};

// ------------------------------------------------------------------ applying

/** What applying changed, so Put it back can undo exactly that. */
export interface FifteenBack {
  at: number;
  roomId: string | null;
  seasonId: string | null;
  /** The start page before, when this changed it ("" when there was none). */
  start: string | null;
  /** The agent mode before, when this changed it. */
  mode: string | null;
  /** The Agent composer's start mode before, when this changed it. */
  interaction: string | null;
  /** Seasons was off and this turned it on. */
  seasonsLab: boolean;
}

/** The last apply's step back (this session only). */
export const fifteenBack = signal<FifteenBack | null>(null);

export interface FifteenResult { applied: ChoiceId[]; /** Kept choices that could not be set (said in the toast). */ failed: ChoiceId[]; entered: boolean; seconds: string; lines: string[] }

/** "the first room and quiet hours", "a, b and c". */
const listNames = (ids: readonly ChoiceId[]): string => {
  const names = ids.map((id) => CHOICE_NAME[id]);
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};
const sentenceCase = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The context the plan is made in, read from what is installed and set now. */
export async function planContext(io: FifteenIo = shellIo): Promise<PlanContext> {
  const core = await io.coreSettings().catch(() => ({} as Record<string, unknown>));
  const agent = await io.agentSettings().catch(() => null);
  const start = coreValue(core, START_KEY);
  return {
    available: io.available, appName: io.appName, clock: io.clock,
    current: {
      mode: asAgentMode(coreValue(core, MODE_KEY)),
      interaction: asInteraction(agent?.[INTERACTION_KEY]),
      startPage: typeof start === "string" ? start : null,
      startLocked: coreValue(core, START_LOCKED_KEY) === true,
      seasonsOn: io.seasonsOn(),
    },
  };
}

/**
 * Apply the choices the person kept, after setup installed the starter apps. The plan is made again from what is installed
 * and set now, so a room never names an app that is missing and the leash is compared with today's values. Returns null
 * with the lab off or nothing pending. The pending answers are cleared either way.
 */
export async function applyFifteen(pending: PendingFifteen | null = readPending(), io: FifteenIo = shellIo, now = Date.now()): Promise<FifteenResult | null> {
  clearPending();
  if (!labFifteen.peek() || !pending) return null;
  const ctx = await planContext(io);
  const kept = keptChoices(planFifteen(pending.answers, ctx), new Set(pending.undone));
  const back: FifteenBack = { at: now, roomId: null, seasonId: null, start: null, mode: null, interaction: null, seasonsLab: false };
  const applied: ChoiceId[] = [];
  const failed: ChoiceId[] = [];
  const lines: string[] = [];
  let entered = false;
  for (const c of kept) {
    try {
      if (await applyOne(c, ctx, io, back, now, pending.answers)) { applied.push(c.id); lines.push(c.sentence); } else failed.push(c.id);
      if (c.id === "room" && back.roomId) entered = io.enterRoom(back.roomId);
    } catch { failed.push(c.id); /* one choice failing leaves the others, and is said below */ }
  }
  // Put it back stays on offer for whatever was written, even when a choice failed part way.
  const wrote = back.roomId !== null || back.seasonId !== null || back.start !== null || back.mode !== null || back.interaction !== null || back.seasonsLab;
  fifteenBack.value = wrote ? back : null;
  const seconds = secondsText(pending.savedAt - pending.startedAt);
  const missed = failed.length ? ` ${sentenceCase(listNames(failed))} could not be set; Settings shows what is set.` : "";
  if (applied.length || wrote) {
    toast(`Set up from your sentence in ${seconds}: ${applied.length} ${applied.length === 1 ? "choice" : "choices"} kept.${missed}`, { icon: "check", ttl: 15_000, action: "Put it back", onAction: () => { void putBackFifteen(io); } });
    announce(`Mini is set up from your sentence. ${lines.join(" ")}${missed} Put it back is in the toast.`);
  } else if (failed.length) {
    toast(`Your sentence could not be applied.${missed}`, { icon: "warn", ttl: 15_000 });
    announce(`Mini could not set up from your sentence.${missed}`);
  }
  return { applied, failed, entered, seconds, lines };
}

async function applyOne(c: FifteenChoice, ctx: PlanContext, io: FifteenIo, back: FifteenBack, now: number, answers: FifteenAnswers): Promise<boolean> {
  switch (c.id) {
    case "room": {
      const room = makeFirstRoom(c.purpose, io.available, { id: io.newId("room"), now });
      if (!room || !io.addRoom(room)) return false;
      back.roomId = room.id;
      return true;
    }
    case "start": {
      if (ctx.current.startLocked) return false;
      if (ctx.current.startPage !== c.value) { await io.saveCore(START_KEY, c.value); back.start = ctx.current.startPage ?? ""; }
      return true;
    }
    case "quiet": {
      const season = quietSeason(answers.dayStart, { id: io.newId("season"), workspace: io.workspace() });
      if (!io.addSeason(season)) return false;
      back.seasonId = season.id;
      if (!io.seasonsOn()) { await io.setSeasonsLab(true); back.seasonsLab = true; }
      return true;
    }
    case "leash": {
      // The guard: never write a leash wider than what is set now, whatever the plan says.
      if (!neverWider(c.leash, ctx.current)) return false;
      if (c.leash.mode !== ctx.current.mode) { await io.saveCore(MODE_KEY, c.leash.mode); back.mode = ctx.current.mode; }
      if (c.leash.interaction && c.leash.interaction !== ctx.current.interaction && (await io.agentSettings()) !== null) {
        await io.saveAgent({ [INTERACTION_KEY]: c.leash.interaction });
        back.interaction = ctx.current.interaction;
      }
      return true;
    }
  }
}

/** Undo exactly what the last apply set, within ten minutes. The panes stay as they are; the room is only taken off the list. */
export async function putBackFifteen(io: FifteenIo = shellIo, now = Date.now()): Promise<boolean> {
  const b = fifteenBack.peek();
  if (!b || now - b.at > PUT_BACK_MS) { announce("There is nothing from setup to put back."); return false; }
  fifteenBack.value = null;
  if (b.roomId) io.removeRoom(b.roomId);
  if (b.seasonId) io.removeSeason(b.seasonId);
  // Putting back only ever restores what was there; the leash it restores was set before setup, by the person.
  const steps: Promise<unknown>[] = [];
  if (b.start !== null) steps.push(io.saveCore(START_KEY, b.start || null));
  if (b.mode !== null) steps.push(io.saveCore(MODE_KEY, b.mode));
  if (b.interaction !== null) steps.push(io.saveAgent({ [INTERACTION_KEY]: b.interaction }));
  if (b.seasonsLab) steps.push(io.setSeasonsLab(false));
  await Promise.allSettled(steps);
  toast("Put back: the room, quiet hours, start page and what the Agent may do are as they were before setup.", { icon: "check" });
  return true;
}
