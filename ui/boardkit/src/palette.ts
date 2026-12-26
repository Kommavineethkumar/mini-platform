// Every colour the kit uses, in one place. Cards look the same in the light and the dark theme, as paper does; a state is always
// written in words too, so no colour carries a meaning alone.
export const C = {
  sun: "#ffc91f",
  sunDark: "#e0a800",
  sunLight: "#ffe27a",
  sunDeep: "#b98a00",
  tom: "#ff5230",
  tomDark: "#d53a1b",
  rose: "#ff9cc4",
  sky: "#a6d5ff",
  blue: "#2563ff",
  leaf: "#12a566",
  grape: "#8b5cf6",
  ink: "#17181c",
  lit: "#fbf7e6",
  white: "#fff",
  black: "#000",
  silver: "#e6e7ec",
  silverDark: "#c4c6cf",
  silverShade: "#e3e4ea",
  silverSide: "#d9dbe3",
  steel: "#8d90a0",
  steelLight: "#a9abb7",
  steelDark: "#5b5e6a",
  inkSoft: "#2b2d35",
  lamp: "#28d17c",
  glass: "#dff1ff",
  drum: "#e9ecf5",
  drumDark: "#b9c0d4",
  lilac: "#c9b5ff",
  leafDark: "#0b7a4a",
  mute: "#a3a7b5",
  shell: "#e8e9ee",
  orange: "#ff8a3d",
} as const;
/** The colour behind a card's object. */
export const FACES = { blue: C.blue, sun: C.sun, leaf: C.leaf, rose: C.rose, sky: C.sky, tom: C.tom, grape: C.grape, jet: C.ink, shell: C.shell, mute: C.mute } as const;
/** The shares of a split, in the order of the card's facts. */
export const SHARE: readonly string[] = [C.sun, C.rose, C.sky, C.white, C.leaf];
/** A cable by what it stands for. `step` joins the steps, and Mini draws it: an agent's links have the other five. */
export const CABLES = { flow: C.blue, new: C.tom, side: C.rose, stop: C.ink, suggest: C.grape, step: C.steelLight } as const;
/** A card's paper and words, by theme. The object on it stays the same in both. */
export const PAPER = {
  light: { paper: "#ffffff", edge: "#d6d8e0", rim: "#000000", text: "#16171c", quiet: "#4c4f5b", why: ["#ffe9dc", "#8a3500"], dash: "#a9abb7" },
  dark: { paper: "#24252b", edge: "#000000", rim: "#ffffff", text: "#f6f6f8", quiet: "#bcbdc8", why: ["#4a2a18", "#ffc6a3"], dash: "#6f7280" },
} as const;
/** The pill that says a state in words: its ground, its words, its dot. */
export const PILLS = {
  light: { idle: ["#eeeff3", "#4c4f5b", "#8d90a0"], busy: ["#e3ecff", "#1743b8", "#2563ff"], good: ["#dcf5e8", "#0a6640", "#12a566"], held: ["#ffe9dc", "#8a3500", "#ff8a3d"], bad: ["#ffe0da", "#a32210", "#ff5230"] },
  dark: { idle: ["#34363f", "#bcbdc8", "#8d90a0"], busy: ["#1d2f5e", "#b9ceff", "#6f9bff"], good: ["#123d2a", "#a8ebc8", "#28d17c"], held: ["#4a2a18", "#ffc6a3", "#ff8a3d"], bad: ["#4f1d14", "#ffbfb2", "#ff7a5e"] },
} as const;
/** What an agent points at in a close-up: the ground behind it. The words on it keep the paper's colour. */
export const MARKED = { light: "#ffe58a", dark: "#5c4a08" } as const;
/** The parts of a whole in a close-up, in order. */
export const PARTS: readonly string[] = [C.blue, C.sun, C.leaf, C.rose, C.grape, C.sky, C.orange, C.steelLight];
/** The coloured papers that thoughts are written on. They stay bright in the dark theme, as notes do. */
export const NOTES = {
  thought: { paper: "#d6eaff", text: "#14202e", quiet: "#33475c" }, idea: { paper: "#ffe37a", text: "#2a2000", quiet: "#574500" },
  noticed: { paper: "#ffcfe1", text: "#361222", quiet: "#66354a" }, question: { paper: "#d6eaff", text: "#14202e", quiet: "#33475c" },
} as const;
