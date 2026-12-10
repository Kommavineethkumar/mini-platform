// The Agent's own look: what a person may change about how the app is drawn, read from the app's settings
// (manifest keys `look*`). Pure: the DOM side is ui/look.ts. An unknown or missing value reads as the default.
export const LOOK_BACKDROPS = ["plain", "forest"] as const;
export const LOOK_ACCENTS = ["agent", "shell", "blue", "green", "violet", "rose"] as const;
export const LOOK_WIDTHS = ["narrow", "regular", "wide", "full"] as const;
export const LOOK_DENSITIES = ["compact", "regular", "roomy"] as const;
export const LOOK_MESSAGES = ["bubble", "flat"] as const;
export const LOOK_SIDES = ["left", "right"] as const;

export interface Look {
  /** What sits behind the chat: nothing (the kit's ground), or the dithered forest artwork. */
  backdrop: (typeof LOOK_BACKDROPS)[number];
  /** The colour that marks the agent: its own orange, the shell's accent, or a named one. */
  accent: (typeof LOOK_ACCENTS)[number];
  /** How wide the conversation column and the message box may grow. */
  width: (typeof LOOK_WIDTHS)[number];
  /** Space between the parts of a conversation. */
  density: (typeof LOOK_DENSITIES)[number];
  /** A person's message as a bubble on the right, or flat on the left with a rule. */
  messages: (typeof LOOK_MESSAGES)[number];
  /** Which side the chat list is on (the inspector takes the other). */
  side: (typeof LOOK_SIDES)[number];
}

export const DEFAULT_LOOK: Look = { backdrop: "plain", accent: "agent", width: "regular", density: "regular", messages: "bubble", side: "left" };

function pick<T extends string>(v: unknown, all: readonly T[], d: T): T {
  return typeof v === "string" && (all as readonly string[]).includes(v) ? (v as T) : d;
}

export function readLook(settings: Record<string, unknown> | undefined | null): Look {
  const s = settings ?? {};
  return {
    backdrop: pick(s.lookBackdrop, LOOK_BACKDROPS, DEFAULT_LOOK.backdrop),
    accent: pick(s.lookAccent, LOOK_ACCENTS, DEFAULT_LOOK.accent),
    width: pick(s.lookWidth, LOOK_WIDTHS, DEFAULT_LOOK.width),
    density: pick(s.lookDensity, LOOK_DENSITIES, DEFAULT_LOOK.density),
    messages: pick(s.lookMessages, LOOK_MESSAGES, DEFAULT_LOOK.messages),
    side: pick(s.lookSide, LOOK_SIDES, DEFAULT_LOOK.side),
  };
}
