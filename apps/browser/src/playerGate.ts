// The way in to Controls for what's playing (Labs, `labsPlayer`): all of it is in player.ts, which loads only once the switch is on.
import { effect } from "@preact/signals";
import { settings } from "./state";

const PLAYER = "player:";
export const isPlayerAction = (v: unknown): v is string => typeof v === "string" && v.startsWith(PLAYER);

/** The shell's question or press. Off, it is told so and nothing loads. */
export async function playerAnswer(a: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!settings.peek().labsPlayer || !isPlayerAction(a.action)) return { players: null };
  return (await import("./player")).playerWord(a.action, a);
}

const resting = new Map<string, number>();
/** A page the player paused a moment ago stays awake until then, so its Play still works; a page that sounds is kept already. */
export const restUntil = (tabId: string, until: number | undefined) => { if (until === undefined) resting.delete(tabId); else resting.set(tabId, until); };
export const restingForPlayer = (tabId: string, now = Date.now()): boolean => (resting.get(tabId) ?? 0) > now;

/** Starts with the sidebar's publisher, so it runs in every Browser view that has pages. */
export function watchPlayerLab(): () => void {
  return effect(() => {
    if (settings.value.labsPlayer) void import("./player").then((m) => { if (settings.peek().labsPlayer) m.startPlayer(); }).catch(() => {});
  });
}
