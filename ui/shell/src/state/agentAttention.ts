// The agent side of the inbox: what the agents are asking, doing and have finished, read from the shell's pending requests
// and island states. A run that ends is raised once as a toast and remembered here after the island lets it go. The rules
// are in state/agentAttentionLogic.ts.

import { computed, effect, signal, untracked } from "@preact/signals";
import { agentGroups, endedNotice, finishedSince, remember, runEnding, type AgentGroup, type FinishedRun } from "./agentAttentionLogic";
import type { IslandKind } from "./island";
import type { MiniEvent } from "@mini/types";
import { api, decideShown } from "../api/client";
import { playChime } from "./agentChime";
import { inboxOpen } from "./inbox";
import { columnSlots } from "./layout";
import { appById, eventTaps, failToast, islands, layout, openView, pendingRequests, readSetting, refreshRequests, titles, toast, windowAttended } from "./store";
import { decideRefusal } from "./trustModel";
import { stainLabOn } from "./stainLab";
import { summaryShown } from "./summaryShown";
import { voiceLive } from "./talkPointLive";

// The same test as `agentApp` in the store, but over every installed app, not only the launchable ones.
const isAgent = (appId: string) => appById.value.get(appId)?.manifest.category === "agent" || appId.split(".").pop() === "agent";
const nameOf = (appId: string) => appById.value.get(appId)?.manifest.name ?? appId;

/** The core setting behind Settings > Notifications > "Play a sound when an agent finishes". Off until the person turns it on. */
export const FINISHED_SOUND_KEY = "agents.finishedSound";
export const finishedSound = signal(false);

/** The inbox tab a caller wants shown (the palette's "Agents"); the panel takes it up once and clears it. */
export const requestedInboxTab = signal<"agents" | null>(null);

/** Open the inbox on its Agents tab, whether the inbox is closed or already open on Team. */
export function openAgentsInbox(): void {
  requestedInboxTab.value = "agents";
  inboxOpen.value = true;
}

/** Read the sound choice from the core settings. A host that cannot be read leaves what is there. */
async function loadSound(): Promise<void> {
  try { finishedSound.value = readSetting<unknown>(await api.coreSettings() as Record<string, unknown>, FINISHED_SOUND_KEY, false) === true; } catch { /* offline: keep it */ }
}

/** Keep the choice (Settings, or its row in the launcher). Throws when it could not be saved; nothing changes then. */
export async function setFinishedSound(on: boolean): Promise<void> {
  await api.saveCoreSettings({ [FINISHED_SOUND_KEY]: on });
  finishedSound.value = on;
  // Turning it on plays the chime once, so the person hears what they chose.
  if (on) playChime();
}

/** Agent runs that have ended, newest first, kept until they are opened or dismissed. */
export const finishedRuns = signal<FinishedRun[]>([]);

/**
 * The Agents tab's groups. This is a pull surface, so it reads the raw pending requests, not the quiet-hour or focus-held
 * list the island raises: a request that is held there still waits here, and counts on the bell.
 */
export const agentInbox = computed<AgentGroup[]>(() => agentGroups({
  requests: pendingRequests.value,
  entries: Object.values(islands.value),
  finished: finishedRuns.value,
  isAgent,
  nameOf,
  stainLab: stainLabOn.value,
}));

/** Open an agent's app, and let go of its finished run: the person has seen it. */
export function openAgent(appId: string): void {
  dismissFinished(appId);
  openView({ appId });
}

export function dismissFinished(appId: string): void {
  finishedRuns.value = finishedRuns.peek().filter((r) => r.appId !== appId);
}

/**
 * Turn a pending request down from the inbox. Only a refusal is offered here: allowing stays in the request's own review,
 * where the click guard and the four cells apply. Says plainly when the host would not take the answer.
 */
export async function denyRequest(id: string): Promise<boolean> {
  const r = pendingRequests.peek().find((x) => x.id === id);
  // A second press while the first is still with the host would decide the same request twice.
  if (!r || declining.has(id)) return false;
  declining.add(id);
  try {
    await decideShown(r, "deny");
    await refreshRequests();
    toast(`Declined: ${summaryShown(r)}`, { icon: "x", private: true });
    return true;
  } catch (e) {
    const no = decideRefusal(e);
    if (no) toast(no.text, { icon: "warn" }); else failToast(e);
    return false;
  } finally {
    declining.delete(id);
  }
}
const declining = new Set<string>();

/** Is the chat this run belongs to on screen, in a window the person is using? Its view's title is the chat's name. */
function chatInFront(run: FinishedRun): boolean {
  const { name } = runEnding(run.text);
  if (!name || !windowAttended()) return false;
  const l = layout.peek();
  return [...columnSlots(l, l.mode), ...l.items.filter((i) => i.slot === "dock" || i.slot === "sidebar-panel")]
    .some((i) => !!i && i.appId === run.appId && titles.peek()[i.id]?.title === name);
}

let wired = false;
/** Follow the island states: each agent run that moves into done is remembered and raised once. Safe to call again. */
export function wireAgentAttention(): void {
  if (wired) return;
  wired = true;
  void loadSound();
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(FINISHED_SOUND_KEY)) void loadSound();
  });
  // Every island's kind is tracked, agent or not: whether an app is an agent depends on the catalog, which may load after the
  // first islands do, and a done run that was already there must not look new when it does.
  let kinds = new Map<string, IslandKind>();
  let first = true;
  effect(() => {
    const seen = finishedSince(kinds, Object.values(islands.value), () => true);
    kinds = seen.kinds;
    seen.runs = seen.runs.filter((r) => isAgent(r.appId));
    // Runs already done when the shell starts looking are not news.
    if (first) { first = false; return; }
    if (!seen.runs.length) return;
    // Raising a toast reads the toast stack: that must not make this effect follow it.
    untracked(() => {
      // The person is looking at that very chat, which already shows how it ended: no pop-up over its message box.
      const news = seen.runs.filter((r) => !chatInFront(r));
      finishedRuns.value = remember(finishedRuns.peek(), news);
      if (finishedSound.peek()) playChime();
      // On a call the answer is spoken, and a notice after every sentence would lie over Hang up. The inbox still has them.
      if (voiceLive.peek().call) return;
      for (const r of news) {
        const said = endedNotice(nameOf(r.appId), r.text);
        toast(said.text, { icon: said.icon, action: "Open", onAction: () => openAgent(r.appId) });
      }
    });
  });
}
