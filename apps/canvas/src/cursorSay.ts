// Cursor chat (Labs, `labsCursorChat`, off by default): press ' on the board and type, and a small bubble in your
// colour rides beside your pointer for everyone on the board to read as you type it. Enter lets it go: it lingers a few
// seconds and fades. Mod+Enter keeps it instead, as a sticky note where the pointer is, so a passing thought can become
// part of the board. Nothing is stored: the words travel in presence (`live.say`) and are gone when the bubble is.
import type { CollabPeer } from "@mini/types";

/** The Canvas app's own Labs switch (manifest setting `labsCursorChat`): only an explicit `true` turns it on. */
export const cursorSayLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsCursorChat === true;

/** Most characters a bubble holds: a passing remark, not a message. */
export const SAY_MAX = 80;
/** How long a bubble stays after Enter lets it go, and how long it then takes to fade. */
export const SAY_LINGER_MS = 4000;
export const SAY_FADE_MS = 600;
/** What travels in presence: the words so far, and whether the writer has let them go (Enter). The writer takes it
 * down itself once it has lingered and faded, so readers need no clock of the writer's: clocks differ between machines. */
export interface Say { text: string; done: boolean }

/** The words as they may be shown: one line, control characters and runs of white space as single spaces, cut at SAY_MAX. */
export function cleanSay(text: string): string {
  const one = text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").replace(/^ /, "");
  return [...one].slice(0, SAY_MAX).join("");
}

/** A peer's bubble, when their presence carries a well-formed one with words in it. */
export function liveSay(peer: Pick<CollabPeer, "live">): Say | null {
  const s = (peer.live as { say?: unknown } | undefined)?.say as Partial<Say> | null | undefined;
  if (!s || typeof s !== "object" || typeof s.text !== "string") return null;
  const text = cleanSay(s.text).trimEnd();
  return text ? { text, done: s.done === true } : null;
}

/** The colour a person's presence wears, as the SDK picks it from their id: one of the eight peer hues. */
export function hueOfId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 8;
}

/** The sticky note a kept bubble becomes: its middle at the pointer, the size a new sticky has. */
export function sayStickyRect(at: { x: number; y: number }, size: { w: number; h: number }): { x: number; y: number; w: number; h: number } {
  return { x: Math.round(at.x - size.w / 2), y: Math.round(at.y - size.h / 2), w: size.w, h: size.h };
}

const SAY_GAP = 16;
const meets = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Where a kept note goes when others stand at the pointer: beside them, in the nearest spot that covers none; where it was with nothing in the way. */
export function sayClearRect<R extends { x: number; y: number; w: number; h: number }>(rect: R, others: readonly { x: number; y: number; w: number; h: number }[]): R {
  let tries: R[] = [rect];
  const far = (r: R) => Math.hypot(r.x - rect.x, r.y - rect.y), seen = new Set<string>();
  for (let i = 0; i < 200 && tries.length; i++) {
    tries.sort((a, b) => far(a) - far(b));
    const [at, ...rest] = tries as [R, ...R[]], hit = others.find((o) => meets(o, at));
    if (!hit) return at;
    const next = [{ ...at, x: hit.x + hit.w + SAY_GAP }, { ...at, y: hit.y + hit.h + SAY_GAP }, { ...at, x: hit.x - at.w - SAY_GAP }, { ...at, y: hit.y - at.h - SAY_GAP }];
    tries = [...rest, ...next.filter((r) => { const k = `${r.x},${r.y}`; return !seen.has(k) && !!seen.add(k); })];
  }
  return rect;
}
