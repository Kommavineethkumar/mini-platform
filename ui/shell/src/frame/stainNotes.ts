// Stain in Notes (Labs, off by default; round seventy-eight, marks shown inside the open note). The Agent keeps, per
// workspace on this device, each value from a web page it wrote into Notes (apps/agent/src/core/stain-carry.ts). Notes can
// neither read the Agent's storage nor call its actions, and the Stain switch is the Agent's setting, so the shell tells
// Notes frames, as it tells them whether Kin is on (./kinNotes.ts): it reads the switch, asks the Agent as the person with
// `agent.stain.notes.v1` (read-only, refused to every other caller) and posts `labs.stain {on, values}` to Notes frames only.
// Notes then marks each whole copy of such a value in its Preview (apps/notes/src/stainMarks.ts). It only shows: nothing is
// written, nothing leaves Mini, and nothing is read while no Notes document is open or while the lab is off.
//
// It asks again when a Notes document gets ready (a first load or a reload), when the Agent's settings change (the switch),
// when the workspace changes, and shortly after an Agent run changed something in Notes (`activity.appended`).
//
// Round seventy-nine: the Editor gets the same, through the same relay and the same action. For Editor frames the shell asks
// with `{app: "editor"}` (the values the Agent wrote into files through the Editor) and posts the same command to Editor
// frames only; the Editor marks them in its Markdown Preview and says how many in one line above the code
// (apps/editor/src/stainMarks.ts). Each app hears only its own values.
import type { MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { AGENT_APP, labById, labOn, readLab } from "../state/labs";
import { agentCrossingOf } from "../state/seamsAgent";
import { eventTaps } from "../state/store";
import { broadcast, framesOf, onFrameReady } from "./bridge";
import { NOTES_APP } from "./kinNotes";

/** The command Notes listens for (apps/notes/src/stainMarks.ts `STAIN_COMMAND`). */
export const STAIN_COMMAND = "labs.stain";
/** The Agent's read-only action (apps/agent/src/core/stain-notes.ts `STAIN_NOTES_ACTION`). */
export const STAIN_NOTES_ACTION = "agent.stain.notes.v1";
/** The Editor app (its manifest id). */
export const STAIN_EDITOR_APP = "dev.mini.editor";
/** The apps the relay tells, each with the Agent's `app` input for its values. */
export const STAIN_APPS = [{ appId: NOTES_APP, app: "notes" }, { appId: STAIN_EDITOR_APP, app: "editor" }] as const;
/** At most this many values reach an app (the Agent keeps at most 300 across workspaces). */
export const MAX_NOTE_STAINS = 300;
/** How long after an Agent run's change in Notes the shell asks again (the Agent keeps the value as it writes). */
export const REFRESH_AFTER_MS = 800;

export interface NoteStain { value: string; origin: string }

const ORIGIN = /^[a-z0-9.-]{1,253}$/;
/** A character below space, or DEL: never part of a value worth marking. */
const hasControl = (s: string): boolean => { for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 32 || c === 127) return true; } return false; };

/** The well-formed values of an answer, once each, at most MAX_NOTE_STAINS. Pure. */
export function cleanNoteStains(raw: unknown): NoteStain[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { values?: unknown }).values) ? (raw as { values: unknown[] }).values : [];
  const out: NoteStain[] = [];
  const seen = new Set<string>();
  for (const e of list) {
    if (out.length >= MAX_NOTE_STAINS) break;
    if (!e || typeof e !== "object") continue;
    const { value, origin } = e as { value?: unknown; origin?: unknown };
    if (typeof value !== "string" || typeof origin !== "string") continue;
    if (!value.trim() || value.length > 200 || hasControl(value) || !ORIGIN.test(origin)) continue;
    const key = `${value}\n${origin}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ value, origin });
  }
  return out;
}

export interface StainNotesDeps {
  /** The app whose frames this relay tells (Notes when absent): an Agent run's change there makes it ask again. */
  appId?: string;
  /** Whether the Stain lab is on (the Agent's `labsStain`). */
  readOn: () => Promise<boolean>;
  /** The Agent's answer to `agent.stain.notes.v1` for this app, as the person. */
  fetch: () => Promise<unknown>;
  /** Whether a document of this app is open and ready. */
  notesOpen: () => boolean;
  /** Tell every ready frame of this app. */
  tell: (msg: { type: string; [k: string]: unknown }) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

const command = (on: boolean, values: readonly NoteStain[]) => ({ type: "command", name: STAIN_COMMAND, args: on ? { on, values } : { on } });

/** The relay, apart from the bridge and the host, so tests can drive it. */
export function createStainNotes(deps: StainNotesDeps) {
  const appId = deps.appId ?? NOTES_APP;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let told = false;
  let seq = 0;
  let timer: unknown;
  /** Ask again, and tell Notes frames what changed. `known` is the switch when an event already said it. */
  const refresh = async (known?: boolean): Promise<void> => {
    if (!deps.notesOpen()) return;
    const mine = ++seq;
    let on = false;
    let values: NoteStain[] = [];
    try {
      on = known ?? (await deps.readOn());
      if (on) values = cleanNoteStains(await deps.fetch());
    } catch {
      // The host is away, the Agent is not installed or refused: the app shows no marks rather than stale ones.
      on = false;
    }
    if (mine !== seq) return;
    if (!on && !told) return; // a frame starts with no marks: an off lab needs no word
    told = on;
    deps.tell(command(on, values));
  };
  const soon = () => {
    if (timer !== undefined) clearTimer(timer);
    timer = setTimer(() => { timer = undefined; void refresh(); }, REFRESH_AFTER_MS);
  };
  const tap = (ev: MiniEvent) => {
    if (ev.type === "app.settings" && ev.appId === AGENT_APP) {
      const s = ev.settings && typeof ev.settings === "object" ? (ev.settings as Record<string, unknown>) : undefined;
      void refresh(s && "labsStain" in s ? labOn(s.labsStain) : undefined);
    } else if (ev.type === "contexts.changed" || ev.type === "context.changed") void refresh();
    else if (ev.type === "activity.appended") {
      const c = agentCrossingOf(ev);
      if (c && c.app === appId && c.content === "change") soon();
    }
  };
  /** A document of this app got ready: it starts with no marks, so it hears the current ones (only while the lab is on). */
  const ready = () => { void refresh(); };
  return { refresh, tap, ready, get told() { return told; } };
}

let wired = false;
let undo: (() => void) | null = null;

/** Keep Notes and Editor frames told which values in their notes and files came from web pages. Idempotent. Main window only. */
export function wireStainNotes(): void {
  if (wired) return;
  wired = true;
  const readOn = async () => { const lab = labById("stain"); return lab ? readLab(lab) : false; };
  const stops = STAIN_APPS.map(({ appId, app }) => {
    const relay = createStainNotes({
      appId,
      readOn,
      fetch: async () => {
        // Notes asks as round seventy-eight did, with no input; the Editor names itself.
        const r = await api.invoke({ action: STAIN_NOTES_ACTION, input: app === "notes" ? {} : { app } });
        if (r.status !== "ok") throw new Error("not read");
        return r.output;
      },
      notesOpen: () => framesOf(appId).some((c) => c.ready),
      tell: (msg) => { broadcast(msg, (c) => c.appId === appId); },
    });
    eventTaps.add(relay.tap);
    const stop = onFrameReady((ctx) => { if (ctx.appId === appId) relay.ready(); });
    return () => { eventTaps.delete(relay.tap); stop(); };
  });
  undo = () => { for (const stop of stops) stop(); };
}

/** Test hook: stop following. */
export function resetStainNotesForTest(): void {
  undo?.();
  undo = null;
  wired = false;
}
