// Shared Gravity helpers: spot mark teller and web-page address normaliser (no DOM/Preact required).

/** The message the shell reads (ui/shell/src/state/gravitySpotsMsg.ts `GRAVITY_SPOTS`). */
export const GRAVITY_SPOTS = "gravity.spots";

/** One kept spot: the item's row id, which of its places (null for the first), and how far through it (0 to 1). */
export interface PlaceMark {
  row: string;
  place: string | null;
  at: number;
}

/** How fine the share is: never finer than a twentieth of the item. */
export const MARK_STEPS = 20;
/** At most this many marks in one message (the shell reads no more). */
export const MAX_PLACE_MARKS = 200;

/** What the shell said of Gravity: on or off, and a way to hear it change. */
export interface GravityWord {
  readonly on: boolean;
  subscribe(fn: (on: boolean) => void): () => void;
}

export type PostMarks = (msg: { type: string; marks: PlaceMark[] }) => void;

export const postGravityToShell = (msg: Record<string, unknown>): void => {
  try {
    (globalThis as { parent?: Window }).parent?.postMessage({ mini: 1, ...msg }, "*");
  } catch {
    /* the shell is gone */
  }
};

export interface MarksTeller {
  /** The newest marks worked out. Told at once while the lab is on, and only when they changed. */
  set(marks: readonly PlaceMark[]): void;
  /** Stop hearing the lab. */
  stop(): void;
}

/**
 * Keep the shell told where the kept spots are while the lab is on: nothing said while it is off; when it goes on, the marks
 * known then; after that, only a change; once, with nothing, when it goes off.
 */
export function marksTeller(lab: GravityWord, post: PostMarks = postGravityToShell): MarksTeller {
  let marks: PlaceMark[] = [];
  let last: string | null = null;
  const tell = () => {
    const now = lab.on ? marks : [];
    const sig = JSON.stringify(now);
    if (last === null ? !lab.on : sig === last) return;
    last = sig;
    post({ type: GRAVITY_SPOTS, marks: now });
  };
  const off = lab.subscribe(tell);
  return {
    set(next) {
      marks = next.slice(0, MAX_PLACE_MARKS);
      tell();
    },
    stop() {
      off();
    },
  };
}

/** A web address as the shell compares it with a tab: origin and path, no query or fragment, no trailing slash. */
export function pageOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "";
    return `${u.protocol}//${u.host.toLowerCase().replace(/^www\./, "")}${path}`;
  } catch {
    return null;
  }
}
