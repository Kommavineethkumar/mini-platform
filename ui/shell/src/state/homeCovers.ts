// The covers a person can put at the top of Home. The drawings are frame/HomeCover.tsx, in the theme's own colours, light and dark. An
// id is what is saved: never reuse or rename one.
export const HOME_COVERS = [
  { id: "glow", name: "Your colour" },
  { id: "sunrise", name: "Sunrise" },
  { id: "waves", name: "Waves" },
  { id: "hills", name: "Hills" },
  { id: "night", name: "Night sky" },
  { id: "lines", name: "Map lines" },
  { id: "tiles", name: "Tiles" },
  { id: "paper", name: "Folded paper" },
] as const;
export type HomeCoverId = (typeof HOME_COVERS)[number]["id"];
export const homeCover = (id: unknown) => HOME_COVERS.find((c) => c.id === id);
