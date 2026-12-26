// What this person muted in the inbox: kept in the core settings (inboxKept.ts; inboxMuteLogic.ts has the rules).
import { keptSetting } from "./inboxKept";
import { MUTES_KEY, muteKey, parseMutes, withMute, withoutMute, type Mute } from "./inboxMuteLogic";
import { toast } from "./store";

const kept = keptSetting(MUTES_KEY, parseMutes, "Could not change what is muted. ");
export const mutes = kept.now;
export const wireMutes = kept.wire;

export const isMuted = (m: Mute | null): boolean => !!m && mutes.value.some((x) => muteKey(x) === muteKey(m));

export async function mute(m: Mute): Promise<void> {
  if (!await kept.save(withMute(mutes.peek(), m))) return;
  toast(`Muted ${m.title}. What is given to you still shows.`, { icon: "mute", action: "Undo", undo: true, onAction: () => { void unmute(muteKey(m)); } });
}

/** Mute several things at once. Answers how to take it back (only what was not muted before is unmuted), or null when it could not be kept. */
export async function muteAll(list: readonly Mute[]): Promise<(() => Promise<boolean>) | null> {
  const fresh = list.filter((m) => !mutes.peek().some((x) => muteKey(x) === muteKey(m)));
  if (!await kept.save(fresh.reduce<Mute[]>(withMute, mutes.peek()))) return null;
  return () => kept.save(fresh.map(muteKey).reduce<Mute[]>(withoutMute, mutes.peek()));
}

export const unmute = (key: string): Promise<boolean> => kept.save(withoutMute(mutes.peek(), key));
