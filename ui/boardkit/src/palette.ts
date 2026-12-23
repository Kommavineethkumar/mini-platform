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
  leafDark: "#0b7a4a", mute: "#a3a7b5", shell: "#e8e9ee", paper: "#ffffff", edge: "#d6d8e0", text: "#16171c", quiet: "#4c4f5b",
} as const;
/** The colour behind a card's object. */
export const FACES = { blue: C.blue, sun: C.sun, leaf: C.leaf, rose: C.rose, sky: C.sky, tom: C.tom, grape: C.grape, jet: C.ink, shell: C.shell, mute: C.mute } as const;
/** The shares of a split, in the order of the card's facts. */
export const SHARE: readonly string[] = [C.sun, C.rose, C.sky, C.white, C.leaf];
/** A cable by what it stands for. */
export const CABLES = { flow: C.blue, new: C.tom, side: C.rose, stop: C.ink, suggest: C.grape } as const;
