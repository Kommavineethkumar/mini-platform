// The Agent's own look: what a person may change about how the app is drawn, read from the app's settings
// (manifest keys `look*`). Pure: the DOM side is ui/look.ts. An unknown or missing value reads as the default.
export const LOOK_BACKDROPS = ["plain", "forest"] as const;
export const LOOK_ACCENTS = ["agent", "shell", "blue", "green", "violet", "rose"] as const;
export const LOOK_WIDTHS = ["narrow", "regular", "wide", "full"] as const;
export const LOOK_DENSITIES = ["compact", "regular", "roomy"] as const;
export const LOOK_MESSAGES = ["bubble", "flat"] as const;
export const LOOK_SIDES = ["left", "right"] as const;
export const LOOK_STEPS = ["open", "folded"] as const;
export const LOOK_DICTATION = ["off", "on"] as const;
/** The two side columns a person may drag wider or narrower, in px, each with the setting that remembers it. */
export const LOOK_COLUMNS = {
  list: { key: "lookListWidth", min: 180, max: 420, default: 256 },
  inspector: { key: "lookInspectorWidth", min: 260, max: 560, default: 320 },
} as const;
export type LookColumn = keyof typeof LOOK_COLUMNS;

/** A column width held to its range; anything that is not a number reads as the default. */
export function clampColumn(col: LookColumn, v: unknown): number {
  const { min, max, default: d } = LOOK_COLUMNS[col];
  return typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d;
}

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
  /** A turn's tool steps listed from the start, or folded to their one-line summary until opened. */
  steps: (typeof LOOK_STEPS)[number];
  /** A microphone in the message box that types what is said, where the device has speech recognition. */
  dictation: (typeof LOOK_DICTATION)[number];
  /** Width of the chat list, px. */
  listWidth: number;
  /** Width of the inspector when it sits beside the chat, px. */
  inspectorWidth: number;
}

export const DEFAULT_LOOK: Look = { backdrop: "plain", accent: "agent", width: "regular", density: "regular", messages: "bubble", side: "left", steps: "open", dictation: "off", listWidth: LOOK_COLUMNS.list.default, inspectorWidth: LOOK_COLUMNS.inspector.default };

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
    steps: pick(s.lookSteps, LOOK_STEPS, DEFAULT_LOOK.steps),
    dictation: pick(s.lookDictation, LOOK_DICTATION, DEFAULT_LOOK.dictation),
    listWidth: clampColumn("list", s.lookListWidth),
    inspectorWidth: clampColumn("inspector", s.lookInspectorWidth),
  };
}
