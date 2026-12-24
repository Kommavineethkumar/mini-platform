// A call (docs/design/chat-modes-and-calls.md): one hands-free talk with the Agent, a bot or one of the person's chats. It is an
// ordinary voice session with three differences: it rings first, while speech gets ready to answer; every turn goes to the same
// chat; and it listens again after each answer until the person hangs up. The 90 seconds of silence that end any session end a
// call too. Pure: no browser, no host.

/** Who a call is with. `agent`: the main Agent, in a new chat of the call's own. `bot` and `chat`: that conversation. */
export interface CallWith { id: string; title: string; kind: "agent" | "bot" | "chat" }
/** A call that is on: `since` is when it was picked up, 0 while it rings. */
export interface Call extends CallWith { since: number }

export const MAIN_AGENT: CallWith = { id: "", title: "Mini", kind: "agent" };

/** Longest the ring waits for speech to be read into memory; past it the call goes on, and the first answer is a little slower. */
export const RING_MAX_MS = 4000;
/** Turns in a row where nothing was understood before the call stops listening by itself and waits for a tap. */
export const MISSES_BEFORE_TAP = 3;
/** On a call Mini waits this long for an answer (elsewhere 25 s): the person has nothing on screen to come back to. */
export const CALL_ANSWER_MS = 5 * 60_000;
/** And says that it is still at it after this long. */
export const CALL_STILL_MS = 25_000;

const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Who another view asked to call (`voice.session` `start {call}`), or null when it named nobody it can be. */
export function parseCall(v: unknown): CallWith | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Record<string, unknown>;
  const id = oneLine(x.id, 200);
  if (!id) return { ...MAIN_AGENT };
  if (x.kind !== "bot" && x.kind !== "chat") return null;
  return { id, title: oneLine(x.title, 60) || (x.kind === "bot" ? "your bot" : "this chat"), kind: x.kind };
}

/** What is said as the call is picked up: it tells a person who is not looking that it is their turn. */
export const pickUpLine = (c: CallWith): string => (c.kind === "bot" ? `${c.title} here. Go ahead.` : "I'm listening. Go ahead.");

export const CALL_SAY = {
  still: "Still working on it.",
  /** Its last answer is still being worked on, so the chat cannot take another message. */
  busy: "I'm still on the last thing. Say that again in a moment.",
  /** The same, when what was said could be kept as a voice message instead (core/messages.ts). */
  kept: (who: string) => `${who} is still on the last thing, so I left that as a message.`,
  failed: "I couldn't pass that on. Say it again in a moment.",
};

/** What the person is told when they hang up while an answer is on its way: the work goes on, as it would after a real call. */
export const hungUpNote = (c: CallWith): string => `${c.kind === "bot" ? c.title : "Mini"} is still working on what you asked. The answer will be in Agent.`;
